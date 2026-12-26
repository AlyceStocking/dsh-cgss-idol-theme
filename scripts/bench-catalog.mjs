// node scripts/bench-catalog.mjs [checkout] — fresh V8 process per sample.
// Measures the shipped data block, not image transfers, React or a DSH startup.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';

const script = fileURLToPath(import.meta.url);
const root = resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url)));
const client = readFileSync(resolve(root, 'lib/client.js'), 'utf8');
if (process.argv[3] === '--sample') {
  const data = client.match(/\/\/ BEGIN YUKIMI_ASSETS[^\n]*\n([\s\S]*?)\/\/ END YUKIMI_ASSETS/)[1];
  const context = vm.createContext({});
  const source = data + '\n({CHARACTER_LIST, getCharacter, normalizeAppearance, clickLines, visualOf})';
  global.gc();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  const api = new vm.Script(source).runInContext(context);
  api.visualOf('yukimi');
  const initMs = performance.now() - start;
  global.gc();
  const heapKiB = (process.memoryUsage().heapUsed - before) / 1024;
  const switchStart = performance.now();
  const prefs = api.normalizeAppearance({ characterId: 'arisu' });
  const idol = api.getCharacter(prefs.characterId);
  const visual = api.visualOf(idol.id);
  const firstSwitchMs = performance.now() - switchStart;
  const clickStart = performance.now();
  const lines = api.clickLines(idol.id, idol.outfitIds[0]);
  const firstLinesMs = performance.now() - clickStart;
  assert.equal(api.CHARACTER_LIST.length, 190);
  assert.equal(idol.id, 'arisu');
  assert.ok(lines.length && visual.palette && prefs.bg);
  console.log(JSON.stringify({ initMs, heapKiB, firstSwitchMs, firstLinesMs }));
} else {
  const samples = Array.from({ length: 9 }, () => JSON.parse(execFileSync(process.execPath,
    ['--expose-gc', script, root, '--sample'], { encoding: 'utf8', timeout: 15000 })));
  const medians = Object.fromEntries(Object.keys(samples[0]).map(key => [key,
    Number(samples.map(s => s[key]).sort((a,b) => a - b)[Math.floor(samples.length / 2)].toFixed(3))]));
  console.log(JSON.stringify({ node: process.version, samples: samples.length,
    bytes: Buffer.byteLength(client), gzipBytes: gzipSync(client).length, medians }));
}
