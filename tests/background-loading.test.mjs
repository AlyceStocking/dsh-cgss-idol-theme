import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARDS } from '../lib/assets.js';
import { CHARACTERS, DEFAULT_APPEARANCE } from '../lib/characters.js';
import { loadTheme } from './helpers/theme-harness.mjs';

const initial = DEFAULT_APPEARANCE.bg;
const [a, b, c, d] = CARDS.map(card => card.url);
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup(t, { decode = true, rpc, connection } = {}) {
  const images = [], listeners = new Map();
  class Image {
    constructor() {
      images.push(this);
      this.decodes = 0;
      if (decode) this.decode = () => {
        this.decodes++;
        return new Promise((resolve, reject) => { this.succeed = resolve; this.fail = reject; });
      };
    }
    removeAttribute(name) { if (name === 'src') this.src = ''; }
    async finish() { this.onload(); this.succeed?.(); await settle(); }
  }
  const theme = loadTheme({ rpc, connection, browserWindow: {
    Image,
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
  } });
  t.after(theme.dispose);
  const select = bg => theme.update({ bg });
  const shown = () => {
    const styles = [...theme.styles].map(tag => tag.textContent);
    // Include the overlay too: an eager CSS URL there would bypass preloading.
    styles.push(theme.render().children[3]?.children[0]);
    const urls = [...styles.join('\n').matchAll(/--yukimi-bg:\s*url\("([^"]+)"\)/g)];
    assert.ok(urls.length <= 1, 'only one layer owns the visible background');
    return urls[0]?.[1];
  };
  return { theme, images, listeners, select, shown };
}

test('first load and a failed first card leave the readable surface, not an eager fallback URL', async t => {
  const { theme, images, listeners, shown } = setup(t);
  const css = [...theme.styles][0].textContent;
  assert.ok(css.includes('background-image: var(--yukimi-bg, none)'), 'do not load a default URL before decoding');
  assert.match(css, /body \{\s*background-color: var\(--dsw-alias-bg-layer-1, #eef2fa\)/);
  assert.match(css, /body\[data-ds-dark-theme\] \{\s*background-color: var\(--dsw-alias-bg-layer-1, #0d1026\)/);
  assert.equal(shown(), undefined);
  assert.equal(images[0].src, initial);
  images[0].onerror();
  assert.equal(shown(), undefined);
  assert.equal(theme.timeouts.size, 0);
  theme.resize(false);
  theme.update({ showSign: false });
  assert.equal(images.length, 1, 'unrelated preference changes do not hammer a broken URL');
  listeners.get('online')();
  listeners.get('online')();
  assert.equal(images.length, 2);
  assert.equal(images[1].src, initial);
  await images[1].finish();
  assert.equal(shown(), initial);
});

test('load alone does not switch; 404, decode rejection and exceptions retain the last good card', async t => {
  const { theme, images, select, shown } = setup(t);
  await images[0].finish();
  select(a);
  assert.equal(theme.preferences.getSnapshot().bg, a);
  assert.equal(shown(), initial);
  images[1].onerror();
  assert.equal(shown(), initial);
  select(a);
  images[2].onload();
  assert.equal(images[2].decodes, 1);
  assert.equal(shown(), initial);
  images[2].fail(new Error('bad pixels'));
  await settle();
  assert.equal(shown(), initial);
  select(a);
  images[3].decode = () => { throw new Error('decoder unavailable'); };
  await images[3].onload();
  assert.equal(shown(), initial);
  select(a);
  await images[4].finish();
  assert.equal(shown(), a);
  assert.equal(theme.timeouts.size, 0);
});

test('rapid A → B → A shares the pending decode and stale arrivals cannot repaint', async t => {
  const { theme, images, select, shown } = setup(t);
  select(a);
  images[1].onload();
  select(b);
  select(a);
  select(a);
  theme.update({ showMobamas: true });
  select('https://example.invalid/not-a-card.png');
  assert.deepEqual(images.map(image => image.src), [initial, a, b]);
  await images[2].finish();
  assert.equal(shown(), undefined);
  images[1].succeed();
  await settle();
  assert.equal(shown(), a);
  await images[0].finish();
  assert.equal(shown(), a);
  select(b);
  assert.equal(shown(), b);
  select(a);
  assert.equal(shown(), a);
  assert.deepEqual(images.map(image => image.decodes), [1, 1, 1]);
  assert.equal(theme.timeouts.size, 0);
});

test('an online event racing with a network error allows one retry only for the current selection', async t => {
  const { images, select, listeners, shown } = setup(t);
  await images[0].finish();
  select(a);
  listeners.get('online')();
  select(b);
  images[1].onerror();
  assert.equal(images.length, 3, 'do not retry an obsolete selection');
  listeners.get('online')();
  listeners.get('online')();
  assert.equal(images.length, 3, 'do not duplicate the in-flight load');
  images[2].onerror();
  assert.equal(images[3].src, b);
  images[3].onerror();
  assert.equal(images.length, 4, 'a persistent 404 must not spin');
  assert.equal(shown(), initial);
});

test('expired network and decode callbacks cannot complete or cancel a retry of the same URL', async t => {
  const { theme, images, select, shown } = setup(t);
  await images[0].finish();
  select(a);
  const lateLoad = images[1].onload, lateError = images[1].onerror;
  await theme.fireTimeouts();
  assert.equal(images[1].src, '');
  select(a);
  images[2].onload();
  await theme.fireTimeouts();
  select(a);
  lateLoad(); lateError(); images[2].succeed();
  await settle();
  assert.equal(shown(), initial);
  assert.equal(images[1].decodes, 0);
  assert.equal(theme.timeouts.size, 1);
  await images[3].finish();
  assert.equal(shown(), a);
});

test('bounded cache evicts the least recently used card while protecting the visible image', async t => {
  const { theme, images, select, shown } = setup(t);
  await images[0].finish();
  for (const url of [a, b, c]) {
    select(url);
    await images.at(-1).finish();
  }
  select(initial);
  select(d);
  assert.equal(images[1].src, '', 'A is older than the revisited initial card');
  assert.equal(images[2].src, b);
  for (const { url } of CARDS.slice(4, 20)) {
    select(url);
    assert.ok(images.filter(image => image.src).length <= 4);
    assert.ok(theme.timeouts.size <= 3);
  }
  assert.equal(shown(), initial);
  assert.equal(images[0].src, initial);
  assert.equal(images[4].onload, null);
  assert.equal(images[4].onerror, null);
  await images.at(-1).finish();
  assert.equal(shown(), CARDS[19].url);
});

test('Host character switches keep requested preferences and signature independent from image failure', async t => {
  const calls = [];
  let preferences = DEFAULT_APPEARANCE;
  const rpc = { async call(channel, endpoint) {
    calls.push([channel, endpoint]);
    return { ok: true, value: { active: true, preferences } };
  } };
  let refresh;
  const connection = { generation: { subscribe(fn) { refresh = fn; return () => { refresh = undefined; }; } } };
  const { theme, images, select, shown } = setup(t, { rpc, connection });
  await theme.tick();
  await images[0].finish();
  preferences = { characterId: 'arisu' };
  refresh();
  await theme.tick();
  images[1].onerror();
  refresh();
  await theme.tick();
  assert.equal(images.length, 2, 'Host snapshots must not retry failed artwork');
  assert.equal(shown(), initial);
  const prefs = theme.preferences.getSnapshot();
  assert.equal(prefs.bg, CHARACTERS.arisu.defaults.bg);
  assert.equal(theme.render().children[0].props.characterId, 'arisu');
  assert.equal(theme.render().children[1], null, 'desktop still owns the pet');
  select(prefs.bg);
  await images[2].finish();
  assert.equal(shown(), prefs.bg);
  assert.equal(theme.preferences.getSnapshot(), prefs);
  assert.ok(calls.length > 0 && calls.every(([channel, endpoint]) => channel === '/yukimi' && endpoint === 'state'));
});

test('without Image.decode the load event is the compatibility boundary', t => {
  const { images, select, shown } = setup(t, { decode: false });
  images[0].onload();
  select(a);
  assert.equal(shown(), initial);
  images[1].onload();
  assert.equal(shown(), a);
});

test('disposal drops CSS, timers, listeners, loaded and pending images, even during decode', async t => {
  const { theme, images, select, listeners } = setup(t);
  await images[0].finish();
  select(a);
  const lateLoad = images[1].onload;
  select(b);
  images[2].onload();
  const online = listeners.get('online');
  const tag = [...theme.styles].find(tag => tag.textContent?.includes(initial));
  const before = tag.textContent;
  theme.dispose();
  assert.equal(theme.styles.size, 0);
  assert.equal(theme.timeouts.size, 0);
  assert.equal(listeners.size, 0);
  assert.ok(images.every(image => image.src === '' && image.onload === null && image.onerror === null));
  lateLoad(); images[2].succeed(); online();
  await settle();
  select(c);
  assert.equal(images.length, 3);
  assert.equal(tag.textContent, before);
});
