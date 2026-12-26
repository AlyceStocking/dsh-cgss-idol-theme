import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTERS, sceneText } from '../lib/characters.js';
import { desktopOptions, displayedNotices, rooms, sizes, profileLines, layoutDesktop, pointHitsRegions } from '../desktop/logic.js';
import { profiles } from '../desktop/profiles.js';
import source from '../research/roster/index.json' with { type: 'json' };

test('personal fields match roster, all six room actions resolve for every playable idol', () => {
  const characters = Object.values(CHARACTERS);
  assert.equal(source.roster.length, 190);
  assert.deepEqual(new Set(characters.map(c => c.name)), new Set(source.roster.map(c => c.page)));
  assert.equal(Object.keys(profiles).length, source.roster.length);
  for (const { page, group } of source.roster) {
    const p = profiles[page];
    assert.equal(p.group, group);
    assert.ok(Number.isInteger(p.revision) && p.revision > 0);
    const [, month, day] = p.birthday.match(/^(\d+)月(\d+)日$/).map(Number);
    const date = new Date(2024, month - 1, day);
    assert.equal(profileLines(page, date)[1], `今天生日！  ${p.birthday}`);
    for (const value of [p.home, p.hobby]) {
      assert.ok(value?.trim(), page);
      assert.doesNotMatch(value, /[{}<>|]|''/);
    }
  }
  assert.deepEqual(Object.keys(rooms), ['bed', 'aroma', 'doll', 'dresser', 'treadmill', 'stand']);
  for (const { name } of characters) assert.equal(profileLines(name).length, 4);
  for (const key of Object.keys(rooms)) {
    const texts = characters.map(({ id, name }) => {
      const text = sceneText(id, key);
      assert.ok(text?.trim(), `${name}: ${key}`);
      assert.doesNotMatch(text, /\((家具名|营业名)\)|[{}<>]/, `${name}: ${key}`);
      return text;
    });
    assert.equal(texts.length, 190);
    assert.equal(new Set(texts).size, key === 'doll' ? 189 : 190, key);
  }
});

test('desktop-only options preserve valid choices and reject corrupt saved values', () => {
  const valid = { size: 96, talkMinutes: 0, privacy: true };
  assert.deepEqual(desktopOptions(valid), valid);
  assert.deepEqual(desktopOptions({ size: -1, talkMinutes: '0', privacy: 1 }), desktopOptions());
  assert.deepEqual(desktopOptions(null), { size: 170, talkMinutes: 10, privacy: false });
});

test('private projection hides interpolated title and original text without losing navigation or mutating queue', () => {
  const entry = { id: 'a', sessionId: 's', title: 'secret', text: '「secret」', kind: 'approval', persistent: true };
  const snapshot = { persistent: [entry], transient: { ...entry, id: 'b', kind: 'completed', persistent: false }, queuedCount: 2 };
  const hidden = displayedNotices(snapshot, true);
  assert.doesNotMatch(JSON.stringify(hidden), /secret/);
  assert.equal(hidden.persistent[0].sessionId, 's');
  assert.equal(hidden.transient.id, 'b');
  assert.equal(displayedNotices(snapshot, false).transient.text, '「secret」');
});

test('all pet sizes stay inside negative-coordinate displays and scale the alpha hit test', () => {
  const area = { x: -1280, y: 0, width: 1280, height: 720 };
  for (const size of sizes) {
    const { pet, bounds } = layoutDesktop({ x: -10, y: 710 }, [area], size);
    assert.equal(pet.width, size);
    assert.equal(bounds.x + pet.x + size, 0);
    assert.equal(bounds.y + pet.y + size, 720);
    const mask = { width: 2, height: 1, alpha: [0, 255] };
    for (const part of [0.25, 0.75]) assert.equal(pointHitsRegions({ x: pet.x + size * part, y: pet.y + 1 }, [{ ...pet, sprite: true }], mask), part > 0.5);
  }
});
