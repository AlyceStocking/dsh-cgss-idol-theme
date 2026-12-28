import { randomUUID } from 'node:crypto';
import { DesktopState, validId } from './desktop-state.js';
import { launchHelper } from './desktop-process.js';
import { petDialogue, petAction } from '../desktop/logic.js';
import { getCharacter } from './characters.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const inject = ['connection', 'webServer', 'agents', 'sessionProjections'];

export function apply(ctx) {
  if (process.platform !== 'win32' || ctx.get('profileContext')?.name !== 'desktop') return;
  try { installDesktop(ctx); }
  catch (error) { startupError(error); throw error; }
}

function startupError(error) {
  // Only our own initialization failures, with no conversation data.
  try {
    const directory = path.join(process.env.DSH_HOME || path.join(homedir(), '.dsh'), 'idol-desktop');
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'startup-error.log'), `${new Date().toISOString()}\n${error?.stack ?? String(error)}\n`, 'utf8');
  } catch { /* Preserve the original error if diagnostics cannot be written. */ }
}

export function installDesktop(ctx, { startHelper = launchHelper, state = new DesktopState() } = {}) {
  const agents = ctx.get('agents'), projections = ctx.get('sessionProjections');
  // Old Hosts expose runtime roots(); current AgentRegistry exposes all live
  // agents through list(). Origin, not parentSession, marks delegated children:
  // independent forks may have a parentSession and still be root sessions.
  const rootAgents = typeof agents.roots === 'function' ? () => agents.roots()
    : typeof agents.list === 'function' ? () => agents.list().filter(agent => agent.session?.header.origin !== 'subagent')
    : undefined;
  if (!rootAgents) throw new TypeError('Unsupported agents registry: expected roots() or list()');
  const sessions = new Map(), liveQuestions = new Set(), toolQuestions = new Map();
  let helper, disposed = false, publishTimer;
  // Only the browser snapshot is versioned. A turn, token or title change must
  // not wake the page. The instance also distinguishes navigation IDs after HMR.
  const instance = randomUUID(), readers = new Set();
  let revision = 0;
  // Default Yukimi is also a legitimate saved selection. Never infer whether
  // the desktop has loaded its preferences from the appearance values alone.
  let hasAppearance = false, editedBeforeReady = false;
  const appearanceStatus = () => hasAppearance ? 'saved' : helper && !state.active ? 'starting' : 'empty';
  const clientChanged = () => {
    revision++;
    for (const finish of readers) finish();
  };
  const waitForChange = signal => new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      readers.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, 25_000);
    timer.unref();
    readers.add(finish);
    signal?.addEventListener('abort', finish, { once: true });
  });
  const report = error => {
    try {
      const logger = typeof ctx.logger === 'function' ? ctx.logger('cgss-idol-theme') : ctx.logger;
      logger?.warn?.(String(error?.message ?? error));
    } catch {}
  };
  const safely = fn => { try { return fn(); } catch (error) { report(error); } };
  const announce = (name, payload) => safely(() => ctx.emit(name, Object.freeze(payload)));
  const announceAppearance = () => {
    const { characterId, cardIndex } = state.preferences;
    const character = getCharacter(characterId);
    announce('idol/appearance', {
      version: 1, characterId, name: character.name, outfit: character.outfitIds[cardIndex],
      avatarUrl: character.IMG + character.ICONS[cardIndex],
    });
  };
  const updatePreferences = patch => {
    const previous = state.preferences, previousCharacterId = previous.characterId;
    const preferences = state.updatePreferences(patch);
    if (Object.keys(preferences).some(key => preferences[key] !== previous[key])) clientChanged();
    const { characterId } = preferences;
    if (characterId !== previousCharacterId) {
      announce('idol/character-changed', { version: 1, characterId, previousCharacterId });
    }
    announceAppearance();
    return preferences;
  };
  const stateOf = (session, key) => {
    const view = session.readonlyView?.();
    if (typeof view?.getState !== 'function') return projections.stateOf(session, key);
    // The state map keeps released keys readable at their last sequence.
    // They no longer describe live waits; do not fall back to an older view.
    const entry = view.getState(key);
    if (!entry?.meta.registered) return undefined;
    if (entry.meta.error) throw entry.error;
    return entry.value;
  };
  const titleOf = session => stateOf(session, 'title') || '会话';
  const isRoot = agent => rootAgents().includes(agent);
  const track = agent => {
    if (!agent?.session || !isRoot(agent)) return false;
    sessions.set(agent.session.id, agent.session);
    state.track(agent.session.id, { title: titleOf(agent.session), running: agent.status === 'running' });
    return true;
  };
  const questionsOf = session => [
    ...(stateOf(session, 'userQuestions')?.questions.active ?? []),
    ...[...(toolQuestions.get(session.id) ?? [])].map(callId => ({ callId })),
    ...[...liveQuestions].filter(question => question.sessionId === session.id),
  ];
  const publish = () => {
    if (disposed || publishTimer) return;
    // Coalesce automatic approval decisions so they do not look like a human wait.
    publishTimer = setTimeout(() => {
      publishTimer = undefined;
      if (disposed) return;
      if (state.active) safely(() => helper?.send({ ...state.snapshot(), hasAppearance }));
      // Use the same coalescing window even when the companion isn't running.
      for (const dialogue of state.takeDialogues()) announce('idol/dialogue', dialogue);
    }, 25);
    publishTimer.unref();
  };
  const syncQuestions = session => { state.reconcileQuestions(session.id, questionsOf(session)); publish(); };
  const restore = agent => {
    if (!track(agent)) return;
    const boundary = typeof agents.turnBoundaryOf === 'function'
      ? agents.turnBoundaryOf(agent.session) : stateOf(agent.session, 'turnBoundary');
    const start = boundary?.openTurnStartSeq;
    if (Number.isSafeInteger(start) && start >= 0) {
      const approvals = new Map(), calls = new Set();
      // A fork can inherit a partial turn. Only restore this session's own waits.
      const ownStart = Math.max(start, agent.session.inheritedEventCount ?? 0);
      for (let seq = ownStart; seq < agent.session.seq; seq++) {
        const event = agent.session.eventAt(seq);
        if (event?.type === 'approval/asked') approvals.set(event.data.id, event);
        if (event?.type === 'approval/decided') approvals.delete(event.data.id);
        if (event?.type === 'tool/call' && event.data.name === 'ask_user_question') calls.add(event.data.callId);
        if (event?.type === 'tool/result') calls.delete(event.data.message?.toolCallId);
      }
      toolQuestions.set(agent.id, calls);
      for (const event of approvals.values()) state.observe(agent.id, event);
    }
    syncQuestions(agent.session);
  };
  const stopProjection = projections.onChanged((session, key) => {
    if (disposed || !sessions.has(session.id)) return;
    if (key === 'userQuestions') safely(() => syncQuestions(session));
    if (key === 'title') safely(() => { state.track(session.id, { title: titleOf(session) }); publish(); });
  });
  const stopEvents = [];
  const listen = (event, fn, options = {}) => stopEvents.push(ctx.on(event, fn, { global: true, ...options }));
  listen('idol/pet-request', request => safely(() => {
    if (disposed || !request || typeof request !== 'object' || Array.isArray(request) || request.version !== 1) return;
    const { action } = request;
    if (action === 'sync') announceAppearance();
    else if (state.active && petAction(action)) helper?.send({ type: 'pet-request', action });
  }));
  listen('agent/created', ({ agent }) => safely(() => restore(agent)));
  listen('agent/status', ({ agent, status }) => safely(() => {
    if (!track(agent)) return;
    state.track(agent.session.id, { running: status === 'running' }); publish();
  }));
  listen('agent/disposed', ({ agent }) => safely(() => {
    if (sessions.get(agent.id) === agent.session) { state.track(agent.id, { running: false }); publish(); }
  }));
  listen('session/event', (session, event) => safely(() => {
    if (!sessions.has(session.id) && !track(agents.get(session.id))) return;
    state.observe(session.id, event);
    if (event.type === 'tool/call' && event.data.name === 'ask_user_question' && validId(event.data.callId)) {
      const calls = toolQuestions.get(session.id) ?? new Set();
      calls.add(event.data.callId); toolQuestions.set(session.id, calls);
      state.ask(session.id, event.data.callId);
    }
    if (event.type === 'tool/result') {
      toolQuestions.get(session.id)?.delete(event.data.message?.toolCallId);
      syncQuestions(session);
    }
    publish();
  }));
  // Delegate the waterfall unchanged. Session events also cover older blocking question tools.
  listen('user-questions/request', async (request, next) => {
    const { agent, signal } = request;
    if (!agent || !isRoot(agent) || signal?.aborted) return next();
    const approval = request.questions?.some(q => ['plan-review', 'approval'].includes(q.intent?.kind));
    // Don't merge an independent approval or deadline with a legacy tool/call.
    if (!request.wait?.callId && !request.timeout && !approval && toolQuestions.get(agent.id)?.size) return next();
    const callId = request.wait?.callId || randomUUID();
    // The Host can expire a request before a downstream answerer returns.
    // Remove only this foreground wait; a continued projection may still own it.
    const question = {
      sessionId: agent.id, callId,
      finish() {
        if (!liveQuestions.delete(question)) return;
        signal?.removeEventListener('abort', question.finish);
        if (!disposed && sessions.get(agent.id) === agent.session) safely(() => syncQuestions(agent.session));
      },
    };
    safely(() => {
      track(agent); liveQuestions.add(question);
      signal?.addEventListener('abort', question.finish, { once: true });
      state.ask(agent.id, callId, approval);
      publish();
    });
    try { return await next(); }
    finally { question.finish(); }
  }, { prepend: true });

  for (const agent of rootAgents()) safely(() => restore(agent));

  // Older Connection.rpc getters can capture their provider's shadow context.
  // Register with the explicit consuming context so webServer injection and
  // disposal belong to this plugin; authentication still uses Connection.
  ctx.get('connection').register(ctx, '/yukimi', async (endpoint, payload, signal) => {
    // Connection only carries unary RPC on custom channels. Don't hold a
    // socket without a helper, or take the entire HTTP/1.1 pool across tabs.
    const watch = endpoint === 'state' && payload?.watch === 1;
    const canWait = () => helper && readers.size < 3;
    const current = () => payload?.instance === instance && payload.revision === revision;
    if (watch && canWait() && current() && !disposed && !signal?.aborted) await waitForChange(signal);
    if (disposed || signal?.aborted) return { ok: false, error: { code: 'yukimi/disposed', message: 'Bridge request stopped', details: {} } };
    if (endpoint === 'state') {
      if (!watch) return { ok: true, value: state.clientSnapshot() };
      if (canWait() && current()) return { ok: true, value: null };
      return { ok: true, value: { ...state.clientSnapshot(), instance, appearanceStatus: appearanceStatus(),
        ...(canWait() ? { revision } : {}), ...(!helper ? { offlineRevision: revision } : {}) } };
    }
    if (endpoint === 'preferences' || endpoint === 'restore') {
      const restoring = endpoint === 'restore';
      // First cached page wins only while the same Host is still empty. A
      // late tab may neither undo a live edit nor seed a replacement Host.
      const retry = !helper && payload?.offlineRevision === revision;
      if (restoring && (payload?.instance !== instance || (!retry && appearanceStatus() !== 'empty'))) return { ok: true, value: false };
      if (!restoring && payload?.expectedCharacterId !== undefined && payload.expectedCharacterId !== state.preferences.characterId) {
        return { ok: true, value: { ...state.preferences } };
      }
      const first = !hasAppearance, priorRevision = revision;
      hasAppearance = true;
      if (!state.active && helper) editedBeforeReady = true;
      const preferences = updatePreferences(restoring ? payload.preferences : payload);
      if (first && revision === priorRevision) clientChanged();
      if (state.active) helper?.send({ type: 'preferences', preferences });
      return { ok: true, value: preferences };
    }
    if (endpoint === 'ack-navigation') {
      const accepted = typeof payload?.requestId === 'string'
        && (payload.instance === undefined || payload.instance === instance) && state.ackNavigation(payload.requestId);
      if (accepted) clientChanged();
      return { ok: true, value: accepted };
    }
    return { ok: false, error: { code: 'yukimi/unknown-endpoint', message: 'Unknown endpoint', details: {} } };
  });
  helper = startHelper({
    onError: report,
    onExit() {
      helper = null;
      if (!disposed) { state.active = false; clientChanged(); }
    },
    onMessage(message) {
      if (disposed) return;
      safely(() => {
        if (message.type === 'ready') {
          editedBeforeReady = false;
          if (!state.active) { state.active = true; clientChanged(); }
          announceAppearance(); publish();
        }
        if (message.type === 'preferences') {
          // Older companions also send preferences before ready, but do not
          // identify empty storage. Treat their initial snapshot as saved.
          if (!state.active && editedBeforeReady) { editedBeforeReady = false; return; }
          if (message.initial && message.hasSavedAppearance === false) return;
          hasAppearance = true;
          updatePreferences(message.preferences); publish();
        }
        if (state.active && (message.type === 'idle-dialogue' || message.type === 'click-dialogue')) {
          const source = message.type === 'click-dialogue' ? 'click' : 'idle';
          const line = petDialogue(message, state.preferences, source);
          if (line) announce('idol/dialogue', { version: 1, source, ...line });
        }
        if (message.type === 'open-session' && state.navigate(message.sessionId)) clientChanged();
        if (message.type === 'notice-shown' && validId(message.id)) state.acknowledge(message.id);
      });
    },
  });
  const dispose = () => {
    if (disposed) return;
    disposed = true; state.active = false; clearTimeout(publishTimer);
    for (const finish of readers) finish();
    for (const stop of stopEvents) stop();
    for (const question of liveQuestions) question.finish();
    stopProjection(); toolQuestions.clear(); sessions.clear();
    helper?.close(); helper = null;
  };
  ctx.effect(() => dispose);
  return { state, dispose };
}
