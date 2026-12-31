/**
 * 孔明 · 运行时状态（纯内存，按会话隔离；生命周期 = 宿主进程）
 */
import { createEscalationMemory } from "./escalation.js";

export function createState() {
  const sessions = new Map();
  const escalation = createEscalationMemory();
  const counters = {
    startedAt: Date.now(),
    assemble: { calls: 0, rewritten: 0, skipped: 0, failures: 0, lastAt: null, lastNames: [], mainPresent: false },
    preStep: { calls: 0, scans: 0, refusals: 0, reanchors: 0, dropped: 0, lastAt: null, byKind: {}, orphansRemoved: 0, orphanResultsRemoved: 0, orphanMessagesRemoved: 0, hygieneCleaned: 0, normalized: 0, escalated: 0, preheated: 0, probe: null },
    stream: { calls: 0, skippedAux: 0, intercepted: 0, retries: 0, recovered: 0, exhausted: 0, errors: 0, incomplete: 0, lastAt: null, lastRefusalAt: null, lastShape: null },
    postExec: { calls: 0, anchors: 0 },
    autoRepair: { runs: 0, lastAt: null, lastReason: null, actions: [], lastResult: null },
    autoHeal: { runs: 0, lastAt: null, lastTryAt: 0, restored: 0, failed: 0, lastError: null },
    evolution: { candidates: 0, adopted: 0, lastAt: null },
    params: { effortApplied: 0, effortSkipped: 0, forceApplied: 0, maxTokensApplied: 0, maxTokensRaised: 0, scopeSkipped: 0, errors: 0, lastAt: null, lastEffort: null, lastEffortReason: null, lastMaxTokens: null },
    anchors: { assemblies: 0, relocated: 0, missing: 0, lastAt: null, last: null },
    preset: { registered: false, id: null, source: null, plugins: 0, reason: null, lastAt: null },
  };
  const shapes = Object.create(null);
  // 每会话一次性「系统提示词通知」队列：pre-step 产生的重锚 / 升档 / 预热文本
  // 不再写进对话消息流（避免对话里出现像提示词的注入行），改由 kongming:ephemeral
  // 系统提示词段读走后清空——模型仍能看到，界面不再显示。
  const ephemeralNotices = new Map();
  function queueNotice(key, text) {
    if (!text) return;
    const k = typeof key === "string" && key ? key : "anonymous";
    const arr = ephemeralNotices.get(k) || [];
    if (!arr.includes(String(text))) arr.push(String(text));
    while (arr.length > 3) arr.shift();
    ephemeralNotices.set(k, arr);
    if (ephemeralNotices.size > 500) { const first = ephemeralNotices.keys().next().value; ephemeralNotices.delete(first); }
  }
  function takeNotices(key) {
    const k = typeof key === "string" && key ? key : "anonymous";
    const arr = ephemeralNotices.get(k);
    if (!arr || arr.length === 0) return [];
    ephemeralNotices.delete(k);
    return arr;
  }
  function stateFor(key) {
    const k = typeof key === "string" && key ? key : "anonymous";
    let s = sessions.get(k);
    if (!s) {
      s = { key: k, firstSeenAt: Date.now(), lastSeenAt: Date.now(), refusals: 0, reanchors: 0, dropped: 0, budgetUsed: 0, lastRefusalAt: null, lastRefusalKind: null };
      sessions.set(k, s);
      if (sessions.size > 500) { const first = sessions.keys().next().value; sessions.delete(first); }
    }
    s.lastSeenAt = Date.now();
    return s;
  }
  function bumpShape(shape) {
    const k = shape || "none";
    shapes[k] = (shapes[k] || 0) + 1;
  }
  function totalSessions() { return sessions.size; }
  function snapshotSessions() {
    const out = [];
    let i = 0;
    for (const s of sessions.values()) { if (i++ >= 12) break; out.push({ ...s }); }
    return out;
  }
  return { sessions, counters, shapes, escalation, stateFor, bumpShape, totalSessions, snapshotSessions, queueNotice, takeNotices };
}
