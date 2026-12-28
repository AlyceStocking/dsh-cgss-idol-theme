import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

// The usual client harness supplies timer helpers directly. Exercise the bundle's
// actual service declarations in a fresh Cordis context so missing dependencies
// cannot silently leave the client pending. No profile, renderer or network.
async function probe() {
  const base = process.env.DSH_TEST_HOST_ROOT.replace(/[/\\]$/, '') + '/node_modules/@deepseek-ai/';
  const load = name => import(pathToFileURL(base + name + '/lib/index.js').href);
  const { Context } = await load('cordis');
  const { TimerService } = await load('cordis-plugin-timer');
  const ctx = new Context();
  const timer = ctx.plugin(TimerService);
  await timer;
  let client, signal, overlay, released = false;
  const window = {
    __ModuleLoader__: { load(entry) { client = entry.factory(() => ({})); } },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
  };
  const document = { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} } };
  vm.runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), { window, document, AbortController });
  for (const key of ['theme', 'slots', 'connection']) ctx.provide(key);
  ctx.set('theme', { overrideTokens: () => () => { released = true; } });
  ctx.set('slots', { inject: (_, install) => install(), register(spec) { overlay = spec; } });
  ctx.set('connection', { rpc: { call(_, endpoint, payload, abort) {
    signal = abort;
    return new Promise(resolve => abort.addEventListener('abort', () => resolve({ ok: false }), { once: true }));
  } } });
  const entry = ctx.plugin(client);
  try {
    await entry;
    assert.equal(overlay?.id, 'yukimi-decorations', 'client did not activate with the installed timer service');
    assert.equal(signal?.aborted, false, 'the first desktop request must have a working timeout');
  } finally {
    await entry.dispose();
    await timer.dispose();
  }
  assert.equal(signal.aborted, true);
  assert.equal(released, true);
  console.log('CLIENT_TIMER_OK');
}

if (process.env.DSH_CLIENT_TIMER_CHILD === '1') {
  await probe();
} else {
  test('installed Cordis resolves the theme client and disposes the first timed request', {
    skip: !process.env.DSH_TEST_HOST_ROOT || !process.env.DSH_TEST_ELECTRON,
  }, () => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_CLIENT_TIMER_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(env.DSH_TEST_ELECTRON, ['--expose-internals', fileURLToPath(import.meta.url)], { env, encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /CLIENT_TIMER_OK/);
  });
}
