// Explicit offline build step; the pet never requests wiki pages at runtime.
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import source from '../research/roster/index.json' with { type: 'json' };
const { roster } = source;

const previous = process.argv.includes('--missing') ? (await import('../desktop/profiles.js')).profiles : {};
const missing = roster.filter(({ page }) => !previous[page]?.birthday || !previous[page].home || !previous[page].hobby);
const pages = new Map();
for (let i = 0; i < missing.length; i += 20) {
  if (i) await delay(1000);
  const titles = missing.slice(i, i + 20).map(row => row.page).join('|');
  const url = new URL('https://wiki.biligame.com/imascg/api.php');
  url.search = new URLSearchParams({ action: 'query', prop: 'revisions', rvprop: 'ids|content', titles, format: 'json', formatversion: '2' });
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Wiki batch ${i}: ${response.status}`);
  const data = await response.json();
  for (const page of data.query.pages) pages.set(page.title, page.revisions?.[0]);
}
const profiles = {};
for (const { page, group } of roster) {
  const revision = pages.get(page);
  if (!pages.has(page) && previous[page]) { profiles[page] = previous[page]; continue; }
  if (!revision?.content) throw new Error(`Missing page: ${page}`);
  const info = revision.content.replace(/<ref>.*?<\/ref>/gis, '').replace(/<!--.*?-->/gs, '');
  const field = key => {
    const raw = info.match(new RegExp(`\\|[ \\t]*${key}[ \\t]*=(.*?)(?=\\| *[^|={}]+?=|$)`, 'm'))?.[1] ?? '';
    const value = raw.replace(/<del>.*?<\/del>/gi, '').replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
      .replace(/\{\{color\|[^|]+\|([^{}]+)\}\}/gi, '$1').replace(/\{\{ruby\|([^|]+)\|[^{}]+\}\}/gi, '$1')
      .replace(/\{\{黑幕\|[^{}]*\}\}/g, '').replace(/'{2,5}/g, '').trim();
    if (!value || value.length > 42 || /[<>|{}\[\]\x00-\x1f]/.test(value)) { console.warn(page, key, raw.slice(0, 80)); return null; }
    return value;
  };
  const birthday = field('生日');
  profiles[page] = { group, birthday: /^\d{1,2}月\d{1,2}日$/.test(birthday) ? birthday : null, home: field('出身'), hobby: field('兴趣'), revision: revision.revid };
}
if (Object.values(profiles).some(p => !p.birthday || !p.home || !p.hobby || !p.revision)) throw new Error('Incomplete profiles; previous snapshot preserved');
const rows = Object.entries(profiles).map(([name, info]) => `  ${JSON.stringify(name)}: ${JSON.stringify(info)},`);
const output = new URL('../desktop/profiles.js', import.meta.url);
const content = `// Generated from BWiki by scripts/collect-desktop-profiles.mjs; see docs/desktop-companion.md.\nexport const profiles = {\n${rows.join('\n')}\n};\n`;
if (process.argv.includes('--check')) {
  if (content !== await readFile(output, 'utf8')) throw new Error('Generated profiles differ from the saved snapshot');
} else await writeFile(output, content);
console.log('Collected', rows.length);
