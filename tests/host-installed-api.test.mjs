import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { installDesktop } from '../lib/index.js';

// Opt-in: real installed Host classes in a fresh Cordis context, never the
// running Host. Only the connection transport and Electron helper are stubs.
// DSH_TEST_HOST_ROOT is the installed app.asar/dsh root; DSH_TEST_ELECTRON is
// its Electron executable. No profile, live sessions or runtime data is opened.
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
  const ctx = new Context();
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
  let callbacks, closed = false;
  const warnings = [];
  const facade = {
    get(name) { return name === 'connection' ? { register() {} } : ctx.get(name); },
    on: (...args) => ctx.on(...args), effect: (...args) => ctx.effect(...args), emit: (...args) => ctx.emit(...args),
    logger: () => ({ warn: message => warnings.push(message) }),
  };
  const bridge = installDesktop(facade, { startHelper(options) { callbacks = options; return { send() {}, close() { closed = true; } }; } });
  assert.deepEqual([...bridge.state.sessions.keys()], [root.id, fork.id]);
  assert.deepEqual(bridge.state.snapshot().notices.map(n => n.key).sort(), ['approval:probe-approval', 'question:ptc-question']);
  root.session.append('user/message', { id: 'reply', source: { kind: 'user-question-reply', callId: 'ptc-question' }, content: [{ type: 'text', text: '{"answers":[]}' }] }, { surfaceOp: 'append' });
  assert.deepEqual(bridge.state.snapshot().notices.map(n => n.key), ['approval:probe-approval']);
  assert.equal(bridge.state.snapshot().runningCount, 1);
  root.status = 'idle'; agentEvents(ctx, root).emit('agent/status', { status: 'idle' });
  assert.equal(bridge.state.snapshot().runningCount, 0);
  root.session.append('session/title', { title: 'Actual Host title' });
  assert.equal(bridge.state.snapshot().notices[0].title, 'Actual Host title');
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
  bridge.dispose(); assert.equal(closed, true);
  assert.deepEqual(warnings, []);
  for(const remove of removers.reverse()) remove();
  for (const release of releases.reverse()) await release();
  await titles.dispose(); await questionPlugin.dispose(); await agentsPlugin.dispose(); await projections.dispose();
  await storePlugin.dispose(); await dataPlugin.dispose();
  console.log('ACTUAL_HOST_API_OK: list/get/lifecycle/projections/startup approval/fork/child/helper-ready/dispose');
}

if (process.env.DSH_HOST_API_PROBE_CHILD === '1') {
  await probe();
} else {
  test('installed Host modules preserve root lifecycle, startup waits and projection synchronization', {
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
