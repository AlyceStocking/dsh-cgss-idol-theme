import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const client = new vm.Script(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'));

// Count work dispatched by the real client effects. No wall clock, CSS or painting:
// the fixture supplies only the semantic markers and measurements used by the effects.
function fixture() {
  let plugin, id = 0, work;
  const reset = () => work = { page: 0, local: 0, frames: 0, rects: 0, writes: 0 };
  reset();
  const frames = new Map(), mutations = new Set(), sizes = new Set(), listeners = new Set();
  class Observer {
    targets = new Map();
    constructor(callback, pool) { this.callback = callback; this.pool = pool; }
    observe(node, options) { this.targets.set(node, options); this.pool.add(this); }
    unobserve(node) { this.targets.delete(node); }
    disconnect() { this.targets.clear(); this.pool.delete(this); }
  }
  function change(target, fields) {
    for (const observer of [...mutations]) {
      for (const [root, options] of observer.targets) {
        if (root !== target && !(options.subtree && root.contains(target))) continue;
        if (fields.attributeName ? !options.attributeFilter?.includes(fields.attributeName) : !options.childList) continue;
        observer.callback([{ target, type: fields.attributeName ? 'attributes' : 'childList', addedNodes: [], removedNodes: [], ...fields }]);
        break;
      }
    }
  }
  function resize(target) {
    for (const observer of sizes) if (observer.targets.has(target)) observer.callback([{ target }]);
  }
  function flush() {
    for (const [key, callback] of [...frames]) { frames.delete(key); work.frames++; callback(); }
  }
  class Target {
    nodeType = 1;
    children = [];
    attrs = new Map();
    props = new Map();
    style = {
      setProperty: (key, value) => { work.writes++; this.props.set(key, value); },
      getPropertyValue: key => this.props.get(key) ?? '',
      removeProperty: key => this.props.delete(key),
    };
    constructor(marker, parent, rect) {
      this.marker = `[${marker}]`;
      this.parentElement = parent;
      parent?.children.push(this);
      this.rect = rect;
    }
    get isConnected() { return document.body.contains(this); }
    get firstElementChild() { return this.children[0]; }
    contains(node) { return node === this || !!node.parentElement && this.contains(node.parentElement); }
    matches(selector) { return selector.split(/, */).includes(this.marker); }
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
    querySelectorAll(selector) {
      if (this === document || this === document.body) work.page++; else work.local++;
      const collect = node => node.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...collect(child)]);
      return collect(this);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
    getBoundingClientRect() { work.rects++; return this.rect; }
    setAttribute(name, value) { this.attrs.set(name, value); }
    hasAttribute(name) { return this.attrs.has(name); }
    removeAttribute(name) { this.attrs.delete(name); }
    addEventListener(type, fn, options) { listeners.add({ node: this, type, fn, capture: options === true || !!options?.capture }); }
    removeEventListener(type, fn, options) {
      for (const item of listeners) if (item.node === this && item.type === type && item.fn === fn && item.capture === (options === true || !!options?.capture)) listeners.delete(item);
    }
    scroll() {
      for (const { node, type, fn, capture } of listeners) {
        if (type === 'scroll' && (node === this || capture && node.contains(this))) fn({ target: this, currentTarget: node });
      }
    }
    replace(old, next) {
      if (old) { this.children.splice(this.children.indexOf(old), 1); old.parentElement = null; }
      if (next) { next.parentElement = this; this.children.push(next); }
      change(this, { addedNodes: next ? [next] : [], removedNodes: old ? [old] : [] });
    }
  }
  const window = new Target('window'), document = new Target('document', window);
  const body = document.body = new Target('body', document);
  document.createElement = () => ({ dataset: {}, remove() {} });
  document.head = { appendChild() {} };
  const reduced = { matches: false };
  window.matchMedia = query => query.includes('reduced-motion') ? reduced : new Target('media');
  window.__ModuleLoader__ = { load: entry => { plugin = entry.factory(() => ({})); } };
  client.runInNewContext({
    window, document, clearTimeout, KeyframeEffect: { prototype: { pseudoElement: '' } },
    MutationObserver: class extends Observer { constructor(callback) { super(callback, mutations); } },
    ResizeObserver: class extends Observer { constructor(callback) { super(callback, sizes); } },
    requestAnimationFrame: callback => { frames.set(++id, callback); return id; },
    cancelAnimationFrame: key => frames.delete(key),
  });
  function mount() {
    const cleanup = [];
    plugin.apply({
      inject([key], mount) { if (key === 'std:timer') mount(this); },
      get: key => key === 'slots' ? { inject() {} } : undefined,
      effect: fn => { const dispose = fn(); if (dispose) cleanup.push(dispose); },
    });
    flush();
    return () => cleanup.reverse().splice(0).forEach(fn => fn());
  }
  function chat(parent) {
    const root = new Target('data-conversation-content', parent);
    const scroll = new Target('data-conversation-scroll', root, { top: 50, bottom: 550 });
    const flow = new Target('data-chat-flow', scroll, { top: -200 });
    const card = new Target('data-composer-card', scroll, { top: 450, height: 100 });
    return { root, scroll, flow, card };
  }
  const released = () => assert.deepEqual([frames.size, listeners.size, mutations.size, sizes.size], [0, 0, 0, 0]);
  return { Target, body, document, mount, chat, flush, change, resize, reset, released, reduced, mutations, sizes, listeners };
}

test('two conversations: isolate stream, unrelated scroll, history scroll and session switches', t => {
  const { Target, body, mount, chat, flush, change, reset, released } = fixture();
  const main = chat(body), side = chat(body);
  const row = new Target('data-chat-flow-kind', main.flow);
  const table = new Target('table', row);
  const nested = new Target('data-chat-flow', row);
  const dispose = mount();
  assert.equal(nested.props.size, 0);
  assert.equal(main.flow.props.get('--yukimi-fade-top'), '250px');
  assert.equal(side.flow.props.get('--yukimi-fade-bottom'), '666px');
  const measure = (count, action) => {
    const work = reset();
    for (let i = 0; i < count; i++) { action(); flush(); }
    return work;
  };
  const stream = measure(120, () => change(row, { addedNodes: [new Target('token', row)] }));
  const unrelated = measure(120, () => table.scroll());
  const scrolling = measure(120, () => { main.flow.rect.top--; main.scroll.scroll(); main.scroll.scroll(); });
  assert.equal(main.flow.props.get('--yukimi-fade-top'), '370px');
  const switching = measure(12, () => {
    const previous = main.flow;
    main.flow = new Target('data-chat-flow', null, { top: 50 });
    main.scroll.replace(previous, main.flow);
    flush();
    assert.equal(previous.props.size, 0);
    assert.equal(main.flow.props.get('--yukimi-fade-top'), '0px');
  });
  t.diagnostic(JSON.stringify({ stream, unrelated, scrolling, switching }));
  // Before indexing (ebbf8a8), each of these boundaries caused one page scan,
  // four descendant queries, six geometry reads and eight custom-property writes.
  const idle = { page: 0, local: 0, frames: 0, rects: 0, writes: 0 };
  assert.deepEqual(stream, idle);
  assert.deepEqual(unrelated, idle);
  assert.deepEqual(scrolling, { page: 0, local: 0, frames: 120, rects: 360, writes: 480 });
  assert.deepEqual(switching, { page: 0, local: 0, frames: 12, rects: 36, writes: 48 });
  dispose();
  released();
});

test('late mount, resize, reading without composer, shell replacement and hot disposal', () => {
  const { Target, body, mount, chat, flush, resize, reset, released, sizes } = fixture();
  const dispose = mount();
  const first = chat(), second = chat();
  const work = reset();
  body.replace(null, first.root);
  flush();
  assert.equal(work.page, 0);
  assert.equal(work.local, 1, 'only the inserted wrapper is searched');
  const bottom = () => first.flow.props.get('--yukimi-fade-bottom');
  assert.equal(bottom(), '666px');
  const stable = reset();
  resize(first.scroll); resize(first.flow); resize(first.card);
  flush();
  assert.deepEqual(stable, { page: 0, local: 0, frames: 1, rects: 3, writes: 0 });
  first.card.rect.top -= 80;
  resize(first.card); flush();
  assert.equal(bottom(), '586px');
  first.card.rect.height = 0;
  resize(first.card); flush();
  assert.equal(bottom(), '750px', 'reading fade ends at the bottom of the scrollport');
  first.scroll.replace(first.card, null); flush();
  assert.equal(bottom(), '750px');
  first.flow.rect.top += 20;
  first.scroll.replace(null, new Target('notice')); flush();
  assert.equal(bottom(), '730px', 'inserting a sibling can shift the flow without resizing it');
  first.scroll.scroll();
  body.replace(first.root, second.root); flush();
  assert.equal(first.flow.props.size, 0);
  assert.equal(first.flow.hasAttribute('data-yukimi-history-fade'), false);
  assert.equal(second.flow.hasAttribute('data-yukimi-history-fade'), true);
  const watched = [...sizes].flatMap(observer => [...observer.targets.keys()]);
  assert.equal(watched.length, 3);
  for (const node of [second.scroll, second.flow, second.card]) assert.ok(watched.includes(node));
  const detached = reset();
  first.scroll.scroll(); resize(first.flow); flush();
  assert.equal(detached.frames, 0);
  second.scroll.scroll();
  dispose(); released();
  assert.equal(second.flow.props.size, 0, 'queued frame canceled and previous mask cleared');
  const again = mount();
  assert.equal(second.flow.props.get('--yukimi-fade-bottom'), '666px');
  again(); released();
  assert.equal(second.flow.props.size, 0);
});

test('W06 reading navigation remains independent of streamed content and the mask index', () => {
  const { Target, body, document, mount, chat, change, reset, released, listeners } = fixture();
  const main = chat(body);
  main.root.dataset = { conversationVariant: 'main', contentPhase: 'active', conversationSession: 'a' };
  document.querySelector = selector => selector.startsWith('[data-conversation-content]') ? main.root : null;
  const classes = new Set();
  body.classList = { toggle: (name, active) => active ? classes.add(name) : classes.delete(name) };
  const dispose = mount();
  const shortcut = [...listeners].find(item => item.type === 'keydown').fn;
  shortcut({ target: document, key: 'I', altKey: true, shiftKey: true, preventDefault() {} });
  assert.ok(classes.has('yukimi-reading'));
  const work = reset();
  change(main.flow, { addedNodes: [new Target('row', main.flow)] });
  assert.equal(work.page + work.local, 0);
  assert.ok(classes.has('yukimi-reading'));
  main.root.dataset.conversationSession = 'b';
  change(main.root, { attributeName: 'data-conversation-session' });
  assert.equal(classes.size, 0, 'same-container navigation exits reading');
  assert.ok(main.flow.hasAttribute('data-yukimi-history-fade'));
  dispose(); released();
});

test('selection is observed only inside mounted conversation tabs, with reversal and cancellation', () => {
  const { Target, body, mount, change, reduced, released, mutations } = fixture();
  const dispose = mount();
  const strip = new Target('data-conversation-tabs');
  const previous = new Target('old', strip, { left: 10, top: 0, width: 50 });
  const active = new Target('new', strip, { left: 70, top: 0, width: 50 });
  const animations = [];
  previous.matches = selector => selector.endsWith('[role=tab][aria-selected=false]');
  strip.querySelector = selector => selector === ':scope > [role=tab][aria-selected=true]' && active;
  active.animate = (frames, options) => {
    const motion = { frames, options, effect: { getComputedTiming: () => ({ progress: .5 }) }, cancel() { this.cancelled = true; } };
    animations.push(motion);
    return motion;
  };
  const select = () => change(previous, { attributeName: 'aria-selected', oldValue: 'true' });
  body.replace(null, strip);
  const attributeRoots = [...mutations].flatMap(observer => [...observer.targets].filter(([, options]) => options.attributeFilter).map(([node]) => node));
  assert.deepEqual(attributeRoots, [strip]);
  reduced.matches = true; select();
  assert.equal(animations.length, 0);
  reduced.matches = false; select();
  assert.equal(animations[0].options.pseudoElement, '::after');
  assert.equal(animations[0].frames[0].transform, 'translateX(-60px) scaleX(1)');
  [previous.rect, active.rect] = [active.rect, previous.rect];
  select();
  assert.equal(animations[0].cancelled, true);
  assert.equal(animations[1].frames[0].transform, 'translateX(30px) scaleX(1)');
  body.replace(strip, null); select();
  assert.equal(animations[1].cancelled, true);
  assert.equal(animations.length, 2);
  body.replace(null, strip); select();
  assert.equal(animations.length, 3);
  dispose(); released();
  assert.equal(animations[2].cancelled, true);
});
