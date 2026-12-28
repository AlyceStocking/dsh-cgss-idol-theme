// Run with Electron: electron tests/browser/header-layout.cjs
// Offline DOM/CSS fixture mirrors the installed DSH ConversationRoot (2026-11-16).
// The native tabs use negative margins plus a 32px gap to enlarge hit targets.
// CGSS_THEME_CLIENT can point at a pre-fix client to reproduce the 14px overlap.
const { app, BrowserWindow, session } = require('electron');
const { readFileSync, writeFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const profile = mkdtempSync(path.join(tmpdir(), 'idol-header-layout-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
let win;
const cleanup = () => {
  win?.destroy();
  // Remove only the temporary profile this test created; Windows can retain locks.
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
};
const hostCss = `
  * { box-sizing:border-box; }
  body { margin:0; font-family:Arial,sans-serif; color:var(--dsw-alias-label-primary); }
  [data-slot] { display:contents; }
  #unrelated { margin-top:40px; }
  .host-header { box-sizing:border-box; border-bottom:.5px solid var(--dsw-alias-border-l3); flex:none; grid-template-columns:auto minmax(0,1fr); min-height:76px; padding:10px 28px 0 20px; display:grid; }
  .host-leading { flex:none; grid-area:1/1; align-items:center; gap:8px; display:flex; }
  .host-title-row { min-height:30px; grid-column:2; align-items:center; gap:0; padding-inline-start:max(0px,calc(var(--dsh-frame-leading-clearance,0px) - 20px)); display:flex; container-type:inline-size; }
  .host-title-cluster { --title-cluster-fade:20px; min-width:0; margin:-4px calc(-1 * var(--title-cluster-fade)) -4px -4px; padding:4px var(--title-cluster-fade) 4px 4px; mask-image:linear-gradient(to left,transparent calc(.3 * var(--title-cluster-fade)),#000 var(--title-cluster-fade)); flex:1; align-items:center; gap:10px; display:flex; overflow:clip; }
  .host-crumbs { white-space:nowrap; align-items:center; gap:4px; min-width:0; display:flex; overflow:hidden; }
  .host-crumb { border-radius:var(--dsw-radius-md); max-width:220px; color:var(--dsw-alias-label-primary); text-overflow:ellipsis; white-space:nowrap; background:none; border:none; padding:4px 8px; font-size:14px; line-height:20px; display:inline-block; overflow:hidden; }
  .host-actions { flex:none; align-items:center; gap:10px; display:flex; }
  .host-utilities { flex:none; align-items:center; margin-left:auto; display:flex; }
  .host-corner { flex:none; align-items:center; margin-left:8px; margin-right:-16px; display:flex; }
  .host-tabs { z-index:1; box-sizing:border-box; flex-wrap:wrap; grid-column:1/-1; align-items:flex-start; gap:16px 20px; width:100%; min-width:0; margin-top:10px; padding-left:8px; display:flex; position:relative; }
  .host-view-tabs { flex-wrap:wrap; gap:32px; min-width:0; min-height:25px; display:flex; }
  .host-tab { --dsh-tab-hit-inline:10px; box-sizing:border-box; min-height:35px; margin:-10px calc(-1 * var(--dsh-tab-hit-inline)) 0; padding:10px var(--dsh-tab-hit-inline) 9px; color:var(--dsw-alias-label-tertiary); cursor:pointer; background:none; border:none; font-size:13px; font-weight:500; line-height:16px; position:relative; }
  .host-tab::after { content:''; position:absolute; right:var(--dsh-tab-hit-inline); bottom:-1px; left:var(--dsh-tab-hit-inline); height:2px; background:var(--dsw-alias-brand-primary); }
  .host-tab-label { text-overflow:ellipsis; white-space:nowrap; max-width:88px; display:block; overflow:hidden; }
  .host-more { width:22px; height:22px; margin-top:-3px; padding:0; }
`;
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls:['http://*/*','https://*/*'] }, (_, done) => done({ cancel:true }));
  win = new BrowserWindow({ show:false, width:1000, height:700, webPreferences:{ backgroundThrottling:false, offscreen:true } });
  await win.loadURL('about:blank');
  const run = code => win.webContents.executeJavaScript(code);
  await run("document.head.innerHTML = '<style>' + " + JSON.stringify(hostCss) + " + '</style>'; document.body.innerHTML = '<main id=fixture></main>'; window.disposers=[]; window.__ModuleLoader__={load:entry=>window.plugin=entry.factory(()=>({}))}; void 0;");
  await run(readFileSync(process.env.CGSS_THEME_CLIENT || path.join(__dirname, '../../lib/client.js'), 'utf8') + '\n;void 0;');
  await run(`plugin.apply({inject([key], mount) { if (key === 'std:timer') mount(this); },
    get:key=>key==='slots'?{inject(){}}:key==='theme'?{overrideTokens(_,tokens){window.setMode=mode=>{document.body.toggleAttribute('data-ds-dark-theme',mode==='dark'); for(const [key,value] of Object.entries(tokens)) document.body.style.setProperty(key,value[mode]);};}}:undefined,effect:fn=>{const dispose=fn();if(typeof dispose==='function')disposers.push(dispose);}}); void 0;`);
  let checks = 0;
  const failures = [], measurements = [];
  for (const width of [360,389,500,900]) {
    win.setContentSize(width,700);
    for (const mode of ['light','dark']) for (const platform of ['html','body','web']) for (const long of [false,true]) {
      const label = [width,mode,platform,long?'long/wrapped':'short'].join(' ');
      const labels = long ? ['对话会话内容详情','轨迹执行过程详情','第三个扩展视图'] : ['对话','轨迹'];
      const html = '<div data-slot="conversation.header"><header class="host-header" data-window-drag><div class="host-leading" data-conversation-header-leading></div><div data-slot="conversation.session.header"><div class="host-title-row" id="title-row"><div class="host-title-cluster"><nav class="host-crumbs"><span class="host-crumb">会话标题：较长内容检验布局</span></nav><div class="host-actions"><button id="ptc">PTC 模式</button></div></div><div class="host-utilities"><button aria-label="Session menu">⋯</button></div><div class="host-corner" data-conversation-header-corner><button aria-label="Panel layout">▣</button></div></div><div class="host-tabs" id="tabs-row"><div class="host-view-tabs" role="tablist" data-conversation-tabs>' + labels.map((text,i)=>'<button class="host-tab" role="tab" aria-selected="'+(i===0)+'"><span class="host-tab-label">'+text+'</span></button>').join('') + '</div><button class="host-more" id="more" aria-label="More views">⋯</button></div></div></header></div><article data-chat-flow-kind="assistant-step" id="reading">阅读区域保留独立背景及边框</article><div role="tablist" id="unrelated"><button class="host-tab" role="tab">Unrelated tab</button></div>';
      await run('setMode('+JSON.stringify(mode)+'); document.documentElement.toggleAttribute("data-windows-titlebar",'+(platform==='html')+'); document.body.toggleAttribute("data-windows-titlebar",'+(platform==='body')+'); document.getElementById("fixture").innerHTML='+JSON.stringify(html)+'; void 0;');
      // Flush layout and the compositor hit-test map before sending real pointer input.
      await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const data = await run(`(() => {
        const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
        const tabs=[...document.querySelectorAll('[data-conversation-tabs] [role=tab]')], boxes=tabs.map(rect);
        const pairs=boxes.flatMap((a,i)=>boxes.slice(i+1).map(b=>({x:Math.min(a.right,b.right)-Math.max(a.left,b.left),y:Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)})));
        const reading=getComputedStyle(document.getElementById('reading'));
        return {boxes,overlap:pairs.filter(p=>p.x>0.5&&p.y>0.5),margin:getComputedStyle(tabs[0]).margin,
          horizontalGaps:boxes.slice(1).map((b,i)=>Math.abs(b.top-boxes[i].top)<1?b.left-boxes[i].right:null).filter(x=>x!==null),
          title:rect(document.getElementById('title-row')),header:rect(document.querySelector('header')),
          hits:tabs.map(el=>{const r=rect(el);return [.15,.5,.85].every(x=>el.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height/2)));}),
          unrelatedMargin:getComputedStyle(document.querySelector('#unrelated button')).margin,
          reading:{background:reading.backgroundColor,padding:reading.padding,border:reading.borderTopWidth}};
      })()`);
      measurements.push({label,gaps:data.horizontalGaps,overlap:data.overlap,hits:data.hits});
      if (process.env.CGSS_LAYOUT_ARTIFACT_PREFIX && [500,900].includes(width) && platform==='html' && !long) {
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const image = await win.webContents.capturePage({x:0,y:0,width,height:180});
        writeFileSync(process.env.CGSS_LAYOUT_ARTIFACT_PREFIX+'-'+width+'-'+mode+'.png',image.toPNG());
      }
      const check=(fn)=>{try{fn();checks++;}catch(e){failures.push(label+': '+e.message);}};
      check(()=>assert.deepEqual(data.overlap,[], 'tab border boxes must not overlap'));
      check(()=>assert.ok(data.hits.every(Boolean),'each tab hit target must stay unobstructed across its width'));
      check(()=>assert.ok(data.boxes.every(b=>b.top>=data.title.bottom&&b.bottom<=data.header.bottom+.5),'tabs remain below title/PTC row and inside header'));
      check(()=>assert.equal(data.margin,platform==='web'?'-10px -10px 0px':'0px','only themed pill tabs reset native negative hit margins'));
      check(()=>assert.ok(data.horizontalGaps.every(gap=>Math.abs(gap-(platform==='web'?12:6))<.5),'positive tab spacing matches theme/native geometry'));
      check(()=>assert.equal(data.unrelatedMargin,'-10px -10px 0px','unrelated tabs retain host geometry'));
      check(()=>assert.notEqual(data.reading.background,'rgba(0, 0, 0, 0)','reading surface preserved'));
      check(()=>assert.equal(data.reading.border,'1px','reading border preserved'));
      check(()=>assert.equal(data.reading.padding,width<=600?'14px 16px':'18px 22px','reading responsive spacing preserved'));
      await run("document.querySelector('[data-conversation-tabs] button').focus(); void 0;");
      const focus = await run("document.activeElement===document.querySelector('[data-conversation-tabs] button')");
      check(()=>assert.equal(focus,true,'tab remains keyboard-focusable'));
      await run("window.clicked=[]; document.querySelectorAll('[data-conversation-tabs] button').forEach((el,i)=>el.addEventListener('click',()=>clicked.push(i))); void 0;");
      for (const box of data.boxes) {
        const point={x:Math.round(box.left+box.width*.85),y:Math.round(box.top+box.height/2),button:'left',clickCount:1};
        win.webContents.sendInputEvent({type:'mouseDown',...point});
        win.webContents.sendInputEvent({type:'mouseUp',...point});
      }
      const clicked = await run('new Promise(resolve=>requestAnimationFrame(()=>resolve(clicked)))');
      check(()=>assert.deepEqual(clicked,data.boxes.map((_,i)=>i),'actual pointer clicks activate the intended tab'));
      check(()=>assert.ok(data.boxes[0].height>=28,'themed tabs retain a usable minimum height'));
    }
  }
  if (process.env.CGSS_LAYOUT_ARTIFACT_PREFIX) writeFileSync(process.env.CGSS_LAYOUT_ARTIFACT_PREFIX+'.json',JSON.stringify({checks,measurements,failures},null,2));
  console.log(JSON.stringify({checks,cases:measurements.length,sample:measurements.slice(0,6),failures},null,2));
  assert.deepEqual(failures,[]);
  await run('disposers.reverse().forEach(fn=>fn()); void 0;');
  cleanup(); app.exit(0);
}).catch(error=>{console.error(error);cleanup();app.exit(1);});
