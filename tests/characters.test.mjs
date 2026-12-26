import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTERS, CHARACTER_LIST, matchesCharacter, DEFAULT_APPEARANCE, normalizeAppearance, appearancePatch, savedAppearance, restoreAppearance, spriteUrl, allowedImageUrls, PLACEHOLDER, clickLine, clickLines, createLinePicker, visualOf, scenesOf, sceneText } from '../lib/characters.js';
import { readFileSync } from 'node:fs';
import { normalizePreferences, validateHostMessage } from '../desktop/logic.js';
import { DesktopState } from '../lib/desktop-state.js';

const snapshot = name => JSON.parse(readFileSync(new URL(`../research/roster/${name}.json`, import.meta.url), 'utf8'));

test('all 190 approved idols are selectable without artwork exclusions', () => {
  const { roster } = snapshot('index');
  const coverage = snapshot('coverage');
  assert.equal(roster.length, 190);
  assert.equal(coverage.scope, 190);
  assert.equal(coverage.available, 190);
  assert.equal(Object.keys(CHARACTERS).length, 190);
  assert.equal(CHARACTER_LIST.length, 190);
  assert.deepEqual(new Set(CHARACTER_LIST.map(character => character.name)), new Set(roster.map(character => character.page)));
  assert.equal(new Set(CHARACTER_LIST.map(character => character.id)).size, 190);
  for (const character of CHARACTER_LIST) {
    assert.equal(character.available, true, character.name);
    assert.doesNotMatch(character.id, /^unavailable:/);
    assert.equal(Object.hasOwn(CHARACTERS, character.id), true);
    assert.equal(CHARACTERS[character.id].name, character.name);
  }
  assert.deepEqual(coverage.issues, []);
  assert.equal(matchesCharacter(CHARACTERS.arisu, 'Tachibana Arisu'), true);
  assert.equal(matchesCharacter(CHARACTERS.arisu, 'Arisu Tachibana'), true);
  assert.equal(matchesCharacter(CHARACTERS.arisu, '橘'), true);
  assert.equal(matchesCharacter(CHARACTERS.arisu, 'yukimi'), false);
});

test('BWiki card slots pair all eight recovered outfits and keep every previous wardrobe index', () => {
  const { characters: mappings } = snapshot('outfit-icons');
  const { blocks } = snapshot('serifu');
  const kyokoIcon = mappings['五十岚响子'].extraIcons['10'];
  assert.equal(kyokoIcon.title, 'CharIcon-Kyoko+.png');
  assert.equal(kyokoIcon.info.sha1, 'f1a7cff16bd38395df3b5577e98f25c01134d9dc');
  for (const [id, restored, lineCount] of [
    ['uzuki', 18, 48], ['kyoko', 10, 50], ['chitose', 13, 48], ['chiyo', 11, 49],
    ['rin', 18, 48], ['hayate', 13, 51], ['mio', 20, 48], ['nagi', 14, 49],
  ]) {
    const character = CHARACTERS[id];
    const { name, IMG, outfitIds } = character;
    const sample = snapshot(name);
    assert.equal(mappings[name].revision, sample.revision, name);
    const files = new Map(sample.files.map(file => [file.title, file.info]));
    const order = id === 'kyoko' ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 10]
      : Array.from({ length: restored }, (_, i) => i + 1);
    assert.deepEqual(outfitIds, order.map(String), name);
    for (const [index, slot] of order.entries()) {
      const number = id === 'kyoko' ? slot : slot - 1;
      const icon = id === 'kyoko' && slot === 10 ? kyokoIcon.info : files.get(`CGSS-${sample.stem}-icon-${number}.png`);
      assert.deepEqual([icon.mime, icon.width, icon.height], ['image/png', 124, 124]);
      assert.equal(IMG + character.ICONS[index], icon.url, `${id} ${slot}`);
      for (const pose of [1, 2, 3, 4]) {
        const file = files.get(`CGSS-${sample.stem}-Petit-${slot}-${pose}.png`);
        assert.deepEqual([file.mime, file.width, file.height], ['image/png', 256, 256]);
        assert.equal(IMG + character.PETITS[index][pose - 1], file.url);
      }
      const legacy = restoreAppearance({ characterId: id, cardIndex: index, petitIndex: 3 });
      assert.equal(savedAppearance(legacy).outfitId, String(slot));
      assert.deepEqual(restoreAppearance({ ...savedAppearance(legacy), cardIndex: 0 }), legacy);
      const lines = blocks[name].find(block => block.outfit === String(slot))?.lines;
      if (slot === restored) assert.equal(lines?.length, lineCount, name);
      if (lines) assert.deepEqual(clickLines(id, String(slot)), lines, `${id} ${slot}`);
    }
  }
});

test('Takumi and Tomoe use their own complete BWiki artwork and default card', () => {
  const sizes = { signature: [630, 504], icon: [124, 124], petit: [256, 256], background: [1280, 824], mobamas: [640, 800] };
  for (const [id, name, roman, outfits, backgrounds, mobamas] of [
    ['takumi', '向井拓海', 'Takumi Mukai', 13, 26, 19],
    ['tomoe', '村上巴', 'Tomoe Murakami', 12, 24, 20],
  ]) {
    const character = CHARACTERS[id];
    assert.equal(character?.name, name);
    assert.equal(character.group, 'Passion');
    assert.equal(matchesCharacter(character, roman), true);
    const sample = snapshot(name);
    assert.equal(sample.id, id);
    assert.equal(sample.roman, roman);
    const files = new Map();
    for (const { title, kind, info } of sample.files) {
      assert.match(info.url, /^https:\/\/patchwiki\.biligame\.com\/images\/imascg\//, title);
      assert.equal(info.mime, kind === 'mobamas' ? 'image/jpeg' : 'image/png', title);
      assert.deepEqual([info.width, info.height], sizes[kind], title);
      files.set(title.toLowerCase(), info.url);
    }
    assert.equal(character.SIGN_URL, files.get(`${id}-sign.png`));
    assert.equal(character.defaults.bg, files.get(`cgss-${id}-sr-1.png`));
    assert.equal(character.CARDS.length, backgrounds);
    assert.equal(new Set(character.CARDS.map(card => card.id)).size, backgrounds);
    for (const card of character.CARDS) assert.equal(card.url, files.get(card.id.toLowerCase()));
    assert.equal(character.MOBAMAS.length, mobamas);
    assert.deepEqual(character.MOBAMAS.map(c => c.url), sample.files
      .filter(f => f.kind === 'mobamas' && f.title.includes('+')).map(f => f.info.url));
    assert.deepEqual(character.outfitIds, Array.from({ length: outfits }, (_, i) => String(i + 1)));
    for (const [index, outfit] of character.outfitIds.entries()) {
      assert.equal(character.IMG + character.ICONS[index], files.get(`cgss-${id}-icon-${outfit}.png`));
      for (const [pose, path] of character.PETITS[index].entries()) {
        assert.equal(character.IMG + path, files.get(`cgss-${id}-petit-${outfit}-${pose + 1}.png`));
      }
    }
  }
});

test('every available character switches and persists independently of the previous wardrobe', () => {
  let previous = DEFAULT_APPEARANCE;
  for (const character of Object.values(CHARACTERS)) {
    const next = normalizeAppearance({ characterId: character.id }, previous);
    assert.equal(next.characterId, character.id);
    assert.equal(next.cardIndex, character.defaults.cardIndex);
    assert.equal(next.petitIndex, character.defaults.petitIndex);
    assert.equal(next.bg, character.defaults.bg);
    assert.ok(character.PETITS[next.cardIndex][next.petitIndex]);
    assert.deepEqual(restoreAppearance(savedAppearance(next)), next);
    const last = normalizeAppearance({ cardIndex: character.PETITS.length - 1, petitIndex: 3, bg: character.CARDS.at(-1).url }, next);
    assert.equal(last.bg, character.CARDS.at(-1).url);
    assert.deepEqual(restoreAppearance(savedAppearance(last)), last);
    previous = last;
  }
});

test('character changes atomically replace outfit and background, preserving toggles', () => {
  const next = normalizeAppearance({ characterId: 'arisu' }, { ...DEFAULT_APPEARANCE, showSign: false });
  assert.equal(next.cardIndex, 0);
  assert.equal(next.bg, CHARACTERS.arisu.defaults.bg);
  assert.equal(next.showSign, false);
  assert.deepEqual(normalizePreferences(next), next);
  assert.deepEqual(validateHostMessage({ type: 'preferences', preferences: next }).preferences, next);
  const state = new DesktopState(); state.updatePreferences(next);
  assert.deepEqual(state.preferences, next);
  assert.equal(appearancePatch({ characterId: 'arisu' }).bg, next.bg);
  assert.equal(normalizeAppearance({ characterId: 'yukimi' }, next).bg, DEFAULT_APPEARANCE.bg);
});

test('each catalog is complete and cross-character or arbitrary URLs are rejected', () => {
  const urls = allowedImageUrls();
  const all = Object.values(CHARACTERS);
  const icons = all.flatMap(c => c.ICONS);
  assert.equal(icons.length, 1883);
  assert.equal(new Set(icons).size, icons.length);
  assert.equal(all.flatMap(c => c.PETITS.flat()).length, 7532);
  assert.equal(all.flatMap(c => c.CARDS).length, 3752);
  assert.equal(all.flatMap(c => c.MOBAMAS).length, 3446);
  for (const character of all) {
    assert.ok(character.CARDS.length && character.PETITS.length, character.name);
    assert.ok(urls.has(character.SIGN_URL), character.name);
    for (const { url } of [...character.CARDS, ...character.MOBAMAS]) assert.ok(urls.has(url), url);
    assert.equal(character.ICONS.length, character.PETITS.length);
    assert.equal(new Set(character.outfitIds).size, character.PETITS.length);
    for (let cardIndex = 0; cardIndex < character.PETITS.length; cardIndex++) {
      assert.ok(urls.has(character.IMG + character.ICONS[cardIndex]));
      assert.equal(character.PETITS[cardIndex].length, 4);
      for (let petitIndex = 0; petitIndex < 4; petitIndex++) assert.ok(urls.has(spriteUrl({ characterId: character.id, cardIndex, petitIndex })));
    }
  }
  assert.deepEqual(normalizeAppearance({ characterId: 'unknown', showSign: false }), DEFAULT_APPEARANCE);
  const arisu = normalizeAppearance({ characterId: 'arisu', cardIndex: 13, petitIndex: 3, bg: DEFAULT_APPEARANCE.bg });
  assert.equal(arisu.cardIndex, 13); assert.equal(arisu.petitIndex, 3);
  assert.equal(arisu.bg, CHARACTERS.arisu.defaults.bg);
  assert.equal(normalizeAppearance({ bg: 'https://example.com/a' }, arisu).bg, arisu.bg);
});

test('tap lines follow the current outfit, then the character, then the placeholder', () => {
  const fallbacks = [];
  let pools = 0, lines = 0;
  for (const character of Object.values(CHARACTERS)) {
    const common = clickLines(character.id);
    assert.equal(common.length, 19, character.name);
    for (const collected of common) assert.ok(collected.length <= 400, collected);
    for (const outfit of character.outfitIds) {
      const pool = clickLines(character.id, outfit);
      if (pool === common) fallbacks.push([character.id, outfit]);
      else { pools++; lines += pool.length; }
      const line = clickLine(character, outfit, () => 0);
      assert.equal(line, pool[0]);
      assert.equal(typeof line, 'string');
      assert.ok(line.length > 1);
      assert.doesNotMatch(line, /\{\{|\[\[|<[a-z/]/i, line);
      assert.ok(!line.includes('(家具名)'));
      for (const collected of pool) assert.ok(collected.length <= 400, collected);
    }
  }
  assert.deepEqual(fallbacks, ['uzuki', 'chitose', 'chiyo', 'rin', 'hayate', 'mio', 'nagi'].map(id => [id, '1']));
  assert.equal(pools, 1876);
  assert.equal(lines, 95544);
  assert.deepEqual(clickLines('unknown'), []);
  assert.deepEqual(clickLines('unknown', '1'), []);
  assert.equal(clickLine({ id: 'unknown' }, '1'), PLACEHOLDER);
});

test('each character exposes the wiki impression colour plus its own stickers', () => {
  let stamps = 0, animations = 0;
  for (const character of Object.values(CHARACTERS)) {
    const visual = visualOf(character.id);
    assert.match(visual.accent, /^#[0-9a-f]{6}$/);
    assert.match(visual.accentDark, /^#[0-9a-f]{6}$/);
    for (const key of ['stamp', 'anim']) if (visual[key]) assert.match(visual[key], /^https:\/\/patchwiki\.biligame\.com\/images\/imascg\//);
    if (visual.stamp) stamps++;
    if (visual.anim) animations++;
  }
  assert.equal(stamps, 130);
  assert.equal(animations, 151);
  assert.equal(visualOf('yukimi').accent, '#171c8f');
  assert.equal(visualOf('takumi').accent, '#b0008e');
  assert.equal(visualOf('tomoe').accent, '#ab192c');
  assert.deepEqual(visualOf('unknown'), {});
});

test('every character carries the nineteen wiki scenes used by notices', () => {
  const required = ['morning', 'noon', 'night', 'stamina', 'story', 'colleague', 'event', 'gift', 'idle', 'bed',
    'aroma', 'doll', 'dresser', 'treadmill', 'stand', 'pushStamina', 'pushFurniture', 'pushHarvest', 'pushBusiness'];
  for (const character of Object.values(CHARACTERS)) {
    const scenes = scenesOf(character.id);
    assert.deepEqual(Object.keys(scenes), required, character.name);
    for (const [index, scene] of required.entries()) {
      assert.ok(scenes[scene], character.name + ' ' + scene);
      assert.equal(sceneText(character.id, scene), clickLines(character.id)[index], character.name + ' ' + scene);
    }
  }
  assert.deepEqual(scenesOf('unknown'), {});
  assert.equal(sceneText('unknown', 'idle'), '');
});

test('the click picker draws a shuffled bag without repeating a line twice in a cycle', () => {
  let seed = 20261018;
  const random = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const picker = createLinePicker(random);
  const character = CHARACTERS.yukimi, outfit = character.outfitIds[0];
  const pool = clickLines(character.id, outfit);
  assert.ok(pool.length >= 3);
  const order = () => Array.from({ length: pool.length }, () => picker(character, outfit));
  const first = order(), second = order(), third = order();
  for (const cycle of [first, second, third]) {
    assert.equal(new Set(cycle).size, pool.length, 'every line appears once per cycle');
    assert.deepEqual([...cycle].sort(), [...pool].sort(), 'a cycle covers the whole pool');
  }
  assert.notEqual(second[0], first.at(-1), 'a refill never opens with the previous line');
  assert.notEqual(third[0], second.at(-1), 'a refill never opens with the previous line');
  assert.ok(new Set([first.join(), second.join(), third.join()]).size > 1, 'cycles are not the same order');
});

test('the click picker keeps pools apart and falls back to the placeholder', () => {
  const picker = createLinePicker(() => 0.5);
  const character = CHARACTERS.yukimi;
  const first = character.outfitIds[0], last = character.outfitIds.at(-1);
  assert.ok(clickLines(character.id, first).includes(picker(character, first)));
  assert.ok(clickLines(character.id, last).includes(picker(character, last)));
  assert.equal(picker({ id: 'unknown' }, '1'), PLACEHOLDER);
});

test('unknown and retired IDs cannot apply stale outfit, pose or background IDs to Yukimi', () => {
  const previous = normalizeAppearance({ characterId: 'arisu', cardIndex: 2, petitIndex: 1 });
  const legacy = { cardIndex: 3, petitIndex: 2, bg: CHARACTERS.yukimi.CARDS[0].url };
  assert.deepEqual(restoreAppearance(legacy), { ...DEFAULT_APPEARANCE, ...legacy });
  const saved = savedAppearance({ ...DEFAULT_APPEARANCE, ...legacy });
  for (const characterId of ['unknown', 'unavailable:向井拓海', 'unavailable:村上巴']) {
    const invalid = { ...saved, characterId, showSign: false };
    assert.deepEqual(normalizeAppearance(invalid), DEFAULT_APPEARANCE);
    assert.deepEqual(normalizeAppearance(invalid, previous), previous);
    assert.deepEqual(appearancePatch(invalid, previous), {});
    assert.deepEqual(restoreAppearance(invalid), DEFAULT_APPEARANCE);
  }
});

test('saved stable identities round-trip and missing identities fall back safely', () => {
  const appearance = normalizeAppearance({ characterId: 'arisu', cardIndex: 13, petitIndex: 3 });
  assert.deepEqual(restoreAppearance(savedAppearance(appearance)), appearance);
  assert.equal(restoreAppearance({ cardIndex: 3 }).characterId, 'yukimi');
  const saved = savedAppearance(appearance);
  saved.cardIndex = 2; saved.bg = 'https://example.com/old';
  assert.deepEqual(restoreAppearance(saved), appearance);
  saved.outfitId = 'removed'; saved.backgroundId = 'removed';
  assert.equal(restoreAppearance(saved).cardIndex, 0);
  assert.equal(restoreAppearance(saved).bg, CHARACTERS.arisu.defaults.bg);
});
