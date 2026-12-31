/**
 * 孔明 · 自补全 / 更新检查（v0.6.0）
 * - fetchMissingAssets: 缺失或损坏（sha256 不符）的随包提示词资产，从 GitHub 重新拉取并校验后补回
 * - checkUpdate: 查 GitHub 最新 Release；有新版本时写进面板快照（由 auto-adapt 定时器调用）
 * 全部 best-effort：网络不可用 / 哈希不符 / 超时都不会抛到主流程。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ASSET_SPECS, normalizeAssetText } from "./assets.js";

export const DEFAULT_REPO = "anyan188dom-cyber/dsh-kongming";

function sha256(buf) { return createHash("sha256").update(buf).digest("hex"); }

function withAbort(fetchImpl, timeoutMs) {
  if (typeof AbortController !== "function") return { signal: undefined, done: () => {} };
  const ctrl = new AbortController();
  const t = setTimeout(() => { try { ctrl.abort(); } catch { /* ignore */ } }, timeoutMs);
  return { signal: ctrl.signal, done: () => clearTimeout(t) };
}

/**
 * 检查随包资产并尝试自补全。
 * @returns {Promise<{restored:string[], failed:Array, skipped:string[], attempted:number}>}
 */
export async function fetchMissingAssets({ kernelDir, repo = DEFAULT_REPO, ref = "main", fetchImpl, timeoutMs = 8000, force = false } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const out = { restored: [], failed: [], skipped: [], attempted: 0 };
  if (!kernelDir) return out;
  for (const [key, spec] of Object.entries(ASSET_SPECS)) {
    const file = path.join(kernelDir, spec.file);
    let buf = null;
    try { buf = fs.readFileSync(file); } catch { /* missing */ }
    const good = Boolean(buf) && sha256(Buffer.from(normalizeAssetText(buf), "utf8")) === spec.sha256;
    if (good && !force) { out.skipped.push(key); continue; }
    out.attempted += 1;
    if (typeof doFetch !== "function") { out.failed.push({ key, error: "fetch unavailable" }); continue; }
    try {
      const url = `https://raw.githubusercontent.com/${repo}/${ref}/assets/kernel/${spec.file}`;
      const { signal, done } = withAbort(doFetch, timeoutMs);
      let res;
      try { res = await doFetch(url, { signal, headers: { "user-agent": "dsh-kongming" } }); }
      finally { done(); }
      if (!res || !res.ok) { out.failed.push({ key, error: "HTTP " + (res && res.status) }); continue; }
      const got = Buffer.from(await res.arrayBuffer());
      const normalized = Buffer.from(normalizeAssetText(got), "utf8");
      if (sha256(normalized) !== spec.sha256) { out.failed.push({ key, error: "sha256 mismatch" }); continue; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, normalized);
      out.restored.push(key);
    } catch (e) { out.failed.push({ key, error: String(e?.message || e).slice(0, 120) }); }
  }
  return out;
}

/** 语义化比较（够用即可）：返回 >0 / 0 / <0。 */
export function compareVersions(a, b) {
  const pa = String(a || "0").replace(/^v/i, "").split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b || "0").replace(/^v/i, "").split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < n; i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** 查 GitHub 最新 Release；有新版本时 available=true。 */
export async function checkUpdate({ repo = DEFAULT_REPO, currentVersion = "0.0.0", fetchImpl, timeoutMs = 6000 } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const now = Date.now();
  if (typeof doFetch !== "function") return { ok: false, checkedAt: now, error: "fetch unavailable" };
  try {
    const { signal, done } = withAbort(doFetch, timeoutMs);
    let res;
    try {
      res = await doFetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        signal,
        headers: { "user-agent": "dsh-kongming", accept: "application/vnd.github+json" },
      });
    } finally { done(); }
    if (!res || !res.ok) return { ok: false, checkedAt: now, error: "HTTP " + (res && res.status) };
    const j = await res.json();
    const latest = String(j.tag_name || j.name || "").replace(/^v/i, "");
    const available = Boolean(latest) && compareVersions(latest, currentVersion) > 0;
    return {
      ok: true, checkedAt: now, latest, available,
      url: j.html_url || `https://github.com/${repo}/releases`,
      publishedAt: j.published_at || null,
    };
  } catch (e) {
    return { ok: false, checkedAt: now, error: String(e?.message || e).slice(0, 120) };
  }
}
