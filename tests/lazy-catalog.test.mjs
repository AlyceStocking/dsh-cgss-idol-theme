import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { clickLines } from '../lib/characters.js';

test('offline Web search does not open other idols, outfits or speech pools', () => {
  const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  const data = client.match(/\/\/ BEGIN YUKIMI_ASSETS[^\n]*\n([\s\S]*?)\/\/ END YUKIMI_ASSETS/)[1];
  // Observe reads in a fresh realm; production code needs no debug counters.
  const reads = [];
  const api = vm.runInNewContext(`
    const define = Object.defineProperty;
    Object.defineProperty = (target, key, descriptor) => {
      const get = descriptor.get;
      if (get) descriptor.get = () => { reads.push([target, key]); return get(); };
      return define(target, key, descriptor);
    };
    ${data}
    ({ CHARACTERS, CHARACTER_SERIFU, CHARACTER_LIST, matchesCharacter, getCharacter, clickLines })
  `, { reads });
  assert.equal(api.CHARACTER_LIST.filter(c => api.matchesCharacter(c, 'Tachibana Arisu')).length, 1);
  assert.equal(reads.length, 1);
  assert.equal(reads[0][0], api.CHARACTERS);
  assert.equal(reads[0][1], 'yukimi');
  reads.length = 0;
  const selected = api.getCharacter('arisu');
  assert.equal(reads.length, 1);
  assert.equal(reads[0][0], api.CHARACTERS);
  assert.equal(reads[0][1], 'arisu');
  assert.equal(api.getCharacter('arisu'), selected);
  reads.length = 0;
  const outfit = selected.outfitIds[0];
  const pool = api.clickLines('arisu', outfit);
  assert.deepEqual(reads.map(([, id]) => id), ['arisu', outfit]);
  assert.equal(reads[0][0], api.CHARACTER_SERIFU);
  assert.equal(api.clickLines('arisu', outfit), pool);
  assert.deepEqual([...pool], clickLines('arisu', outfit));
});
