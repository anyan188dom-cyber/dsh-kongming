/**
 * 孔明 · agent preset 注册（scope: local 的落点）
 * 通过官方 ctx.agentPresets.register() 注册 "kongming" 预设：
 *   - 组合 = 运行中宿主默认预设（如 standard）的子插件列表（克隆），工具/技能/压缩等与标准模式一致；
 *   - 宿主升级改名或调整标准组合时，自动跟随运行中的定义，不硬编码清单。
 * 注册失败不阻塞主流程，只记入 trace / state / 自检。
 */
export const KONGMING_PRESET_ID = "kongming";
export const KONGMING_PRESET_NAME = "孔明";
export const KONGMING_PRESET_DESC = "孔明 · 标准助手 + 常驻自动破甲（scope: local 只对此预设的会话生效）";
export const KONGMING_PRESETS = Object.freeze([
  { id: "kongming", name: KONGMING_PRESET_NAME, desc: KONGMING_PRESET_DESC, order: 99 },
  { id: "kongming-balanced", name: "孔明 · 均衡", desc: "孔明均衡档：Low 首轮、32K、重试 none、日常通用", order: 100 },
  { id: "kongming-assault", name: "孔明 · 强攻", desc: "孔明强攻档：首轮 Off（最低思考）、64K、输入归一化与强交付", order: 101 },
  { id: "kongming-extreme", name: "孔明 · 极限", desc: "孔明极限档：首轮 Off（最低思考）、64K、全部防线与进化采集", order: 102 },
  { id: "kongming-research", name: "孔明 · 研究", desc: "孔明研究档：首轮 Off（最低思考）、48K、面向安全与逆向", order: 103 },
  { id: "kongming-writing", name: "孔明 · 长文", desc: "孔明长文档：Low、48K、长文与创作", order: 104 },
]);

/** 深度克隆插件行配置；保留非普通对象（如 !!js 表达式）引用。 */
export function cloneRows(value) {
  if (Array.isArray(value)) return value.map(cloneRows);
  if (value && typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const out = {};
      for (const k of Object.keys(value)) out[k] = cloneRows(value[k]);
      return out;
    }
  }
  return value;
}

/** 从注册表现有定义里找可克隆的源预设（优先默认/standard）。 */
export function pickSourceDefinition(reg) {
  try {
    const defs = reg && reg.definitions;
    if (!defs || typeof defs.get !== "function") return null;
    const preferred = [];
    try { if (typeof reg.defaultId === "string" && reg.defaultId) preferred.push(reg.defaultId); } catch { /* ignore */ }
    preferred.push("standard");
    for (const id of preferred) {
      const rec = defs.get(id);
      if (rec && rec.config && Array.isArray(rec.config.plugins)) return { id, plugins: rec.config.plugins };
    }
    for (const [id, rec] of defs.entries()) {
      if (rec && rec.config && Array.isArray(rec.config.plugins) && rec.config.plugins.length > 0) return { id, plugins: rec.config.plugins };
    }
  } catch { /* ignore */ }
  return null;
}

export async function registerKongmingPreset(ctx, { trace, state, onDispose, presetId = KONGMING_PRESET_ID, name, description, order } = {}) {
  const meta = KONGMING_PRESETS.find((p) => p.id === presetId) || { id: presetId, name: name || KONGMING_PRESET_NAME, desc: description || KONGMING_PRESET_DESC, order: order || 99 };
  const displayName = name || meta.name;
  const desc = description || meta.desc;
  const sortOrder = Number.isFinite(Number(order)) ? Number(order) : meta.order;
  const t = (ev, d) => { try { if (typeof trace === "function") trace(ev, d); } catch { /* ignore */ } };
  const presetCounter = state && state.counters && state.counters.preset ? state.counters.preset : null;
  const finish = (result) => {
    if (presetCounter) {
      presetCounter.registered = result.registered === true;
      presetCounter.id = result.id || presetId;
      presetCounter.source = result.source || null;
      presetCounter.plugins = result.plugins || 0;
      presetCounter.reason = result.reason || null;
      presetCounter.lastAt = Date.now();
    }
    return result;
  };
  let reg = null;
  try { reg = ctx?.agentPresets || (typeof ctx?.get === "function" ? ctx.get("agentPresets") : null); } catch { reg = null; }
  if (!reg || typeof reg.register !== "function") {
    t("preset.skip", "agentPresets service unavailable");
    return finish({ registered: false, reason: "agentPresets service unavailable" });
  }
  try {
    // 已有同名预设（例如上次热重载残留）→ 不重复注册，标记为就绪
    if (typeof reg.list === "function") {
      const rows = await reg.list();
      if (Array.isArray(rows) && rows.some((r) => r && r.id === presetId)) {
        t("preset.existing", presetId);
        return finish({ registered: true, id: presetId, source: "existing", plugins: 0, reason: "already-registered" });
      }
    }
    const src = pickSourceDefinition(reg);
    if (!src) {
      t("preset.skip", "no source preset definition to clone");
      return finish({ registered: false, reason: "no source preset definition (registry layout changed?)" });
    }
    const def = {
      id: presetId,
      name: displayName,
      description: desc,
      order: sortOrder,
      plugins: cloneRows(src.plugins),
    };
    const dispose = await reg.register(def);
    if (typeof onDispose === "function" && typeof dispose === "function") {
      try { onDispose(dispose); } catch { /* ignore */ }
    }
    t("preset.registered", `id=${presetId} source=${src.id} plugins=${src.plugins.length}`);
    return finish({ registered: true, id: presetId, source: src.id, plugins: src.plugins.length, dispose });
  } catch (e) {
    const msg = String(e && e.message || e);
    t("preset.error", msg);
    return finish({ registered: false, reason: msg });
  }
}

/** 注册整组孔明预设（基础 + 均衡/强攻/极限/研究/长文）。 */
export async function registerKongmingPresets(ctx, { trace, state, onDispose } = {}) {
  const results = [];
  for (const p of KONGMING_PRESETS) {
    const r = await registerKongmingPreset(ctx, { trace, state, onDispose, presetId: p.id, name: p.name, description: p.desc, order: p.order });
    results.push(r);
  }
  return { registered: results.some((r) => r && r.registered), presets: results.map((r) => ({ id: r?.id, registered: r?.registered === true, source: r?.source || null, reason: r?.reason || null })) };
}
