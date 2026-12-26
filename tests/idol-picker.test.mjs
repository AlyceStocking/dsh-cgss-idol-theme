import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { loadTheme } from './helpers/theme-harness.mjs';
import { CHARACTER_LIST, CHARACTERS, createWardrobe } from '../lib/characters.js';

const STORAGE_KEY = 'dsh-cgss-idol-theme:favorite-idols:v1';
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...nodes(tree.children)] : [];
const find = (tree, predicate) => nodes(tree).find(predicate);
const byRole = (tree, role) => find(tree, node => node.props?.role === role);
const text = tree => Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.children) : typeof tree === 'string' ? tree : '';
const event = overrides => ({ prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...overrides });

// Small hook host: execute the actual registered components, including effects and cleanup,
// without introducing a React/DOM dependency into this plugin's Node test suite.
function hookHost() {
  let current, nextId = 0;
  const react = {
    useState(initial) {
      const host = current, index = host.cursor++;
      if (!(index in host.hooks)) host.hooks[index] = typeof initial === 'function' ? initial() : initial;
      return [host.hooks[index], value => {
        const next = typeof value === 'function' ? value(host.hooks[index]) : value;
        if (!Object.is(next, host.hooks[index])) { host.hooks[index] = next; host.dirty = true; }
      }];
    },
    useRef(initial) {
      const host = current, index = host.cursor++;
      return host.hooks[index] ??= { current: initial };
    },
    useId() { return react.useRef('picker-' + nextId++).current; },
    useEffect(effect, deps) {
      const host = current, index = host.cursor++, previous = host.hooks[index];
      if (!previous || !deps || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        host.effects.push(() => { previous?.cleanup?.(); host.hooks[index] = { deps, cleanup: effect() }; });
      }
    },
  };
  return { react, mount(component, props) {
    const host = { hooks: [], cursor: 0, effects: [], dirty: false };
    return {
      render() {
        for (let round = 0; round < 20; round++) {
          const resolvedProps = props();
          host.cursor = 0; host.effects = []; host.dirty = false; current = host;
          host.tree = component(resolvedProps);
          for (const node of nodes(host.tree)) if (node.props?.ref) node.props.ref.current = { scrollIntoView: () => { host.scrolled = true; } };
          host.effects.forEach(run => run());
          if (!host.dirty) return host.tree;
        }
        throw new Error('Hook render did not settle');
      },
      get scrolled() { return host.scrolled; },
      dispose() { host.hooks.forEach(hook => hook?.cleanup?.()); },
    };
  } };
}

function memoryStorage(initial) {
  const data = new Map(initial === undefined ? [] : [[STORAGE_KEY, initial]]);
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}

function setup(storage = memoryStorage()) {
  const host = hookHost(), listeners = new Map();
  const theme = loadTheme({ react: host.react, browserWindow: {
    localStorage: storage, innerWidth: 1400, innerHeight: 900,
    addEventListener: (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener: (name, fn) => listeners.get(name)?.delete(fn),
  } });
  const petNode = () => theme.render().children[1];
  const pet = host.mount(petNode().type, () => petNode().props);
  const image = find(pet.render(), node => node.props?.role === 'button');
  image.props.onKeyDown(event({ key: 'ContextMenu' }));
  const pickerNode = () => find(pet.render(), node => node.type?.name === 'IdolPicker');
  assert.ok(pickerNode(), 'the pet panel mounts the combined picker');
  const picker = host.mount(pickerNode().type, () => pickerNode().props);
  const officeNode = () => find(pet.render(), node => node.type?.name === 'OfficeWardrobe');
  let office, officeKey;
  const renderOffice = () => {
    const node = officeNode();
    if (!office || officeKey !== node.props.key) {
      office?.dispose();
      officeKey = node.props.key;
      office = host.mount(node.type, () => officeNode().props);
    }
    return office.render();
  };
  const render = () => picker.render();
  const input = () => byRole(render(), 'combobox');
  const options = () => nodes(render()).filter(node => node.props?.role === 'option');
  const favorite = () => find(render(), node => node.type === 'button' && 'aria-pressed' in node.props);
  const api = { theme, pet, picker, listeners, storage, render, renderOffice, input, options, favorite,
    focus: () => { input().props.onFocus(); render(); },
    change: value => { input().props.onChange({ target: { value } }); render(); },
    key: (key, extra = {}) => { const e = event({ key, ...extra }); input().props.onKeyDown(e); render(); return e; },
    emitStorage: e => { listeners.get('storage')?.forEach(fn => fn(e)); render(); },
    dispose: () => { office?.dispose(); picker.dispose(); pet.dispose(); theme.dispose(); },
  };
  render();
  return api;
}
const optionNames = picker => picker.options().map(node => node.props['aria-label'].split('，')[0]);
const active = picker => picker.options().find(node => node.props.id === picker.input().props['aria-activedescendant']);

test('one searchable combobox replaces both controls and searches names, romanization and ids', t => {
  const p = setup(); t.after(p.dispose);
  assert.equal(nodes(p.render()).filter(node => node.type === 'input').length, 1);
  assert.equal(nodes(p.render()).filter(node => node.type === 'select').length, 0);
  assert.equal(p.input().props.value, '佐城雪美');
  assert.equal(p.input().props['aria-expanded'], false);
  p.focus();
  assert.equal(p.input().props['aria-controls'], byRole(p.render(), 'listbox').props.id);
  assert.equal(p.options().length, CHARACTER_LIST.length);
  p.change('  SAJO  YUKIMI  ');
  assert.deepEqual(optionNames(p), ['佐城雪美']);
  p.change('橘爱丽丝');
  assert.deepEqual(optionNames(p), ['橘爱丽丝']);
  p.change('arisu');
  assert.deepEqual(optionNames(p), ['橘爱丽丝']);
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'yukimi', 'typing does not select');
});

test('the closed picker renders just the current avatar; opening it uses lazy index thumbnails', t => {
  const p = setup(); t.after(p.dispose);
  const images = tree => nodes(tree).filter(node => node.type === 'img');
  assert.deepEqual(images(p.render()).map(node => node.props.src), [CHARACTER_LIST[0].avatar]);
  p.focus();
  const options = p.options();
  assert.equal(options.length, CHARACTER_LIST.length);
  options.forEach((option, index) => {
    const [image] = images(option);
    assert.equal(image.props.loading, 'lazy');
    assert.equal(image.props.src, CHARACTER_LIST[index].avatar);
    assert.match(image.props.src, /^https:\/\//);
    assert.equal(image.props.alt, '', 'do not duplicate the option name');
  });
  p.change('arisu'); p.options()[0].props.onClick();
  assert.deepEqual(images(p.render()).map(node => node.props.src), [CHARACTER_LIST.find(c => c.id === 'arisu').avatar]);
});

test('clear, empty results, blur, Escape and Tab never silently change the selection', t => {
  const p = setup(); t.after(p.dispose);
  p.focus(); p.key('ArrowDown');
  assert.ok(active(p));
  p.change('no-such-idol-12345');
  assert.equal(p.options().length, 0, 'selected idol is not injected into unmatched results');
  assert.match(text(byRole(p.render(), 'status')), /没有匹配/);
  assert.equal(p.input().props['aria-activedescendant'], undefined);
  p.key('ArrowDown'); p.key('Enter');
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'yukimi');
  p.change(''); assert.equal(p.options().length, CHARACTER_LIST.length);
  p.change('arisu'); p.input().props.onBlur();
  assert.equal(p.input().props.value, '佐城雪美');
  assert.equal(p.input().props['aria-expanded'], false);
  p.focus(); assert.equal(p.options().length, CHARACTER_LIST.length);
  p.change('arisu'); p.key('ArrowDown');
  assert.equal(p.key('Escape').prevented, true);
  assert.equal(p.input().props.value, '佐城雪美');
  p.focus(); p.change('arisu'); p.key('ArrowDown');
  assert.equal(p.key('Tab').prevented, false, 'Tab remains native focus navigation');
  assert.equal(p.input().props['aria-expanded'], false);
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'yukimi');
});

test('keyboard navigation tracks real options and commits with Enter', t => {
  const p = setup(); t.after(p.dispose);
  p.key('ArrowDown');
  assert.ok(active(p));
  assert.equal(p.picker.scrolled, true);
  p.key('End');
  const enabled = p.options().filter(node => !node.props['aria-disabled']);
  assert.equal(active(p).props.id, enabled.at(-1).props.id);
  p.key('ArrowDown'); assert.equal(active(p).props.id, enabled.at(-1).props.id);
  p.key('Home'); assert.equal(active(p).props.id, enabled[0].props.id);
  p.key('ArrowUp'); assert.equal(active(p).props.id, enabled[0].props.id);
  p.change('arisu'); p.key('ArrowDown');
  assert.match(active(p).props['aria-label'], /橘爱丽丝/);
  assert.equal(p.key('Enter').prevented, true);
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'arisu');
  assert.equal(p.theme.preferences.getSnapshot().bg, CHARACTERS.arisu.defaults.bg);
  assert.equal(p.input().props.value, '橘爱丽丝');
  assert.equal(p.input().props['aria-activedescendant'], undefined);
});

test('an unavailable entry cannot be selected by pointer or keyboard', t => {
  // Keep a disabled fixture in this isolated client only. Use a valid ID so
  // preference normalization cannot mask a broken picker guard.
  const run = vm.runInNewContext;
  t.mock.method(vm, 'runInNewContext', (source, ...args) => run(source.replace(
    '// END YUKIMI_ASSETS', "CHARACTER_LIST.find(c => c.id === 'uzuki').available = false;",
  ), ...args));
  const p = setup(); t.after(p.dispose);
  p.theme.update({ characterId: 'arisu' });
  p.focus();
  const unavailable = p.options().find(node => node.props['aria-label'] === '岛村卯月，待收录');
  assert.ok(unavailable);
  assert.equal(unavailable.props['aria-disabled'], true);
  p.key('Home'); p.key('ArrowDown');
  assert.equal(active(p).props['aria-label'], '中野有香', 'skip the disabled option after Yukimi');
  unavailable.props.onClick();
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'arisu');
  p.change('岛村卯月');
  assert.deepEqual(optionNames(p), ['岛村卯月']);
  p.key('ArrowDown'); p.key('Enter');
  assert.equal(p.input().props['aria-activedescendant'], undefined);
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'arisu');
});

test('all 190 options are enabled; Takumi and Tomoe replace the retired IDs in search and favorites', t => {
  const storage = memoryStorage('["unavailable:向井拓海","unavailable:村上巴","missing"]');
  const p = setup(storage); t.after(p.dispose);
  p.focus();
  const options = p.options();
  assert.equal(options.length, 190);
  for (const option of options) assert.equal(option.props['aria-disabled'], false, option.props['aria-label']);
  p.change('Mukai Takumi');
  assert.deepEqual(optionNames(p), ['向井拓海']);
  p.key('ArrowDown'); p.key('Enter');
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'takumi');
  assert.equal(p.theme.preferences.getSnapshot().bg, CHARACTERS.takumi.defaults.bg);
  assert.equal(p.favorite().props['aria-pressed'], false);
  p.favorite().props.onClick();
  p.focus(); p.change('村上巴');
  assert.deepEqual(optionNames(p), ['村上巴']);
  p.options()[0].props.onClick();
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'tomoe');
  assert.equal(p.theme.preferences.getSnapshot().bg, CHARACTERS.tomoe.defaults.bg);
  assert.equal(p.favorite().props['aria-pressed'], false);
  p.favorite().props.onClick();
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), ['takumi', 'tomoe']);
});

test('Chinese IME confirmation and navigation are never intercepted, including legacy keyCode 229', t => {
  const p = setup(); t.after(p.dispose);
  p.focus(); p.change('arisu'); p.key('ArrowDown');
  p.input().props.onCompositionStart();
  p.change('橘爱丽丝');
  for (const key of ['Enter', 'Escape', 'ArrowDown', 'Tab']) {
    const result = p.key(key);
    assert.equal(result.prevented, false);
    if (key === 'Escape') assert.ok(result.stopped, 'IME Escape must not dismiss the office');
  }
  assert.equal(p.input().props['aria-expanded'], true);
  p.input().props.onCompositionEnd(); p.key('ArrowDown');
  for (const extra of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }, { nativeEvent: { keyCode: 229 } }]) {
    assert.equal(p.key('Enter', extra).prevented, false);
    assert.equal(p.theme.preferences.getSnapshot().characterId, 'yukimi');
  }
  p.key('Enter'); assert.equal(p.theme.preferences.getSnapshot().characterId, 'arisu');
});

test('pointer selection retains input focus and external selection restores the committed display', t => {
  const p = setup(); t.after(p.dispose);
  p.focus(); p.change('arisu');
  const option = p.options()[0], e = event();
  option.props.onPointerDown(e); assert.equal(e.prevented, true);
  option.props.onClick();
  assert.equal(p.input().props.value, '橘爱丽丝');
  p.input().props.onClick(); assert.equal(p.input().props['aria-expanded'], true);
  p.change('yukimi'); p.theme.update({ characterId: 'uzuki' });
  assert.equal(p.input().props.value, CHARACTERS.uzuki.name);
  assert.equal(p.input().props['aria-expanded'], false);
});

test('orange star toggles persist across fresh loads and favorites lead in original roster order', t => {
  const storage = memoryStorage(JSON.stringify(['arisu', 'uzuki']));
  const p = setup(storage); t.after(p.dispose);
  p.focus();
  const favorites = new Set(['arisu', 'uzuki']);
  const expected = [...CHARACTER_LIST.filter(c => favorites.has(c.id)), ...CHARACTER_LIST.filter(c => !favorites.has(c.id))].map(c => c.name);
  assert.deepEqual(optionNames(p), expected);
  assert.match(p.options()[0].props['aria-label'], /已收藏/);
  assert.match(text(p.options()[0]), /★/);
  assert.equal(p.favorite().props['aria-pressed'], false);
  p.favorite().props.onClick();
  assert.equal(p.favorite().props['aria-pressed'], true);
  assert.equal(p.favorite().props.style.color, 'var(--yukimi-favorite)');
  assert.equal(text(p.favorite()), '★');
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), ['arisu', 'uzuki', 'yukimi']);
  assert.equal('favorites' in p.theme.preferences.getSnapshot(), false);
  assert.equal(optionNames(p)[0], '佐城雪美');
  p.change('arisu'); assert.deepEqual(optionNames(p), ['橘爱丽丝'], 'filter still applies to favorites');
  const refreshed = setup(storage); t.after(refreshed.dispose);
  assert.equal(refreshed.favorite().props['aria-pressed'], true);
  refreshed.favorite().props.onClick();
  assert.equal(text(refreshed.favorite()), '☆');
  const again = setup(storage); t.after(again.dispose);
  assert.equal(again.favorite().props['aria-pressed'], false);
  again.focus(); assert.deepEqual(optionNames(again), expected);
});

test('two pickers preserve each other’s star edits before either storage event arrives', t => {
  const storage = memoryStorage('["uzuki"]');
  const a = setup(storage), b = setup(storage); t.after(a.dispose); t.after(b.dispose);
  b.theme.update({ characterId: 'arisu' });
  a.favorite().props.onClick();
  b.favorite().props.onClick();
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), ['uzuki', 'yukimi', 'arisu']);
  a.favorite().props.onClick();
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), ['uzuki', 'arisu']);
  b.theme.update({ characterId: 'yukimi' });
  assert.equal(b.favorite().props['aria-pressed'], true, 'the second picker has not heard about removal');
  b.favorite().props.onClick();
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), ['uzuki', 'arisu'], 'remove remains remove for a stale star');
});

test('temporary stars merge with later storage changes and recover without reviving removals', t => {
  const disk = memoryStorage('["uzuki"]');
  let full = true;
  const storage = { ...disk, setItem(key, value) {
    if (full && key === STORAGE_KEY) throw Error('quota');
    disk.setItem(key, value);
  } };
  const p = setup(storage); t.after(p.dispose);
  p.favorite().props.onClick();
  p.theme.update({ characterId: 'uzuki' }); p.favorite().props.onClick();
  disk.setItem(STORAGE_KEY, '["uzuki","arisu"]');
  p.emitStorage({ key: STORAGE_KEY, storageArea: storage });
  assert.equal(p.favorite().props['aria-pressed'], false);
  p.theme.update({ characterId: 'yukimi' }); assert.equal(p.favorite().props['aria-pressed'], true);
  p.theme.update({ characterId: 'arisu' }); assert.equal(p.favorite().props['aria-pressed'], true);
  full = false;
  p.theme.update({ characterId: 'takumi' }); p.favorite().props.onClick();
  assert.deepEqual(JSON.parse(disk.getItem(STORAGE_KEY)), ['arisu', 'yukimi', 'takumi']);
});

test('malformed and unavailable storage cannot break selection or in-memory favorites', t => {
  for (const initial of ['{bad json', '{}', 'null', '42', '[null,4,"__proto__","missing","arisu","arisu"]']) {
    const p = setup(memoryStorage(initial)); t.after(p.dispose);
    p.focus(); assert.equal(p.options().length, CHARACTER_LIST.length);
    p.favorite().props.onClick(); assert.equal(p.favorite().props['aria-pressed'], true);
    const saved = JSON.parse(p.storage.getItem(STORAGE_KEY));
    assert.ok(saved.every(id => id === 'arisu' || id === 'yukimi'));
    assert.equal(saved.length, new Set(saved).size);
  }
  const p = setup({ getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('QuotaExceededError'); } });
  t.after(p.dispose);
  p.favorite().props.onClick(); assert.equal(p.favorite().props['aria-pressed'], true);
  p.focus(); p.change('arisu'); p.key('ArrowDown'); p.key('Enter');
  assert.equal(p.theme.preferences.getSnapshot().characterId, 'arisu');
});

test('storage events refresh favorites across tabs, clear correctly and clean up listeners', () => {
  const p = setup(); p.focus();
  p.storage.setItem(STORAGE_KEY, '["arisu"]');
  p.emitStorage({ key: 'unrelated' }); assert.equal(optionNames(p)[0], '佐城雪美');
  p.emitStorage({ key: STORAGE_KEY, storageArea: {} }); assert.equal(optionNames(p)[0], '佐城雪美');
  p.emitStorage({ key: STORAGE_KEY, storageArea: p.storage }); assert.equal(optionNames(p)[0], '橘爱丽丝');
  p.storage.removeItem(STORAGE_KEY); p.emitStorage({ key: null, storageArea: p.storage });
  assert.equal(optionNames(p)[0], '佐城雪美');
  p.dispose(); assert.equal(p.listeners.get('storage').size, 0);
});

test('focused picker panel cancels the inactivity timeout until focus leaves the whole panel', t => {
  const p = setup(); t.after(p.dispose);
  const panel = () => find(p.pet.render(), node => node.props?.className === 'yukimi-pet-panel');
  assert.ok([...p.theme.timeouts].some(timer => timer.delay === 6000));
  panel().props.onFocus();
  assert.equal([...p.theme.timeouts].some(timer => timer.delay === 6000), false);
  panel().props.onPointerDown();
  assert.equal([...p.theme.timeouts].some(timer => timer.delay === 6000), false);
  panel().props.onBlur({ currentTarget: { contains: () => true }, relatedTarget: {} });
  assert.equal([...p.theme.timeouts].some(timer => timer.delay === 6000), false);
  panel().props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null });
  const timer = [...p.theme.timeouts].find(timer => timer.delay === 6000);
  assert.ok(timer); timer.fn(); assert.equal(panel(), undefined);
});

const data = (tree, attr, value) => find(tree, node => node.props?.['data-' + attr] === value);
const button = (tree, name) => find(tree, node => node.type === 'button' && text(node) === name);
const tab = (p, name) => button(p.renderOffice(), name).props.onClick();
const lookOf = p => {
  const { cardIndex, petitIndex, bg } = p.theme.preferences.getSnapshot();
  return { cardIndex, petitIndex, bg };
};

test('office expands and restores, arrow keys activate linked pages and Escape closes the panel', t => {
  const p = setup(); t.after(p.dispose);
  const panel = () => byRole(p.pet.render(), 'dialog');
  assert.equal(panel().props['aria-label'], '偶像事务所');
  assert.equal(p.pet.render().props.style.zIndex, 3, 'raise the office above the later Mobamas overlay');
  const trigger = () => byRole(p.pet.render(), 'button');
  assert.equal(trigger().props['aria-haspopup'], 'dialog'); assert.equal(trigger().props['aria-expanded'], true);
  assert.match(trigger().props.title, /长按.*菜单键/);
  button(panel(), '展开').props.onClick(); assert.equal(panel().props['data-expanded'], true);
  button(panel(), '还原').props.onClick(); assert.equal(panel().props['data-expanded'], false);
  const tabs = () => nodes(p.renderOffice()).filter(node => node.props?.role === 'tab');
  assert.deepEqual(tabs().map(text), ['衣装与姿态', '卡面画廊', '搭配预设']);
  for (const [key, index] of [['ArrowRight', 1], ['End', 2], ['ArrowRight', 0], ['ArrowLeft', 2], ['Home', 0]]) {
    let focused;
    const e = event({ key, currentTarget: { children: tabs().map((_, i) => ({ focus() { focused = i; } })) } });
    byRole(p.renderOffice(), 'tablist').props.onKeyDown(e);
    assert.equal(e.prevented, true);
    assert.equal(focused, index);
    assert.equal(tabs().filter(el => el.props.tabIndex === 0).length, 1);
    const selected = tabs()[index];
    assert.equal(selected.props['aria-selected'], true);
    const page = find(p.renderOffice(), el => el.props?.id === selected.props['aria-controls']);
    assert.equal(page.props.hidden, false);
    assert.equal(page.props['aria-labelledby'], selected.props.id);
  }
  p.focus(); assert.equal(p.key('Escape').stopped, true, 'first Esc belongs to the open picker');
  const esc = event({ key: 'Escape' });
  panel().props.onKeyDown(esc);
  assert.ok(esc.prevented && esc.stopped); assert.equal(panel(), undefined);
  assert.equal(trigger().props['aria-expanded'], false); assert.equal(p.pet.render().props.style.zIndex, 2);
});

test('outfit stars filter by stable ID, never mutate the look and recover from an empty pool', t => {
  const p = setup(); t.after(p.dispose);
  const wardrobe = createWardrobe(p.storage);
  p.theme.update({ characterId: 'kyoko', petitIndex: 3 });
  const before = lookOf(p);
  const outfit = '11', index = CHARACTERS.kyoko.outfitIds.indexOf(outfit);
  const click = (key, value) => data(p.renderOffice(), key, value).props.onClick();
  const ids = () => nodes(p.renderOffice()).filter(n => n.props?.['data-outfit']).map(n => n.props['data-outfit']);
  assert.equal(index, 9, 'original Kyoko outfit 11 stays at index 9');
  assert.equal(ids().at(-1), '10', 'recovered outfit 10 is appended, not inserted');
  assert.deepEqual(ids(), CHARACTERS.kyoko.outfitIds);
  click('office-filter', '');
  assert.equal(ids().length, 0);
  assert.match(text(byRole(p.renderOffice(), 'status')), /还没有收藏/);
  button(p.renderOffice(), '查看全部衣装').props.onClick();
  click('outfit-favorite', outfit); click('office-filter', '');
  assert.deepEqual(wardrobe.get('kyoko').favorites, [outfit]);
  assert.deepEqual(ids(), [outfit]);
  assert.deepEqual(lookOf(p), before);
  click('outfit', outfit);
  assert.deepEqual(lookOf(p), { ...before, cardIndex: index, petitIndex: 0 });
  click('pose', 2);
  assert.deepEqual(lookOf(p), { ...before, cardIndex: index, petitIndex: 2 });
  assert.match(text(find(p.pet.render(), n => n.type === 'small')), /衣装 11 · 姿态 3/);
  click('outfit-favorite', outfit);
  assert.equal(ids().length, 0);
  assert.ok(button(p.renderOffice(), '查看全部衣装'));
  assert.equal(lookOf(p).cardIndex, index, 'removing an active outfit from favorites keeps it worn');
  button(p.renderOffice(), '查看全部衣装').props.onClick();
  click('outfit', '10'); click('outfit-favorite', '10');
  assert.equal(lookOf(p).cardIndex, ids().length - 1);
  assert.match(text(find(p.pet.render(), n => n.type === 'small')), /衣装 10 · 姿态 1/);
  assert.deepEqual(wardrobe.get('kyoko').favorites, ['10']);
  assert.equal(p.storage.getItem(STORAGE_KEY), null, 'idol favorites are unrelated');
});

test('card preview navigation is tentative; applying only commits the previewed background', t => {
  const p = setup(); t.after(p.dispose);
  const before = lookOf(p), cards = CHARACTERS.yukimi.CARDS;
  assert.equal(data(p.renderOffice(), 'card', 0), undefined, 'hidden pages do not mount the gallery');
  tab(p, '卡面画廊');
  let open = false;
  const render = () => {
    const tree = p.renderOffice();
    const dialog = find(tree, node => node.type === 'dialog');
    dialog.props.ref.current = { showModal() { open = true; }, close() { open = false; dialog.props.onClose({ currentTarget: { open } }); } };
    return { tree, dialog };
  };
  data(render().tree, 'card', 0).props.onClick(); assert.equal(open, true);
  const preview = () => find(render().dialog, n => n.type === 'img')?.props.src;
  assert.equal(preview(), cards[0].url);
  render().dialog.props.onKeyDown(event({ key: 'ArrowLeft' }));
  assert.equal(preview(), cards.at(-1).url);
  button(render().dialog, '下一张').props.onClick();
  assert.equal(preview(), cards[0].url);
  const esc = event({ key: 'Escape' }); render().dialog.props.onKeyDown(esc);
  assert.ok(esc.stopped && !esc.prevented, 'allow native dismissal, not the surrounding panel shortcut');
  button(render().dialog, '返回画廊').props.onClick();
  assert.equal(open, false); assert.equal(preview(), undefined); assert.deepEqual(lookOf(p), before);
  data(render().tree, 'card', 1).props.onClick();
  button(render().dialog, '应用背景').props.onClick();
  assert.equal(open, false); assert.deepEqual(lookOf(p), { ...before, bg: cards[1].url });
  assert.equal(data(render().tree, 'card', 1).props['aria-current'], true);
});

test('three local looks per idol: save, confirm overwrite, apply, cancel or confirm clear, recall after a switch', t => {
  const p = setup(); t.after(p.dispose);
  const wardrobe = createWardrobe(p.storage);
  const row = index => data(p.renderOffice(), 'preset', index);
  const click = (slot, name) => button(row(slot), name).props.onClick();
  tab(p, '搭配预设');
  const looks = [0, 1, 2].map(index => {
    p.theme.update({ cardIndex: index, petitIndex: index + 1, bg: CHARACTERS.yukimi.CARDS[index].url });
    click(index, '保存当前搭配');
    return lookOf(p);
  });
  assert.deepEqual(wardrobe.get('yukimi').presets, looks);
  click(0, '覆盖'); assert.deepEqual(wardrobe.get('yukimi').presets, looks);
  click(0, '确认覆盖'); assert.deepEqual(wardrobe.get('yukimi').presets[0], looks[2]);
  p.theme.update({ showSign: false, showMobamas: true });
  click(1, '应用'); assert.deepEqual(lookOf(p), looks[1]);
  assert.equal(p.theme.preferences.getSnapshot().showSign, false);
  assert.equal(p.theme.preferences.getSnapshot().showMobamas, true);
  click(2, '清空'); click(2, '取消'); assert.deepEqual(wardrobe.get('yukimi').presets[2], looks[2]);
  click(2, '清空'); click(2, '确认清空'); assert.equal(wardrobe.get('yukimi').presets[2], null);
  assert.deepEqual(lookOf(p), looks[1]);
  click(1, '清空');
  p.focus(); p.change('arisu'); p.options()[0].props.onClick();
  tab(p, '搭配预设'); assert.ok(button(row(1), '保存当前搭配'));
  click(1, '保存当前搭配'); assert.deepEqual(wardrobe.get('arisu').presets[1], lookOf(p));
  p.focus(); p.change('yukimi'); p.options()[0].props.onClick();
  tab(p, '搭配预设');
  assert.deepEqual(lookOf(p), looks[1]);
  assert.ok(button(row(1), '应用'), 'pending confirmation did not survive changing idols');
  assert.deepEqual(wardrobe.get('yukimi').presets, [looks[2], looks[1], null]);
  const refreshed = setup(p.storage); t.after(refreshed.dispose);
  tab(refreshed, '搭配预设');
  assert.ok(button(data(refreshed.renderOffice(), 'preset', 1), '应用'));
});

test('destructive confirmations focus Cancel and ignore held Enter before any change', t => {
  const p = setup(); t.after(p.dispose);
  const wardrobe = createWardrobe(p.storage);
  const slot = () => data(p.renderOffice(), 'preset', 0);
  tab(p, '搭配预设'); button(slot(), '保存当前搭配').props.onClick();
  const saved = lookOf(p);
  p.theme.update({ petitIndex: 2 });
  for (const action of ['覆盖', '清空']) {
    button(slot(), action).props.onClick();
    const focused = nodes(slot()).filter(node => node.props?.autoFocus);
    assert.deepEqual(focused.map(text), ['取消']);
    const repeated = event({ key: 'Enter', repeat: true });
    slot().props.onKeyDown(repeated); assert.equal(repeated.prevented, true);
    const nextPress = event({ key: 'Enter', repeat: false });
    slot().props.onKeyDown(nextPress); assert.equal(nextPress.prevented, false);
    focused[0].props.onClick();
    assert.deepEqual(wardrobe.get('yukimi').presets[0], saved);
    assert.ok(button(slot(), action));
  }
});

test('confirmations pin the original look and destination, including changes before a storage event or render', t => {
  const p = setup(); t.after(p.dispose);
  const wardrobe = createWardrobe(p.storage);
  const slot = () => data(p.renderOffice(), 'preset', 0);
  const click = name => button(slot(), name).props.onClick();
  const cancelled = () => {
    assert.equal(data(slot(), 'confirm', ''), undefined);
    assert.match(text(byRole(p.renderOffice(), 'status')), /操作已取消/);
  };
  tab(p, '搭配预设'); click('保存当前搭配');
  const original = lookOf(p);
  for (const patch of [{ petitIndex: 2 }, { cardIndex: 1 }, { bg: CHARACTERS.yukimi.CARDS[2].url }]) {
    click('覆盖'); assert.ok(button(slot(), '确认覆盖'));
    p.theme.update(patch); cancelled();
    assert.deepEqual(wardrobe.get('yukimi').presets[0], original);
  }
  click('覆盖');
  const confirm = button(slot(), '确认覆盖');
  p.theme.update({ petitIndex: 3 }); confirm.props.onClick(); cancelled();
  assert.deepEqual(wardrobe.get('yukimi').presets[0], original);
  click('覆盖');
  const fromAnotherTab = { ...original, cardIndex: 3 };
  wardrobe.save({ characterId: 'yukimi', ...fromAnotherTab }, 0);
  p.emitStorage({ key: wardrobe.key('yukimi'), storageArea: p.storage }); cancelled();
  click('覆盖');
  wardrobe.save({ characterId: 'yukimi', ...original }, 0);
  click('确认覆盖'); cancelled();
  assert.deepEqual(wardrobe.get('yukimi').presets[0], original);
  click('清空'); wardrobe.save({ characterId: 'yukimi', ...fromAnotherTab }, 0);
  click('确认清空'); cancelled();
  assert.deepEqual(wardrobe.get('yukimi').presets[0], fromAnotherTab);
  click('覆盖'); p.theme.update({ showSign: false });
  click('确认覆盖');
  assert.deepEqual(wardrobe.get('yukimi').presets[0], lookOf(p), 'global toggles do not invalidate the source look');
});

test('wardrobe storage updates are scoped, cleaned up, and safely fall back in restricted browsers', t => {
  const p = setup(), wardrobe = createWardrobe(p.storage);
  const starred = () => data(p.renderOffice(), 'outfit-favorite', '1').props['aria-pressed'];
  assert.equal(starred(), false);
  wardrobe.toggle('yukimi', '1');
  p.emitStorage({ key: wardrobe.key('arisu') }); assert.equal(starred(), false);
  p.emitStorage({ key: wardrobe.key('yukimi'), storageArea: {} }); assert.equal(starred(), false);
  p.emitStorage({ key: wardrobe.key('yukimi'), storageArea: p.storage }); assert.equal(starred(), true);
  p.storage.removeItem(wardrobe.key('yukimi'));
  p.emitStorage({ key: null, storageArea: p.storage }); assert.equal(starred(), false);
  p.dispose(); assert.equal(p.listeners.get('storage').size, 0);
  const restricted = setup({ getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); } });
  t.after(restricted.dispose);
  const feedback = () => text(byRole(restricted.renderOffice(), 'status'));
  data(restricted.renderOffice(), 'outfit-favorite', '1').props.onClick();
  assert.match(feedback(), /仅本次可用/);
  tab(restricted, '搭配预设');
  button(restricted.renderOffice(), '保存当前搭配').props.onClick();
  assert.match(feedback(), /已暂存.*仅本次可用/); assert.doesNotMatch(feedback(), /已保存/);
  restricted.theme.update({ characterId: 'arisu' }); restricted.renderOffice();
  restricted.theme.update({ characterId: 'yukimi' });
  assert.equal(data(restricted.renderOffice(), 'outfit-favorite', '1').props['aria-pressed'], true);
  tab(restricted, '搭配预设'); assert.ok(button(restricted.renderOffice(), '应用'));
  for (const action of ['覆盖', '清空']) {
    button(restricted.renderOffice(), action).props.onClick();
    button(restricted.renderOffice(), '确认' + action).props.onClick();
    assert.match(feedback(), new RegExp('已' + action + '.*仅本次可用'));
  }
});
