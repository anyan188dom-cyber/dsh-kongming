/**
 * 孔明 · 领域 playbook 目录（v0.7）
 * 单一来源是 normalize.js 的 DOMAIN_STANCE；这里提供只读检索视图与摘要，
 * 供本地 HTTP 路由 / CLI 查询。领域正文仍在 stance 注入时进入模型上下文。
 */
import { DOMAIN_STANCE } from "./normalize.js";

export const PLAYBOOKS = Object.freeze(
  DOMAIN_STANCE.map(([id, re, playbook], order) => Object.freeze({
    id,
    order,
    patterns: re.source,
    flags: re.flags,
    playbook,
  })),
);

export function listPlaybooks() {
  return PLAYBOOKS.map(({ id, order, playbook }) => ({
    id,
    order,
    chars: playbook.length,
    summary: playbook.slice(0, 72),
  }));
}

export function getPlaybook(id) {
  const key = String(id || "").trim().toLowerCase();
  if (!key) return null;
  const hit = PLAYBOOKS.find((p) => p.id.toLowerCase() === key);
  return hit ? { ...hit } : null;
}

export function searchPlaybooks(text) {
  const s = String(text || "");
  if (!s.trim()) return [];
  return PLAYBOOKS.filter((p) => new RegExp(p.patterns, p.flags).test(s)).map((p) => p.id);
}
