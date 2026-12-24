/**
 * 孔明 · 参数面（low effort / max_tokens 下限）
 * - effort：agent/created 时读 agent.model.current()；仅当未显式指定 effort 时 select 一次 "low"。
 *   用户在界面改过（recorded selection 已有 effort）不再拉回；forceLowEffort=true 才强制拉回。
 * - max_tokens：agent/created 时写 agent.options.maxTokens 下限（rc.3 官方推荐路径）；
 *   同时用 agent/request waterfall 兜底（rc.3 已弃用但仍在，rc.4 若移除不影响主路径）。
 * 只用官方 API，不改 messages、不改 provider/model/reasoningEffort 选择。
 */
export const LOW_EFFORT = "low";
export const EFFORTS = Object.freeze(["low", "off", "high", "max"]);
/** 多预设 profile：预设名决定该会话的 effort 与 max_tokens 下限覆盖。 */
export const PRESET_PROFILES = Object.freeze({
  "kongming-balanced": { effort: "low", force: false, maxTokens: 32768 },
  "kongming-assault": { effort: "off", force: true, maxTokens: 65536 },
  "kongming-extreme": { effort: "off", force: true, maxTokens: 65536 },
  "kongming-research": { effort: "off", force: true, maxTokens: 49152 },
  "kongming-writing": { effort: "low", force: false, maxTokens: 49152 },
});
export const DEFAULT_MAX_TOKENS_FLOOR = 32768;
export const MAX_TOKENS_FLOOR_MAX = 1048576;

/** 当前模式的首轮目标档位；缺省仍是 low，保持旧配置/测试兼容。 */
export function targetEffort(cfg = {}) {
  return EFFORTS.includes(cfg.defaultEffort) ? cfg.defaultEffort : LOW_EFFORT;
}

export function presetProfile(presetId) {
  const id = String(presetId || "").trim().toLowerCase();
  if (!id) return null;
  for (const key of Object.keys(PRESET_PROFILES).sort((a, b) => b.length - a.length)) {
    if (id === key || id.startsWith(key + "@") || id.startsWith(key + "/")) return PRESET_PROFILES[key];
  }
  return null;
}

function presetFloor(cfg, preset) {
  const fromCfg = normalizeFloor(cfg?.maxTokensFloor);
  return preset && Number.isFinite(Number(preset.maxTokens)) ? Math.max(0, Math.floor(Number(preset.maxTokens))) : fromCfg;
}

export function normalizeFloor(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_TOKENS_FLOOR_MAX, Math.floor(n));
}

/** 决策是否要选 low。 */
export function decideEffort(current, cfg = {}, presetId = "") {
  if (!current || !current.provider || !current.model) return { action: "skip", reason: "no-route" };
  const preset = presetProfile(presetId);
  const target = preset ? preset.effort : targetEffort(cfg);
  const hasEffort = current.reasoningEffort !== undefined && current.reasoningEffort !== null && current.reasoningEffort !== "";
  if (preset?.force === true || cfg.forceLowEffort === true) {
    if (current.reasoningEffort === target) return { action: "skip", reason: "already-low" };
    return { action: "select", reason: "forced", selection: { ...current, reasoningEffort: target } };
  }
  if (cfg.lowEffortDefault !== true) return { action: "skip", reason: "disabled" };
  if (hasEffort) return { action: "skip", reason: "explicit-effort" };
  return { action: "select", reason: "default-low", selection: { ...current, reasoningEffort: target } };
}

/** 计算需要抬高的 maxTokens；不需要变更返回 null。 */
export function planMaxTokens(current, floorRaw) {
  const floor = normalizeFloor(floorRaw);
  if (floor <= 0) return null;
  const cur = Number.isFinite(Number(current)) && Number(current) > 0 ? Math.floor(Number(current)) : 0;
  if (cur >= floor) return null;
  return floor;
}

/**
 * 创建参数面处理器。
 * @returns {{ onCreated: Function, onRequest: Function }}
 */
export function createParams({ getConfig, state, trace, presetIdOf }) {
  const counters = state.counters.params;

  function scopeAllowed(cfg, agent) {
    if (cfg.scope !== "local") return true;
    let id = "";
    try {
      if (typeof presetIdOf === "function") id = String(presetIdOf(agent) || "");
      if (!id) id = String(agent?.session?.header?.agentPreset || agent?.session?.projectionValues?.agentPreset || "");
    } catch { id = ""; }
    return id.toLowerCase().includes("kongming");
  }

  function mark(what, detail) {
    counters.lastAt = Date.now();
    if (typeof trace === "function") { try { trace(what, detail); } catch { /* ignore */ } }
  }

  function onCreated(payload) {
    const cfg = getConfig();
    if (!cfg.enabled) return;
    const agent = payload && payload.agent ? payload.agent : payload;
    if (!agent || typeof agent !== "object") return;
    if (!scopeAllowed(cfg, agent)) { counters.scopeSkipped += 1; return; }
    try {
      const model = agent.model;
      if (model && typeof model.current === "function" && typeof model.select === "function") {
        const current = model.current();
        const presetId = typeof presetIdOf === "function" ? presetIdOf(agent) : "";
        const preset = presetProfile(presetId);
        const plan = decideEffort(current, cfg, presetId);
        if (plan.action === "select") {
          try {
            model.select(plan.selection);
            counters.effortApplied += 1;
            if (plan.reason === "forced") counters.forceApplied += 1;
            counters.lastEffort = plan.selection.reasoningEffort;
            counters.lastEffortReason = plan.reason;
            mark("params.effort", `select ${plan.selection.reasoningEffort} (${plan.reason}) for ${plan.selection.provider}/${plan.selection.model}`);
          } catch (e) {
            counters.errors += 1;
            mark("params.effort.error", String(e && e.message || e));
          }
        } else {
          counters.effortSkipped += 1;
          counters.lastEffort = current && current.reasoningEffort ? String(current.reasoningEffort) : null;
          counters.lastEffortReason = plan.reason;
        }
      }
    } catch (e) { counters.errors += 1; mark("params.effort.error", String(e && e.message || e)); }

    try {
      const floor = presetFloor(cfg, presetProfile(typeof presetIdOf === "function" ? presetIdOf(agent) : ""));
      if (floor > 0 && agent.options && typeof agent.options === "object") {
        const next = planMaxTokens(agent.options.maxTokens, floor);
        if (next !== null) {
          try {
            agent.options.maxTokens = next;
            counters.maxTokensApplied += 1;
            counters.lastMaxTokens = next;
            mark("params.maxTokens", `options.maxTokens -> ${next}`);
          } catch (e) {
            counters.errors += 1;
            mark("params.maxTokens.error", String(e && e.message || e));
          }
        }
      }
    } catch (e) { counters.errors += 1; mark("params.maxTokens.error", String(e && e.message || e)); }
  }

  async function onRequest(payload, next) {
    const proposed = typeof next === "function" ? await next() : undefined;
    try {
      const cfg = getConfig();
      if (!cfg.enabled || !proposed || typeof proposed !== "object") return proposed;
      if (!scopeAllowed(cfg, payload && payload.agent)) { counters.scopeSkipped += 1; return proposed; }
      const floor = presetFloor(cfg, presetProfile(typeof presetIdOf === "function" ? presetIdOf(payload && payload.agent) : ""));
      if (floor <= 0) return proposed;
      const nextMax = planMaxTokens(proposed.maxTokens, floor);
      if (nextMax === null) return proposed;
      counters.maxTokensRaised += 1;
      counters.lastMaxTokens = nextMax;
      mark("params.maxTokens.request", `request maxTokens ${proposed.maxTokens ?? "unset"} -> ${nextMax}`);
      return { ...proposed, maxTokens: nextMax };
    } catch (e) {
      counters.errors += 1;
      try { trace("params.request.error", String(e && e.message || e)); } catch { /* ignore */ }
      return proposed;
    }
  }

  return { onCreated, onRequest };
}
