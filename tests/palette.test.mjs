import assert from 'node:assert/strict';
import { test } from 'node:test';
import { converter } from 'culori';
import { CHARACTERS, visualOf } from '../lib/characters.js';
import { loadTheme } from './helpers/theme-harness.mjs';

const modes = ['light', 'dark'];
const surfaces = ['surface', 'raised', 'selected'];
const readingTokens = [
  '--yukimi-reading-surface', '--yukimi-history-surface', '--yukimi-history-code-surface',
  '--yukimi-composer-surface', '--yukimi-header-surface', '--dsw-specific-sidebar-fill',
  '--dsw-specific-bubble', '--dsw-alias-markdown-code-block',
];

function rgb(hex, context) {
  assert.match(hex, /^#[0-9a-f]{6}$/i, context);
  return hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));
}

// Independent WCAG calculation: never round a failing ratio up to the threshold.
function luminance(channels) {
  const [r, g, b] = channels.map(channel => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function checkContrast(foreground, background, minimum, context) {
  const a = luminance(foreground), b = luminance(background);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= minimum, `${context}: ${ratio} < ${minimum}`);
}

test('every selectable idol has complete, legible light and dark palettes', () => {
  for (const id of Object.keys(CHARACTERS)) {
    const { palette } = visualOf(id);
    for (const mode of modes) {
      const context = `${id} ${mode}`;
      assert.ok(palette?.[mode], `${context} palette missing`);
      const colors = {};
      for (const key of [...surfaces, 'text', 'muted', 'brand', 'onBrand', 'end', 'type', 'favorite']) {
        colors[key] = rgb(palette[mode][key], `${context} ${key}`);
      }
      for (const bg of surfaces) {
        checkContrast(colors.type, colors[bg], 3, `${context} type/${bg}`);
        for (const fg of ['text', 'muted', 'brand', 'favorite']) {
          checkContrast(colors[fg], colors[bg], fg === 'text' ? 7 : 4.5, `${context} ${fg}/${bg}`);
        }
      }
      for (const bg of ['brand', 'end']) {
        checkContrast(colors.onBrand, colors[bg], 4.5, `${context} onBrand/${bg}`);
      }
    }
  }
});

function overImage(value, image) {
  if (value.startsWith('#')) return rgb(value);
  assert.match(value, /^rgba\([\d.,\s]+\)$/);
  const [r, g, b, alpha] = value.match(/[\d.]+/g).map(Number);
  assert.ok(alpha >= 0 && alpha <= 1, value);
  return [r, g, b].map(channel => channel * alpha + image * (1 - alpha));
}

test('reading surfaces stay restrained while selections retain each sample hue', () => {
  const lab = converter('oklab');
  const lch = converter('oklch');
  for (const mode of modes) {
    const panel = id => lab(visualOf(id).palette[mode].raised);
    const ranko = panel('ranko');
    assert.ok(-ranko.b > Math.abs(ranko.a), 'lavender, not pink');
    assert.ok(panel('momoka').a > .01, 'pink remains distinct');
    const blue = panel('yukimi');
    assert.ok(blue.b < -.01 && Math.abs(blue.a) < .2 * -blue.b, 'blue with little red or green bias');
    assert.ok(panel('miria').b > .007 && panel('miria').b < .016, 'subtle warm gold');
    for (const id of Object.keys(CHARACTERS)) {
      const p = visualOf(id).palette[mode];
      assert.ok(lch(p.surface).c < .017 && lch(p.raised).c < .025, `${id} ${mode} tint`);
      const levels = surfaces.map(key => lch(p[key]).l);
      if (mode === 'light') levels.reverse();
      assert.ok(levels[0] < levels[1] && levels[1] < levels[2], `${id} ${mode} hierarchy`);
    }
  }
});

test('all selectable idols preserve contrast over extreme wallpapers', () => {
  for (const id of Object.keys(CHARACTERS)) {
    for (const mode of modes) {
      const p = visualOf(id).palette[mode];
      for (const key of surfaces) {
        const alpha = key === 'selected' ? .92 : .84;
        const image = mode === 'dark' ? 255 : 0;
        const bg = rgb(p[key]).map(c => c * alpha + image * (1 - alpha));
        for (const [fg, ratio] of Object.entries({ text: 7, muted: 4.5, brand: 4.5, favorite: 4.5, type: 3 })) {
          checkContrast(rgb(p[fg]), bg, ratio, `${id} ${mode} ${fg}/${key}`);
        }
      }
    }
  }
});

test('idol switches update live brand tokens, keep reading contrast and release overrides', () => {
  const theme = loadTheme();
  try {
    const brands = new Set();
    for (const characterId of ['momoka', 'miria', 'yukimi', 'ranko']) {
      theme.update({ characterId });
      assert.equal(theme.preferences.getSnapshot().characterId, characterId);
      const tokens = theme.currentTokens();
      const { palette } = visualOf(characterId);
      brands.add(tokens['--dsw-alias-brand-primary'].light);
      for (const mode of modes) {
        const context = `${characterId} ${mode}`;
        assert.equal(tokens['--dsw-alias-brand-primary'][mode], palette[mode].brand, context);
        const panel = mode === 'dark' ? palette[mode].surface : palette[mode].raised;
        assert.equal(tokens['--dsw-specific-sidebar-fill'][mode], `rgba(${rgb(panel).join(',')},0.92)`, context);
        assert.equal(tokens['--yukimi-composer-surface'][mode], `rgba(${rgb(palette[mode].raised).join(',')},0.96)`, context);
        for (const token of readingTokens) {
          for (const image of [0, 255]) {
            const bg = overImage(tokens[token][mode], image);
            for (const label of ['primary', 'secondary']) {
              const fg = rgb(tokens[`--dsw-alias-label-${label}`][mode]);
              checkContrast(fg, bg, 4.5, `${context} ${token} ${label} over ${image}`);
            }
          }
        }
      }
    }
    assert.equal(brands.size, 4, 'each sample retains a distinct brand');
  } finally {
    theme.dispose();
  }
  assert.equal(theme.currentTokens(), undefined);
  assert.equal(theme.styles.size, 0);
  theme.update({ characterId: 'momoka' });
  assert.equal(theme.currentTokens(), undefined, 'disposed listeners must not reapply the theme');
});
