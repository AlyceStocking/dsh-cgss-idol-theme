import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { loadTheme } from './helpers/theme-harness.mjs';

const rgb = hex => hex.slice(1).match(/../g).map(v => parseInt(v, 16));
const luminance = c => c.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s,v,i) => s + v * [.2126,.7152,.0722][i], 0);
const contrast = (a,b) => (Math.max(luminance(a),luminance(b)) + .05) / (Math.min(luminance(a),luminance(b)) + .05);

test('reading surfaces keep primary and secondary text above 4.5:1 over any background image', () => {
  const { tokens } = loadTheme();
  for (const mode of ['light', 'dark']) {
    for (const token of ['--yukimi-reading-surface', '--yukimi-history-surface', '--yukimi-history-code-surface', '--yukimi-composer-surface', '--yukimi-header-surface', '--dsw-specific-sidebar-fill', '--dsw-specific-bubble', '--dsw-alias-markdown-code-block']) {
      const value = tokens[token][mode];
      for (const image of [0, 255]) {
        const parts = value.startsWith('#') ? [...rgb(value), 1] : value.match(/[\d.]+/g).map(Number);
        const bg = parts.slice(0,3).map(v => v * parts[3] + image * (1-parts[3]));
        for (const label of ['primary','secondary']) {
          assert.ok(contrast(rgb(tokens[`--dsw-alias-label-${label}`][mode]), bg) >= 4.5, `${mode} ${token} ${label}`);
        }
      }
    }
  }
});

test('Windows conversation pills reset native hit-target margins without restyling other tabs', () => {
  const theme = loadTheme();
  const css = [...theme.styles][0].textContent;
  const rule = css.split('\n').find(line => line.includes(' [data-conversation-tabs] [role=tab] {'));
  assert.ok(rule, 'conversation tab rule exists');
  assert.ok(rule.startsWith('[data-slot="conversation.header"] > header[data-window-drag]:has([data-conversation-tabs]):where([data-windows-titlebar] *)'));
  assert.match(rule, /margin: 0;/);
  assert.match(rule, /min-height: 28px;/);
  assert.match(rule, /padding: 6px 12px;/);
  assert.equal(css.split('\n').some(line => /^\[role=tab\]/.test(line)), false, 'no global tab geometry override');
  theme.dispose();
});

test('conversation selection paints a separate indicator behind the tab labels', t => {
  const theme = loadTheme();
  t.after(theme.dispose);
  const css = [...theme.styles][0].textContent;
  assert.match(css, /\[data-conversation-tabs\] \{ isolation: isolate;/);
  assert.match(css, /\[data-conversation-tabs\] > \[role=tab\]::after \{[^}]*pointer-events: none;/);
  assert.match(css, /\[role=tab\]\[aria-selected=true\]::after \{[^}]*background: var\(--dsw-specific-bubble\);[^}]*z-index: -1;/);
  assert.doesNotMatch(css, /\[role=tab\]\[aria-selected=true\] \{[^}]*background:/, 'no second stationary pill');
});

test('indicator starts at the old bounds, reverses in place and avoids crossing wrapped rows', () => {
  const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  const source = client.match(/function indicatorOrigin\([^]*?\n\t\t\}/)[0];
  const origin = vm.runInNewContext(`(${source})`);
  const a = { left: 12, top: 8, width: 50 }, b = { left: 68, top: 8, width: 80 };
  const forward = origin(a, b, null, 0);
  assert.equal(forward.offset, -71);
  assert.equal(forward.scale * b.width, a.width);
  const back = origin(b, a, forward, .75);
  assert.equal(back.offset, 71 * .25);
  assert.ok(Math.abs(back.scale * a.width - 57.5) < 1e-6);
  const wrapped = origin(b, { ...a, top: 42 }, null, 0);
  assert.equal(wrapped.offset, 0);
  assert.equal(wrapped.opacity, 0);
});

test('assistant toolbar keeps both rounded ends inside the masked conversation column', t => {
  const theme = loadTheme();
  t.after(theme.dispose);
  const row = '[data-turn-tail][data-actions-reveal] > [data-clock=end]';
  const rules = [...theme.styles][0].textContent.split('\n').filter(line => line.startsWith(row));
  assert.match(rules.find(line => line.includes('background:')), /border-radius: 10px;/);
  const layout = rules.find(line => line.startsWith(row + ' {'));
  assert.match(layout, /margin-left: 0;/);
  assert.doesNotMatch(layout, /margin:|margin-top:|overflow: hidden/, 'keep the host gap and button focus rings');
});

test('assistant end actions drop on hover, with accessible and motion-free fallbacks', t => {
  const theme = loadTheme();
  t.after(theme.dispose);
  const css = [...theme.styles][0].textContent;
  const row = '[data-turn-tail][data-actions-reveal] > [data-clock=end]';
  const start = css.indexOf('@media (hover: hover) and (pointer: fine) and (not (any-pointer: coarse)) {');
  assert.ok(start > 0);
  const baseline = css.slice(0, start).split('\n').find(line => line.startsWith(row) && line.includes('opacity: 1;'));
  assert.match(baseline, /opacity: 1; transition: none;/);
  const hover = css.slice(start).split('\n}\n}')[0];
  const hidden = hover.split('\n').find(line => line.includes('opacity: 0;'));
  assert.ok(hidden.includes(row) && hidden.includes('pointer-events: none;'));
  assert.match(hidden, /^\[data-chat-flow-kind=assistant-step\][^+]* \+ \[data-chat-flow-kind=turn-tail\]/, 'a displaced toolbar must stay discoverable');
  assert.ok(hidden.includes(':not(:hover, [data-chat-flow-kind=assistant-step]:hover + *)'));
  for (const state of [':focus-visible', '[aria-expanded=true]', '[data-action-ongoing]']) assert.ok(hidden.includes(state));
  assert.match(hover, /::before \{[^}]*var\(--yukimi-tail-gap\)/, 'pointer bridge across the host margin');
  assert.match(hover, /@media \(prefers-reduced-motion: no-preference\)[\s\S]*transition: opacity [^;]*transform [\s\S]*translateY\(-/);
  assert.doesNotMatch(hover, /data-composer-stat|display: none|visibility: hidden/);
});

test('user clocks and buttons drop together on bubble hover, including echoes and follow-ups', t => {
  const theme = loadTheme();
  t.after(theme.dispose);
  const css = [...theme.styles][0].textContent;
  const [base, hover] = css.split('@media (hover: hover) and (pointer: fine) and (not (any-pointer: coarse)) {');
  const user = '[data-chat-flow] :is([data-chat-flow-kind=user], [data-chat-flow-kind=steering], [data-submission-echo], [data-pending-steering])';
  const row = user + ' div[data-clock=start]';
  const resting = user + ':not(:hover) div[data-clock=start]:not(:has(:focus-visible, [aria-expanded=true], [data-action-ongoing]))';
  assert.ok(base.includes(row + ' { opacity: 1; transition: none; }'), 'touch and mixed-input devices retain actions');
  const [mouse, motion] = hover.split('@media (prefers-reduced-motion: no-preference) {');
  assert.ok(mouse.includes(resting + ' { opacity: 0; pointer-events: none; }'));
  assert.ok(motion.includes(row + ' { transition: opacity'));
  assert.ok(motion.includes(resting + ' { transform: translateY(-6px); }'), 'stay within the user bubble gap');
});

test('composer focus restores the idol glow without tinting the idle card', t => {
  const theme = loadTheme();
  t.after(theme.dispose);
  const css = [...theme.styles][0].textContent;
  assert.match(css, /\[data-composer-card\]:focus-within \{[^}]*0 0 28px 6px rgba\(var\(--yukimi-accent-rgb\), \.28\)/);
  assert.doesNotMatch(css, /\[data-composer-card\] \{[^}]*--yukimi-accent-rgb/);
});

for (const timerKey of ['timer', 'std:timer']) {
  test(`client activates once with ${timerKey} available at startup or registered later`, () => {
    for (const lateTimer of [false, true]) {
      const theme = loadTheme({ timerKey, lateTimer });
      assert.deepEqual([...theme.inject], ['theme', 'slots', 'connection'], 'no timer key can block the outer plugin');
      assert.deepEqual(theme.registrations.map(({ spec }) => spec.id), ['yukimi-decorations']);
      assert.equal(theme.styles.size, 1);
      theme.dispose();
      assert.equal(theme.styles.size, 0);
      assert.equal(theme.mediaListeners.size, 0);
    }
  });
}

test('disposing plugin removes its styles and token overrides', () => {
  const theme = loadTheme();
  assert.equal(theme.styles.size, 1);
  theme.dispose();
  assert.equal(theme.styles.size, 0);
  assert.equal(theme.currentTokens(), undefined);
});

test('page tint leaves the background art visible while content has its own reading surface', () => {
  const { tokens } = loadTheme();
  for (const mode of ['light','dark']) {
    const alpha = Number(tokens['--dsw-alias-bg-base'][mode].match(/[\d.]+/g)[3]);
    assert.ok(alpha <= 0.15);
    assert.ok(tokens['--yukimi-reading-surface'][mode]);
  }
});


test('only card and signature hide on compact screens; the floating pet keeps its identity', () => {
  const theme=loadTheme(true);
  assert.deepEqual(theme.registrations.map(r=>r.spec.name), ['shell.overlay']);
  const {spec,component}=theme.registrations[0];
  const input=spec.inject();
  const render=()=>component({usePreferences: selector=>selector(input.hooks.preferences.getSnapshot()), update:input.update});
  assert.equal(render().children[2].props.show,false);
  input.update({showMobamas:true});
  const wide=render();
  assert.equal(wide.children[0].props.show,true);
  assert.equal(wide.children[2].props.show,true);
  theme.resize(false);
  const compact=render();
  assert.equal(compact.children[0].props.show,false);
  assert.equal(compact.children[2].props.show,false);
  assert.equal(compact.children[1].type,wide.children[1].type);
  assert.equal(compact.children[1].props.hidden,undefined);
  input.update({showSign:false});
  theme.resize(true);
  assert.equal(render().children[0].props.show,false);
  assert.equal(render().children[2].props.show,true);
  theme.dispose();
  assert.equal(theme.mediaListeners.size,0);
});
