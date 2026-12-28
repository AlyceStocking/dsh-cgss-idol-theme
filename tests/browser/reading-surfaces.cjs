// Run with Electron: electron tests/browser/reading-surfaces.cjs
const { app, BrowserWindow, session } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
app.disableHardwareAcceleration();
let win;
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  win = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { backgroundThrottling: false, offscreen: true } });
  await win.loadURL('about:blank');
  const run = code => win.webContents.executeJavaScript(code);
  await run(`
    document.body.innerHTML = '<div data-conversation-scroll id="scroll"><div data-chat-flow id="flow"><article id="message">History text</article><div data-chat-flow id="nested">Nested tool</div></div><div data-composer-seat><div data-composer-card id="composer">Input bar</div></div></div><section data-plugin-panel>Plugins</section><section data-testid="task-manager-page">Schedules</section><section data-dsh-ssh-view>SSH</section>';
    window.disposers = [];
    window.__ModuleLoader__ = { load: entry => window.plugin = entry.factory(() => ({})) };
    void 0;
  `);
  await run(readFileSync(process.env.CGSS_THEME_CLIENT || path.join(__dirname, '../../lib/client.js'), 'utf8') + '\n;void 0;');
  await run(`
    plugin.apply({ get: key => key === 'slots' ? {inject(){}} : undefined,
      inject([key], mount) { if (key === 'std:timer') mount(this); },
      effect: fn => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); } });
    const style = document.createElement('style');
    style.textContent = 'body { margin:0; background:#204060; --yukimi-history-surface:rgba(240,244,252,.78); --yukimi-history-stroke:rgba(255,255,255,.55); --dsw-alias-label-primary:#16203a; --yukimi-composer-surface:#fff; } #scroll { height:500px; overflow:auto; } #flow { height:1200px; background:#e04040; } [data-composer-seat] { position:sticky; bottom:0; padding-top:24px; } #composer { height:100px; margin:0 40px; } section { display:inline-block; padding:20px; margin:10px; }';
    document.head.append(style);
    // The 0.4 Chat view puts both marks directly on the shared scrollport.
    Object.assign(document.getElementById('scroll').dataset, { conversationOverscroll: 'none', conversationScrollAnchor: 'none' });
    document.getElementById('scroll').scrollTop = 400;
    void 0;
  `);
  const settle = () => new Promise(resolve => setTimeout(resolve, 120));
  await settle();
  let checks = 0;
  const check = async (code, expected, label) => { assert.deepEqual(await run(code), expected, label); checks++; };
  await check(`document.querySelectorAll('[data-yukimi-history-fade]').length`, 1, 'only outer message flow is masked');
  await check(`getComputedStyle(document.getElementById('composer')).maskImage`, 'none', 'composer remains unmasked');
  await check(`getComputedStyle(document.getElementById('scroll')).maskImage`, 'none', 'scrollbar remains unmasked');
  const geometry = `(() => { const flow=document.getElementById('flow'), r=flow.getBoundingClientRect(), card=document.getElementById('composer').getBoundingClientRect(); return Math.abs(r.top + parseFloat(flow.style.getPropertyValue('--yukimi-fade-bottom')) - card.top - 16) < 1; })()`;
  await check(geometry, true, 'fade ends 16px inside composer');
  await run(`document.getElementById('composer').style.height='180px'`);
  await settle();
  await check(geometry, true, 'fade tracks multiline composer height');
  await run(`document.getElementById('scroll').scrollTop=650`);
  await settle();
  await check(geometry, true, 'fade stays anchored while scrolling');
  await check(`Math.abs(document.getElementById('flow').getBoundingClientRect().top + parseFloat(document.getElementById('flow').style.getPropertyValue('--yukimi-fade-top'))) < 1`, true, 'top fade stays at viewport edge');
  const screenshot = await win.webContents.capturePage();
  const pixels = screenshot.toBitmap(), width = screenshot.getSize().width;
  const red = (x, y) => pixels[(y * width + x) * 4 + 2];
  assert.ok(red(20, 2) < red(20, 14) && red(20, 14) < red(20, 40), 'top pixels gradually reveal history'); checks++;
  const bottom = await run(`document.getElementById('composer').getBoundingClientRect().top + 16`);
  assert.ok(red(20, bottom - 44) > red(20, bottom - 24) && red(20, bottom - 24) > red(20, bottom + 4), 'bottom pixels fade and remain hidden below input'); checks++;
  for (const mode of ['light', 'dark']) {
    await run(`document.body.toggleAttribute('data-ds-dark-theme', ${mode === 'dark'}); document.body.style.setProperty('--yukimi-history-surface', '${mode === 'dark' ? 'rgba(13,16,38,.74)' : 'rgba(240,244,252,.78)'}')`);
    await check(`Array.from(document.querySelectorAll('section')).every(el => getComputedStyle(el).backdropFilter.includes('blur(18px)') && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)')`, true, mode + ' panels share frosted reading surface');
  }
  mkdirSync(path.join(__dirname, '../../build'), { recursive: true });
  writeFileSync(path.join(__dirname, '../../build/reading-surfaces.png'), screenshot.toPNG());
  await run(`document.getElementById('flow').outerHTML = '<div data-chat-flow id="flow" style="height:1000px">New session</div>';`);
  await settle();
  await check(`document.getElementById('flow').hasAttribute('data-yukimi-history-fade')`, true, 'switching sessions masks the new flow');
  await run(`
    document.body.insertAdjacentHTML('beforeend', '<aside data-sidebar-right-panel="push" style="background-image:linear-gradient(90deg,white,black)"><div data-dockkit-pane><button data-sidebar-right-tab>file</button><div data-document-preview="source"><span data-textpreview-path>file.js</span><button data-textpreview-tool="wrap" aria-pressed="true">Wrap</button><pre style="overflow:auto;height:30px"><code style="color:rgb(80, 130, 180);display:block;height:200px">const x = 1</code></pre></div></div><div data-dockkit-float></div></aside><div data-rightbar-col><div data-textpreview-state="text">Plain</div></div><div id="outside" data-document-preview></div>');
    window.bg = selector => getComputedStyle(document.querySelector(selector)).backgroundColor;
    document.querySelector('[data-rightbar-col]').insertAdjacentHTML('beforeend',
      '<div id="preview" data-textpreview-state="text" data-document-preview="@deepseek-ai/dsh-client-ui-sidebar-documentpreview/code">' +
      '<div data-textpreview-body><div data-slot-factory="code.viewer"><div data-code-viewer><button>Find</button>' +
      '<div class="cm-scroller" style="height:30px;overflow:auto"><div class="cm-content" style="height:200px;color:rgb(80,130,180)">let x</div></div></div></div></div></div>');
    void 0;
  `);
  for (const [mode, surface, width] of [['light', 'rgb(248, 245, 255)', 540], ['dark', 'rgb(24, 17, 26)', 240]]) {
    await run(`
      document.body.toggleAttribute('data-ds-dark-theme', ${mode === 'dark'});
      document.body.style.setProperty('--dsw-alias-bg-layer-1', '${surface}');
      document.querySelector('aside').style.width = '${width}px';
      document.querySelector('aside pre').scrollTop = 60;
      document.querySelector('.cm-scroller').scrollTop = 70;
    `);
    for (const selector of ['[data-dockkit-pane]', '[data-dockkit-float]', 'aside [data-document-preview]', '[data-textpreview-state]']) {
      await check(`bg('${selector}')`, surface, mode + ' opaque right surface: ' + selector);
    }
    await check(`bg('#outside')`, 'rgba(0, 0, 0, 0)', mode + ' unrelated preview unchanged');
    await check(`getComputedStyle(document.querySelector('aside code')).color`, 'rgb(80, 130, 180)', mode + ' syntax color preserved');
    await check(`document.querySelector('aside pre').scrollTop`, 60, mode + ' preview still scrolls');
    await check(`[bg('#preview'), getComputedStyle(document.querySelector('.cm-content')).color, document.querySelector('.cm-scroller').scrollTop]`, [surface, 'rgb(80, 130, 180)', 70], mode + ' 0.4 CodeMirror frame is opaque without restyling source or blocking scroll');
  }
  await run(`disposers.reverse().forEach(fn => fn());`);
  await check(`bg('[data-dockkit-pane]')`, 'rgba(0, 0, 0, 0)', 'unload removes right surface');
  await check(`document.querySelectorAll('[data-yukimi-history-fade]').length`, 0, 'unloading cleans up masks');
  await check(`document.getElementById('scroll').matches('[data-conversation-overscroll="none"][data-conversation-scroll-anchor="none"]')`, true, 'unloading keeps both host scrollport marks');
  console.log('PASS: ' + checks + ' Chromium reading-surface checks');
  win.destroy(); app.exit(0);
}).catch(error => { console.error(error); win?.destroy(); app.exit(1); });
