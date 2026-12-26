import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHARACTER_LIST, DEFAULT_APPEARANCE, createWardrobe, getCharacter, loadLooks,
  normalizeAppearance, recallAppearance, restoreAppearance, savedAppearance, savedLook,
} from '../lib/characters.js';
import { loadTheme } from './helpers/theme-harness.mjs';

function memoryStorage() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
const disabledStorage = {
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('quota'); },
};
const outfit = (id, index, pose, card) => ({
  characterId: id, cardIndex: index, petitIndex: pose, bg: getCharacter(id).CARDS[card].url,
});
const momoka = outfit('momoka', 3, 2, 4), arisu = outfit('arisu', 1, 3, 1);
const appearance = theme => normalizeAppearance(theme.preferences.getSnapshot());

test('the avatar index uses the matching thumbnail without changing any character identity', () => {
  for (const entry of CHARACTER_LIST) {
    const character = getCharacter(entry.id);
    assert.equal(character.id, entry.id);
    assert.equal(entry.avatar, character.IMG + character.ICONS[0]);
  }
});

test('all character looks survive switching, serialization and restoration without copying visibility or private preferences', () => {
  const looks = loadLooks();
  for (const { id } of CHARACTER_LIST) {
    const character = getCharacter(id);
    const last = outfit(id, character.PETITS.length - 1, 3, character.CARDS.length - 1);
    looks[id] = savedLook({ ...last, showSign: true, size: 280, hidden: true });
    assert.deepEqual(Object.keys(looks[id]), ['outfitId', 'poseId', 'backgroundId']);
  }
  const disk = loadLooks(JSON.parse(JSON.stringify(looks)));
  let current = { ...DEFAULT_APPEARANCE, showSign: false, showMobamas: true };
  for (const { id } of [...CHARACTER_LIST].reverse()) {
    current = recallAppearance({ characterId: id }, current, disk);
    assert.equal(current.characterId, id);
    assert.equal(current.showSign, false);
    assert.equal(current.showMobamas, true);
    assert.deepEqual(savedLook(current), looks[id]);
  }
});

test('v3 current look migrates; removed IDs and malformed objects cannot leak across characters or crash restoration', () => {
  const prior = savedAppearance(normalizeAppearance(momoka));
  const looks = loadLooks({ unknown: prior, ['__proto__']: prior, momoka: { ...prior, private: true }, arisu: { ...prior, poseId: {} } });
  assert.deepEqual(Object.keys(looks), ['momoka']);
  assert.deepEqual(looks.momoka, savedLook(momoka));
  assert.deepEqual(recallAppearance({ characterId: 'momoka' }, DEFAULT_APPEARANCE, looks), normalizeAppearance(momoka));
  assert.deepEqual(recallAppearance({ ...momoka, cardIndex: 1, petitIndex: 0 }, DEFAULT_APPEARANCE, looks), normalizeAppearance({ ...momoka, cardIndex: 1, petitIndex: 0 }));
  for (const poseId of ['removed', '5', null, { toString: 1 }, []]) assert.equal(restoreAppearance({ ...prior, poseId }).petitIndex, 0);
  for (const characterId of [['momoka'], '__proto__', { toString: 1 }]) assert.deepEqual(restoreAppearance({ ...prior, characterId }), DEFAULT_APPEARANCE);
  const lost = { ...prior, outfitId: '999', backgroundId: 'https://example.com/stale.png' };
  assert.deepEqual(recallAppearance({ characterId: 'momoka' }, DEFAULT_APPEARANCE, { momoka: lost }), normalizeAppearance({ characterId: 'momoka' }));
});

test('Web without a Host remembers A → B → A, survives refresh, and never persists window state', () => {
  const localStorage = memoryStorage();
  const reload = () => loadTheme({ browserWindow: { localStorage } });
  const first = reload();
  first.update(momoka);
  first.update({ ...arisu, showSign: false });
  first.update({ characterId: 'momoka' });
  assert.deepEqual(appearance(first), { ...normalizeAppearance(momoka), showSign: false });
  first.resize(false);
  first.dispose();
  for (const raw of localStorage.data.values()) assert.doesNotMatch(raw, /compact|desktopActive|petitIndex|cardIndex/);
  const after = reload();
  assert.deepEqual(appearance(after), { ...normalizeAppearance(momoka), showSign: false });
  assert.equal(after.preferences.getSnapshot().compact, false);
  after.update({ characterId: 'arisu' });
  assert.deepEqual(appearance(after), { ...normalizeAppearance(arisu), showSign: false });
  after.dispose();
});

test('blocked or malformed persistence leaves a usable in-memory wardrobe and appearance', () => {
  for (const browserWindow of [{ localStorage: disabledStorage }, {}, { localStorage: { getItem: () => '{bad', setItem: disabledStorage.setItem } }]) {
    const theme = loadTheme({ browserWindow });
    theme.update(momoka);
    theme.update(arisu);
    theme.update({ characterId: 'momoka' });
    assert.deepEqual(appearance(theme), normalizeAppearance(momoka));
    theme.dispose();
    const wardrobe = createWardrobe(browserWindow.localStorage);
    wardrobe.save(momoka, 0);
    assert.equal(wardrobe.isTemporary('momoka'), true);
    wardrobe.toggle('momoka', '2');
    assert.equal(wardrobe.get('momoka').presets[0].bg, momoka.bg);
    assert.deepEqual(wardrobe.get('momoka').favorites, ['2']);
  }
});

test('three separate slots and favorite outfits use stable IDs, survive reload and cannot carry visibility flags', () => {
  const storage = memoryStorage(), book = createWardrobe(storage);
  for (let slot = 0; slot < 3; slot++) book.save({ ...momoka, petitIndex: slot, showSign: false }, slot);
  book.save(arisu, 1);
  assert.equal(book.isTemporary('arisu'), false);
  book.toggle('momoka', '1');
  book.toggle('momoka', '999');
  book.toggle('arisu', '2');
  const reopened = createWardrobe(storage);
  const read = reopened.get('momoka');
  assert.deepEqual(read.favorites, ['1']);
  assert.deepEqual(read.presets.map(p => p.petitIndex), [0, 1, 2]);
  assert.deepEqual(read.presets[0], { cardIndex: 3, petitIndex: 0, bg: momoka.bg });
  assert.deepEqual(reopened.get('arisu').favorites, ['2']);
  reopened.save({ ...momoka, petitIndex: 3 }, 0);
  reopened.save(momoka, 3);
  reopened.clear('momoka', 2);
  assert.deepEqual(book.get('momoka').presets.map(p => p?.petitIndex), [3, 1, undefined]);
  assert.deepEqual(book.toggle('momoka', '1').favorites, []);
  assert.doesNotMatch(storage.getItem(book.key('momoka')), /cardIndex|petitIndex|showSign/);
  storage.setItem(book.key('arisu'), JSON.stringify({ favorites: ['2', '2', '950'], presets: [{ ...savedLook(arisu), backgroundId: 'https://example.org' }, { poseId: [] }] }));
  const repaired = book.get('arisu');
  assert.deepEqual(repaired.favorites, ['2']);
  assert.equal(repaired.presets[0].bg, getCharacter('arisu').defaults.bg);
  assert.equal(repaired.presets[1], null);
});

test('retrying a failed star or clear merges only those changes, never a stale copy of another tab’s slots', () => {
  const storage = memoryStorage(), a = createWardrobe(storage), b = createWardrobe(storage);
  a.save(momoka, 0);
  const write = storage.setItem;
  storage.setItem = disabledStorage.setItem;
  a.clear('momoka', 0);
  a.toggle('momoka', '2');
  storage.setItem = write;
  b.save({ ...momoka, petitIndex: 3 }, 1);
  b.toggle('momoka', '4');
  assert.equal(a.get('momoka').presets[1].petitIndex, 3);
  a.toggle('momoka', '3');
  assert.equal(a.isTemporary('momoka'), false);
  assert.deepEqual(b.get('momoka').favorites, ['2', '3', '4']);
  assert.equal(b.get('momoka').presets[0], null);
  assert.equal(b.get('momoka').presets[1].petitIndex, 3);
  const read = storage.getItem;
  storage.getItem = disabledStorage.getItem;
  assert.equal(a.toggle('momoka', '5').presets[1].petitIndex, 3);
  assert.equal(a.isTemporary('momoka'), true);
  storage.getItem = read;
  assert.equal(b.get('momoka').presets[1].petitIndex, 3);
  assert.deepEqual(b.get('momoka').favorites, ['2', '3', '4']);
});
