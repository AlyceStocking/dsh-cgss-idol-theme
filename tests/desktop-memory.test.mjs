import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import * as logic from '../desktop/logic.js';
import * as assets from '../lib/characters.js';

// Route the two dynamic imports through the same allowlist as require. Run the
// actual main process in a fresh context on every boot, without loading Electron.
const main = new vm.Script(readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8')
  .replace(/\bimport\(/g, 'require('), { filename: 'desktop/main.cjs' });
const noop = () => {};
const yukimi = assets.DEFAULT_APPEARANCE;
const momoka = { ...yukimi, characterId: 'momoka', cardIndex: 3, petitIndex: 2, bg: assets.getCharacter('momoka').CARDS[4].url, showSign: false };
const arisu = { ...yukimi, characterId: 'arisu', cardIndex: 1, petitIndex: 3, bg: assets.getCharacter('arisu').CARDS[1].url };

async function boot(saved) {
  const file = '/memory/dsh-yukimi-desktop/preferences.json', files = new Map();
  if (saved !== undefined) files.set(file, typeof saved === 'string' ? saved : JSON.stringify(saved));
  const fs = {
    mkdirSync: noop,
    readFileSync: name => files.get(name),
    writeFileSync: (name, data) => files.set(name, data),
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
  };
  const app = Object.assign(new EventEmitter(), { getPath: () => '/memory', whenReady: async () => {}, quit: noop });
  const ipcMain = new EventEmitter(), stdin = new EventEmitter(), messages = [], windows = [];
  const handlers = new Map();
  ipcMain.handle = (channel, fn) => handlers.set(channel, fn);
  stdin.setEncoding = noop;
  const area = { x: 0, y: 0, width: 1600, height: 900 };
  const electron = {
    app, ipcMain, net: { fetch: async () => ({ ok: false }) },
    screen: { on: noop, getAllDisplays: () => [{ bounds: area, workArea: area }] },
    protocol: { registerSchemesAsPrivileged: noop, handle: noop },
    session: { defaultSession: { webRequest: { onBeforeRequest: noop } } },
    BrowserWindow: class extends EventEmitter {
      webContents = { mainFrame: {}, on: noop, send: noop, setWindowOpenHandler: noop };
      constructor(options) {
        super(); this.options = options;
        const { x, y, width, height } = options;
        this.bounds = { x, y, width, height }; windows.push(this);
      }
      async loadURL(url) { this.webContents.mainFrame.url = url; }
      getBounds() { return this.bounds; }
      isDestroyed() { return false; }
      setAlwaysOnTop() {}
      setIgnoreMouseEvents() {}
      showInactive() {}
      show() {}
    },
  };
  const modules = { electron, 'node:fs': fs, 'node:path': path, 'node:net': {}, './logic.js': logic, '../lib/characters.js': assets };
  await main.runInNewContext({
    __dirname: '/memory/desktop', require: id => modules[id], AbortController, Buffer,
    setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop,
    process: { argv: [], env: {}, on: noop, stdin, stderr: { write: assert.fail },
      stdout: { on: noop, write: line => messages.push(JSON.parse(line)) } },
  });
  const event = ({ webContents: sender }) => ({ sender, senderFrame: sender.mainFrame });
  const ready = handlers.get('yukimi:ready');
  const pet = event(windows[0]);
  await ready(pet);
  assert.deepEqual(messages.map(m => m.type), ['preferences', 'ready']);
  assert.equal(messages[0].initial, true);
  return {
    first: messages[0],
    windows,
    host: message => stdin.emit('data', JSON.stringify(message) + '\n'),
    edit(patch) {
      ipcMain.emit('yukimi:preferences', event(windows.at(-1)), patch);
      assert.equal(messages.at(-1).type, 'preferences');
      return messages.at(-1).preferences;
    },
    settings() { ipcMain.emit('yukimi:panel', pet, true); return ready(event(windows[1])); },
    quit() { app.emit('before-quit'); return JSON.parse(files.get(file)); },
  };
}

test('a routine Host snapshot and normal shutdown do not turn an empty desktop into a saved Yukimi', async () => {
  const app = await boot();
  assert.equal(app.first.hasSavedAppearance, false);
  app.host({ type: 'state', runningCount: 0, notices: [], preferences: yukimi });
  const saved = app.quit();
  assert.equal(saved.preferences, undefined);
  assert.equal((await boot(saved)).first.hasSavedAppearance, false);
});

test('only the office window resizes and its bounds survive a desktop restart independently of the pet', async () => {
  const app = await boot();
  await app.settings();
  const [pet, office] = app.windows;
  assert.equal(pet.options.transparent, true);
  assert.equal(pet.options.resizable, false);
  assert.equal(office.options.resizable, true);
  assert.notEqual(office.options.transparent, true);
  assert.deepEqual([office.bounds.width, office.bounds.height], [520, 600]);
  assert.deepEqual([office.options.minWidth, office.options.minHeight], [360, 420]);
  const resized = { x: 180, y: 90, width: 745, height: 685 };
  office.bounds = resized;
  office.emit('resized');
  const saved = app.quit();
  assert.deepEqual(saved.settingsPosition, resized);
  assert.deepEqual(saved.bounds, pet.bounds);
  assert.equal(saved.preferences, undefined);
  const reopened = await boot(saved);
  await reopened.settings();
  assert.deepEqual(reopened.windows[1].bounds, resized);
});

test('a deliberate default selection in a Host snapshot is saved even with no visual change', async () => {
  const app = await boot();
  app.host({ type: 'state', runningCount: 0, notices: [], preferences: yukimi, hasAppearance: true });
  const restarted = await boot(app.quit());
  assert.equal(restarted.first.hasSavedAppearance, true);
  assert.deepEqual(restarted.first.preferences, yukimi);
});

test('damaged or removed identities do not claim a save or overwrite a valid inactive look', async () => {
  const look = assets.savedLook({ ...yukimi, cardIndex: 2, petitIndex: 1 });
  for (const preferences of [{}, [], { characterId: 'unavailable:向井拓海', cardIndex: 3 }]) {
    const app = await boot({ version: 4, preferences, looks: { yukimi: look } });
    assert.equal(app.first.hasSavedAppearance, false, JSON.stringify(preferences));
    assert.deepEqual(app.quit().looks.yukimi, look);
  }
  assert.equal((await boot('{broken')).first.hasSavedAppearance, false);
});

test('invalid legacy indices or unknown outfit IDs cannot impersonate a saved default', async () => {
  for (const preferences of [{ cardIndex: -1 }, { petitIndex: 99 }, { outfitId: 'bad' }, { outfitId: '9999' }]) {
    const app = await boot({ preferences });
    assert.equal(app.first.hasSavedAppearance, false, JSON.stringify(preferences));
    assert.equal(app.quit().preferences, undefined);
  }
});

test('legacy index-only, v3 and explicit default saves survive migration and restart', async () => {
  for (const [saved, expected] of [
    [{ preferences: { cardIndex: 2, petitIndex: 1 } }, { ...yukimi, cardIndex: 2, petitIndex: 1 }],
    [{ preferences: { outfitId: '3', poseId: '2' } }, { ...yukimi, cardIndex: 2, petitIndex: 1 }],
    [{ version: 3, preferences: { ...assets.savedAppearance(momoka), cardIndex: 0 } }, momoka],
    [{ version: 4, preferences: assets.savedAppearance(yukimi) }, yukimi],
  ]) {
    const app = await boot(saved);
    assert.equal(app.first.hasSavedAppearance, true);
    assert.deepEqual(app.first.preferences, expected);
    const migrated = app.quit();
    assert.deepEqual(migrated.looks[expected.characterId], assets.savedLook(expected));
    assert.deepEqual((await boot(migrated)).first, app.first);
  }
});

test('Host edits and local switches survive restart; settings receive both looks but not per-idol visibility', async () => {
  const app = await boot();
  app.host({ type: 'preferences', preferences: momoka });
  const afterHost = await boot(app.quit());
  assert.equal(afterHost.first.hasSavedAppearance, true);
  assert.deepEqual(afterHost.first.preferences, momoka);
  assert.deepEqual(afterHost.edit(arisu), arisu);
  const reopened = await boot(afterHost.quit());
  assert.deepEqual(reopened.first.preferences, arisu);
  const { looks } = await reopened.settings();
  assert.deepEqual(looks.momoka, assets.savedLook(momoka));
  assert.deepEqual(looks.arisu, assets.savedLook(arisu));
  assert.deepEqual(reopened.edit({ characterId: 'momoka' }), { ...momoka, showSign: arisu.showSign });
  assert.deepEqual(reopened.edit({ characterId: 'arisu' }), arisu);
});
