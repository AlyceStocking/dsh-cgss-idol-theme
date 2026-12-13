// Build only: no color library, network, or image sampling in either renderer.
import { converter, formatHex, inGamut, wcagContrast } from 'culori';
import gradients from '../research/roster/gradients.json' with { type: 'json' };

const types = { Cute: '#fd99cb', Cool: '#6699ff', Passion: '#fec001' };
const oklch = converter('oklch');
const inRGB = inGamut('rgb');
const hex = /^#[0-9a-f]{6}$/;

export function identityOf({ page, group }, primary) {
  // imas-db.jp/misc/color.html: Japanese name, published color, gradient stops.
  const [name, published, start, end] = gradients[page]?.split(' ') ?? [];
  if (!name || ![primary, published, start, end, types[group]].every(c => hex.test(c)))
    throw Error(`Incomplete palette: ${page}`);
  if (published !== primary && !(page === '海伦' && primary === '#ba910f' && published === '#e5bf5e'))
    throw Error(`Recheck gradient mapping for ${page}`);
  return { primary, start, end, type: types[group] };
}

// Hold hue and lightness fixed, reduce only the chroma that sRGB cannot show.
function tone(seed, l, cap) {
  const color = { mode: 'oklch', h: seed.h, l, c: Math.min(seed.c, cap) };
  if (!inRGB(color)) {
    let low = 0, high = color.c;
    for (let i = 0; i < 14; i++) {
      color.c = (low + high) / 2;
      if (inRGB(color)) low = color.c;
      else high = color.c;
    }
    color.c = low;
  }
  return formatHex(color);
}

// Worst-case wallpaper under 84% surface/raised and 92% selected fills.
function backdrop(fill, alpha, dark) {
  return '#' + fill.slice(1).match(/../g).map(pair => {
    const value = parseInt(pair, 16) * alpha + (dark ? 255 : 0) * (1 - alpha);
    return (dark ? Math.ceil(value) : Math.floor(value)).toString(16).padStart(2, '0');
  }).join('');
}

function scheme({ primary, start, end, type, appearance }, dark) {
  const base = oklch(primary), tint = oklch(appearance ?? start);
  const surface = tone(tint, dark ? .19 : .975, .021);
  const raised = tone(tint, dark ? .235 : .948, .033);
  const selected = tone(base, dark ? .315 : .90, .058);
  const onBrand = dark ? '#101014' : '#ffffff';
  const backgrounds = [surface, raised, selected, backdrop(surface, .84, dark),
    backdrop(raised, .84, dark), backdrop(selected, .92, dark)];
  function fit(seed, lightness, chroma, ratio = 4.5) {
    for (let i = 0; i <= 100; i++) {
      const l = lightness + (dark ? i : -i) / 100;
      if (l < 0 || l > 1) break;
      const color = tone(seed, l, chroma);
      if (backgrounds.every(bg => wcagContrast(color, bg) >= ratio)) return color;
    }
    throw Error(`No readable tone for ${primary}`);
  }
  const accent = seed => fit(seed, dark ? .78 : .48, .19);
  return {
    surface, raised, selected, text: fit(tint, dark ? .96 : .22, .028, 7),
    muted: fit(tint, dark ? .79 : .42, .035), brand: accent(base), onBrand,
    end: fit(oklch(end), dark ? .72 : .395, .19),
    type: fit(oklch(type), dark ? .74 : .5, .14, 3),
    favorite: fit(oklch('#de7900'), dark ? .81 : .49, .16),
  };
}

// Future outfit/card fusion can supply a transformed identity here. Only an
// optional manually sourced appearance tint is supported in this version.
export function paletteOf(identity) {
  return { light: scheme(identity, false), dark: scheme(identity, true) };
}
