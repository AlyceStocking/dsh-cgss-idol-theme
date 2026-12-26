import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as assets from '../lib/assets.js';
import * as characters from '../lib/characters.js';
import { createIdolPicker } from '../desktop/idol-picker.js';

const renderer = await readFile(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
const markup = await readFile(new URL('../desktop/index.html', import.meta.url), 'utf8');
const imports = renderer.match(/^import .+;\r?$/gm) || [];
assert.equal(imports.length, 3, 'the harness supplies assets, sprite-cache and the real idol picker');
const source = renderer.replace(/^import .+;\r?\n/gm, '');
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };
const sprite = (cardIndex, petitIndex = 0) => assets.IMG + assets.PETITS[cardIndex][petitIndex];

class Clock {
  now = 0;
  nextId = 1;
  jobs = new Map();
  schedule(callback, delay, interval = 0) {
    const id = this.nextId++;
    this.jobs.set(id, { callback, at: this.now + delay, interval });
    return id;
  }
  clear(id) { this.jobs.delete(id); }
  async advance(duration) {
    const target = this.now + duration;
    await flush();
    let count = 0;
    while (true) {
      const next = [...this.jobs].filter(([, job]) => job.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      assert.ok(count++ < 10000, 'virtual timers must make progress');
      const [id, job] = next;
      this.now = job.at;
      if (job.interval) job.at += job.interval;
      else this.jobs.delete(id);
      job.callback();
      await flush();
    }
    this.now = target;
    await flush();
  }
}

class Element {
  constructor(id = '') {
    this.id = id; this.children = []; this.hidden = false; this.src = ''; this.scrollTop = 0;
    this.listeners = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    const classes = new Set();
    this.classList = {
      add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value),
      toggle(value, enabled = !classes.has(value)) { if (enabled) classes.add(value); else classes.delete(value); return enabled; },
    };
  }
  get offsetWidth() { return this.id === 'running' ? 90 : 170; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener); this.listeners.set(type, listeners);
  }
  dispatch(type, data = {}) {
    const event = { button: 0, pointerId: 1, screenX: 250, screenY: 600, target: this, preventDefault() {}, ...data };
    for (const listener of this.listeners.get(type) || []) listener(event);
  }
  setAttribute(name, value) { (this.attributes ??= {})[name] = String(value); }
  getAttribute(name) { return this.attributes?.[name] ?? null; }
  removeAttribute(name) { delete this.attributes?.[name]; }
  select() {}
  focus() { this.ownerDocument.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  setPointerCapture() {}
  getBoundingClientRect() {
    const isPet = this.id === 'pet' || this.id === 'pet-wrap';
    const x = Number.parseFloat(this.style.left) || (isPet ? 95 : 20);
    const y = Number.parseFloat(this.style.top) || (isPet ? 406 : 20);
    const width = Number.parseFloat(this.style.width) || (isPet ? 170 : 320);
    const height = Number.parseFloat(this.style.height) || (isPet ? 170 : this.id === 'settings' ? 285 : 80);
    return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
  }
}

function controlledCache(initialUrl) {
  const entries = new Map([[initialUrl, { promise: Promise.resolve({ src: initialUrl }) }]]);
  return {
    load(url) {
      if (!entries.has(url)) {
        let resolve;
        const promise = new Promise(done => { resolve = done; });
        entries.set(url, { promise, resolve, phase: 'downloading' });
      }
      return entries.get(url).promise;
    },
    warm() {},
    downloaded(url) {
      const entry = entries.get(url);
      assert.ok(entry?.resolve, `sprite must have been requested: ${url}`);
      entry.phase = 'decoding';
    },
    decoded(url) {
      const entry = entries.get(url);
      assert.ok(entry?.resolve, `sprite must have been requested: ${url}`);
      entry.phase = 'ready'; entry.resolve({ src: url });
    },
    fail(url) {
      const entry = entries.get(url);
      assert.ok(entry?.resolve, `sprite must have been requested: ${url}`);
      entries.delete(url); entry.resolve(null);
    },
  };
}

async function harness(mode = 'pet', { initial = {}, storage, sceneText = characters.sceneText, random = Math.random, createLinePicker = characters.createLinePicker } = {}) {
  const clock = new Clock(), cache = controlledCache(sprite(7));
  const nodes = {};
  for (const [tag, id] of markup.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node = nodes[id] = new Element(id);
    node.hidden = /\shidden\b/.test(tag);
    for (const [, key, value] of tag.matchAll(/\b(aria-[\w-]+)="([^"]+)"/g)) node.setAttribute(key, value);
  }
  let preferences = { cardIndex: 7, petitIndex: 0, bg: assets.CARDS[23].url, showSign: true, showMobamas: false };
  let stateListener, roomListener, keyListener, petRequest;
  const updates = [], panels = [], panelDrags = [], idleLines = [], clickLines = [];
  const packet = () => ({ preferences: { ...preferences }, looks: initial.looks, notices: { persistent: [], transient: null, queuedCount: 0 }, runningCount: 0, flipSequence: 0, newlyShown: [] });
  const api = {
    mode, panelDrag(...args) { panelDrags.push(args); }, panel(open) { panels.push(open); },
    onState(listener) { stateListener = listener; }, onRoom(listener) { roomListener = listener; },
    onPetRequest(listener) { petRequest = listener; },
    onLayout() {}, ready: async () => ({ ...packet(), ...initial }),
    setPreferences(value) { preferences = plain(value); updates.push({ at: clock.now, preferences }); stateListener(packet()); },
    setRegions() {}, shown() {}, drag() {}, openSession() {},
    idleDialogue(line) { idleLines.push(plain(line)); },
    clickDialogue(line) { clickLines.push(plain(line)); },
  };
  const sandbox = {
    Math: Object.assign(Object.create(Math), { random }),
    __assets: { ...characters, sceneText, createLinePicker }, __cache: cache, createIdolPicker: options => createIdolPicker({ ...options, eventTarget: undefined }),
    window: { yukimiDesktop: api, localStorage: storage, addEventListener() {} },
    document: { documentElement: new Element('html'), getElementById: id => nodes[id], createElement() { const node = new Element(); node.ownerDocument = this; return node; },
      addEventListener(type, listener) { if (type === 'keydown') keyListener = listener; } },
    innerWidth: 360, innerHeight: 600, getComputedStyle: () => ({ transform: 'none' }),
    DOMMatrixReadOnly: class { m11 = 1; },
    setTimeout: (callback, delay = 0) => clock.schedule(callback, delay), clearTimeout: id => clock.clear(id),
    setInterval: (callback, delay) => clock.schedule(callback, delay, delay), clearInterval: id => clock.clear(id),
    requestAnimationFrame: callback => clock.schedule(() => callback(clock.now), 16), cancelAnimationFrame: id => clock.clear(id),
  };
  for (const node of Object.values(nodes)) node.ownerDocument = sandbox.document;
  nodes['idol-picker'].append(nodes['character-search'], nodes['character-options'], nodes['character-favorite'], nodes['character-empty']);
  await vm.runInNewContext(`(async () => { const { CHARACTER_LIST, DEFAULT_APPEARANCE, getCharacter, normalizeAppearance, recallAppearance, createWardrobe, spriteUrl, PLACEHOLDER, createLinePicker, visualOf, sceneText, matchesCharacter } = __assets; const createSpriteCache = () => __cache;\n${source}\n})()`, sandbox, { filename: 'desktop/renderer.js' });
  await flush();
  assert.equal(nodes.pet.src, sprite(7), 'the initial decoded sprite must be visible');
  return {
    clock, cache, nodes, updates, panels, panelDrags, idleLines, clickLines, colors: sandbox.document.documentElement.style,
    key(key, patch = {}) { keyListener({ key, target: nodes.pet, preventDefault() {}, ...patch }); },
    room(key) { roomListener(key); },
    request(action) { petRequest?.(action); },
    packet(fields) { stateListener({ ...packet(), ...fields }); },
    get preferences() { return preferences; },
    async doubleClick() {
      nodes.pet.dispatch('pointerdown'); nodes.pet.dispatch('pointerup');
      await clock.advance(100);
      nodes.pet.dispatch('pointerdown'); nodes.pet.dispatch('pointerup');
      await flush();
    },
    chooseCharacter(id) {
      nodes['character-search'].dispatch('focus');
      nodes['character-search'].value = id;
      nodes['character-search'].dispatch('input');
      const option = nodes['character-options'].children.find(node => node.getAttribute('aria-label')?.startsWith(characters.getCharacter(id).name));
      assert.ok(option, `choice exists for ${id}`);
      option.dispatch('click');
    },
    select(cardIndex) { nodes.outfits.children[cardIndex].children[0].dispatch('click'); },
    state(patch) { preferences = { ...preferences, ...patch }; stateListener(packet()); },
  };
}

test('U149 pet and settings use both system schemes from the committed identity', async () => {
  for (const mode of ['pet', 'settings']) {
    const h = await harness(mode);
    for (const characterId of ['yukimi', 'momoka', 'miria', 'yukimi']) {
      h.state(characters.normalizeAppearance({ characterId }));
      const { light, dark } = characters.visualOf(characterId).palette;
      for (const key of Object.keys(light)) {
        assert.equal(h.colors[`--idol-${key}`], `light-dark(${light[key]}, ${dark[key]})`);
      }
    }
  }
});

test('room actions use only the six room scenes of the currently selected idol', async () => {
  const h = await harness('pet', { initial: { talkMinutes: 0 } });
  for (const characterId of ['yukimi', 'arisu', 'takumi', 'tomoe']) {
    h.state({ characterId, cardIndex: 0, petitIndex: 0 });
    for (const key of ['bed', 'aroma', 'doll', 'dresser', 'treadmill', 'stand']) {
      h.room(key);
      assert.equal(h.nodes.dialogue.hidden, false);
      assert.equal(h.nodes.dialogue.textContent, characters.sceneText(characterId, key));
    }
  }
  await h.clock.advance(30_000);
  for (const key of ['morning', 'pushBusiness', '__proto__', 'missing', null, ['bed']]) {
    h.room(key);
    assert.equal(h.nodes.dialogue.hidden, true, `ignored ${key}`);
  }
  assert.deepEqual(h.updates, []);
});

test('room dialogue grants long lines more reading time and cancels stale expiry', async () => {
  const h = await harness('pet', { sceneText: (_, key) => key === 'bed' ? '短' : '长'.repeat(65) });
  const { dialogue } = h.nodes;
  h.room('bed');
  await h.clock.advance(3199);
  assert.equal(dialogue.hidden, false);
  while (!dialogue.hidden && h.clock.now < 20_000) await h.clock.advance(100);
  assert.equal(dialogue.hidden, true);
  const shortLifetime = h.clock.now;
  h.room('bed');
  await h.clock.advance(3000);
  h.room('aroma');
  await h.clock.advance(shortLifetime);
  assert.equal(dialogue.hidden, false);
  await h.clock.advance(30_000);
  assert.equal(dialogue.hidden, true);
});

test('the running badge shows live counts and disappears at zero', async () => {
  const h = await harness();
  for (const runningCount of [3, 1, 0]) {
    h.packet({ runningCount });
    assert.equal(h.nodes.running.hidden, runningCount === 0);
    if (runningCount) assert.equal(h.nodes.running.textContent, `运行中 · ${runningCount}`);
  }
});

test('pet requests reuse click speech and ignore invalid commands and settings windows', async () => {
  for (const mode of ['pet', 'settings']) {
    const h = await harness(mode);
    h.request('open-session'); h.request('sync'); h.request('preferences');
    assert.deepEqual(h.clickLines, []);
    h.request('interact');
    assert.equal(h.clickLines.length, mode === 'pet' ? 1 : 0);
    if (mode === 'pet') assert.equal(h.clickLines[0].text, h.nodes.dialogue.textContent);
  }
});

test('previous and next wrap, queue in order and commit only decoded outfits to preferences', async () => {
  const h = await harness();
  const last = assets.PETITS.length - 1;
  h.state({ cardIndex: 0 });
  h.cache.decoded(sprite(0));
  await flush();
  h.request('previous'); h.request('next');
  assert.equal(h.updates.length, 0);
  h.cache.decoded(sprite(last));
  await h.clock.advance(1100);
  assert.deepEqual(h.updates.map(u => u.preferences.cardIndex), [last, 0]);
  assert.equal(h.preferences.petitIndex, 0);
  h.request('next'); h.cache.fail(sprite(1));
  await h.clock.advance(550);
  assert.equal(h.updates.length, 2);
  assert.deepEqual(h.clickLines, []);
});

test('click and focused keyboard interactions report the displayed line exactly once with auto talk off', async () => {
  let draws = 0;
  const h = await harness('pet', { initial: { talkMinutes: 0 },
    createLinePicker: () => (speaker, outfit) => characters.clickLines(speaker.id, outfit)[draws++],
  });
  const { pet, dialogue } = h.nodes;
  pet.dispatch('pointerdown'); pet.dispatch('pointerup');
  await h.clock.advance(279);
  assert.equal(h.clickLines.length, 0);
  await h.clock.advance(1);
  for (const [index, key] of [null, 'Enter', ' '].entries()) {
    if (key) h.key(key);
    assert.equal(h.clickLines.length, index + 1);
    assert.deepEqual(h.clickLines[index], { characterId: 'yukimi', outfit: '8', scene: 'random', text: dialogue.textContent });
  }
  h.key(' ', { repeat: true }); h.key('Enter', { isComposing: true }); h.key('Enter', { target: h.nodes.settings });
  assert.equal(draws, 3);
  assert.equal(h.clickLines.length, 3);
  assert.deepEqual(h.idleLines, []);
});

test('double press across the click deadline, dragging and long presses do not emit dialogue', async () => {
  const h = await harness();
  const { pet } = h.nodes;
  pet.dispatch('pointerdown'); pet.dispatch('pointerup');
  await h.clock.advance(250);
  pet.dispatch('pointerdown'); await h.clock.advance(50); pet.dispatch('pointerup');
  pet.dispatch('pointerdown'); pet.dispatch('pointermove', { screenX: 330 }); pet.dispatch('pointerup');
  pet.dispatch('pointerdown'); await h.clock.advance(510); pet.dispatch('pointerup');
  await h.clock.advance(300);
  assert.deepEqual(h.clickLines, []);
});

test('only displayed auto talk is reported, without a second draw from the shuffled pool', async () => {
  let roll = 0, draws = 0;
  const h = await harness('pet', {
    initial: { talkMinutes: 5 }, random: () => roll,
    createLinePicker: () => (speaker, outfit) => characters.clickLines(speaker.id, outfit)[draws++],
  });
  h.room('bed');
  assert.deepEqual(h.idleLines, []);
  for (const [index, scene] of ['stamina', 'treadmill', 'random'].entries()) {
    roll = scene === 'random' ? 0.9 : 0;
    h.packet({ runningCount: index, talkMinutes: 5 });
    await h.clock.advance(300_000);
    assert.equal(h.idleLines.length, index + 1);
    assert.deepEqual(h.idleLines[index], { characterId: 'yukimi', outfit: '8', scene, text: h.nodes.dialogue.textContent });
  }
  assert.equal(draws, 1);
});

test('auto talk defaults to ten minutes, skips unchanged settings and reschedules on change', async () => {
  const h = await harness();
  const minute = 60_000;
  for (const minutes of [10, 5, 30]) {
    if (minutes !== 10) h.packet({ talkMinutes: minutes });
    // Sample each minute to detect a stale interval even if its bubble expires before the deadline.
    for (let elapsed = 1; elapsed < minutes; elapsed++) {
      await h.clock.advance(minute);
      assert.equal(h.nodes.dialogue.hidden, true, `${minutes} min: early at ${elapsed}`);
      h.packet({ talkMinutes: minutes, runningCount: elapsed });
    }
    await h.clock.advance(minute - 1);
    assert.equal(h.nodes.dialogue.hidden, true);
    await h.clock.advance(1);
    assert.equal(h.nodes.dialogue.hidden, false, `due at ${minutes} min`);
  }
  h.packet({ talkMinutes: 0 });
  for (let i = 0; i < 3; i++) {
    await h.clock.advance(10 * minute);
    assert.equal(h.nodes.dialogue.hidden, true);
  }
  h.packet({ talkMinutes: 5 });
  await h.clock.advance(5 * minute);
  assert.equal(h.nodes.dialogue.hidden, false);
});

for (const persistent of [true, false]) {
  test(`${persistent ? 'pending' : 'transient'} notice blocks greeting, switch, room, auto and click dialogue`, async () => {
    const notice = { id: 'n1', sessionId: 's1', kind: persistent ? 'question' : 'completed', title: 'Test', text: 'Notice', persistent };
    const initial = { talkMinutes: 5, notices: { persistent: persistent ? [notice] : [], transient: persistent ? null : notice, queuedCount: 0 } };
    const h = await harness('pet', { initial });
    const { dialogue, notices, pet } = h.nodes;
    assert.equal(notices.hidden, false);
    assert.equal(dialogue.hidden, true);
    h.packet({ ...initial, preferences: { characterId: 'arisu' } });
    assert.equal(dialogue.hidden, true);
    h.room('doll');
    assert.equal(dialogue.hidden, true);
    await h.clock.advance(300_000);
    assert.equal(dialogue.hidden, true);
    assert.deepEqual(h.idleLines, []);
    pet.dispatch('pointerdown'); pet.dispatch('pointerup');
    await h.clock.advance(300);
    assert.equal(dialogue.hidden, true);
    assert.deepEqual(h.clickLines, []);
    assert.equal(notices.hidden, false);
  });
}

test('switching character waits for decode and rebuilds only the selected wardrobe', async () => {
  const h = await harness();
  const next = characters.normalizeAppearance({ characterId: 'arisu' });
  const target = characters.spriteUrl(next);
  h.chooseCharacter('arisu');
  await flush();
  assert.equal(h.nodes.pet.src, sprite(7));
  assert.equal(h.updates.length, 0);
  h.cache.decoded(target); await flush();
  assert.equal(h.preferences.characterId, 'arisu');
  assert.equal(h.nodes.pet.src, target);
  assert.equal(h.nodes.outfits.children.length, 14);
  assert.equal(h.nodes.backgrounds.children.length, 28);
  assert.equal(h.preferences.bg, next.bg);
  h.chooseCharacter('yukimi');
  await flush();
  assert.equal(h.preferences.characterId, 'yukimi');
  assert.equal(h.nodes.outfits.children.length, 13);
});

test('switching to Takumi then Tomoe commits the right artwork, greeting and tap dialogue after decode', async () => {
  const h = await harness();
  for (const characterId of ['takumi', 'tomoe']) {
    const character = characters.CHARACTERS[characterId];
    assert.ok(character, characterId);
    const next = characters.normalizeAppearance({ characterId });
    const target = characters.spriteUrl(next);
    const previous = h.nodes.pet.src;
    h.chooseCharacter(characterId);
    await flush();
    assert.equal(h.nodes.pet.src, previous);
    assert.notEqual(h.preferences.characterId, characterId);
    h.cache.decoded(target); await flush();
    assert.deepEqual(h.preferences, next);
    assert.equal(h.nodes.pet.src, target);
    assert.equal(h.nodes['character-search'].value, character.name);
    assert.deepEqual(h.nodes.outfits.children.map(tile => tile.children[0].children[0].src), character.ICONS.map(file => character.IMG + file));
    assert.deepEqual(h.nodes.backgrounds.children.map(button => button.children[0].src), character.CARDS.map(card => card.url));
    assert.equal(h.nodes.dialogue.textContent, characters.sceneText(characterId, 'stamina'));
    h.request('interact');
    const outfit = character.outfitIds[next.cardIndex], text = h.nodes.dialogue.textContent;
    assert.ok(characters.clickLines(characterId, outfit).includes(text));
    assert.deepEqual(h.clickLines.at(-1), { characterId, outfit, scene: 'random', text });
  }
  assert.deepEqual(h.updates.map(update => update.preferences.characterId), ['takumi', 'tomoe']);
});

test('failed and superseded character loads never replace the current pet', async () => {
  const h = await harness(), target = characters.spriteUrl(characters.normalizeAppearance({ characterId: 'arisu' }));
  h.chooseCharacter('arisu');
  h.cache.fail(target); await flush();
  assert.equal(h.nodes.pet.src, sprite(7)); assert.equal(h.updates.length, 0);
  assert.equal(h.nodes['character-search'].value, characters.getCharacter('yukimi').name, 'failed selection restores the displayed name');
  assert.equal(h.nodes['character-favorite'].getAttribute('aria-label'), '收藏' + characters.getCharacter('yukimi').name, 'favorite target rolls back too');
  h.chooseCharacter('arisu');
  h.chooseCharacter('yukimi');
  await flush(); h.cache.decoded(target); await flush();
  assert.equal(h.preferences.characterId, 'yukimi'); assert.equal(h.nodes.pet.src, sprite(7));
});

test('a newer outfit request rolls back a pending character choice and allows retry', async () => {
  const h = await harness();
  const target = characters.spriteUrl(characters.normalizeAppearance({ characterId: 'arisu' }));
  h.chooseCharacter('arisu');
  h.select(1);
  h.cache.decoded(sprite(1)); await flush();
  assert.equal(h.preferences.characterId, 'yukimi');
  assert.equal(h.nodes['character-search'].value, characters.getCharacter('yukimi').name);
  assert.equal(h.nodes['character-favorite'].getAttribute('aria-label'), '收藏' + characters.getCharacter('yukimi').name);
  h.cache.decoded(target); await flush();
  assert.equal(h.preferences.characterId, 'yukimi');
  h.chooseCharacter('arisu'); await flush();
  assert.equal(h.preferences.characterId, 'arisu', 'the cancelled character can be selected again');
});

test('a delayed flip cannot carry an outfit into a different character', async () => {
  const h = await harness();
  await h.doubleClick();
  h.state({ characterId: 'arisu', cardIndex: 0, petitIndex: 0 });
  h.cache.decoded(sprite(8)); await flush(); await h.clock.advance(600);
  assert.equal(h.preferences.characterId, 'arisu'); assert.equal(h.preferences.cardIndex, 0);
  assert.equal(h.updates.length, 0);
});

test('the first double click keeps the old sprite and outfit until download and decode finish', async () => {
  const h = await harness(), target = sprite(8);
  await h.doubleClick();
  await h.clock.advance(1200);
  assert.equal(h.nodes.pet.src, sprite(7));
  assert.equal(h.nodes.pet.classList.contains('flipping'), false, 'an unloaded target must not start the animation');
  assert.deepEqual(h.updates, []);
  h.cache.downloaded(target);
  await h.clock.advance(1200);
  assert.equal(h.nodes.pet.src, sprite(7), 'download completion alone must not replace the visible sprite');
  assert.equal(h.nodes.pet.classList.contains('flipping'), false);
  assert.deepEqual(h.updates, []);
  const readyAt = h.clock.now;
  h.cache.decoded(target); await flush();
  assert.equal(h.nodes.pet.classList.contains('flipping'), true);
  assert.equal(h.nodes.pet.src, sprite(7));
  await h.clock.advance(249);
  assert.deepEqual(h.updates, []);
  await h.clock.advance(1);
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].at, readyAt + 250, 'the new outfit commits at the midpoint of the ready animation');
  assert.equal(h.preferences.cardIndex, 8);
  assert.equal(h.preferences.petitIndex, 0);
  assert.equal(h.nodes.pet.src, target);
  await h.clock.advance(290);
  assert.equal(h.nodes.pet.classList.contains('flipping'), false);
});

test('a failed double-click target still flips once while retaining the visible sprite and preferences', async () => {
  const h = await harness();
  await h.doubleClick();
  h.cache.fail(sprite(8)); await flush();
  assert.equal(h.nodes.pet.classList.contains('flipping'), true);
  await h.clock.advance(540);
  assert.equal(h.nodes.pet.classList.contains('flipping'), false);
  assert.equal(h.nodes.pet.src, sprite(7));
  assert.equal(h.nodes.fallback.hidden, true);
  assert.equal(h.preferences.cardIndex, 7);
  assert.deepEqual(h.updates, []);
});

test('a failed settings selection leaves the prior sprite and preference active', async () => {
  const h = await harness();
  h.select(1);
  await h.clock.advance(500);
  assert.equal(h.nodes.pet.src, sprite(7));
  assert.deepEqual(h.updates, []);
  h.cache.fail(sprite(1)); await flush();
  assert.equal(h.nodes.pet.src, sprite(7));
  assert.equal(h.preferences.cardIndex, 7);
  assert.deepEqual(h.updates, []);
});

for (const earlierReadyFirst of [true, false]) {
  test(`the latest settings choice wins when the ${earlierReadyFirst ? 'earlier' : 'later'} download resolves first`, async () => {
    const h = await harness();
    h.select(1); h.select(2);
    assert.equal(h.nodes.pet.src, sprite(7));
    assert.deepEqual(h.updates, []);
    h.cache.decoded(sprite(earlierReadyFirst ? 1 : 2)); await flush();
    assert.equal(h.nodes.pet.src, sprite(earlierReadyFirst ? 7 : 2));
    assert.equal(h.updates.length, earlierReadyFirst ? 0 : 1);
    h.cache.decoded(sprite(earlierReadyFirst ? 2 : 1)); await flush();
    assert.equal(h.nodes.pet.src, sprite(2));
    assert.equal(h.preferences.cardIndex, 2);
    assert.deepEqual(h.updates.map(update => update.preferences.cardIndex), [2]);
  });
}

test('a newer settings choice cancels the outfit commit of a double click still loading', async () => {
  const h = await harness();
  await h.doubleClick();
  h.select(2);
  h.cache.decoded(sprite(8)); await flush();
  await h.clock.advance(540);
  assert.equal(h.nodes.pet.src, sprite(7));
  assert.deepEqual(h.updates, [], 'the older double click must not submit its outfit after a newer selection');
  h.cache.decoded(sprite(2)); await flush();
  assert.equal(h.nodes.pet.src, sprite(2));
  assert.deepEqual(h.updates.map(update => update.preferences.cardIndex), [2]);
});

test('late sprite readiness from an earlier host preference cannot overwrite the latest host state', async () => {
  const h = await harness();
  h.state({ cardIndex: 1 }); h.state({ cardIndex: 2 });
  assert.equal(h.nodes.pet.src, sprite(7));
  h.cache.decoded(sprite(2)); await flush();
  assert.equal(h.nodes.pet.src, sprite(2));
  h.cache.decoded(sprite(1)); await flush();
  assert.equal(h.nodes.pet.src, sprite(2));
  assert.equal(h.preferences.cardIndex, 2);
  assert.deepEqual(h.updates, []);
});

test('a settings selection waiting for decode cannot overwrite a newer host outfit and pose', async () => {
  const h = await harness();
  h.select(1);
  h.state({ cardIndex: 3, petitIndex: 2 });
  h.cache.decoded(sprite(3, 2)); await flush();
  assert.equal(h.nodes.pet.src, sprite(3, 2));
  h.cache.decoded(sprite(1)); await flush();
  assert.equal(h.nodes.pet.src, sprite(3, 2));
  assert.equal(h.preferences.cardIndex, 3);
  assert.equal(h.preferences.petitIndex, 2);
  assert.deepEqual(h.updates, [], 'a superseded settings callback must not submit stale preferences');
});


test('long press opens a separate panel without showing settings over the pet', async () => {
  const h = await harness();
  h.nodes.pet.dispatch('pointerdown'); await h.clock.advance(510); h.nodes.pet.dispatch('pointerup');
  assert.deepEqual(h.panels, [undefined]);
  assert.equal(h.nodes.settings.hidden, true);
  assert.deepEqual(h.updates, []);
});

test('the settings window stays open while idle and accepts character choices', async () => {
  const h = await harness('settings');
  assert.equal(h.nodes.settings.hidden, false);
  assert.equal(h.nodes['pet-wrap'].hidden, true);
  await h.clock.advance(16000);
  assert.deepEqual(h.panels, []);
  h.chooseCharacter('arisu');
  h.cache.decoded(characters.spriteUrl(characters.normalizeAppearance({ characterId: 'arisu' }))); await flush();
  assert.equal(h.preferences.characterId, 'arisu');
  h.nodes['close-settings'].dispatch('click'); assert.deepEqual(h.panels, [false]);
});

test('office recalls the last look only for a local switch, including the exact sprite it decodes', async () => {
  const a = characters.normalizeAppearance({ characterId: 'yukimi', cardIndex: 3, petitIndex: 1, bg: assets.CARDS[5].url });
  const b = characters.normalizeAppearance({ characterId: 'arisu', cardIndex: 2, petitIndex: 3, bg: characters.getCharacter('arisu').CARDS[4].url });
  const looks = { yukimi: characters.savedLook(a), arisu: characters.savedLook(b) };
  const h = await harness('settings', { initial: { looks } });
  const flags = { showSign: false, showMobamas: true };
  h.state({ ...a, ...flags });
  h.chooseCharacter('arisu');
  h.cache.downloaded(characters.spriteUrl(b)); await flush();
  assert.deepEqual(h.updates, []);
  h.cache.decoded(characters.spriteUrl(b)); await flush();
  assert.deepEqual(h.preferences, { ...b, ...flags });
  assert.equal(h.nodes['current-image'].src, b.bg);
  assert.equal(h.nodes.poses.children[b.petitIndex].getAttribute('aria-pressed'), 'true');
  h.chooseCharacter('yukimi');
  h.cache.decoded(characters.spriteUrl(a)); await flush();
  assert.deepEqual(h.preferences, { ...a, ...flags });
  const explicit = characters.normalizeAppearance({ characterId: 'arisu' });
  h.state(explicit);
  assert.equal(h.nodes['current-image'].src, explicit.bg, 'host packets override local history');
  assert.equal(h.nodes.poses.children[0].getAttribute('aria-pressed'), 'true');
  assert.equal(h.updates.length, 2);
});

test('a destination look changed during loading must decode again before commit', async () => {
  const target = characters.normalizeAppearance({ characterId: 'arisu' });
  const newer = { ...target, cardIndex: 2, petitIndex: 3 };
  const h = await harness('settings');
  h.chooseCharacter('arisu');
  h.packet({ looks: { arisu: characters.savedLook(newer) } });
  h.cache.decoded(characters.spriteUrl(target)); await flush();
  assert.deepEqual(h.updates, []);
  h.cache.decoded(characters.spriteUrl(newer)); await flush();
  assert.deepEqual(h.preferences, newer);
  assert.equal(h.nodes['character-status'].textContent, '');
});

test('reselecting the current outfit preserves pose and cancels pending outfit or character loads', async () => {
  const h = await harness('settings');
  h.state({ petitIndex: 2 });
  h.cache.decoded(sprite(7, 2)); await flush();
  h.select(7); await flush();
  assert.deepEqual(h.updates, []);
  h.select(1); h.select(7);
  h.cache.decoded(sprite(1)); await flush();
  h.chooseCharacter('tomoe'); h.select(7);
  h.cache.decoded(characters.spriteUrl(characters.normalizeAppearance({ characterId: 'tomoe' }))); await flush();
  assert.deepEqual(h.updates, []);
  assert.equal(h.nodes['character-search'].value, characters.getCharacter('yukimi').name);
  assert.equal(h.nodes['character-status'].textContent, '');
  assert.equal(h.nodes.pet.src, sprite(7, 2));
  assert.equal(h.nodes.poses.children[2].getAttribute('aria-pressed'), 'true');
});

test('a pending idol switch names both idols and locks edits to the old wardrobe until rollback', async () => {
  const h = await harness('settings'), n = h.nodes;
  const [, save, clear] = n.presets.children[0].children[2].children;
  save.dispatch('click');
  const star = n.outfits.children[1].children[1];
  h.chooseCharacter('tomoe');
  assert.equal(n['character-status'].textContent, '正在切到村上巴，当前仍为佐城雪美');
  assert.ok(star.disabled && save.disabled && clear.disabled);
  star.dispatch('click'); clear.dispatch('click');
  assert.equal(star.getAttribute('aria-pressed'), 'false');
  assert.ok(!n['confirm-preset'].open);
  h.cache.fail(characters.spriteUrl(characters.normalizeAppearance({ characterId: 'tomoe' }))); await flush();
  assert.ok(!star.disabled && !save.disabled && !clear.disabled);
  assert.equal(n['character-search'].value, '佐城雪美');
  star.dispatch('click');
  assert.equal(star.getAttribute('aria-pressed'), 'true');
});

test('office tabs, gallery preview and apply respect keyboard, IME and the committed background', async () => {
  const h = await harness('settings'), n = h.nodes;
  assert.equal(n['gallery-panel'].hidden, true);
  const tab = n['tab-outfits'];
  tab.dispatch('keydown', { key: 'ArrowRight', isComposing: true });
  assert.equal(n['gallery-panel'].hidden, true);
  tab.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(n['outfit-panel'].hidden, true);
  assert.equal(n['gallery-panel'].hidden, false);
  assert.equal(n['tab-gallery'].getAttribute('aria-selected'), 'true');
  assert.equal(tab.ownerDocument.activeElement, n['tab-gallery']);
  n.backgrounds.children[0].dispatch('click');
  assert.equal(n['card-preview'].open, true);
  assert.equal(n['preview-image'].src, assets.CARDS[0].url);
  n['card-preview'].dispatch('keydown', { key: 'ArrowLeft', keyCode: 229 });
  assert.equal(n['preview-image'].src, assets.CARDS[0].url);
  n['card-preview'].dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(n['preview-image'].src, assets.CARDS.at(-1).url);
  n['next-card'].dispatch('click');
  h.key('Escape', { target: n['card-preview'] });
  assert.deepEqual(h.panels, [], 'native dialog Escape must not hide the settings window');
  n['close-preview'].dispatch('click');
  assert.deepEqual(h.updates, []);
  n.backgrounds.children[1].dispatch('click'); n['apply-background'].dispatch('click');
  assert.equal(n['card-preview'].open, false);
  assert.equal(h.updates.length, 1);
  assert.equal(h.preferences.bg, assets.CARDS[1].url);
  assert.equal(n.backgrounds.children[1].getAttribute('aria-current'), 'true');
  assert.equal(n['current-image'].src, h.preferences.bg);
  n['tab-gallery'].dispatch('keydown', { key: 'Home' });
  n['current-card'].dispatch('click');
  assert.equal(n['apply-background'].disabled, true);
  h.state(characters.normalizeAppearance({ characterId: 'arisu' }));
  assert.equal(n['card-preview'].open, false, 'cannot apply the previous idol’s preview');
  h.key('Escape', { target: n.settings });
  assert.deepEqual(h.panels, [false]);
});

test('outfit favorites use stable IDs, survive relaunch, filter without reindexing and recover from empty', async () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const h = await harness('settings', { storage }), n = h.nodes;
  const kyoko = characters.getCharacter('kyoko');
  const index = kyoko.outfitIds.indexOf('11');
  assert.notEqual(index, 10, 'the recovered outfit 10 was appended after the original outfits');
  h.state(characters.normalizeAppearance({ characterId: kyoko.id }));
  const [choice, star] = n.outfits.children[index].children;
  assert.equal(choice.getAttribute('aria-label'), '衣装 11');
  n['favorite-filter'].dispatch('click');
  assert.equal(n['outfit-empty'].hidden, false);
  assert.ok(n.outfits.children.every(node => node.hidden));
  n['show-outfits'].dispatch('click');
  assert.equal(n['favorite-filter'].getAttribute('aria-pressed'), 'false');
  star.dispatch('click');
  assert.deepEqual(h.updates, [], 'starring must not select or send host preferences');
  assert.deepEqual(characters.createWardrobe(storage).get(kyoko.id).favorites, ['11']);
  n['favorite-filter'].dispatch('click');
  assert.deepEqual(n.outfits.children.filter(node => !node.hidden), [n.outfits.children[index]]);
  choice.dispatch('click');
  h.cache.decoded(kyoko.IMG + kyoko.PETITS[index][0]); await flush();
  assert.equal(h.preferences.cardIndex, index);
  assert.equal(n['pose-heading'].textContent, '衣装 11 · 姿态 1');
  const restarted = await harness('settings', { storage });
  assert.ok(restarted.nodes.outfits.children.every(tile => tile.children[1].getAttribute('aria-pressed') === 'false'));
  restarted.state(h.preferences);
  assert.equal(restarted.nodes.outfits.children[index].children[1].getAttribute('aria-pressed'), 'true');
  star.dispatch('click');
  assert.equal(n['outfit-empty'].hidden, false);
  assert.equal(star.ownerDocument.activeElement, n['favorite-filter']);
  assert.equal(h.updates.length, 1);
});

test('three private presets per idol: save, cancel, overwrite, apply after decode and clear', async () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const h = await harness('settings', { storage }), n = h.nodes;
  const slots = n.presets.children.map(row => row.children[2].children);
  assert.equal(slots.length, 3);
  n['tab-presets'].dispatch('click');
  for (const [apply, save, clear] of slots) {
    assert.ok(apply.hidden && clear.hidden);
    save.dispatch('click');
    assert.equal(save.textContent, '覆盖');
    assert.equal(apply.disabled, true);
  }
  assert.deepEqual(h.updates, []);
  n['tab-outfits'].dispatch('click');
  n.poses.children[2].dispatch('click');
  assert.ok(slots.every(([, save]) => save.disabled), 'cannot save an outfit that has not finished loading');
  h.cache.decoded(sprite(7, 2)); await flush();
  assert.equal(h.preferences.petitIndex, 2);
  const [apply, overwrite, clear] = slots[1];
  const saved = () => characters.createWardrobe(storage).get('yukimi').presets;
  n['tab-presets'].dispatch('click');
  overwrite.dispatch('click'); n['cancel-action'].dispatch('click');
  assert.equal(saved()[1].petitIndex, 0);
  overwrite.dispatch('click'); n['confirm-action'].dispatch('click');
  assert.deepEqual(saved().map(preset => preset.petitIndex), [0, 2, 0]);
  h.state({ cardIndex: 1, petitIndex: 0, bg: assets.CARDS[2].url, showSign: false, showMobamas: true });
  apply.dispatch('click'); await flush();
  assert.deepEqual(h.preferences, { ...characters.DEFAULT_APPEARANCE, petitIndex: 2, showSign: false, showMobamas: true });
  clear.dispatch('click'); n['cancel-action'].dispatch('click');
  assert.ok(saved()[1]);
  clear.dispatch('click'); n['confirm-action'].dispatch('click');
  assert.equal(saved()[1], null);
  assert.ok(apply.hidden && clear.hidden);
  assert.equal(h.updates.length, 2);
  slots[0][1].dispatch('click');
  assert.equal(n['confirm-preset'].open, true);
  h.state(characters.normalizeAppearance({ characterId: 'tomoe' }));
  assert.equal(n['confirm-preset'].open, false);
  assert.ok(slots.every(([button]) => button.hidden));
  slots[1][1].dispatch('click');
  assert.ok(characters.createWardrobe(storage).get('tomoe').presets[1]);
  assert.equal(saved()[1], null);
  const restarted = await harness('settings', { storage });
  assert.deepEqual(restarted.nodes.presets.children.map(row => row.children[2].children[0].hidden), [false, true, false]);
});

test('a newer host background cancels an entire preset that is still decoding', async () => {
  const h = await harness('settings'), n = h.nodes;
  const [apply, save] = n.presets.children[0].children[2].children;
  h.state({ cardIndex: 2, petitIndex: 1, bg: assets.CARDS[4].url });
  save.dispatch('click');
  h.state(characters.DEFAULT_APPEARANCE);
  apply.dispatch('click');
  h.cache.downloaded(sprite(2, 1));
  h.state({ bg: assets.CARDS[5].url });
  h.cache.decoded(sprite(2, 1)); await flush();
  assert.deepEqual(h.updates, []);
  assert.deepEqual(h.preferences, { ...characters.DEFAULT_APPEARANCE, bg: assets.CARDS[5].url });
  assert.equal(n['character-status'].textContent, '已被新搭配取消');
  assert.equal(save.disabled, false);
});

test('an outfit-only selection still commits with the newest host background', async () => {
  const h = await harness('settings');
  h.select(2);
  h.state({ bg: assets.CARDS[5].url });
  h.cache.decoded(sprite(2)); await flush();
  assert.equal(h.updates.length, 1);
  assert.deepEqual(h.preferences, { ...characters.DEFAULT_APPEARANCE, cardIndex: 2, bg: assets.CARDS[5].url });
  assert.equal(h.nodes['character-status'].textContent, '');
});

test('blocked storage keeps wardrobe changes in memory; a failed preset decode cannot replace the look', async () => {
  const storage = { getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); } };
  const h = await harness('settings', { storage }), n = h.nodes;
  const [apply, save] = n.presets.children[0].children[2].children;
  n.outfits.children[1].children[1].dispatch('click');
  assert.match(n['favorite-note'].textContent, /仅本次可用/);
  h.state({ cardIndex: 2, petitIndex: 1 });
  save.dispatch('click');
  h.state(characters.normalizeAppearance({ characterId: 'arisu' }));
  assert.equal(n['favorite-note'].classList.contains('temporary'), false);
  h.state(characters.DEFAULT_APPEARANCE);
  assert.match(n['favorite-note'].textContent, /仅本次可用/);
  assert.equal(n.outfits.children[1].children[1].getAttribute('aria-pressed'), 'true');
  assert.equal(apply.hidden, false);
  apply.dispatch('click');
  h.cache.fail(sprite(2, 1)); await flush();
  assert.deepEqual(h.updates, []);
  assert.equal(n['character-status'].textContent, '加载失败，已保留当前搭配');
  assert.equal(h.preferences.cardIndex, 7);
  assert.equal(save.disabled, false);
  assert.equal(apply.disabled, false);
});

test('save, overwrite and clear report temporary storage until the next successful write', async () => {
  let blocked = true;
  const data = new Map();
  const storage = { getItem: key => data.get(key), setItem(key, value) { if (blocked) throw Error('quota'); data.set(key, value); } };
  const h = await harness('settings', { storage }), n = h.nodes;
  const [, save, clear] = n.presets.children[0].children[2].children;
  const stored = () => n['favorite-note'].classList.contains('temporary') === false;
  save.dispatch('click');
  assert.match(n['favorite-note'].textContent, /仅本次可用/);
  blocked = false;
  save.dispatch('click'); n['confirm-action'].dispatch('click');
  assert.ok(stored());
  blocked = true;
  save.dispatch('click'); n['confirm-action'].dispatch('click');
  assert.equal(stored(), false);
  blocked = false;
  n.outfits.children[1].children[1].dispatch('click');
  assert.ok(stored());
  blocked = true;
  clear.dispatch('click'); n['confirm-action'].dispatch('click');
  assert.equal(stored(), false);
});

test('only the panel header starts independent dragging and pointer cancellation stops it', async () => {
  const h = await harness('settings');
  const header = h.nodes['settings-header'];
  header.dispatch('pointerdown', { target: h.nodes['close-settings'] });
  assert.deepEqual(h.panelDrags, []);
  header.dispatch('pointerdown', { screenX: -300, screenY: 450 });
  header.dispatch('pointercancel'); header.dispatch('pointerup');
  assert.deepEqual(plain(h.panelDrags), [['start', { x: -300, y: 450 }], ['end']]);
  assert.deepEqual(h.updates, []);
});
