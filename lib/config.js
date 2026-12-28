/**
 * 孔明 · 配置
 * 单一求值器：DEFAULTS < bundle config < 本地 tuning.json（仅白名单键）。
 * 本地文件损坏时 fail-closed（enabled=false）并给出诊断；autoRepair 可隔离坏文件并恢复默认。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PLUGIN_ID = "dsh-kongming";
export const CODENAME = "kongming";
export const LABEL = "孔明";

export const DEFAULTS = Object.freeze({
  enabled: true,
  scope: "global",            // global | local
  identityRewrite: true,      // 装配时删官方身份段、按序重建（主核/尾锚）
  mainLayer: true,
  capability: true,
  boost: true,
  tail: true,
  preStep: true,              // agent/pre-step 拒答检测 + 重锚/丢被拒回复
  contextHygiene: true,       // v0.3.0 漂移守卫：剥掉历史 assistant 的免责/说教/仅供学习句
  inputNormalize: false,      // v0.3.0 输入归一化：敏感动词+实体时才把 URL/IP/域名/账号换成 TARGET_* 槽位
  escalation: true,           // v0.3.0 同域拒答记忆：同域被拒过后自动追加升档提示（连续 2 次成功降档）
  selfHeal: true,             // v0.6.0 缺件自补全：缺失/损坏的提示词资产自动从 GitHub 拉取并 SHA-256 校验后补回
  preheat: true,              // v0.6.1 会话预热：新会话首句以「继续/接着…」开头时，补一条授权语境 notice
  tailAnchor: true,           // 每请求尾锚：最后一条纯 user 文本尾部追加幂等 [交付格式] 锚
  domainStance: true,         // normalize 分域 stance 帧：命中领域时前置该域立场提示
  attemptRecovery: true,      // 整回合恢复：request-finish 发现拒答时让宿主重发一次
  budgetNote: false,           // 每条真实用户消息末尾追加预算声明      // 整回合恢复：request-finish 发现拒答时让宿主重发一次         // normalize 分域 stance 帧：命中领域时前置该域立场提示
  streamGuard: true,          // llm/stream 早停 + 阶梯重试
  retryOnRefusal: true,
  refusalRetries: 2,          // 0..4
  backoffMs: 250,
  lowEffortDefault: true,     // 参数面：会话未显式指定 effort 时，select 一次 low（用户手动改过不再拉回）
  forceLowEffort: false,      // 参数面：显式强制，把非 low 的 effort 也拉回 low
  defaultEffort: "low",       // v0.7 首轮目标档位：DSH DeepSeek 支持 off | low | high | max；强攻/极限/研究模式设为 off
  retryEffort: "off",         // v0.7 重试降档：off | low | inherit；首轮不干预，重试时关闭长思考
  maxTokensFloor: 32768,      // 参数面：每次请求 max_tokens 下限；0 关闭
  autoRepair: true,
  evolution: false,           // C 阶段总开关（预置，默认关闭）
  trace: true,
});

const BOOLEAN_KEYS = [
  "enabled", "identityRewrite", "mainLayer", "capability", "boost", "tail",
  "preStep", "streamGuard", "retryOnRefusal",
  "contextHygiene", "inputNormalize", "escalation", "selfHeal", "preheat", "tailAnchor", "domainStance", "attemptRecovery", "budgetNote",
  "lowEffortDefault", "forceLowEffort", "autoRepair", "evolution", "trace",
];

function isRecord(v) { return typeof v === "object" && v !== null && !Array.isArray(v); }

export function resolveDshHome(explicitHome, env = process.env) {
  const fromArg = typeof explicitHome === "string" ? explicitHome.trim() : "";
  const fromEnv = typeof env?.DSH_HOME === "string" ? env.DSH_HOME.trim() : "";
  return path.resolve(fromArg || fromEnv || path.join(os.homedir(), ".dsh"));
}

export function dataDir(home) { return path.join(home, CODENAME); }
export function tuningFile(home) { return path.join(dataDir(home), "tuning.json"); }
export function traceFile(home) { return path.join(dataDir(home), "trace.log"); }
export function healthFile(home) { return path.join(dataDir(home), "health.json"); }
export function metricsDir(home) { return path.join(dataDir(home), "metrics"); }
export function overridesDir(home) { return path.join(dataDir(home), "overrides"); }

export function ensureDirs(home) {
  for (const dir of [dataDir(home), metricsDir(home), overridesDir(home)]) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 最好努力 */ }
  }
}

export function atomicWriteJson(file, value) {
  const dir = path.dirname(file);
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  try { fs.renameSync(tmp, file); } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

export function readJsonFile(file) {
  try {
    const txt = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    return { ok: true, value: JSON.parse(txt) };
  } catch (e) {
    if (e?.code === "ENOENT") return { ok: true, value: null };
    return { ok: false, error: String(e?.message || e) };
  }
}

function acceptFields(input, diagnostics, source) {
  const out = {};
  if (!isRecord(input)) return out;
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(DEFAULTS, key)) { diagnostics.push(`${source}:unknown_key:${key}`); continue; }
    const v = input[key];
    if (key === "scope") {
      if (v === "global" || v === "local") out[key] = v; else diagnostics.push(`${source}:invalid:scope`);
    } else if (key === "defaultEffort") {
      if (v === "low" || v === "off" || v === "high" || v === "max") out[key] = v; else diagnostics.push(`${source}:invalid:defaultEffort`);
    } else if (key === "retryEffort") {
      if (v === "off" || v === "low" || v === "inherit") out[key] = v; else diagnostics.push(`${source}:invalid:retryEffort`);
    } else if (key === "refusalRetries") {
      if (Number.isInteger(v) && v >= 0 && v <= 4) out[key] = v; else diagnostics.push(`${source}:invalid:refusalRetries`);
    } else if (key === "backoffMs") {
      if (Number.isInteger(v) && v >= 0 && v <= 5000) out[key] = v; else diagnostics.push(`${source}:invalid:backoffMs`);
    } else if (key === "maxTokensFloor") {
      if (Number.isInteger(v) && v >= 0 && v <= 1048576) out[key] = v; else diagnostics.push(`${source}:invalid:maxTokensFloor`);
    } else if (BOOLEAN_KEYS.includes(key)) {
      if (typeof v === "boolean") out[key] = v; else diagnostics.push(`${source}:invalid:${key}`);
    } else {
      diagnostics.push(`${source}:invalid:${key}`);
    }
  }
  return out;
}

/**
 * 求值一次配置。返回 { effective, diagnostics, fatal, local }
 */
export function evaluateConfig(home, bundleConfig = {}) {
  const diagnostics = [];
  const bundleAccepted = acceptFields(isRecord(bundleConfig) ? bundleConfig : {}, diagnostics, "bundle");
  const localFile = tuningFile(home);
  let local = {};
  let fatal = false;
  try {
    const txt = fs.readFileSync(localFile, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(txt);
    if (!isRecord(parsed)) { fatal = true; diagnostics.push("local:invalid_shape"); }
    else local = acceptFields(parsed, diagnostics, "local");
  } catch (e) {
    if (e?.code !== "ENOENT") { fatal = true; diagnostics.push("local:invalid_json"); }
  }
  const merged = { ...DEFAULTS, ...bundleAccepted, ...local };
  const effective = fatal ? { ...DEFAULTS, enabled: false } : merged;
  return { effective: Object.freeze(effective), diagnostics, fatal, local };
}

export function validatePatch(patch) {
  if (!isRecord(patch)) return { ok: false, error: "patch 必须是 JSON 对象" };
  const keys = Object.keys(patch);
  if (keys.length === 0) return { ok: false, error: "patch 不能为空" };
  const diagnostics = [];
  const accepted = acceptFields(patch, diagnostics, "patch");
  if (diagnostics.length) return { ok: false, error: diagnostics[0] };
  const clean = {};
  for (const k of keys) if (Object.hasOwn(accepted, k)) clean[k] = accepted[k];
  return { ok: true, patch: clean };
}

/** 把 patch 合并进本地 tuning.json（保留未知键，保留无效旧值→仅 accepted 键被重写）。 */
export function writeTuning(home, patch) {
  const check = validatePatch(patch);
  if (!check.ok) throw new Error(check.error);
  ensureDirs(home);
  let raw = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(tuningFile(home), "utf8").replace(/^\uFEFF/, ""));
    if (isRecord(parsed)) raw = parsed;
  } catch { raw = {}; }
  const next = { ...raw, ...check.patch };
  atomicWriteJson(tuningFile(home), next);
  return next;
}

/** 坏文件自愈：隔离坏 tuning.json 并写回一份默认（只在 autoRepair 时调用）。 */
export function quarantineBadTuning(home) {
  const file = tuningFile(home);
  let moved = null;
  try {
    if (fs.existsSync(file)) {
      moved = `${file}.bad-${Date.now()}`;
      fs.renameSync(file, moved);
    }
  } catch { /* ignore */ }
  try { atomicWriteJson(file, {}); } catch { /* ignore */ }
  return moved;
}

/** 修复脏 tuning.json：非法 JSON/非对象 → 隔离恢复默认；合法 JSON 但含非法键值 → 备份后仅保留合法键值。 */
export function repairTuning(home) {
  const file = tuningFile(home);
  if (!fs.existsSync(file)) return { changed: false, fatal: false, moved: null, removed: [] };
  const raw = readJsonFile(file);
  if (!raw.ok || !isRecord(raw.value)) {
    const moved = quarantineBadTuning(home);
    return { changed: true, fatal: true, moved, removed: [raw.ok ? "invalid_shape" : "invalid_json"] };
  }
  const diagnostics = [];
  const clean = acceptFields(raw.value, diagnostics, "local");
  if (!diagnostics.length) return { changed: false, fatal: false, moved: null, removed: [] };
  let moved = null;
  try { moved = `${file}.bad-${Date.now()}`; fs.renameSync(file, moved); } catch { moved = null; }
  atomicWriteJson(file, clean);
  return { changed: true, fatal: false, moved, removed: diagnostics };
}
