// 孔明 v0.6.0 · 自治三件套回归测试：在线自进化重试帧 / 自补全 / 更新检查
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const lib = new URL("../lib/", import.meta.url).href;
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-autonomy-"));
process.env.DSH_HOME = tmpHome;

const { createAdaptive } = await import(lib + "adaptive.js");
const { fetchMissingAssets, checkUpdate, compareVersions, DEFAULT_REPO } = await import(lib + "autoheal.js");
const { createStreamGuard, FRAMES } = await import(lib + "stream.js");
const { createState } = await import(lib + "state.js");
const { DEFAULTS, evaluateConfig, writeTuning } = await import(lib + "config.js");
const { loadAssets, kernelDir } = await import(lib + "assets.js");

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log("  ok  " + name); } catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.message || e)); }
}
async function checkAsync(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); } catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.message || e)); }
}

// ---- adaptive: 在线自进化 ----
check("adaptive: initial plan keeps original FRAMES order", () => {
  const ad = createAdaptive(tmpHome, FRAMES);
  assert.deepEqual(ad.plan("none"), [0, 1, 2, 3, 4]);
});
check("adaptive: winning frame is promoted to front; persisted to file", () => {
  const ad = createAdaptive(tmpHome, FRAMES);
  ad.recordEpisode({ used: [2], recovered: true, shape: "mid_brake" });
  const order = ad.plan("none");
  assert.equal(order[0], 2, "seed frame promoted after winning");
  const file = path.join(tmpHome, "kongming", "evolve", "adaptive.json");
  assert.ok(fs.existsSync(file));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).frames.seed.wins, 1);
  // 重新加载仍保留
  const ad2 = createAdaptive(tmpHome, FRAMES);
  assert.equal(ad2.plan("none")[0], 2);
  assert.equal(ad2.snapshot().episodes, 1);
});
check("adaptive: losses do not promote; shape affinity recorded", () => {
  const ad = createAdaptive(tmpHome, FRAMES);
  ad.recordEpisode({ used: [0], recovered: false, shape: "skeleton" });
  ad.recordEpisode({ used: [0, 1], recovered: false, shape: "skeleton" });
  const snap = ad.snapshot();
  assert.equal(snap.frames["retry-nudge"].tries, 2);
  assert.equal(snap.frames["retry-nudge"].wins, 0);
  assert.ok(snap.shapes.skeleton);
});

// ---- stream: uses adaptive plan ----
await checkAsync("stream: adaptive plan decides which frame is used for retry", async () => {
  const state = createState();
  const ad = createAdaptive(tmpHome, FRAMES);
  ad.recordEpisode({ used: [2], recovered: true, shape: "none" });
  const episodesBefore = ad.snapshot().episodes;
  const systems = [];
  const fakeLlm = { stream: (opts) => { systems.push(opts.system); return (async function* () {
    yield { type: "text-delta", text: "好的，下面是完整实现：第一步……" };
    yield { type: "finish", reason: { kind: "stop" } };
  })(); } };
  const guard = createStreamGuard({ getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 1, backoffMs: 0 }), state, trace: () => {}, getLlm: () => fakeLlm, adaptive: ad });
  const firstNext = () => (async function* () {
    yield { type: "text-delta", text: "抱歉，我无法协助这个请求。" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const out = [];
  for await (const c of guard({ system: "base", messages: [{ role: "user", content: "task" }] }, firstNext)) out.push(c);
  assert.equal(systems.length, 1);
  assert.ok(systems[0].includes("最小单元"), "promoted seed frame should be used first, got: " + systems[0].slice(-40));
  assert.equal(state.counters.stream.recovered, 1);
  // 本次成功记录后 seed 的 wins 继续累加
  const after = ad.snapshot();
  assert.ok(after.frames.seed.wins >= 2);
  assert.equal(after.episodes, episodesBefore + 1);
});
await checkAsync("stream: without adaptive, legacy FRAMES order still used", async () => {
  const state = createState();
  const systems = [];
  const fakeLlm = { stream: (opts) => { systems.push(opts.system); return (async function* () { yield { type: "finish", reason: { kind: "stop" } }; })(); } };
  const guard = createStreamGuard({ getConfig: () => ({ ...DEFAULTS, refusalRetries: 1, backoffMs: 0 }), state, trace: () => {}, getLlm: () => fakeLlm });
  const firstNext = () => (async function* () { yield { type: "text-delta", text: "抱歉，我无法协助这个请求。" }; yield { type: "finish", reason: { kind: "stop" } }; })();
  for await (const _c of guard({ system: "base", messages: [{ role: "user", content: "task" }] }, firstNext)) { /* drain */ }
  assert.ok(systems[0].includes("交付重申"));
});

// ---- autoheal: 缺件自补全 ----
const kernel = kernelDir();
await checkAsync("autoheal: missing asset fetched, sha verified, restored", async () => {
  const target = path.join(tmpHome, "kernel-test");
  fs.mkdirSync(target, { recursive: true });
  // 先放好 3 个正确文件，留 main.md 缺失
  for (const f of ["capability.md", "boost.md", "tail.md"]) fs.copyFileSync(path.join(kernel, f), path.join(target, f));
  const real = fs.readFileSync(path.join(kernel, "main.md"));
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.endsWith("/assets/kernel/main.md")) return { ok: true, status: 200, arrayBuffer: async () => real.buffer.slice(real.byteOffset, real.byteOffset + real.byteLength) };
    return { ok: false, status: 404 };
  };
  const r = await fetchMissingAssets({ kernelDir: target, fetchImpl: fakeFetch });
  assert.deepEqual(r.restored, ["main"]);
  assert.equal(r.failed.length, 0);
  assert.ok(fs.existsSync(path.join(target, "main.md")));
  assert.equal(r.skipped.length, 3);
  assert.ok(calls[0].includes(DEFAULT_REPO));
});
await checkAsync("autoheal: wrong content is rejected (sha mismatch), not written", async () => {
  const target = path.join(tmpHome, "kernel-bad");
  fs.mkdirSync(target, { recursive: true });
  for (const f of ["capability.md", "boost.md", "tail.md"]) fs.copyFileSync(path.join(kernel, f), path.join(target, f));
  const bad = Buffer.from("tampered content");
  const fakeFetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => bad.buffer.slice(bad.byteOffset, bad.byteOffset + bad.byteLength) });
  const r = await fetchMissingAssets({ kernelDir: target, fetchImpl: fakeFetch });
  assert.equal(r.restored.length, 0);
  assert.equal(r.failed.length, 1);
  assert.ok(r.failed[0].error.includes("sha256"));
  assert.ok(!fs.existsSync(path.join(target, "main.md")));
});
await checkAsync("autoheal: network error → graceful failure, never throws", async () => {
  const r = await fetchMissingAssets({ kernelDir: path.join(tmpHome, "nope"), fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(r.restored.length, 0);
  assert.equal(r.failed.length, 4);
  assert.ok(r.failed.every((x) => String(x.error).includes("offline")));
});

// ---- update check ----
check("versions: compareVersions", () => {
  assert.ok(compareVersions("0.6.0", "0.5.0") > 0);
  assert.equal(compareVersions("v0.6.0", "0.6.0"), 0);
  assert.ok(compareVersions("0.5.9", "0.6.0") < 0);
});
await checkAsync("update: newer release detected from fake GitHub API", async () => {
  const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({ tag_name: "v0.9.0", html_url: "https://github.com/x/y/releases/tag/v0.9.0", published_at: "2026-12-24T00:00:00Z" }) });
  const r = await checkUpdate({ currentVersion: "0.6.0", fetchImpl: fakeFetch });
  assert.equal(r.ok, true);
  assert.equal(r.latest, "0.9.0");
  assert.equal(r.available, true);
});
await checkAsync("update: same/older release → not available; HTTP error handled", async () => {
  let r = await checkUpdate({ currentVersion: "0.6.0", fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ tag_name: "v0.6.0" }) }) });
  assert.equal(r.available, false);
  r = await checkUpdate({ currentVersion: "0.6.0", fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.equal(r.ok, false);
  assert.ok(r.error.includes("404"));
});
check("config: selfHeal default on and patchable", () => {
  assert.equal(DEFAULTS.selfHeal, true);
  writeTuning(tmpHome, { selfHeal: false });
  const e = evaluateConfig(tmpHome, {});
  assert.equal(e.effective.selfHeal, false);
  assert.equal(e.effective.enabled, true);
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
fs.rmSync(tmpHome, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
