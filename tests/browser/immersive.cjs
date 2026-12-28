// Run with an unpacked Electron binary: electron tests/browser/immersive.cjs
// Uses real Chromium selectors, Selection, CSS and native input without opening a window.
const { app, BrowserWindow, session } = require('electron');
const { readFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const profile = mkdtempSync(path.join(tmpdir(), 'idol-immersive-test-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
let win;
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  win = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { backgroundThrottling: false, offscreen: true } });
  await win.loadURL('about:blank');
  const evaluate = code => win.webContents.executeJavaScript(code);
  const waitFor = async code => {
    const deadline = Date.now() + 2500;
    while (!(await evaluate(code))) {
      if (Date.now() >= deadline) throw new Error('Timed out waiting for: ' + code);
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  };
  await evaluate(`
    document.documentElement.dataset.windowsTitlebar = '';
    window.nativeStartViewTransition = document.startViewTransition?.bind(document);
    document.startViewTransition = undefined;
    document.body.innerHTML = '<div data-slot="conversation.header"><header data-window-drag><div data-conversation-tabs>Tabs</div></header></div>' +
      '<main id="background" data-conversation-content data-conversation-region="chat" style="height:300px;padding:20px"><article data-chat-flow-kind="assistant-step" id="card">' +
      '<span id="text">Select this message text</span><button id="button">Copy</button><a id="link" href="#">Link</a></article>' +
      '<div data-composer-seat id="composer-seat"><div data-composer-card id="composer"><textarea id="input"></textarea></div></div>' +
      '<pre id="code-block"><code>code</code></pre><img id="image" alt="attachment"><div data-width-handle id="resize"></div></main>' +
      '<aside class="host_sidebarCol" id="sidebar">Sidebar</aside><div class="yukimi-pet" id="pet">Pet</div>' +
      '<div role="dialog" id="dialog">Dialog</div><div contenteditable id="editable">Editable</div>' +
      '<div id="settings">Settings panel whitespace</div><div id="shell">Shell whitespace</div>' +
      '<aside data-rightbar-col><div data-conversation-content data-conversation-region="chat" id="embedded">Embedded chat</div></aside>';
    window.disposers = [];
    window.__ModuleLoader__ = { load: entry => window.plugin = entry.factory(() => ({})) };
    void 0;
  `);
  await evaluate(readFileSync(path.join(__dirname, '../../lib/client.js'), 'utf8') + '\n;void 0;');
  await evaluate(`
    window.mount = () => plugin.apply({
      inject([key], mount) { if (key === 'std:timer') mount(this); },
      get: key => key === 'slots' ? { inject() {} } : undefined,
      effect: fn => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); }
    });
    mount();
    window.fire = (type, id = 'background', extra = {}) => document.getElementById(id).dispatchEvent(new PointerEvent(type, {
      bubbles: true, button: 0, pointerId: 1, isPrimary: true, clientX: 100, clientY: 310, ...extra
    }));
    window.tap = (id = 'background') => { fire('pointerdown', id); fire('pointerup', id); };
    window.active = () => document.body.classList.contains('yukimi-immersive');
    window.key = (key, extra = {}, target = document) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
    void 0;
  `);
  let count = 0;
  const check = async (code, expected, label) => { assert.deepEqual(await evaluate(code), expected, label); count++; };
  await check(`tap(); active()`, true, 'html platform marker must not exclude chat background');
  await check(`tap('background'); active()`, false, 'a second immediate click restores without a debounce dead zone');
  for (const id of ['card', 'text', 'button', 'link', 'input', 'composer', 'composer-seat', 'sidebar', 'pet', 'dialog', 'editable', 'code-block', 'image', 'resize', 'settings', 'shell', 'embedded']) {
    await check(`tap('${id}'); active()`, false, `${id} keeps the view`);
  }
  await check(`fire('pointerdown'); fire('pointermove', 'background', {clientX:130}); fire('pointermove'); fire('pointerup'); active()`, false, 'dragging out and back is not a click');
  await check(`fire('pointerdown'); fire('pointercancel'); fire('pointerup'); active()`, false, 'canceled pointer does not toggle');
  await check(`fire('pointerdown'); window.dispatchEvent(new Event('blur')); fire('pointerup'); active()`, false, 'focus loss cancels gesture');
  await check(`fire('pointerdown'); fire('pointerup', 'button'); active()`, false, 'release on a control is excluded');
  await check(`fire('pointerdown'); fire('pointerup', 'background', {pointerId:2}); active()`, false, 'unrelated pointer cannot complete a press');
  await check(`fire('pointercancel'); fire('pointerdown', 'background', {button:2}); fire('pointerup', 'background', {button:2}); active()`, false, 'right click is excluded');
  await check(`
    fire('pointerdown');
    var range = document.createRange(); range.selectNodeContents(document.getElementById('text'));
    getSelection().removeAllRanges(); getSelection().addRange(range);
    fire('pointerup'); active()
  `, false, 'a new selection prevents toggling');
  await check(`tap(); active()`, true, 'an unchanged old selection does not block clicking');
  await check(`key('Escape'); active()`, false, 'Escape restores');
  for (const id of ['embedded','dialog']) {
    await check(`key('i',{altKey:true},document.getElementById('${id}')) && !active()`, true, `${id} does not hand its shortcut to the main chat`);
  }
  await check(`key('i', {altKey:true}); active()`, true, 'Alt+I enters');
  await check(`key('i', {altKey:true, repeat:true}); active()`, true, 'held hotkey does not flicker');
  await check(`document.getElementById('card').dispatchEvent(new WheelEvent('wheel', {bubbles:true, deltaY:20})); active()`, true, 'downward wheel keeps view');
  await check(`document.getElementById('card').addEventListener('wheel', e => e.stopPropagation()); document.getElementById('card').dispatchEvent(new WheelEvent('wheel', {bubbles:true, deltaY:-20})); active()`, false, 'upward wheel restores even when bubbling is stopped');
  await check(`getComputedStyle(document.getElementById('composer')).transitionProperty.includes('transform')`, true, 'composer motion survives later CSS rules');
  await check(`getComputedStyle(document.getElementById('card')).transitionProperty`, 'opacity', 'messages fade');
  await evaluate(`key('i', {altKey:true})`);
  await waitFor(`['card','composer'].every(id => getComputedStyle(document.getElementById(id)).opacity === '0')`);
  await check(`['card','composer'].map(id => getComputedStyle(document.getElementById(id)).opacity)`, ['0','0'], 'content actually fades out');
  await check(`getComputedStyle(document.querySelector('header')).opacity`, '0', 'session header hides');
  await check(`disposers.reverse().splice(0).forEach(fn => fn()); active()`, false, 'unloading restores full view');
  await check(`tap(); active()`, false, 'unloading removes event listeners');
  await evaluate(`mount(); getSelection().removeAllRanges()`);
  await new Promise(resolve => setTimeout(resolve, 350));
  const textPoint = await evaluate(`(() => { const r = document.getElementById('text').getBoundingClientRect(); return { x: Math.round(r.left + 4), y: Math.round(r.top + r.height / 2) }; })()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...textPoint });
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...textPoint });
  await new Promise(resolve => setTimeout(resolve, 50));
  await check(`active()`, false, 'native click on message text does not hide the view');
  const cardPoint = await evaluate(`(() => { const r = document.getElementById('card').getBoundingClientRect(); return { x: Math.round(r.right - 20), y: Math.round(r.bottom - 10) }; })()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...cardPoint });
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...cardPoint });
  await new Promise(resolve => setTimeout(resolve, 50));
  await check(`active()`, false, 'native click on message card whitespace does not hide the view');
  // Chromium dispatches both pointer and compatibility mouse events here.
  const point = await evaluate(`(() => { const r = document.getElementById('background').getBoundingClientRect(); return { x: Math.round(r.right - 20), y: Math.round(r.bottom - 10) }; })()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
  await new Promise(resolve => setTimeout(resolve, 50));
  await check(`active()`, true, 'native mouse click toggles once despite compatibility events');
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...cardPoint });
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...cardPoint });
  await new Promise(resolve => setTimeout(resolve, 50));
  await check(`active()`, false, 'native second click restores through the hidden message card');
  await evaluate(`key('Escape')`);
  await new Promise(resolve => setTimeout(resolve, 350));
  const textBox = await evaluate(`(() => { const r = document.getElementById('text').getBoundingClientRect(); return { x: Math.ceil(r.left + 2), end: Math.floor(r.right - 2), y: Math.round(r.top + r.height / 2) }; })()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: textBox.x, y: textBox.y });
  win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: textBox.end, y: textBox.y });
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: textBox.end, y: textBox.y });
  await new Promise(resolve => setTimeout(resolve, 50));
  await check(`!active() && String(getSelection()).length > 0`, true, 'native drag selects message text without hiding it');
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await check(`['card','composer'].map(id => getComputedStyle(document.getElementById(id)).transitionDuration)`, ['0s','0s'], 'reduced motion disables transitions');
  win.webContents.debugger.detach();
  await evaluate(`disposers.reverse().splice(0).forEach(fn => fn()); window.PointerEvent = undefined; mount();`);
  await check(`['mousedown','mouseup'].forEach(type => document.getElementById('background').dispatchEvent(new MouseEvent(type, {bubbles:true, button:0, clientX:100, clientY:310}))); active()`, true, 'mouse-only fallback');
  await evaluate(`
    disposers.reverse().splice(0).forEach(fn => fn());
    window.mouse = (type, id) => document.getElementById(id).dispatchEvent(new MouseEvent(type, {bubbles:true,button:0,clientX:120,clientY:100}));
    window.tap = (id = 'background') => { mouse('mousedown',id); mouse('mouseup',id); };
    document.body.innerHTML = '<div id="frame" style="display:grid;grid-template-columns:180px 1fr 160px;height:600px"><aside id="left">Sidebar</aside><div id="center" style="display:flex;flex-direction:column;min-height:0"><div data-slot="conversation.header"><header data-window-drag><div data-conversation-tabs>Tabs</div></header></div><main id="background" data-conversation-content data-conversation-region="chat" style="display:flex;flex:1;min-height:0"><div id="scroll" data-conversation-scroll style="overflow:auto;flex:1"><div data-slot="conversation.session"><div data-chat-flow id="flow" style="height:900px"><article data-chat-flow-kind="assistant-step" id="card"><span id="text">History record</span><button id="button">Copy</button></article><div role="status" id="notice">Session notice</div></div></div><div data-composer-seat><div data-composer-card id="composer">Input</div></div></div></main></div><aside data-rightbar-col id="right">Files</aside><div data-shell-overlay style="position:absolute;pointer-events:none"></div></div>';
    const slotStyle = document.createElement('style'); slotStyle.textContent = '[data-slot] { display: contents !important; }'; document.head.append(slotStyle);
    window.chat = document.getElementById('background');
    Object.assign(chat.dataset, { conversationVariant: 'main', contentPhase: 'active', conversationSession: 'first' });
    window.historyFlow = document.getElementById('flow');
    window.views = historyFlow.parentElement;
    window.normal = () => !active() && !document.body.classList.contains('yukimi-reading') &&
      !document.querySelector('[data-yukimi-focus-hidden], [data-yukimi-focus-center], [data-yukimi-focus-frame]');
    window.shortcutsIgnored = () => key('i', {altKey:true}) && key('I', {altKey:true,shiftKey:true}) && normal();
    mount(); void 0;
  `);
  // DSH labels every Conversation view 'chat', even the home, trajectory and statistics views.
  await check(`historyFlow.remove(); chat.dataset.contentPhase='hero'; tap(); shortcutsIgnored()`, true, 'home leaves blank clicks and shortcuts to the host');
  await check(`views.append(historyFlow); chat.dataset.contentPhase='settling'; shortcutsIgnored()`, true, 'a loading conversation cannot enter either mode even with stale history');
  await check(`chat.dataset.contentPhase='active'; views.innerHTML='<div id="timeline" data-conversation-composer-overlay>Timeline</div>'; tap('timeline'); shortcutsIgnored()`, true, 'trajectory and stats do not disappear on click or hotkey');
  await check(`views.innerHTML='<div id="ledger" data-trajectory-scroll></div>'; tap('ledger'); shortcutsIgnored()`, true, '0.4 trajectory has no legacy composer overlay marker');
  await check(`views.replaceChildren(historyFlow); chat.dataset.conversationVariant='embedded'; tap(); shortcutsIgnored()`, true, 'embedded chat is never the main conversation');
  await check(`chat.dataset.conversationVariant='main'; chat.inert=true; shortcutsIgnored()`, true, 'an open drawer keeps the inactive center column untouched');
  await check(`chat.inert=false; key('I',{altKey:true,shiftKey:true},document.getElementById('composer'))`, false, 'chat shortcuts still work with composer focus');
  await evaluate(`chat.dataset.conversationSession='second'; void 0;`);
  await check(`normal()`, true, 'switching sessions in the same container exits reading');
  await check(`tap(); active()`, true, 'the current chat accepts a background click');
  await evaluate(`historyFlow.remove(); void 0;`);
  await check(`normal() && shortcutsIgnored()`, true, 'leaving the chat tab restores chrome and does not capture shortcuts');
  await evaluate(`views.append(historyFlow); key('i',{altKey:true}); chat.remove(); void 0;`);
  await check(`normal() && shortcutsIgnored()`, true, 'opening a global page restores the layout');
  await evaluate(`document.getElementById('center').append(chat); mouse('mousedown','card'); chat.dataset.conversationSession='third'; void 0;`);
  await new Promise(resolve => setTimeout(resolve,700));
  await check(`normal()`, true, 'a long press cannot follow the user to a different session');
  await check(`key('i', {altKey:true}); active()`, true, 'background mode enters');
  await check(`['left','right'].map(id=>getComputedStyle(document.getElementById(id)).display)`, ['none','none'], 'both sidebars collapse');
  await check(`getComputedStyle(document.getElementById('notice')).visibility`, 'hidden', 'session notices hide');
  await check(`key('Escape'); ['left','right'].map(id=>getComputedStyle(document.getElementById(id)).display)`, ['block','block'], 'original sidebars restore');
  await check(`document.getElementById('frame').style.gridTemplateColumns`, '180px 1fr 160px', 'saved sidebar widths never change');
  await check(`key('I',{altKey:true,shiftKey:true}); document.body.classList.contains('yukimi-reading') && !active()`, true, 'reading hotkey keeps history');
  await check(`getComputedStyle(document.getElementById('composer').parentElement).display`, 'none', 'reading removes input seat from layout');
  await waitFor(`getComputedStyle(document.getElementById('card')).opacity === '1'`);
  // A previous view may already have a mask. Wait for ResizeObserver and the new frame's measurement.
  await waitFor(`Math.abs(historyFlow.getBoundingClientRect().top + parseFloat(historyFlow.style.getPropertyValue('--yukimi-fade-bottom')) - document.getElementById('scroll').getBoundingClientRect().bottom) < 1`);
  await check(`(()=>{const center=document.getElementById('center').getBoundingClientRect(),scroll=document.getElementById('scroll').getBoundingClientRect();return Math.abs(center.top-scroll.top)<1 && Math.abs(center.bottom-scroll.bottom)<1;})()`, true, 'reading history reaches both content-window edges');
  await check(`(()=>{const flow=document.getElementById('flow'),r=flow.getBoundingClientRect(),s=document.getElementById('scroll').getBoundingClientRect();return Math.abs(r.top+parseFloat(flow.style.getPropertyValue('--yukimi-fade-bottom'))-s.bottom)<1;})()`, true, 'reading fade ends at window bottom instead of input');
  await check(`document.getElementById('scroll').dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-30})); document.body.classList.contains('yukimi-reading')`, true, 'reading scroll does not exit');
  // Mouse fallback is still selected after the earlier fallback test.
  const down = id => evaluate(`mouse('mousedown','${id}');void 0;`);
  await down('card');
  await waitFor(`!document.body.classList.contains('yukimi-reading')`);
  await check(`active()`, false, 'second long press restores normal view');
  await down('card');
  await waitFor(`document.body.classList.contains('yukimi-reading')`);
  await check(`getComputedStyle(document.getElementById('card')).pointerEvents`, 'auto', 'reading text remains interactive');
  await evaluate(`key('Escape')`);
  await down('button');
  await new Promise(resolve=>setTimeout(resolve,700));
  await check(`document.body.classList.contains('yukimi-reading')`, false, 'holding a button does not toggle reading');
  await down('card');
  await evaluate(`window.dispatchEvent(new MouseEvent('mousemove',{clientX:160,clientY:100}));void 0;`);
  await new Promise(resolve=>setTimeout(resolve,700));
  await check(`document.body.classList.contains('yukimi-reading')`, false, 'text selection drag cancels long press');
  await evaluate(`key('I',{altKey:true,shiftKey:true}); disposers.reverse().splice(0).forEach(fn=>fn());`);
  await check(`document.querySelectorAll('[data-yukimi-focus-hidden]').length`, 0, 'unloading restores shell markers');
  await check(`document.body.classList.contains('yukimi-reading')`, false, 'unloading exits reading');
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await evaluate(`window.transitions=[];document.startViewTransition=fn=>{const t=nativeStartViewTransition(fn);transitions.push(t);return t;}; mount(); key('I',{altKey:true,shiftKey:true});void 0;`);
  await evaluate(`transitions.at(-1).ready.then(()=>true)`);
  await check(`getComputedStyle(document.documentElement,'::view-transition-old(yukimi-header)').animationName`, 'yukimi-chrome-out', 'outgoing header uses original slide and fade');
  await check(`getComputedStyle(document.documentElement,'::view-transition-old(yukimi-composer)').getPropertyValue('--yukimi-motion').trim()`, 'translateY(70%)', 'composer slides downward');
  await check(`getComputedStyle(document.documentElement,'::view-transition-old(yukimi-left)').getPropertyValue('--yukimi-motion').trim()`, 'translateX(-70%)', 'left sidebar slides outward');
  await new Promise(resolve=>setTimeout(resolve,100));
  await check(`(()=>{const a=+getComputedStyle(document.documentElement,'::view-transition-old(yukimi-header)').opacity;return a>0&&a<1;})()`, true, 'intermediate rendered frame fades rather than instantly disappearing');
  await evaluate(`transitions.at(-1).finished.then(()=>true)`);
  await check(`document.body.hasAttribute('data-yukimi-transition')`, false, 'transition metadata cleans up');
  await evaluate(`key('Escape');void 0;`);
  await evaluate(`transitions.at(-1).ready.then(()=>true)`);
  await check(`getComputedStyle(document.documentElement,'::view-transition-new(yukimi-header)').animationName`, 'yukimi-chrome-in', 'exit animates chrome back into view');
  await evaluate(`transitions.at(-1).finished.then(()=>true)`);
  await evaluate(`window.unhandled=[]; window.addEventListener('unhandledrejection', event=>unhandled.push(event.reason.name));`);
  await evaluate(`key('i',{altKey:true});key('Escape');void 0;`);
  await evaluate(`transitions.at(-1).finished.then(()=>true)`);
  await check(`!active()&&!document.body.classList.contains('yukimi-reading')&&!document.body.hasAttribute('data-yukimi-transition')`, true, 'rapid toggle finishes in the latest requested mode');
  await evaluate(`key('I',{altKey:true,shiftKey:true}); chat.dataset.contentPhase='hero'; transitions.at(-1).finished.then(()=>true)`);
  await check(`normal() && !document.body.hasAttribute('data-yukimi-transition') && shortcutsIgnored()`, true, 'navigation during entry cancels the pending transition');
  await check(`unhandled`, [], 'interrupted transitions leave no unhandled rejections');
  await evaluate(`chat.dataset.contentPhase='active'; void 0;`);
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await check(`window.previousTransitions=transitions.length;key('i',{altKey:true});active()&&transitions.length===previousTransitions`, true, 'reduced motion skips snapshot animation');
  await evaluate(`disposers.reverse().splice(0).forEach(fn=>fn());void 0;`);
  win.webContents.debugger.detach();
  console.log(`PASS: ${count} Chromium immersive checks`);
  win.destroy();
  app.exit(0);
}).catch(error => { console.error(error); win?.destroy(); app.exit(1); });
app.on('quit', () => {
  try {
    if (path.dirname(profile) === path.resolve(tmpdir()) && path.basename(profile).startsWith('idol-immersive-test-')) rmSync(profile, { recursive: true, force: true });
  } catch {}
});
