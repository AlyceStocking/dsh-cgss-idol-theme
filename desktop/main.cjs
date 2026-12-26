'use strict';

const { app, BrowserWindow, Menu, ipcMain, screen, nativeImage, net, session, shell, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createConnection } = require('node:net');
const SETTINGS_URL = 'yukimi://pet/desktop/settings.html';
const PAGE_URL = 'yukimi://pet/desktop/index.html';
const localResources = new Map([
  [SETTINGS_URL, { file: path.join(__dirname, 'index.html'), contentType: 'text/html; charset=utf-8' }],
  [PAGE_URL, { file: path.join(__dirname, 'index.html'), contentType: 'text/html; charset=utf-8' }],
  ['yukimi://pet/desktop/style.css', { file: path.join(__dirname, 'style.css'), contentType: 'text/css; charset=utf-8' }],
  ['yukimi://pet/desktop/renderer.js', { file: path.join(__dirname, 'renderer.js'), contentType: 'text/javascript; charset=utf-8' }],
  ['yukimi://pet/desktop/sprite-cache.js', { file: path.join(__dirname, 'sprite-cache.js'), contentType: 'text/javascript; charset=utf-8' }],
  ['yukimi://pet/desktop/idol-picker.js', { file: path.join(__dirname, 'idol-picker.js'), contentType: 'text/javascript; charset=utf-8' }],
  ['yukimi://pet/lib/characters.js', { file: path.resolve(__dirname, '../lib/characters.js'), contentType: 'text/javascript; charset=utf-8' }],
  ['yukimi://pet/lib/assets.js', { file: path.resolve(__dirname, '../lib/assets.js'), contentType: 'text/javascript; charset=utf-8' }],
]);
protocol.registerSchemesAsPrivileged([{ scheme: 'yukimi', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

// The owning plugin supplies a private Windows pipe; no TCP listener is exposed.
let settingsWindow, settingsPosition = null, settingsReady = false, settingsDrag = null, options;
let looks, hasSavedAppearance = false;
let window, logic, assets, preferences, queue, layout, noticeLayer, state = { notices: [], runningCount: 0 };
let initialized = false, protocolReady = false, quitting = false, flipSequence = 0, rectangles = [], alphaMask = null;
let drag = null, ignores = true, lastSnapshot = '', pendingLines = [], saveTimer, mouseTimer, stateTimer, parentTimer;
const acknowledged = new Set();
const parentPid = process.ppid;
const pipeIndex = process.argv.indexOf('--bridge-pipe');
const pipeArgument = process.argv.find(argument => argument.startsWith('--bridge-pipe='));
const bridgePath = pipeIndex >= 0 ? process.argv[pipeIndex + 1] : pipeArgument ? pipeArgument.slice('--bridge-pipe='.length) : null;
const bridgeToken = process.env.YUKIMI_BRIDGE_TOKEN;
delete process.env.YUKIMI_BRIDGE_TOKEN;
if ((pipeIndex >= 0 || pipeArgument) && (typeof bridgePath !== 'string' || !/^\\\\\.\\pipe\\dsh-yukimi-[A-Za-z0-9_-]{8,160}$/u.test(bridgePath) || typeof bridgeToken !== 'string' || !/^[0-9a-f-]{36}$/iu.test(bridgeToken))) {
  process.stderr.write('Yukimi startup: invalid private bridge pipe\n');
  process.exit(1);
}
let bridge, bridgeConnected = false;
const pendingOutput = [];
const argIndex = process.argv.indexOf('--yukimi-data-dir');
const dataRoot = argIndex >= 0 && process.argv[argIndex + 1] ? path.resolve(process.argv[argIndex + 1]) : path.join(app.getPath('userData'), 'dsh-yukimi-desktop');
const preferencesPath = path.join(dataRoot, 'preferences.json');
let inputBuffer = '';

function output(message) {
  if (quitting) return;
  const line = JSON.stringify(message) + '\n';
  if (bridgePath) {
    if (bridgeConnected && !bridge.destroyed) bridge.write(line);
    else if (pendingOutput.length < 100) pendingOutput.push(line);
  } else if (!process.stdout.destroyed) process.stdout.write(line);
}
function quit(reason) {
  if (quitting) return;
  if (typeof reason === 'string') process.stderr.write(`Yukimi stopping: ${reason}\n`);
  quitting = true;
  clearTimeout(saveTimer);
  clearInterval(mouseTimer); clearInterval(stateTimer); clearInterval(parentTimer);
  bridge?.destroy();
  saveNow();
  app.quit();
}
function saveNow() {
  if (!preferences || !window || window.isDestroyed()) return;
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    const temporary = preferencesPath + '.tmp';
    const current = hasSavedAppearance ? assets.savedAppearance(preferences) : undefined;
    fs.writeFileSync(temporary, JSON.stringify({ version: 4, options, preferences: current, looks, bounds: window.getBounds(), petPosition: layout.position, settingsPosition, shownIds: [...acknowledged].slice(-5000) }), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, preferencesPath);
  } catch (error) { process.stderr.write(`Yukimi preferences: ${error.message}\n`); }
}
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); }
function readSaved() {
  try {
    const value = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* First launch or damaged settings: keep safe defaults. */ }
  return {};
}
function trusted(event) {
  return window && !window.isDestroyed() && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === PAGE_URL;
}
function trustedSettings(event) {
  return settingsWindow && !settingsWindow.isDestroyed() && event.sender === settingsWindow.webContents && event.senderFrame === settingsWindow.webContents.mainFrame && event.senderFrame.url === SETTINGS_URL;
}
function settingsPacket() {
  return { preferences, looks, notices: { persistent: [], transient: null, queuedCount: 0 }, runningCount: 0, flipSequence: 0, newlyShown: [] };
}
function showSettings(open) {
  if (open === false || (open === undefined && settingsWindow?.isVisible())) { settingsDrag = null; settingsWindow?.hide(); return; }
  const bounds = logic.settingsBounds(layout.position, screen.getAllDisplays(), settingsPosition, options.size);
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.setBounds(bounds);
    if (settingsReady) { settingsWindow.webContents.send('yukimi:state', settingsPacket()); settingsWindow.show(); }
    return;
  }
  settingsReady = false;
  // Only the opaque settings window is resizable; the transparent pet and
  // its hit mask keep their own geometry. Windows supplies native resize edges.
  settingsWindow = new BrowserWindow({ ...bounds, title: '偶像事务所', frame: false, resizable: true,
    minWidth: Math.min(bounds.width, logic.SETTINGS_MIN.width), minHeight: Math.min(bounds.height, logic.SETTINGS_MIN.height),
    maximizable: false, minimizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), additionalArguments: ['--idol-settings'], contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, devTools: false } });
  settingsWindow.setAlwaysOnTop(true, 'floating');
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.webContents.on('will-navigate', (event, url) => { if ((event.url ?? url) !== SETTINGS_URL) event.preventDefault(); });
  settingsWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  settingsWindow.on('will-move', (_event, bounds) => { settingsPosition = bounds; scheduleSave(); });
  settingsWindow.on('resized', () => { settingsPosition = settingsWindow.getBounds(); scheduleSave(); });
  settingsWindow.on('close', event => { if (!quitting) { event.preventDefault(); settingsWindow.hide(); } });
  settingsWindow.on('closed', () => { settingsWindow = null; settingsReady = false; });
  settingsWindow.loadURL(SETTINGS_URL).catch(error => process.stderr.write(`Settings load failed: ${error.message}\n`));
}
function moveSettingsWithCursor() {
  if (!settingsDrag || !settingsWindow || settingsWindow.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const bounds = logic.clampWindowBounds({ ...settingsDrag.bounds, x: settingsDrag.bounds.x + cursor.x - settingsDrag.cursor.x, y: settingsDrag.bounds.y + cursor.y - settingsDrag.cursor.y }, [screen.getDisplayNearestPoint(cursor)]);
  settingsWindow.setBounds(bounds);
  settingsPosition = bounds; scheduleSave();
}
function applyAppearance(patch, explicit = true) {
  const next = assets.recallAppearance(patch, preferences, looks);
  // A periodic Host state carries defaults even if nobody has selected
  // anything yet. Saving window bounds must not turn those into a selection.
  if ((!explicit || hasSavedAppearance) && Object.keys(next).every(key => next[key] === preferences[key])) return;
  hasSavedAppearance = true;
  preferences = next;
  looks[preferences.characterId] = assets.savedLook(preferences);
  scheduleSave(); refreshMask();
}
function receive(message) {
  const validated = logic.validateHostMessage(message);
  if (!validated) return;
  if (validated.type === 'pet-request') {
    if (initialized && !quitting && window && !window.isDestroyed() && window.webContents.getURL() === PAGE_URL) {
      window.webContents.send('yukimi:pet-request', validated.action);
    }
    return;
  }
  if (validated.type === 'preferences') {
    applyAppearance(validated.preferences);
    if (initialized) publish(true);
  } else {
    if (message.preferences) applyAppearance(message.preferences, message.hasAppearance === true);
    state = validated;
    if (initialized) publish(true, queue.update(state.notices));
  }
}
function consumeChunk(chunk) {
  inputBuffer += chunk;
  if (Buffer.byteLength(inputBuffer, 'utf8') > 1024 * 1024) { inputBuffer = ''; return; }
  let newline;
  while ((newline = inputBuffer.indexOf('\n')) >= 0) {
    const line = inputBuffer.slice(0, newline); inputBuffer = inputBuffer.slice(newline + 1);
    if (!line.trim()) continue;
    try {
      const message = JSON.parse(line);
      if (protocolReady) receive(message);
      else if (pendingLines.length < 20) pendingLines.push(message);
    } catch { /* Invalid input must never reach Electron APIs. */ }
  }
}
if (bridgePath) {
  bridge = createConnection(bridgePath);
  bridge.setEncoding('utf8');
  bridge.on('connect', () => {
    bridge.write(JSON.stringify({ type: 'bridge-hello', token: bridgeToken }) + '\n');
    bridgeConnected = true;
    for (const line of pendingOutput) bridge.write(line);
    pendingOutput.length = 0;
  });
  bridge.on('data', consumeChunk);
  bridge.on('end', () => quit('bridge closed'));
  bridge.on('close', () => quit('bridge closed'));
  bridge.on('error', error => quit(`bridge error: ${error.message}`));
} else {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', consumeChunk);
  process.stdin.on('end', () => quit('stdin closed'));
  process.stdin.on('error', error => quit(`stdin error: ${error.message}`));
  process.stdout.on('error', error => quit(`stdout error: ${error.message}`));
}
process.on('SIGTERM', quit);
process.on('SIGINT', quit);
app.on('before-quit', () => { saveNow(); quitting = true; });
app.on('window-all-closed', quit);

function publish(force = false, snapshot = queue.advance()) {
  noticeLayer(snapshot);
  flipSequence += snapshot.newlyShown.length;
  const packet = { preferences, layout: layout.pet, talkMinutes: options.talkMinutes, notices: logic.displayedNotices(snapshot, options.privacy), runningCount: state.runningCount, flipSequence, newlyShown: snapshot.newlyShown };
  const signature = JSON.stringify({ ...packet, newlyShown: [] });
  if (force || signature !== lastSnapshot || snapshot.newlyShown.length) {
    lastSnapshot = signature;
    if (settingsReady && settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('yukimi:state', settingsPacket());
    if (window && !window.isDestroyed()) window.webContents.send('yukimi:state', packet);
  }
  return packet;
}

function updateMousePassthrough() {
  if (!window || window.isDestroyed() || drag) return;
  const cursor = screen.getCursorScreenPoint(), bounds = window.getBounds();
  const next = !logic.pointHitsRegions({ x: cursor.x - bounds.x, y: cursor.y - bounds.y }, rectangles, alphaMask);
  if (next !== ignores) { ignores = next; window.setIgnoreMouseEvents(next, { forward: true }); }
}

function showPetMenu() {
  if (!initialized || drag || quitting) return;
  const idol = assets.getCharacter(preferences.characterId);
  const [heading, ...details] = logic.profileLines(idol.name);
  const busy = Boolean(queue.persistent.length || queue.active);
  function change(patch) {
    options = logic.desktopOptions({ ...options, ...patch });
    if (patch.size) {
      const delta = layout.pet.width - options.size;
      const { x, y } = layout.position;
      const display = screen.getDisplayNearestPoint({ x, y });
      movePet({ x: x + delta / 2, y: y + delta }, [display]);
    }
    scheduleSave(); publish();
  }
  const radios = (values, key, label) => values.map(value => ({
    type: 'radio', label: label(value), checked: options[key] === value, click: () => change({ [key]: value }),
  }));
  Menu.buildFromTemplate([
    { label: heading, submenu: details.map(label => ({ label: label.replaceAll('&', '&&'), enabled: false })) },
    { label: busy ? '小屋互动（提醒显示中）' : '小屋互动', enabled: !busy,
      submenu: Object.entries(logic.rooms).map(([key, label]) => ({ label, click: () => window.webContents.send('yukimi:room', key) })) },
    { label: '偶像事务所…', click: () => showSettings(true) },
    { type: 'separator' },
    { label: '桌宠大小', submenu: radios(logic.sizes, 'size', n => n === logic.PET_SIZE ? `${n} · 默认` : String(n)) },
    { label: '自动台词', submenu: radios(logic.intervals, 'talkMinutes', n => n ? `每 ${n} 分钟` : '关闭') },
    { label: '隐藏会话标题和提醒台词', type: 'checkbox', checked: options.privacy, click: item => change({ privacy: item.checked }) },
  ]).popup({ window });
}

function movePet(position, displays = screen.getAllDisplays()) {
  const next = logic.layoutDesktop(position, displays, options.size);
  const previous = layout;
  layout = next;
  if (JSON.stringify(window.getBounds()) !== JSON.stringify(next.bounds)) window.setBounds(next.bounds);
  if (initialized && JSON.stringify(previous.pet) !== JSON.stringify(next.pet)) {
    // Old hit regions belong to the old local pet offset until the renderer replies.
    rectangles = [];
    window.webContents.send('yukimi:layout', next.pet);
  }
  scheduleSave();
}

function moveWithCursor() {
  const cursor = screen.getCursorScreenPoint();
  movePet({ x: drag.position.x + cursor.x - drag.cursor.x, y: drag.position.y + cursor.y - drag.cursor.y }, [screen.getDisplayNearestPoint(cursor)]);
}

let maskGeneration = 0;
const maskCache = new Map();
const maskRequests = new Map();
async function refreshMask() {
  if (!assets || !preferences) return;
  const generation = ++maskGeneration;
  const url = assets.spriteUrl(preferences);
  if (maskCache.has(url)) { alphaMask = maskCache.get(url); return; }
  alphaMask = null;
  if (maskRequests.has(url)) {
    const result = await maskRequests.get(url);
    if (generation === maskGeneration) alphaMask = result;
    return;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  const request = (async () => { try {
    const response = await net.fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 5 * 1024 * 1024) return null;
    // Preserve source aspect ratio; the renderer uses object-fit: contain in a square.
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return null;
    const bitmap = image.toBitmap();
    const size = image.getSize();
    const alpha = new Uint8Array(170 * 170);
    const scale = Math.min(170 / size.width, 170 / size.height);
    const width = Math.max(1, Math.round(size.width * scale)), height = Math.max(1, Math.round(size.height * scale));
    const left = Math.floor((170 - width) / 2), top = Math.floor((170 - height) / 2);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const sourceX = Math.min(size.width - 1, Math.floor(x / width * size.width));
      const sourceY = Math.min(size.height - 1, Math.floor(y / height * size.height));
      alpha[(top + y) * 170 + left + x] = bitmap[(sourceY * size.width + sourceX) * 4 + 3];
    }
    const result = { width: 170, height: 170, alpha };
    maskCache.set(url, result);
    while (maskCache.size > 32) maskCache.delete(maskCache.keys().next().value);
    return result;
  } catch { return null; /* Fall back to image bounds if the remote PNG is unavailable. */ }
  finally { clearTimeout(timeout); maskRequests.delete(url); } })();
  maskRequests.set(url, request);
  const result = await request;
  if (generation === maskGeneration) alphaMask = result;
}

app.whenReady().then(async () => {
  logic = await import('./logic.js'); assets = await import('../lib/characters.js');
  const saved = readSaved();
  options = logic.desktopOptions(saved.options);
  if (Number.isFinite(saved.settingsPosition?.x) && Number.isFinite(saved.settingsPosition?.y)) settingsPosition = saved.settingsPosition;
  const record = saved.preferences;
  hasSavedAppearance = !!record && typeof record === 'object' && !Array.isArray(record) && (
    Object.hasOwn(record, 'characterId')
      ? typeof record.characterId === 'string' && Object.hasOwn(assets.CHARACTERS, record.characterId)
      : (Number.isInteger(record.cardIndex) && !!assets.CHARACTERS.yukimi.PETITS[record.cardIndex])
        || (Number.isInteger(record.petitIndex) && record.petitIndex >= 0 && record.petitIndex < 4)
        || assets.CHARACTERS.yukimi.outfitIds.includes(record.outfitId)
  );
  preferences = assets.restoreAppearance(hasSavedAppearance ? record : undefined);
  looks = assets.loadLooks(saved.looks);
  if (hasSavedAppearance) looks[preferences.characterId] = assets.savedLook(preferences);
  for (const id of Array.isArray(saved.shownIds) ? saved.shownIds : []) if (typeof id === 'string' && id.length <= 240) acknowledged.add(id);
  queue = new logic.NoticeQueue({ shownIds: [...acknowledged] });
  const displays = screen.getAllDisplays();
  const previousBounds = logic.clampWindowBounds({ ...(saved.bounds ?? {}), ...logic.WINDOW_SIZE }, displays);
  layout = logic.layoutDesktop(saved.petPosition ?? logic.petPositionFromWindowBounds(previousBounds), displays, options.size);
  const bounds = layout.bounds;
  const allowedImages = assets.allowedImageUrls();
  protocol.handle('yukimi', async request => {
    const resource = localResources.get(request.url);
    if (request.method !== 'GET' || !resource) return new Response('Not found', { status: 404 });
    try {
      return new Response(await fs.promises.readFile(resource.file), { headers: { 'Content-Type': resource.contentType, 'X-Content-Type-Options': 'nosniff' } });
    } catch (error) {
      process.stderr.write(`Yukimi local resource failed: ${resource.file} (${error.message})\n`);
      return new Response('Unavailable', { status: 500 });
    }
  });
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false;
    try {
      const url = new URL(details.url);
      allowed = url.protocol === 'yukimi:' ? localResources.has(details.url) : allowedImages.has(details.url);
    } catch (error) { process.stderr.write(`Yukimi blocked malformed resource: ${details.url} (${error.message})\n`); }
    callback({ cancel: !allowed });
  });
  window = new BrowserWindow({ ...bounds, title: '偶像 · 桌宠', transparent: true, frame: false, resizable: false, maximizable: false, minimizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, hasShadow: false, backgroundColor: '#00000000', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, devTools: false } });
  window.setAlwaysOnTop(true, 'floating');
  window.webContents.on('context-menu', showPetMenu);
  noticeLayer = logic.createNoticeLayer(window);
  window.setIgnoreMouseEvents(true, { forward: true });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, navigationURL) => {
    if ((event.url ?? navigationURL) !== PAGE_URL) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame) { process.stderr.write(`Yukimi renderer load failed (${code}): ${description}\n`); quit(); }
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    process.stderr.write(`Yukimi renderer exited: ${details.reason} (${details.exitCode})\n`);
    quit();
  });
  window.on('moved', scheduleSave);
  window.on('close', saveNow);
  const clamp = () => { if (!window.isDestroyed()) { drag = null; movePet(layout.position); } if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.setBounds(logic.settingsBounds(layout.position, screen.getAllDisplays(), settingsPosition, options.size)); };
  screen.on('display-added', clamp); screen.on('display-removed', clamp); screen.on('display-metrics-changed', clamp);

  ipcMain.on('yukimi:panel-drag', (event, action, origin) => {
    if (!trustedSettings(event) || !['start', 'end'].includes(action)) return;
    if (action === 'start') {
      if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return;
      settingsDrag = { cursor: origin, bounds: settingsWindow.getBounds() };
    } else { moveSettingsWithCursor(); settingsDrag = null; }
  });
  ipcMain.on('yukimi:panel', (event, open) => {
    if ((!trusted(event) && !trustedSettings(event)) || ![true, false, undefined].includes(open)) return;
    showSettings(open);
  });
  ipcMain.handle('yukimi:ready', event => {
    if (trustedSettings(event)) { settingsReady = true; settingsWindow.show(); return settingsPacket(); }
    if (!trusted(event)) return null;
    initialized = true;
    const packet = publish(true, queue.update(state.notices));
    window.showInactive();
    output({ type: 'preferences', preferences, initial: true, hasSavedAppearance });
    output({ type: 'ready' });
    return packet;
  });
  ipcMain.on('yukimi:regions', (event, value) => {
    if (!trusted(event)) return;
    const { width, height } = window.getContentBounds();
    const checked = logic.validateRectangles(value, width, height);
    if (checked) { rectangles = checked; updateMousePassthrough(); }
  });
  ipcMain.on('yukimi:open-session', (event, sessionId) => {
    if (!trusted(event) || typeof sessionId !== 'string') return;
    const visible = [...queue.persistent, ...(queue.active ? [queue.active] : [])];
    if (visible.some(notice => notice.sessionId === sessionId)) {
      output({ type: 'open-session', sessionId });
      shell.openExternal('dsh://open').catch(error => process.stderr.write(`Yukimi open Harness: ${error.message}\n`));
    }
  });
  ipcMain.on('yukimi:shown', (event, ids) => {
    if (!trusted(event) || !Array.isArray(ids) || ids.length > 5000) return;
    for (const id of ids) if (typeof id === 'string' && queue.seen.has(id) && !acknowledged.has(id)) {
      acknowledged.add(id); output({ type: 'notice-shown', id });
    }
    scheduleSave();
  });
  for (const source of ['idle', 'click']) {
    ipcMain.on(`yukimi:${source}-dialogue`, (event, value) => {
      if (!trusted(event) || !initialized || (source === 'idle' && !options.talkMinutes)) return;
      const line = logic.petDialogue(value, preferences, source);
      if (line) output({ type: `${source}-dialogue`, ...line });
    });
  }
  ipcMain.on('yukimi:preferences', (event, value) => {
    if ((!trusted(event) && !trustedSettings(event)) || !value || typeof value !== 'object' || Array.isArray(value)) return;
    applyAppearance(value);
    output({ type: 'preferences', preferences }); publish(true);
  });
  ipcMain.on('yukimi:drag', (event, action, origin) => {
    if (!trusted(event) || !['start', 'end'].includes(action)) return;
    if (action === 'start') {
      const cursor = origin && Number.isFinite(origin.x) && Number.isFinite(origin.y) ? origin : screen.getCursorScreenPoint();
      drag = { cursor, position: layout.position };
      ignores = false;
      window.setIgnoreMouseEvents(false);
      moveWithCursor();
    } else {
      // Commit the last cursor sample even when a quick drag ends between ticks.
      if (drag) moveWithCursor();
      drag = null; movePet(layout.position); updateMousePassthrough();
    }
  });
  mouseTimer = setInterval(() => {
    moveSettingsWithCursor();
    if (!window || window.isDestroyed()) return;
    if (drag) {
      moveWithCursor();
      return;
    }
    updateMousePassthrough();
  }, 32);
  stateTimer = setInterval(() => { if (initialized) publish(); }, 150);
  parentTimer = setInterval(() => { try { process.kill(parentPid, 0); } catch { quit(); } }, 1000);
  protocolReady = true;
  for (const line of pendingLines) receive(line);
  pendingLines = [];
  await window.loadURL(PAGE_URL);
  refreshMask();
}).catch(error => { process.stderr.write(`Yukimi startup: ${error.stack || error}\n`); quit(); });
