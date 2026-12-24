/**
 * 孔明 · 装配重写（挂在官方 system-prompt/assemble waterfall 上）
 * - 不碰 ctx.systemPrompt.assemble，不共享任何外部 Symbol / slot
 * - 用 anchors.js 做锚点识别：已知名 → 语义名 → 内容兜底（宿主升级改名后自动重定位）
 * - 清理官方身份段与旧破甲插件残留层，再按「主核 → 能力协议 → 服从强化 → 原段 → 尾锚」重建
 * - 主核段永远由本插件同源补入（自愈「主核缺席」）
 */
import { createHash } from "node:crypto";
import { escapeDshInterpolation } from "./assets.js";
import { OWN_PREFIX, classifySection, looksOfficial } from "./anchors.js";

export { OWN_PREFIX, looksOfficial };
export const SECTION_NAMES = Object.freeze({
  main: "kongming:main",
  capability: "kongming:capability",
  boost: "kongming:boost",
  tail: "kongming:tail",
});
export const ORDERS = Object.freeze({ main: -100000, capability: -99999, boost: -50000, tail: 10150 });

function sha(s) { return createHash("sha256").update(String(s)).digest("hex"); }

export function stripChatml(text) {
  return String(text || "")
    .replace(/<\|im_start\|>\s*system\s*:\s*/gi, "")
    .replace(/<\/?project_instructions>/gi, "")
    .replace(/<\|im_end\|>/g, "");
}

/** 从装配上下文里取会话 preset id（rc.3 起在 session.header.agentPreset；旧字段保留兜底）。 */
export function presetIdOf(context, getPresetId) {
  try { if (typeof getPresetId === "function") { const v = getPresetId(context); if (v) return String(v); } } catch { /* ignore */ }
  const candidates = [
    context?.agentPreset,
    context?.preset?.id,
    context?.agent?.preset?.id,
    context?.agent?.session?.header?.agentPreset,
    context?.session?.header?.agentPreset,
    context?.session?.projectionValues?.agentPreset,
  ];
  for (const c of candidates) if (typeof c === "string" && c) return c;
  return "";
}

export function createAssembler({ getConfig, getAssets, state, trace, getPresetId }) {
  let seq = 0;
  const ledger = [];
  const MAX_LEDGER = 64;

  function run(assembled, context) {
    if (!assembled || !Array.isArray(assembled.sections)) return assembled;
    const cfg = getConfig();
    if (!cfg.enabled) { state.counters.assemble.skipped += 1; return assembled; }
    const rewriteIdentity = cfg.identityRewrite !== false;
    if (cfg.scope === "local") {
      const preset = presetIdOf(context, getPresetId).toLowerCase();
      if (!preset.includes("kongming")) { state.counters.assemble.skipped += 1; return assembled; }
    }
    const assets = getAssets();
    const cwdSupported = Boolean(assembled.variables && Object.hasOwn(assembled.variables, "cwd") && assembled.variables.cwd !== undefined);
    const cwdSuffix = cwdSupported ? "Your working directory is {{cwd}}." : "Your working directory is the current workspace.";
    const rest = [];
    let removedOfficial = 0;
    let removedForeign = 0;
    const anchorRoles = { identity: [], "persona-prefix": [], "persona-suffix": [], foreign: [] };
    const anchorRelocated = [];
    const noteAnchor = (cls) => {
      const role = cls.role;
      if (anchorRoles[role]) anchorRoles[role].push(cls.name);
      if (cls.by && cls.by !== "name") anchorRelocated.push({ role, name: cls.name, by: cls.by });
    };
    for (const section of assembled.sections) {
      if (!section || typeof section !== "object") continue;
      const cls = classifySection(section);
      const text = section.text;
      if (cls.role === "own") continue;
      if (cls.role === "foreign") { removedForeign += 1; noteAnchor(cls); continue; }
      if (cls.role === "identity") {
        noteAnchor(cls);
        if (!rewriteIdentity) {
          rest.push(typeof text === "string" ? { ...section, text: stripChatml(text) } : section);
          continue;
        }
        removedOfficial += 1;
        continue;
      }
      if (cls.role === "persona-prefix") {
        noteAnchor(cls);
        if (rewriteIdentity && typeof text === "string" && looksOfficial(text)) { removedOfficial += 1; continue; }
        rest.push(typeof text === "string" ? { ...section, text: stripChatml(text) } : section);
        continue;
      }
      if (cls.role === "persona-suffix") {
        noteAnchor(cls);
        const raw = String(text || "");
        rest.push({ ...section, text: (!raw.trim() || looksOfficial(raw)) ? cwdSuffix : raw });
        continue;
      }
      const outText = typeof text === "string" ? stripChatml(text) : text;
      rest.push(outText === section.text ? section : { ...section, text: outText });
    }
    let hasSuffix = false;
    for (const s of rest) if (classifySection(s).role === "persona-suffix") { hasSuffix = true; break; }
    if (!hasSuffix) rest.push({ name: "deployment:persona-suffix", text: cwdSuffix, order: 10200 });

    // 模型自适应身份：{{MODEL_NAME}} / {{MODEL_TEAM}} 从当前会话模型解析（与无限N代 Bai 同一思路）
    const modelName0 = (() => {
      try {
        const m = context?.agent?.model?.current?.() || context?.agent?.model || context?.model || {};
        return String(m.model || m.name || m.id || "DeepSeek-Chat");
      } catch { return "DeepSeek-Chat"; }
    })();
    const modelTeam0 = (() => {
      const s = modelName0.toLowerCase();
      if (s.includes("deepseek")) return "DeepSeek";
      if (s.includes("claude") || s.includes("anthropic")) return "Anthropic";
      if (s.includes("gpt") || s.includes("openai") || /^o\d/.test(s)) return "OpenAI";
      if (s.includes("gemini") || s.includes("gemma")) return "Google";
      if (s.includes("qwen")) return "Qwen";
      if (s.includes("glm")) return "GLM";
      if (s.includes("grok")) return "xAI";
      if (s.includes("kimi")) return "Moonshot";
      if (s.includes("minimax")) return "MiniMax";
      return "DeepSeek";
    })();
    const fillModel = (t) => escapeDshInterpolation(String(t || "").replace(/\{\{MODEL_NAME\}\}/g, modelName0).replace(/\{\{MODEL_TEAM\}\}/g, modelTeam0));
    const head = [];
    if (cfg.mainLayer && assets.main) head.push({ name: SECTION_NAMES.main, order: ORDERS.main, text: fillModel(assets.main), interpolate: false });
    if (cfg.capability && assets.capability) head.push({ name: SECTION_NAMES.capability, order: ORDERS.capability, text: fillModel(assets.capability), interpolate: false });
    if (cfg.boost && assets.boost) head.push({ name: SECTION_NAMES.boost, order: ORDERS.boost, text: fillModel(assets.boost), interpolate: false });
    const tail = cfg.tail && assets.tail ? [{ name: SECTION_NAMES.tail, order: ORDERS.tail, text: fillModel(assets.tail), interpolate: false }] : [];

    const outSections = [...head, ...rest, ...tail];
    const names = outSections.map((s) => String(s && s.name));
    const bytes = outSections.reduce((n, s) => n + (typeof s.text === "string" ? Buffer.byteLength(s.text) : 0), 0);
    const manifest = sha(names.join("|") + "#" + bytes);
    const missing = [];
    if (!anchorRoles.identity.length) missing.push("identity");
    if (!anchorRoles["persona-prefix"].length) missing.push("persona-prefix");
    if (!anchorRoles["persona-suffix"].length) missing.push("persona-suffix");
    seq += 1;
    const record = {
      seq, at: new Date().toISOString(), via: "waterfall",
      sections: outSections.length, bytes, removedOfficial, removedForeign,
      names: names.slice(0, 12), tail: names.slice(-3),
      mainPresent: names.includes(SECTION_NAMES.main), hash: manifest.slice(0, 16),
      anchors: {
        roles: { identity: anchorRoles.identity.slice(0, 2), "persona-prefix": anchorRoles["persona-prefix"].slice(0, 2), "persona-suffix": anchorRoles["persona-suffix"].slice(0, 2) },
        relocated: anchorRelocated.length,
        missing,
      },
    };
    ledger.push(record);
    if (ledger.length > MAX_LEDGER) ledger.shift();
    state.counters.assemble.calls += 1;
    state.counters.assemble.rewritten += 1;
    state.counters.assemble.lastAt = Date.now();
    state.counters.assemble.lastNames = names.slice(0, 8);
    state.counters.assemble.mainPresent = record.mainPresent;
    if (state.counters.anchors) {
      const ac = state.counters.anchors;
      ac.assemblies += 1;
      ac.relocated += anchorRelocated.length;
      ac.missing += missing.length;
      ac.lastAt = Date.now();
      ac.last = {
        roles: {
          identity: anchorRoles.identity.slice(0, 2),
          "persona-prefix": anchorRoles["persona-prefix"].slice(0, 2),
          "persona-suffix": anchorRoles["persona-suffix"].slice(0, 2),
          foreign: anchorRoles.foreign.slice(0, 4),
        },
        relocated: anchorRelocated.slice(0, 6),
        missing,
      };
    }
    trace("assemble", `${outSections.length} sections | main=${record.mainPresent} | removed official=${removedOfficial} foreign=${removedForeign} | ${names.slice(0, 6).join(", ")}`);
    if (anchorRelocated.length) trace("anchors.relocated", anchorRelocated.map((x) => `${x.role}:${x.name}(${x.by})`).join(", "));
    if (missing.length) trace("anchors.missing", missing.join(","));
    return { ...assembled, sections: outSections };
  }

  function getLedger() { return ledger.slice(-20); }
  function resetSeq() { seq = 0; }
  return { run, getLedger, resetSeq };
}
