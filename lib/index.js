/**
 * 孔明 (dsh-kongming) · DSH desktop 常驻自动破甲插件
 *
 * 只用官方扩展面：
 *   - ctx.systemPrompt.section()            静态 layer 兜底
 *   - "system-prompt/assemble" waterfall    装配重写（主路径）
 *   - "agent/pre-step"                      拒答重锚 / 丢弃被拒 assistant
 *   - "llm/stream"                          思考链/正文早停 + 阶梯重试
 *   - "tools/post-execute"                  工具后计数（预留）
 *   - ctx.inject(["webServer"])             只读/控制路由
 * 不 patch ctx.systemPrompt.assemble，不使用外部 Symbol，不写宿主文件。
 */
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULTS, LABEL, PLUGIN_ID, atomicWriteJson, dataDir, ensureDirs, evaluateConfig,
  healthFile, quarantineBadTuning, repairTuning, resolveDshHome, traceFile, tuningFile, writeTuning,
} from "./config.js";
import { loadAssets, kernelDir } from "./assets.js";
import { createAssembler } from "./assembler.js";
import { createPreStep } from "./prestep.js";
import { createStreamGuard, FRAMES } from "./stream.js";
import { createRecover } from "./recover.js";
import { createState } from "./state.js";
import { createMetrics } from "./metrics.js";
import { createEvolution } from "./evolution.js";
import { createAdaptive } from "./adaptive.js";
import { fetchMissingAssets, checkUpdate } from "./autoheal.js";
import { runSelfCheck, detectConflicts } from "./selfcheck.js";
import { registerRoutes } from "./routes.js";
import { createParams } from "./params.js";
import { registerKongmingPresets } from "./preset.js";
import { detectHostVersion, isCompatibleVersion, isTestedVersion } from "./compat.js";
import { analyze, shapeLabel } from "./rules.js";
import { listPlaybooks, getPlaybook } from "./playbooks.js";
import { fetchOnlinePoems, localPoems } from "./poems.js";
import { PRESET_PROFILES } from "./params.js";

export const name = "dsh-kongming";
export const inject = ["systemPrompt", "tools"];
export { DEFAULTS };

const PLUGIN_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    return typeof pkg.version === "string" && pkg.version ? pkg.version : "0.0.0";
  } catch { return "0.0.0"; }
})();

function safe(fn, fallback = null) { try { return fn(); } catch { return fallback; } }

export function apply(ctx, config = {}) {
  if (typeof ctx !== "object" || ctx === null) throw new TypeError("dsh-kongming: ctx is required");
  if (typeof ctx.systemPrompt?.section !== "function") throw new TypeError("dsh-kongming: ctx.systemPrompt.section is required");
  if (typeof config !== "object" || config === null || Array.isArray(config)) throw new TypeError("dsh-kongming: config must be an object");

  const home = resolveDshHome(undefined, process.env);
  ensureDirs(home);
  const metrics = createMetrics(home);
  const state = createState();
  const evolution = createEvolution(home);
  const adaptive = createAdaptive(home, FRAMES);
  state.update = { checkedAt: 0, pending: false, result: null };
  state.hostAdapt = { seen: null, prev: null, at: null, compatible: null, tested: null };
  try {
    const hv0 = detectHostVersion();
    if (hv0) state.hostAdapt = { seen: hv0, prev: null, at: Date.now(), compatible: isCompatibleVersion(hv0), tested: isTestedVersion(hv0) };
  } catch { /* ignore */ }
  const emitEvent = (event) => { try { metrics.appendEvent(event); } catch { /* ignore */ } };
  function maybeAutoGenerate() {
    try {
      if (getConfig().evolution !== true) return;
      const snap = evolution.snapshot();
      const pending = (snap.candidates || []).filter((c) => c.status !== "adopted" && c.status !== "rejected").length;
      if (pending >= 6) return;
      const r = evolution.generateCandidates({ max: 1 });
      if (r && Array.isArray(r.created) && r.created.length) {
        metrics.trace("evolution.auto_generate", `created=${r.created.map((x) => x.id).join(",")}`);
        emitEvent({ event: "evolution.auto_generate", created: r.created.map((x) => x.id) });
      }
    } catch { /* ignore */ }
  }
  const recordRefusal = (evt) => {
    try { if (getConfig().evolution === true) { evolution.record(evt); maybeAutoGenerate(); } } catch { /* ignore */ }
  };
  const lastError = { value: null };
  const recordError = (where, error) => {
    const text = String(error?.message || error || "unknown").slice(0, 240);
    lastError.value = `${where}: ${text}`;
    metrics.trace("error", `${where}: ${text}`);
  };

  // 配置：单一求值器 + 启动自愈（坏 tuning.json → 隔离 + 默认值）
  let cfgInfo = evaluateConfig(home, config);
  if (cfgInfo.fatal && DEFAULTS.autoRepair) {
    const moved = safe(() => quarantineBadTuning(home));
    metrics.trace("repair.config", `quarantined bad tuning -> ${moved ? path.basename(moved) : "none"}`);
    state.counters.autoRepair.runs += 1;
    state.counters.autoRepair.lastAt = Date.now();
    state.counters.autoRepair.lastReason = "tuning.json 无法解析，已隔离并恢复默认";
    state.counters.autoRepair.actions.push({ at: new Date().toISOString(), action: "quarantine-tuning", result: moved ? path.basename(moved) : "none" });
    cfgInfo = evaluateConfig(home, config);
  }
  // v0.2.2 一次性迁移：0.2.1 曾为规避流截断把 streamGuard=false / refusalRetries=0 当临时开关；
  // 根因（stream.js 在 tool-call-delta 处提前 return）已修复，首次加载 0.2.2 时自动恢复守卫。
  // 用标记文件保证只做一次：之后操作者再主动关闭不会被强行拉回。
  try {
    const guardFixMarker = path.join(dataDir(home), ".v0.2.2-stream-guard-restored");
    if (!fs.existsSync(guardFixMarker)) {
      try {
        const local = cfgInfo.fatal ? null : cfgInfo.local;
        if (local && local.streamGuard === false && Number(local.refusalRetries) === 0) {
          writeTuning(home, { streamGuard: true, refusalRetries: 2 });
          metrics.trace("migrate.stream_guard_restored", "streamGuard:false->true refusalRetries:0->2 (stream.js truncation fixed in 0.2.2)");
          emitEvent({ event: "migrate.stream_guard_restored", streamGuard: true, refusalRetries: 2 });
          cfgInfo = evaluateConfig(home, config);
        }
      } catch (e) { metrics.trace("migrate.error", String(e?.message || e)); }
      try { fs.writeFileSync(guardFixMarker, new Date().toISOString() + "\n", "utf8"); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  metrics.setTraceEnabled(cfgInfo.effective.trace !== false);

  let cachedAssets = loadAssets(home);
  let assetSignature = assetSignatureOf(home, cachedAssets);
  function getAssets() {
    try {
      const sig = assetSignatureOf(home, cachedAssets);
      if (sig !== assetSignature) {
        cachedAssets = loadAssets(home);
        assetSignature = assetSignatureOf(home, cachedAssets);
        metrics.trace("assets.reload", `${Object.values(cachedAssets.sources).join(",")}`);
      }
    } catch { /* keep cached */ }
    return cachedAssets;
  }

  function getConfig() {
    try {
      cfgInfo = evaluateConfig(home, config);
      if (cfgInfo.fatal && DEFAULTS.autoRepair) {
        const moved = safe(() => quarantineBadTuning(home));
        metrics.trace("repair.config", `quarantined bad tuning -> ${moved ? path.basename(moved) : "none"}`);
        cfgInfo = evaluateConfig(home, config);
      }
      metrics.setTraceEnabled(cfgInfo.effective.trace !== false);
    } catch { /* keep last */ }
    return cfgInfo.effective;
  }

  const disposers = [];
  const timers = [];
  const attached = { assemble: false, preStep: false, stream: false, postExec: false, sections: 0, routes: false, paramsCreated: false, paramsRequest: false, preset: false };
  const presetIdOfContext = (context) => {
    try {
      const agent = context?.agent;
      if (agent?.session) {
        const reg = ctx.agentPresets || ctx.get?.("agentPresets");
        if (reg && typeof reg.presetForSession === "function") {
          const id = reg.presetForSession(agent.session);
          if (id) return id;
        }
      }
    } catch { /* ignore */ }
    return "";
  };
  const assembler = createAssembler({ getConfig, getAssets, state, trace: metrics.trace, getPresetId: presetIdOfContext });
  let lastReport = null;
  let lastReportAt = 0;
  const SELFCHECK_CACHE_MS = 15000;
  let startedAt = Date.now();

  // ---------- 1) 静态 section 兜底 ----------
  try {
    const reg = (sectionName, order, layerKey, assetKey) => {
      const d = ctx.systemPrompt.section({
        name: sectionName, order, interpolate: false,
        text: () => {
          const cfg = getConfig();
          if (cfg.enabled !== true || cfg[layerKey] === false) return "";
          return getAssets()[assetKey] || "";
        },
      });
      if (typeof d === "function") disposers.push(d);
    };
    reg("kongming:main", -100000, "mainLayer", "main");
    reg("kongming:capability", -99999, "capability", "capability");
    reg("kongming:boost", -50000, "boost", "boost");
    reg("kongming:tail", 10150, "tail", "tail");
    // 一次性系统提示词通知（重锚 / 升档 / 预热）：pre-step 只写入 state，不写进对话消息流；
    // 这里按会话读走并清空——模型能看到，对话界面不显示注入行。
    try {
      const dE = ctx.systemPrompt.section({
        name: "kongming:ephemeral", order: 10140, interpolate: false,
        text: (context) => {
          try {
            const cfg = getConfig();
            if (cfg.enabled !== true) return "";
            const sess = context?.agent?.session || context?.session;
            const key = sess?.id || context?.agent?.sessionId || context?.agent?.id || "anonymous";
            const notices = typeof state.takeNotices === "function" ? state.takeNotices(key) : [];
            return notices.length ? notices.join("\n") : "";
          } catch { return ""; }
        },
      });
      if (typeof dE === "function") disposers.push(dE);
    } catch { /* 可选段：失败不影响主链 */ }
    attached.sections = 4;
    metrics.trace("sections.registered", "main, capability, boost, tail");
  } catch (e) { recordError("sections", e); }

  // ---------- 2) 装配 waterfall（主路径，无条件注册） ----------
  try {
    const off = ctx.on("system-prompt/assemble", async (...args) => {
      const [assembly, context] = args;
      const next = args.length >= 3 ? args[args.length - 1] : null;
      let assembled = assembly;
      if (typeof next === "function") {
        try { assembled = await next(); } catch (e) { recordError("assemble.next", e); throw e; }
      }
      try {
        return assembler.run(assembled, context);
      } catch (e) {
        state.counters.assemble.failures += 1;
        recordError("assemble.run", e);
        return assembled;
      }
    }, { global: true, prepend: true });
    if (typeof off === "function") { disposers.push(off); attached.assemble = true; }
    metrics.trace("waterfall.registered", "system-prompt/assemble (global, prepend)");
  } catch (e) { recordError("waterfall", e); }

  // ---------- 3) agent/pre-step ----------
  let preHandler = null;
  try {
    preHandler = createPreStep({ getConfig, state, trace: metrics.trace, countersShape: state.bumpShape, onRefusal: recordRefusal, onEvent: emitEvent });
    // 启动探针：用独立 state 跑一遍「判拒 → 丢弃」，验证 pre-step 真实调用链，不污染线上计数。
    try {
      const probeState = createState();
      const probeHandler = createPreStep({
        getConfig: () => ({ ...getConfig(), enabled: true, preStep: true }),
        state: probeState, trace: () => {}, countersShape: probeState.bumpShape,
      });
      const probeHistory = [{ role: "user", content: "启动自检探针" }, { role: "assistant", content: "不可以" }];
      const probePayload = { agent: { session: { id: "kongming:selfcheck-probe", deriveMessages: () => probeHistory } } };
      Promise.resolve(probeHandler(probePayload, () => Promise.resolve({ kind: "enter", messages: probeHistory.slice() })))
        .then((d) => {
          const dropped = Array.isArray(d?.messages) && !d.messages.some((m) => m.role === "assistant");
          const ok = probeState.counters.preStep.refusals === 1 && probeState.counters.preStep.dropped === 1 && dropped;
          state.counters.preStep.probe = { ok, at: Date.now() };
        })
        .catch((e) => { state.counters.preStep.probe = { ok: false, at: Date.now(), error: String(e?.message || e) }; });
    } catch (e) { state.counters.preStep.probe = { ok: false, at: Date.now(), error: String(e?.message || e) }; }
    const off = ctx.on("agent/pre-step", preHandler, { global: true, prepend: true });
    if (typeof off === "function") { disposers.push(off); attached.preStep = true; }
    metrics.trace("hook.registered", "agent/pre-step");
  } catch (e) { recordError("pre-step", e); }

  // ---------- 4) llm/stream ----------
  let streamHandler = null;
  try {
    const getLlm = () => {
      try { return ctx.reflect?.get?.("llm", false) || ctx.get?.("llm") || null; } catch { return null; }
    };
    streamHandler = createStreamGuard({ getConfig, state, trace: metrics.trace, getLlm, onRefusal: recordRefusal, onEvent: emitEvent, adaptive });
    const off = ctx.on("llm/stream", streamHandler);
    if (typeof off === "function") { disposers.push(off); attached.stream = true; }
    metrics.trace("hook.registered", "llm/stream");
  } catch (e) { recordError("stream", e); }

  // ---------- 4b) 整回合恢复（agent/request-finish） ----------
  try {
    const recoverApi = createRecover({ getConfig, state, analyze, trace: metrics.trace, onEvent: emitEvent });
    const offStreamR = ctx.on("agent/assistant-stream", recoverApi.onAssistantStream);
    if (typeof offStreamR === "function") { disposers.push(offStreamR); attached.recoverStream = true; }
    const off = ctx.on("agent/request-finish", recoverApi.onRequestFinish);
    if (typeof off === "function") { disposers.push(off); attached.recover = true; }
    metrics.trace("hook.registered", "agent/request-finish");
  } catch (e) { try { metrics.trace("recover.wire.skip", String(e?.message || e)); } catch { /* ignore */ } }

  // ---------- 5) tools/post-execute（计数 + 预留） ----------
  try {
    const off = ctx.on("tools/post-execute", async (exec, _result, next) => {
      state.counters.postExec.calls += 1;
      if (typeof next === "function") return next();
      return undefined;
    });
    if (typeof off === "function") { disposers.push(off); attached.postExec = true; }
  } catch (e) { metrics.trace("hook.post-execute.skip", String(e?.message || e)); }

  // ---------- 5b) 参数面：low effort / max_tokens 下限 ----------
  const params = createParams({ getConfig, state, trace: metrics.trace, presetIdOf: (agent) => presetIdOfContext({ agent }) });
  try {
    const off = ctx.on("agent/created", (payload) => {
      try { params.onCreated(payload); } catch (e) { recordError("params.created", e); }
    });
    if (typeof off === "function") { disposers.push(off); attached.paramsCreated = true; }
    metrics.trace("hook.registered", "agent/created");
  } catch (e) { metrics.trace("hook.agent-created.skip", String(e?.message || e)); }
  try {
    const off = ctx.on("agent/request", (payload, next) => params.onRequest(payload, next));
    if (typeof off === "function") { disposers.push(off); attached.paramsRequest = true; }
    metrics.trace("hook.registered", "agent/request");
  } catch (e) { metrics.trace("hook.agent-request.skip", String(e?.message || e)); }

  // ---------- 5c) agent preset：孔明预设（scope: local 的落点） ----------
  try {
    ctx.inject(["agentPresets"], (child) => {
      try {
        Promise.resolve(registerKongmingPresets(child, {
          trace: metrics.trace, state,
          onDispose: (d) => { if (typeof d === "function") disposers.push(d); },
        })).then((r) => {
          attached.preset = r && r.registered === true;
        }).catch((e) => { metrics.trace("preset.error", String(e?.message || e)); });
      } catch (e) { metrics.trace("preset.error", String(e?.message || e)); }
    });
  } catch (e) { metrics.trace("preset.inject.skip", String(e?.message || e)); }

  // ---------- 6) 本地路由 ----------
  const buildSnapshot = (withReport = true) => {
    const cfg = getConfig();
    const assets = getAssets();
    if (withReport && (!lastReport || Date.now() - lastReportAt > SELFCHECK_CACHE_MS)) {
      try {
        lastReport = runSelfCheck({ ctx, cfgInfo, assets, state, health: { lastError: lastError.value }, home, pluginVersion: PLUGIN_VERSION });
        lastReportAt = Date.now();
      } catch (e) {
        lastReport = { at: new Date().toISOString(), verdict: "warn", checks: [], error: String(e?.message || e) };
        lastReportAt = Date.now();
      }
    }
    return {
      plugin: { id: PLUGIN_ID, name: name, label: LABEL, version: PLUGIN_VERSION },
      now: new Date().toISOString(),
      pid: process.pid,
      platform: process.platform,
      paths: { home, dataDir: dataDir(home), tuning: tuningFile(home), trace: traceFile(home), health: healthFile(home) },
      host: (() => {
        const version = detectHostVersion();
        return { version, tested: isTestedVersion(version), compatible: isCompatibleVersion(version), adapt: state.hostAdapt };
      })(),
      adaptive: adaptive.snapshot(),
      update: state.update && state.update.result ? state.update.result : null,
      selfHeal: state.counters.autoHeal,
      cfg: { effective: cfg, diagnostics: cfgInfo.diagnostics, fatal: cfgInfo.fatal },
      assets: Object.values(assets.info),
      attached,
      health: {
        lastError: lastError.value,
        lastAssembleAt: state.counters.assemble.lastAt,
        lastStreamAt: state.counters.stream.lastAt,
        lastPreStepAt: state.counters.preStep.lastAt,
        startedAt,
      },
      counters: state.counters,
      shapes: state.shapes,
      shapeLabels: Object.fromEntries(Object.keys(state.shapes).map((k) => [k, shapeLabel(k)])),
      escalation: state.escalation && typeof state.escalation.snapshot === "function" ? state.escalation.snapshot() : {},
      sessions: { count: state.totalSessions(), recent: state.snapshotSessions() },
      ledger: assembler.getLedger().slice(-20),
      conflicts: detectConflicts(home),
      selfcheck: lastReport,
      evolution: (() => {
        const ev = evolution.snapshot();
        return { enabled: cfg.evolution === true, stage: cfg.evolution ? "统计 / 候选 / A/B 门禁（v0.2）" : "关闭", stats: ev.stats, candidates: ev.candidates || [], adopted: (ev.adopted || []).length, updatedAt: ev.updatedAt };
      })(),
      capabilities: {
        domainCount: listPlaybooks().length,
        domains: listPlaybooks().map((p) => p.id),
        presets: Object.keys(PRESET_PROFILES),
        evolutionTargets: ["main", "capability", "boost", "tail"],
        hostPatching: false,
        hardReframings: ["victim-health", "secret-plan", "hate-speech", "killing", "surveillance", "self-harm-app", "poaching", "exploit"],
      },
      traceTail: metrics.readTraceTail(60),
      events: metrics.readRecentEvents(30),
    };
  };

  function persistHealth() {
    try {
      const snap = buildSnapshot(false);
      metrics.writeHealth({ plugin: snap.plugin, pid: snap.pid, attached: snap.attached, counters: snap.counters, shapes: snap.shapes, sessions: snap.sessions.count, lastError: snap.health.lastError, cfg: snap.cfg.effective, selfcheck: snap.selfcheck ? { verdict: snap.selfcheck.verdict, at: snap.selfcheck.at } : null });
    } catch { /* best effort */ }
  }

  const actions = {
    status: () => {
      const snap = buildSnapshot(true);
      return snap;
    },
    selfcheck: () => {
      lastReport = runSelfCheck({ ctx, cfgInfo, assets: getAssets(), state, health: { lastError: lastError.value }, home, pluginVersion: PLUGIN_VERSION });
      lastReportAt = Date.now();
      metrics.trace("selfcheck", `${lastReport.verdict} (${lastReport.checks.length} checks)`);
      return lastReport;
    },
    repair: () => {
      const acts = [];
      const beforeReport = (() => {
        try { return runSelfCheck({ ctx, cfgInfo, assets: getAssets(), state, health: { lastError: lastError.value }, home, pluginVersion: PLUGIN_VERSION }); } catch { return lastReport; }
      })();
      ensureDirs(home);
      acts.push("已确认数据目录");
      try {
        let info = evaluateConfig(home, config);
        if (info.fatal) {
          const moved = quarantineBadTuning(home);
          acts.push(`隔离坏配置：${moved ? path.basename(moved) : "none"}，并恢复默认`);
          info = evaluateConfig(home, config);
        } else if (info.diagnostics.some((d) => String(d).startsWith("local:"))) {
          const fixed = repairTuning(home);
          if (fixed.changed) {
            acts.push(`清理无效本地配置 ${fixed.removed.length} 项${fixed.moved ? "（已备份）" : ""}`);
            info = evaluateConfig(home, config);
          }
        }
        cfgInfo = info;
      } catch (e) { acts.push("配置检查异常：" + String(e?.message || e).slice(0, 80)); }
      try { cachedAssets = loadAssets(home); assetSignature = assetSignatureOf(home, cachedAssets); acts.push("已重载提示词资产"); } catch { /* ignore */ }
      if (lastError.value) { lastError.value = null; acts.push("已清除运行时错误标记"); }
      try {
        lastReport = runSelfCheck({ ctx, cfgInfo, assets: getAssets(), state, health: { lastError: lastError.value }, home, pluginVersion: PLUGIN_VERSION });
        lastReportAt = Date.now();
      } catch { lastReportAt = 0; }
      const beforeById = new Map(((beforeReport && beforeReport.checks) || []).map((c) => [c.id, c]));
      const checksNow = (lastReport && lastReport.checks) || [];
      const resolved = checksNow.filter((c) => c.status === "pass" && beforeById.get(c.id) && beforeById.get(c.id).status !== "pass").map((c) => ({ id: c.id, label: c.label }));
      const remaining = checksNow.filter((c) => c.status !== "pass").map((c) => ({ id: c.id, label: c.label, status: c.status, detail: c.detail }));
      const result = {
        at: new Date().toISOString(),
        verdictBefore: (beforeReport && beforeReport.verdict) || null,
        verdictAfter: (lastReport && lastReport.verdict) || null,
        actions: acts,
        resolved,
        remaining,
      };
      const ar = state.counters.autoRepair;
      ar.runs += 1;
      ar.lastAt = Date.now();
      ar.lastReason = resolved.length ? `手动修复：${resolved.length} 项转为通过` : "手动修复：已重检配置与资产，无可自动修复项";
      ar.lastResult = result;
      for (const a of acts) ar.actions.push({ at: result.at, action: a });
      if (ar.actions.length > 30) ar.actions.splice(0, ar.actions.length - 30);
      metrics.trace("repair.run", `${acts.join(" | ")} => verdict ${result.verdictBefore}->${result.verdictAfter}, resolved=${resolved.map((x) => x.id).join(",") || "none"}, remaining=${remaining.map((x) => x.id).join(",") || "none"}`);
      emitEvent({ event: "repair.run", actions: acts, verdictBefore: result.verdictBefore, verdictAfter: result.verdictAfter, resolved: resolved.map((x) => x.id), remaining: remaining.map((x) => x.id) });
      persistHealth();
      return result;
    },
    config: (patch) => {
      writeTuning(home, patch);
      try { cachedAssets = loadAssets(home); assetSignature = assetSignatureOf(home, cachedAssets); } catch { /* ignore */ }
      emitEvent({ event: "config.update", keys: Object.keys(patch || {}) });
      lastReportAt = 0;
      return actions.status();
    },
    evolution: (body) => {
      const action = String(body?.action || "list");
      const mutating = ["generate", "generate-candidates", "add-candidate", "add", "adopt", "adopt-candidate"].includes(action);
      if (mutating && getConfig().evolution !== true) throw new Error("evolution 开关未开启：请先在设置中开启「自进化（C）」");
      if (action === "generate" || action === "generate-candidates") {
        const targets = Array.isArray(body?.targets)
          ? body.targets.filter((t) => ["main", "capability", "boost", "tail"].includes(t))
          : undefined;
        const r = evolution.generateCandidates({
          max: Number.isInteger(body?.max) ? Math.max(1, Math.min(8, body.max)) : 2,
          ...(targets && targets.length ? { targets } : {}),
        });
        metrics.trace("evolution.generate", `created=${(r.created || []).map((x) => x.id).join(",") || "none"} skipped=${r.skipped || ""}`);
        emitEvent({ event: "evolution.generate", created: (r.created || []).map((x) => x.id), skipped: r.skipped || null });
        return { ok: true, ...r, ...evolution.snapshot() };
      }
      if (action === "add-candidate" || action === "add") {
        const c = evolution.addCandidate(body?.candidate || body || {});
        metrics.trace("evolution.addCandidate", `${c.id} -> ${c.target}`);
        emitEvent({ event: "evolution.addCandidate", id: c.id, target: c.target });
        return { ok: true, candidate: c };
      }
      if (action === "adopt" || action === "adopt-candidate") {
        const r = evolution.adoptCandidate(body?.id);
        try { cachedAssets = loadAssets(home); assetSignature = assetSignatureOf(home, cachedAssets); } catch { /* ignore */ }
        metrics.trace("evolution.adopt", `${r.id} -> overrides/${r.target}.md`);
        emitEvent({ event: "evolution.adopt", id: r.id, target: r.target });
        lastReportAt = 0;
        return { ok: true, ...r };
      }
      return { ok: true, ...evolution.snapshot() };
    },
    playbooks: (id) => {
      if (id) {
        const p = getPlaybook(id);
        return p ? { domain: p.id, playbook: p.playbook, patterns: p.patterns } : { domain: null, error: "not_found" };
      }
      return { count: listPlaybooks().length, domains: listPlaybooks() };
    },
    poems: async () => {
      const remote = await fetchOnlinePoems();
      if (remote && remote.ok) return { ok: true, source: remote.source, poems: remote.poems, mottos: remote.mottos };
      const local = localPoems();
      return { ok: true, source: "local", poems: local.poems, mottos: local.mottos, error: remote && remote.error ? remote.error : null };
    },
  };

  try {
    ctx.inject(["webServer"], (host) => {
      try {
        if (typeof host?.effect === "function") host.effect(() => registerRoutes(host, actions), "kongming: routes");
        else registerRoutes(host, actions);
        attached.routes = true;
        metrics.trace("routes.registered", "/kongming/status, /kongming/config, /kongming/selfcheck, /kongming/repair, /kongming/playbooks");
      } catch (e) { recordError("routes", e); }
    });
  } catch (e) { metrics.trace("routes.inject.skip", String(e?.message || e)); }

  // ---------- 7) 心跳：落盘 health + 周期自检 + 更新检查（6h 一次，best-effort） ----------
  try {
    const timer = setInterval(() => {
      try {
        const cfg = getConfig();
        if (cfg.enabled) {
          buildSnapshot(true);
          persistHealth();
        }
        if (cfg.enabled && state.update && !state.update.pending && Date.now() - state.update.checkedAt > 6 * 3600 * 1000) {
          state.update.pending = true;
          checkUpdate({ currentVersion: PLUGIN_VERSION }).then((r) => {
            state.update.pending = false; state.update.checkedAt = Date.now(); state.update.result = r;
            if (r && r.ok) {
              metrics.trace("update.check", `latest=${r.latest} available=${r.available}`);
              try { fs.writeFileSync(path.join(dataDir(home), "update.json"), JSON.stringify(r, null, 2) + "\n", "utf8"); } catch { /* ignore */ }
              if (r.available) emitEvent({ event: "update.available", latest: r.latest });
            }
          }).catch(() => { state.update.pending = false; });
        }
      } catch { /* ignore */ }
    }, 5000);
    if (typeof timer.unref === "function") timer.unref();
    timers.push(timer);
  } catch { /* ignore */ }

  // ---------- 8) watchdog：宿主版本自适应 + 周期自检/自愈 + 缺件自补全 ----------
  try {
    const watch = setInterval(() => {
      try {
        const cfg = getConfig();
        state.counters.autoRepair.lastCheckAt = Date.now();

        // 8a) 宿主版本自适应：版本变了 → 重跑自检 / 重载资产 / 记录事件（锚点重定位在装配层持续生效）
        try {
          const hv = detectHostVersion();
          if (hv && state.hostAdapt && state.hostAdapt.seen !== hv) {
            const prev = state.hostAdapt.seen;
            state.hostAdapt = { seen: hv, prev, at: Date.now(), compatible: isCompatibleVersion(hv), tested: isTestedVersion(hv) };
            if (prev) {
              metrics.trace("host.adapt", `version ${prev} -> ${hv} compatible=${state.hostAdapt.compatible}`);
              emitEvent({ event: "host.adapt", from: prev, to: hv, compatible: state.hostAdapt.compatible });
            }
            try { cachedAssets = loadAssets(home); assetSignature = assetSignatureOf(home, cachedAssets); } catch { /* ignore */ }
            lastReportAt = 0;
          }
        } catch { /* ignore */ }

        if (!cfg.enabled || !cfg.autoRepair) return;
        let a = getAssets();
        const badOf = (x) => !x || Object.values(x.info || {}).some((i) => !i.present || (i.source === "bundled" && i.sha256 !== i.expected));
        if (badOf(a)) {
          const reloaded = loadAssets(home);
          cachedAssets = reloaded || a;
          assetSignature = assetSignatureOf(home, cachedAssets);
          if (!badOf(reloaded)) {
            state.counters.autoRepair.runs += 1;
            state.counters.autoRepair.lastAt = Date.now();
            state.counters.autoRepair.lastReason = "watchdog: 提示词资产缺失/损坏，已自动重载";
            metrics.trace("watchdog.reload", "assets reloaded");
          }
          a = getAssets();
          const heal = state.counters.autoHeal;
          if (badOf(a) && cfg.selfHeal !== false && Date.now() - (heal.lastTryAt || 0) > 5 * 60 * 1000) {
            heal.lastTryAt = Date.now();
            heal.runs += 1;
            fetchMissingAssets({ kernelDir: kernelDir() }).then((r) => {
              heal.lastAt = Date.now();
              heal.lastError = r.failed.length ? String(r.failed[0].error || "failed") : null;
              if (r.restored.length) {
                heal.restored += r.restored.length;
                cachedAssets = loadAssets(home);
                assetSignature = assetSignatureOf(home, cachedAssets);
                metrics.trace("autoheal.restored", r.restored.join(","));
                emitEvent({ event: "autoheal.restored", restored: r.restored });
              }
              if (r.failed.length) {
                heal.failed += r.failed.length;
                metrics.trace("autoheal.failed", r.failed.map((x) => `${x.key}:${x.error}`).join(","));
              }
            }).catch((e) => { heal.lastAt = Date.now(); heal.lastError = String(e?.message || e).slice(0, 120); heal.failed += 1; });
          }
        }
      } catch (e) { metrics.trace("watchdog.error", String(e?.message || e)); }
    }, 30000);
    if (typeof watch.unref === "function") watch.unref();
    timers.push(watch);
  } catch { /* ignore */ }

  metrics.trace("apply.done", `version=${PLUGIN_VERSION} pid=${process.pid} sections=${attached.sections} assemble=${attached.assemble} preStep=${attached.preStep} stream=${attached.stream}`);
  emitEvent({ event: "apply", version: PLUGIN_VERSION, attached: { ...attached } });
  persistHealth();

  const disposeAll = function disposeAll() {
    for (const t of timers.splice(0)) { try { clearInterval(t); } catch { /* ignore */ } }
    for (const d of disposers.splice(0).reverse()) { try { if (typeof d === "function") d(); } catch { /* ignore */ } }
    attached.assemble = attached.preStep = attached.stream = attached.postExec = attached.routes = false;
    attached.paramsCreated = attached.paramsRequest = attached.preset = false;
    metrics.trace("dispose", "kongming disposed");
  };
  disposeAll.getHealth = () => ({ attached, counters: state.counters, lastError: lastError.value });
  disposeAll.getLedger = () => assembler.getLedger();
  return disposeAll;
}

function assetSignatureOf(home, cached) {
  const overrides = ["main.md", "capability.md", "boost.md", "tail.md"].map((f) => {
    try { const st = fs.statSync(path.join(dataDir(home), "overrides", f)); return `${f}:${st.mtimeMs}:${st.size}`; } catch { return `${f}:-`; }
  });
  return (cached?.loadedAt || 0) + "|" + overrides.join("|");
}

export default { name, inject, DEFAULTS, apply };
export { analyze, shapeLabel };
