// Build the approved 190-idol scope from checked-in metadata; no network at build time.
import { readFile, writeFile } from 'node:fs/promises';
import { identityOf, paletteOf } from './palette.mjs';
const directory = new URL('../research/roster/', import.meta.url);
const { roster } = JSON.parse(await readFile(new URL('index.json', directory), 'utf8'));
const { characters: outfitIcons } = JSON.parse(await readFile(new URL('outfit-icons.json', directory), 'utf8'));
const root = 'https://patchwiki.biligame.com/images/imascg/';
const characters = {}, characterLines = {}, characterSerifu = {}, characterVisual = {}, characterScenes = {}, issues = [], unavailable = [];
// Optional metadata collected by the audit scripts; the build stays offline.
let dialogue = {}, serifu = {}, visual = {};
try { dialogue = JSON.parse(await readFile(new URL('lines.json', directory), 'utf8')).lines ?? {}; } catch { /* no common dialogue collected yet */ }
try { serifu = JSON.parse(await readFile(new URL('serifu.json', directory), 'utf8')).blocks ?? {}; } catch { /* no per-outfit dialogue collected yet */ }
try { visual = JSON.parse(await readFile(new URL('visual.json', directory), 'utf8')).characters ?? {}; } catch { /* no accent or sticker metadata yet */ }
const visualOf = person => {
  const entry = visual[person.page];
  const identity = identityOf(person, entry?.colour?.toLowerCase());
  const palette = paletteOf(identity);
  const stamp = (entry.stamps ?? []).find(file => /Mobamas贴纸/.test(file.label) && file.size < 200 * 1024) ?? (entry.stamps ?? [])[0];
  const anim = (entry.anims ?? []).find(file => /\.gif$/i.test(file.title) && file.size <= 160 * 1024) ?? null;
  return { accent: identity.primary, accentDark: palette.dark.brand, palette, ...(stamp?.url ? { stamp: stamp.url } : {}), ...(anim?.url ? { anim: anim.url } : {}) };
};
const linesOf = person => (dialogue[person.page] ?? []).map(entry => entry?.text).filter(text => typeof text === 'string' && text.length > 1 && text.length <= 120);
const scenesOf = person => Object.fromEntries((dialogue[person.page] ?? []).filter(entry => entry?.scene && typeof entry.text === 'string' && entry.text.length > 1).map(entry => [entry.scene, entry.text]));
const serifuOf = person => Object.fromEntries((serifu[person.page] ?? []).filter(entry => Array.isArray(entry?.lines) && entry.lines.length).map(entry => [String(entry.outfit), entry.lines.filter(text => typeof text === 'string' && text.length > 0 && text.length <= 400)]));
const defer = (person, issue) => { issues.push({ name: person.page, issue, unavailable: true }); unavailable.push({ id: 'unavailable:' + person.page, name: person.page, search: '', available: false }); };
const aliases = { arisu: 'tachibana arisu 橘ありす' };
const trusted = file => file?.info?.url?.startsWith(root) && /^image\//.test(file.info.mime);
for (const person of roster) {
  const visualEntry = visualOf(person); // Validate even if the artwork is incomplete.
  const sample = JSON.parse(await readFile(new URL(encodeURIComponent(person.page) + '.json', directory), 'utf8'));
  if (sample.error) { defer(person, sample.error); continue; }
  const { files, stem, id } = sample;
  const mapping = outfitIcons[person.page];
  if (mapping && mapping.revision !== sample.revision) throw Error(`Recheck outfit icons for ${person.page} at revision ${sample.revision}`);
  const excluded = files.filter(file => !trusted(file)).map(file => file.title);
  if (excluded.length) issues.push({ name: person.page, issue: 'Missing image metadata', files: excluded });
  const available = files.filter(trusted);
  const sprites = available.filter(file => file.kind === 'petit');
  const candidates = [...new Set(files.filter(file => file.kind === 'petit').map(file => file.outfit))].sort((a,b) => a-b);
  // Kyoko shipped with 1–9, 11–14. Keep every legacy cardIndex, then insert 10 before any future outfits.
  if (id === 'kyoko' && candidates.includes(10)) {
    candidates.splice(candidates.indexOf(10), 1);
    candidates.splice(13, 0, 10);
  }
  const outfits = [];
  for (const outfit of candidates) {
    const poses = sprites.filter(file => file.outfit === outfit).sort((a,b) => a.pose-b.pose);
    // BWiki's 卡牌头像N can use a different file number; poses and dialogue still use N.
    const number = mapping?.iconNumbers?.[outfit - 1] ?? outfit;
    const title = `CGSS-${stem}-icon-${number}.png`.toLowerCase();
    const icon = mapping?.extraIcons?.[outfit] ?? available.find(file => file.title.toLowerCase() === title);
    const validIcon = trusted(icon) && icon.kind === 'icon' && icon.info.mime === 'image/png' && icon.info.width === 124 && icon.info.height === 124;
    if (!validIcon || poses.length !== 4 || poses.some((file,index) => file.pose !== index + 1 || file.info.width !== 256 || file.info.height !== 256)) {
      issues.push({ name: person.page, issue: !validIcon ? 'Missing or nonstandard outfit icon; excluded' : 'Incomplete or nonstandard poses; excluded', outfit }); continue;
    }
    outfits.push({ id: String(outfit), icon: icon.info.url.slice(root.length), poses: poses.map(file => file.info.url.slice(root.length)) });
  }
  const cards = available.filter(file => file.kind === 'background').sort((a,b) => a.title.localeCompare(b.title, 'en', { numeric: true }));
  if (!outfits.length || !cards.length) { defer(person, 'No complete outfit or background'); continue; }
  const signature = available.find(file => file.kind === 'signature')?.info.url ?? null;
  if (!signature) issues.push({ name: person.page, issue: 'Signature unavailable; overlay hidden' });
  if (Object.hasOwn(characters, id)) throw Error(`Duplicate stable character identity: ${id}`);
  const character = {
    id, name: sample.page, group: person.group, search: [sample.roman, stem, aliases[id] ?? ''].join(' '),
    SIGN_URL: signature, ICONS: outfits.map(item => item.icon), PETITS: outfits.map(item => item.poses), outfitIds: outfits.map(item => item.id),
    CARDS: cards.map(file => ({ id: file.title, label: file.title.replace(`CGSS-${stem}-`, '').replace('.png', ''), url: file.info.url })),
    MOBAMAS: available.filter(file => file.kind === 'mobamas' && file.title.includes('+')).map(file => ({ label: file.title.replace(`CG-${stem}-`, '').replace(/\.jpe?g$/i, ''), url: file.info.url })),
    defaults: { cardIndex: 0, petitIndex: 0, bg: cards[0].info.url },
  };
  const lines = linesOf(person);
  if (lines.length) characterLines[id] = lines;
  // Only keep dialogue for outfits that survived the catalog checks above.
  const availableOutfits = new Set(outfits.map(item => item.id));
  const scenes = scenesOf(person);
  if (Object.keys(scenes).length) characterScenes[id] = scenes;
  const outfitLines = Object.fromEntries(Object.entries(serifuOf(person)).filter(([outfit]) => availableOutfits.has(outfit)));
  if (Object.keys(outfitLines).length) characterSerifu[id] = outfitLines;
  characterVisual[id] = visualEntry;
  // Preserve Yukimi's established ordering/defaults and legacy preferences.
  if (id !== 'yukimi') characters[id] = character;
}
if (roster.length !== 190) throw Error('Expected the approved 190-idol scope');
const modulePath = new URL('../lib/characters.js', import.meta.url);
const source = (await readFile(modulePath, 'utf8')).replaceAll('\r\n', '\n');
// Only the searchable index is eager. Keep independent factories for artwork,
// palette, scenes and dialogue: e.g. the desktop image allowlist needs no speech.
const json = JSON.stringify;
const deferred = (values, format = json) => '{\n' + Object.entries(values)
  .map(([id, value]) => `${json(id)}: () => (${format(value)})`).join(',\n') + '\n}';
// Put only the avatar path in the search index. Opening the picker must not
// execute all 190 artwork factories (or create all the card URLs).
const index = Object.values(characters).map(({ id, name, search, ICONS }) => ({ id, name, search, avatar: ICONS[0] }));
const artwork = ({ group, SIGN_URL, ICONS, PETITS, outfitIds, CARDS, MOBAMAS }) => json({
  group, SIGN_URL, ICONS, PETITS, outfitIds,
  CARDS: CARDS.map(({ id, label, url }) => [id, label, url.slice(root.length)]),
  MOBAMAS: MOBAMAS.map(({ label, url }) => [label, url.slice(root.length)]),
});
// Keep the original common-line order even if a future scene is missing/repeated.
const commonOverrides = Object.fromEntries(Object.entries(characterLines)
  .filter(([id, lines]) => json(lines) !== json(Object.values(characterScenes[id] ?? {}))));
const speech = outfits => 'lazyCatalog(' + deferred(outfits, lines =>
  lines.some(line => line.includes('\n')) ? json(lines) : `${json(lines.join('\n'))}.split("\\n")`) + ')';
const generated = [
  '// BEGIN CHARACTER_DATA',
  `const CHARACTER_INDEX = ${json(index)};`,
  `const UNAVAILABLE_CHARACTERS = ${json(unavailable)};`,
  `const ARTWORK = ${deferred(characters, artwork)};`,
  `const CHARACTER_VISUAL = lazyCatalog(${deferred(characterVisual)});`,
  `const CHARACTER_SCENES = lazyCatalog(${deferred(characterScenes)});`,
  `const COMMON_OVERRIDES = ${json(commonOverrides)};`,
  `const CHARACTER_SERIFU = lazyCatalog(${deferred(characterSerifu, speech)});`,
  '// END CHARACTER_DATA',
].join('\n');
const result = source.replace(/\/\/ BEGIN CHARACTER_DATA[\s\S]*?\/\/ END CHARACTER_DATA/, () => generated);
const reportPath = new URL('coverage.json', directory);
const report = JSON.stringify({ scope: 190, available: Object.keys(characters).length + 1, issues }, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (source !== result || (await readFile(reportPath, 'utf8')).replaceAll('\r\n', '\n') !== report) throw Error('Character catalog/coverage is stale');
} else { await writeFile(modulePath, result); await writeFile(reportPath, report); }
console.log(`Catalog: ${Object.keys(characters).length + 1}/190; recorded exceptions: ${issues.length}`);
