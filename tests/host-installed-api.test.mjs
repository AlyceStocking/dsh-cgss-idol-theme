import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { PassThrough, Readable } from 'node:stream';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { inject, installDesktop } from '../lib/index.js';

// Opt-in: real installed Host classes in a fresh Cordis context, never the
// running Host. Exercise Connection's real HTTP bridge using in-memory streams;
// no ports, profile, real answer UI or Electron helper are opened.
// DSH_TEST_HOST_ROOT is the installed app.asar/dsh root; DSH_TEST_ELECTRON is
// its Electron executable.
async function rpc(route, peer, method, payload = {}) {
  const envelope = { type: 'client-request', rpcId: 'probe', method, payload };
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(envelope))]), {
    url: `/yukimi/${method}`, method: 'POST', headers: { 'content-type': 'application/json' },
  });
  const res = new PassThrough();
  res.writeHead = status => assert.equal(status, 200);
  await route.handler(req, res, peer);
  const reply = JSON.parse(res.read().toString());
  assert.equal(reply.type, 'server-response');
  assert.equal(reply.rpcId, envelope.rpcId);
  return reply.result;
}

async function probe() {
  const base = process.env.DSH_TEST_HOST_ROOT.replace(/[/\\]$/, '') + '/node_modules/@deepseek-ai/';
  const load = name => import(pathToFileURL(base + name + '/lib/index.js').href);
  const { Context } = await load('cordis');
  const { AgentRegistry, agentEvents } = await load('dsh-agent');
  const { PersistedSessionDataService } = await load('dsh-session-data-persisted');
  const { SessionStore } = await load('dsh-session-store');
  const { SessionProjectionRegistry } = await load('dsh-session-projection');
  const { UserQuestionService } = await load('dsh-user-questions');
  const { titleProjectionDefinition } = await load('dsh-session-title');
  const connection = await load('dsh-client-connection');
  const ctx = new Context();
  const routes = new Map();
  ctx.provide('webServer');
  ctx.set('webServer', { register(route) {
    assert.ok(!routes.has(route.path));
    routes.set(route.path, route);
    return () => routes.delete(route.path);
  } });
  const transport = ctx.plugin(connection); await transport;
  // No sessionPersistence provider: these sessions and their state stay in memory.
  const dataPlugin = ctx.plugin(PersistedSessionDataService); await dataPlugin;
  const storePlugin = ctx.plugin(SessionStore); await storePlugin;
  const projections = ctx.plugin(SessionProjectionRegistry); await projections;
  const agentsPlugin = ctx.plugin(AgentRegistry); await agentsPlugin;
  const questionPlugin = ctx.plugin(UserQuestionService); await questionPlugin;
  const titles = await ctx.get('sessionProjections').register(titleProjectionDefinition);
  const registry = ctx.get('agents');
  const sessions = ctx.get('sessions'), releases = [];
  async function createSession(id, meta) {
    const data = await ctx.get('sessionData').create(id, meta);
    const session = sessions.prepare(data, { mode: 'create' });
    const leave = sessions.enter(session);
    releases.push(async () => { leave(); await data.close(); });
    sessions.announce(session);
    return session;
  }
  assert.equal(typeof registry.roots, 'undefined');
  assert.equal(typeof registry.list, 'function');
  const root = { id: 'probe-root', status: 'running', session: await createSession('probe-root') };
  root.session.append('turn/start', { turn: 1 });
  root.session.append('approval/asked', { id: 'probe-approval' });
  root.session.append('tool/ptc-dispatch', { callId: 'ptc-parent', subCallId: 'ptc-question', name: 'ask_user_question', isError: false, arguments: { questions: [{ id: 'q', question: 'Continue?' }] }, content: [{ type: 'text', text: '{"pending":true}' }] });
  const child = { id: 'probe-child', status: 'running', session: await createSession('probe-child', { origin: 'subagent', parentSession: root.id }) };
  const fork = { id: 'probe-fork', status: 'idle', session: await createSession('probe-fork', { parentSession: root.id }) };
  const removers = [];
  for (const a of [root, child, fork]) { removers.push(registry.enter(a)); await registry.announce(a, 'startup'); }
  assert.strictEqual(registry.get(root.id), root);
  // Register the answerer first: the plugin must still observe the scoped
  // waterfall, delegate it once and preserve the answer.
  let answer, callbacks, bridge, closed = false;
  const unlisten = ctx.on('user-questions/request', () => new Promise(resolve => { answer = resolve; }), { global: true });
  const consumer = ctx.plugin({ name: 'idol-host-probe', inject, apply(owner) {
    bridge = installDesktop(owner, { startHelper(options) { callbacks = options; return { send() {}, close() { closed = true; } }; } });
  } });
  await consumer;
  const route = routes.get('/yukimi');
  assert.equal(route.auth, 'required');
  const peer = ctx.get('connection').browserPeer;
  assert.deepEqual(await rpc(route, peer, 'state'), { ok: true, value: bridge.state.clientSnapshot() });
  assert.deepEqual([...bridge.state.sessions.keys()], [root.id, fork.id]);
  assert.deepEqual(bridge.state.snapshot().notices.map(n => n.key).sort(), ['approval:probe-approval', 'question:ptc-question']);
  root.session.append('user/message', { id: 'reply', source: { kind: 'user-question-reply', callId: 'ptc-question' }, content: [{ type: 'text', text: '{"answers":[]}' }] }, { surfaceOp: 'append' });
  assert.deepEqual(bridge.state.snapshot().notices.map(n => n.key), ['approval:probe-approval']);
  assert.equal(bridge.state.snapshot().runningCount, 1);
  root.status = 'idle'; agentEvents(ctx, root).emit('agent/status', { status: 'idle' });
  assert.equal(bridge.state.snapshot().runningCount, 0);
  root.session.append('session/title', { title: 'Actual Host title' });
  assert.equal(bridge.state.snapshot().notices[0].title, 'Actual Host title');
  root.session.append('approval/decided', { id: 'probe-approval', outcome: 'allowed-once' });
  root.session.append('tool/call', { turn: 1, step: 1, name: 'ask_user_question', callId: 'blocking', arguments: '{}' });
  const questions = [{ id: 'q', question: 'Continue?' }];
  const service = ctx.get('userQuestions');
  const pending = service.ask({ agent: root, questions });
  assert.deepEqual(bridge.state.snapshot().notices.map(n => n.key), ['question:blocking']);
  const chosen = { answers: [{ id: 'q', selected: [] }] };
  answer(chosen);
  assert.deepEqual(await pending, chosen);
  root.session.append('tool/result', { turn: 1, step: 1, message: { role: 'tool', id: 'result', toolCallId: 'blocking',
    source: { kind: 'tool', callId: 'blocking' }, content: [{ type: 'text', text: JSON.stringify(chosen) }] } }, { surfaceOp: 'append' });
  assert.deepEqual(bridge.state.snapshot().notices, []);
  if (typeof service.watchTimeout === 'function') {
    // Host expiry wins even when the downstream answerer ignores cancellation.
    const expired = service.ask({ agent: root, questions, timeoutMs: 30 });
    assert.equal(bridge.state.snapshot().notices.length, 1);
    await assert.rejects(expired, { code: 'ASK_TIMED_OUT' });
    assert.deepEqual(bridge.state.snapshot().notices, []);
    answer(chosen);
    const approval = service.ask({ agent: root, questions: [{ ...questions[0], detail: 'Probe',
      options: [{ label: 'Yes' }, { label: 'No' }], intent: { kind: 'approval', approve: 'Yes', reject: 'No' } }] });
    assert.deepEqual(bridge.state.snapshot().notices.map(n => n.kind), ['approval']);
    answer(chosen);
    assert.deepEqual(await approval, chosen);
    assert.deepEqual(bridge.state.snapshot().notices, []);
  }
  const late = { id: 'probe-late', status: 'running', session: await createSession('probe-late') };
  late.session.append('turn/start', { turn: 1 });
  late.session.append('approval/asked', { id: 'late-approval' });
  const removeLate = registry.enter(late); await registry.announce(late, 'resume');
  assert.ok(bridge.state.snapshot().notices.some(n => n.key === 'approval:late-approval'));
  assert.equal(bridge.state.snapshot().runningCount, 1);
  removeLate();
  assert.equal(registry.get(late.id), undefined);
  assert.equal(bridge.state.snapshot().runningCount, 0);
  callbacks.onMessage({ type: 'ready' });
  assert.equal(bridge.state.active, true);
  assert.equal((await rpc(route, peer, 'state', { watch: 1 })).value.active, true);
  await consumer.dispose(); assert.equal(closed, true);
  assert.equal(routes.has('/yukimi'), false, 'channel must leave with the consumer, not the Connection provider');
  const logs = ctx.logger('cgss-idol-theme').service?.buffer ?? [];
  assert.deepEqual(logs.filter(log => log.name === 'cgss-idol-theme' && log.type === 'warn'), []);
  await unlisten();
  for (const remove of removers.reverse()) remove();
  for (const release of releases.reverse()) await release();
  await titles.dispose(); await questionPlugin.dispose(); await agentsPlugin.dispose(); await projections.dispose();
  await storePlugin.dispose(); await dataPlugin.dispose();
  await transport.dispose();
  console.log('ACTUAL_HOST_API_OK: list/get/lifecycle/projections/approval/fork/child/question waterfall/helper-ready/RPC/dispose');
}

if (process.env.DSH_HOST_API_PROBE_CHILD === '1') {
  await probe();
} else {
  test('installed Host modules preserve root lifecycle, projections, question waterfall and RPC ownership', {
    skip: !process.env.DSH_TEST_HOST_ROOT || !process.env.DSH_TEST_ELECTRON,
  }, () => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOST_API_PROBE_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.env.DSH_TEST_ELECTRON, ['--expose-internals', fileURLToPath(import.meta.url)], { encoding: 'utf8', timeout: 30000, env });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /ACTUAL_HOST_API_OK/);
  });
}
