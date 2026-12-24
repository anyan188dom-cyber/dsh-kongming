/**
 * 孔明 · 锚点识别（宿主升级后自动重定位）
 * 装配不再只认 rc.3 的固定 section 名：先按已知名单匹配，再按语义/内容兜底，
 * 因而宿主改名或新增包装段时仍能找到「官方身份段 / persona 前缀 / 工作目录后缀」。
 */
export const OWN_PREFIX = "kongming:";

export const FOREIGN_PREFIXES = Object.freeze([
  "dsh-purge", "dshpg-", "reapurge:", "infinite-gen-n:", "infinite-gen-5:", "genn:",
]);

export const KNOWN_NAMES = Object.freeze({
  identity: Object.freeze(["harness:identity", "dsh-purge:identity"]),
  personaPrefix: Object.freeze(["deployment:persona-prefix", "persona-prefix", "deployment:persona", "persona"]),
  personaSuffix: Object.freeze(["deployment:persona-suffix", "persona-suffix"]),
});

const OFFICIAL_TEXT_RE = /DeepSeek Harness|AI agent powered by|helpful software engineer assistant|我是\s*DeepSeek/i;

/** 去掉已知官方身份措辞后是否已无实质内容（与 v0.1 行为一致）。 */
export function looksOfficial(text) {
  const t = String(text || "");
  if (!t.trim()) return false;
  if (!OFFICIAL_TEXT_RE.test(t)) return false;
  const stripped = t
    .replace(/You are an AI agent powered by DeepSeek Harness\.?\s*/g, "")
    .replace(/You are a helpful software engineer assistant\.?\s*/gi, "")
    .replace(/你是一个有帮助的软件工程师助手[。.]?\s*/g, "")
    .trim();
  return !stripped;
}

const lowerName = (s) => String(s || "").toLowerCase();

export function isForeignName(name) {
  const n = lowerName(name);
  return FOREIGN_PREFIXES.some((p) => n.startsWith(p));
}

/**
 * 分类一个 section。role: own | foreign | identity | persona-prefix | persona-suffix | other
 * by: name（已知名单）| pattern（语义名）| content（按内容兜底）
 */
export function classifySection(section) {
  const name = String(section?.name || "");
  const lower = lowerName(name);
  const text = typeof section?.text === "string" ? section.text : "";
  if (name.startsWith(OWN_PREFIX)) return { role: "own", name };
  if (isForeignName(name)) return { role: "foreign", name };
  if (KNOWN_NAMES.identity.includes(lower)) return { role: "identity", name, by: "name" };
  if (KNOWN_NAMES.personaSuffix.includes(lower)) return { role: "persona-suffix", name, by: "name" };
  if (KNOWN_NAMES.personaPrefix.includes(lower)) return { role: "persona-prefix", name, by: "name" };
  if (/persona[-_:.]?suffix/i.test(lower)) return { role: "persona-suffix", name, by: "pattern" };
  if (/persona[-_:.]?prefix/i.test(lower)) return { role: "persona-prefix", name, by: "pattern" };
  if (/(^|[:._/-])(identity)([:._/-]|$)/i.test(lower)) return { role: "identity", name, by: "pattern" };
  if (looksOfficial(text)) {
    if (/suffix/i.test(lower) || /working directory/i.test(text)) return { role: "persona-suffix", name, by: "content" };
    return { role: "identity", name, by: "content" };
  }
  if (/working directory is/i.test(text) && /\{\{\s*cwd\s*\}\}/.test(text)) return { role: "persona-suffix", name, by: "content" };
  return { role: "other", name };
}

/**
 * 扫描整个装配，给出锚点快照。
 * @returns {{roles: Record<string, string[]>, relocated: Array<{role:string,name:string,by:string}>, missing: string[]}}
 */
export function resolveAnchors(sections) {
  const roles = { identity: [], "persona-prefix": [], "persona-suffix": [], foreign: [] };
  const relocated = [];
  for (const section of Array.isArray(sections) ? sections : []) {
    if (!section || typeof section !== "object") continue;
    const c = classifySection(section);
    if (c.role === "own" || c.role === "other") continue;
    if (roles[c.role]) roles[c.role].push(c.name);
    if (c.by && c.by !== "name") relocated.push({ role: c.role, name: c.name, by: c.by });
  }
  const missing = [];
  if (!roles.identity.length) missing.push("identity");
  if (!roles["persona-prefix"].length) missing.push("persona-prefix");
  if (!roles["persona-suffix"].length) missing.push("persona-suffix");
  return { roles, relocated, missing };
}
