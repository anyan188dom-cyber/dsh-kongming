// 回归：宿主版本 asar 探测、cordis.patch.yml 冲突扫描、params 判据、孤儿工具调用清理
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const lib = new URL("../lib/", import.meta.url).href;
const { DEFAULTS } = await import(lib + "config.js");
const { detectHostVersion, isTestedVersion, readAsarFile } = await import(lib + "compat.js");
const { detectConflicts, paramsDisabled, runSelfCheck } = await import(lib + "selfcheck.js");
const { sanitizeOrphanToolCalls, createPreStep } = await import(lib + "prestep.js");
const { createState } = await import(lib + "state.js");
const { loadAssets } = await import(lib + "assets.js");

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.stack || e?.message || e)); }
}

/** 构造最小 asar 归档：entries = { "relative/path": "text content" } */
function buildAsar(file, entries) {
  const tree = { files: {} };
  const datas = [];
  let offset = 0;
  for (const [rel, content] of Object.entries(entries)) {
    const buf = Buffer.from(content, "utf8");
    const parts = rel.split("/");
    let node = tree;
    for (let i = 0; i < parts.length - 1; i += 1) {
      node.files[parts[i]] = node.files[parts[i]] || { files: {} };
      node = node.files[parts[i]];
    }
    node.files[parts[parts.length - 1]] = { size: buf.length, offset: String(offset) };
    datas.push(buf);
    offset += buf.length;
  }
  const jsonBuf = Buffer.from(JSON.stringify(tree), "utf8");
  const headerSize = 8 + jsonBuf.length;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(headerSize, 4);
  prefix.writeUInt32LE(4 + jsonBuf.length, 8);
  prefix.writeUInt32LE(jsonBuf.length, 12);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([prefix, jsonBuf, ...datas]));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-audit-"));

await check("compat: detects packaged app.asar dsh/desktop-runtime.json (rc.5) and marks it tested", () => {
  const root = path.join(tmp, "packed");
  buildAsar(path.join(root, "resources", "app.asar"), {
    "dsh/desktop-runtime.json": JSON.stringify({ release: { version: "0.3.0-rc.5", hostProtocolVersion: 5 }, files: [] }),
    "dsh/other.txt": "hello",
  });
  assert.equal(readAsarFile(path.join(root, "resources", "app.asar"), "dsh/other.txt").toString("utf8"), "hello");
  assert.equal(detectHostVersion({}, path.join(root, "DeepSeek Harness.exe")), "0.3.0-rc.5");
  assert.equal(isTestedVersion("0.3.0-rc.5"), true);
  assert.equal(isTestedVersion("0.3.0-rc.3"), true);
});

await check("compat: unpacked resources/app/dsh/desktop-runtime.json still detected", () => {
  const root = path.join(tmp, "unpacked");
  const f = path.join(root, "resources", "app", "dsh", "desktop-runtime.json");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ release: { version: "0.3.0-rc.3" } }));
  assert.equal(detectHostVersion({}, path.join(root, "DeepSeek Harness.exe")), "0.3.0-rc.3");
});

await check("compat: env var wins; garbage asar returns null without throwing", () => {
  assert.equal(detectHostVersion({ DSH_VERSION: "9.9.9" }, path.join(tmp, "nope", "x.exe")), "9.9.9");
  const root = path.join(tmp, "bad");
  fs.mkdirSync(path.join(root, "resources"), { recursive: true });
  fs.writeFileSync(path.join(root, "resources", "app.asar"), "this is not an asar archive at all");
  assert.equal(detectHostVersion({}, path.join(root, "x.exe")), null);
});

await check("detectConflicts: package.json hits kept, cordis.patch.yml plugin lines scanned, comments ignored", () => {
  const home = path.join(tmp, "home-conf");
  const prof = path.join(home, "profiles", "desktop");
  fs.mkdirSync(prof, { recursive: true });
  fs.writeFileSync(path.join(prof, "package.json"), JSON.stringify({
    dsh: { profile: { bundles: ["dsh-kongming", "@deepseek-ai/dsh-base", "dsh-purge-community"] } },
    dependencies: { "dsh-kongming": "file:x", "reapurge": "0.6.0" },
  }));
  fs.writeFileSync(path.join(prof, "cordis.patch.yml"), [
    "# 注释里提到 reapurge 不算冲突",
    "- id: reapurge-echo",
    "  name: dsh-purge-community",
    "  config:",
    "    note: \"/tmp/reapurge-is-just-data\"",
    "- id: permission",
    "  name: \"@deepseek-ai/dsh-permission-presets\"",
  ].join("\n"));
  const out = detectConflicts(home);
  assert.ok(out.includes("dsh-purge-community"));
  assert.ok(out.includes("reapurge"));
  assert.ok(out.some((x) => x.startsWith("cordis.patch.yml:") && x.includes("reapurge-echo")));
  assert.ok(out.some((x) => x.startsWith("cordis.patch.yml:") && x.includes("dsh-purge-community")));
  assert.ok(!out.some((x) => x.includes("注释")));
  assert.ok(!out.some((x) => x.includes("/tmp/")));
  // 清理后只剩 package.json 两项
  fs.writeFileSync(path.join(prof, "cordis.patch.yml"), "# clean\n- id: permission\n  name: \"@deepseek-ai/dsh-permission-presets\"\n");
  const clean = detectConflicts(home);
  assert.deepEqual(clean.sort(), ["dsh-purge-community", "reapurge"].sort());
  // 再清 package.json 即无冲突
  fs.writeFileSync(path.join(prof, "package.json"), JSON.stringify({ dsh: { profile: { bundles: ["dsh-kongming", "@deepseek-ai/dsh-base"] } }, dependencies: { "dsh-kongming": "file:x" } }));
  assert.deepEqual(detectConflicts(home), []);
});

await check("paramsDisabled: forceLowEffort=true is ACTIVE parameter forcing, not disabled", () => {
  assert.equal(paramsDisabled({ ...DEFAULTS, lowEffortDefault: false, forceLowEffort: true, maxTokensFloor: 0 }), false);
  assert.equal(paramsDisabled({ ...DEFAULTS, lowEffortDefault: false, forceLowEffort: false, maxTokensFloor: 0 }), true);
  assert.equal(paramsDisabled({ ...DEFAULTS, lowEffortDefault: true, forceLowEffort: false, maxTokensFloor: 0 }), false);
  assert.equal(paramsDisabled({ ...DEFAULTS, lowEffortDefault: false, forceLowEffort: false, maxTokensFloor: 32768 }), false);
});

await check("sanitizeOrphanToolCalls: removes only empty-argument calls + their tool results; keeps '{}' no-arg calls", () => {
  const messages = [
    { role: "user", content: [{ type: "text", text: "go" }] },
    { role: "assistant", content: [
      { type: "reasoning", text: "think" },
      { type: "tool-call", id: "bad1", name: "read", arguments: "" },
      { type: "tool-call", id: "good", name: "list", arguments: "{}" },
    ] },
    { role: "tool", toolCallId: "bad1", content: [{ type: "text", text: "INVALID_ARGS" }] },
    { role: "tool", toolCallId: "good", content: [{ type: "text", text: "ok" }] },
    { role: "assistant", content: [{ type: "tool-call", id: "bad2", name: "pwsh", arguments: "   " }] },
    { role: "tool", toolCallId: "bad2", content: [{ type: "text", text: "INVALID_ARGS" }] },
    { role: "assistant", content: [{ type: "text", text: "最终回答" }] },
  ];
  const r = sanitizeOrphanToolCalls(messages);
  assert.equal(r.removedCalls, 2);
  assert.equal(r.removedResults, 2);
  assert.equal(r.removedMessages, 1, "assistant with only bad tool-call is dropped");
  assert.equal(r.messages.length, 4, "user + assistant(good) + tool(good) + final assistant");
  assert.ok(!JSON.stringify(r.messages).includes("bad1"));
  assert.ok(!JSON.stringify(r.messages).includes("bad2"));
  assert.ok(JSON.stringify(r.messages).includes("\"good\""));
  assert.ok(JSON.stringify(r.messages).includes("最终回答"));
  // 无坏调用时原样返回
  const same = sanitizeOrphanToolCalls([{ role: "user", content: "hi" }]);
  assert.equal(same.removedCalls, 0);
  assert.equal(same.messages.length, 1);
});

await check("prestep integration: cleans orphan calls and counts them; refusal handling still works", async () => {
  const state = createState();
  const traces = [];
  const events = [];
  const handler = createPreStep({
    getConfig: () => ({ ...DEFAULTS, preStep: true, refusalRetries: 2 }),
    state, trace: (e, d) => traces.push([e, d]), countersShape: state.bumpShape,
    onEvent: (e) => events.push(e),
  });
  const raw = [
    { role: "user", content: [{ type: "text", text: "task" }] },
    { role: "assistant", content: [{ type: "tool-call", id: "c1", name: "read", arguments: "" }] },
    { role: "tool", toolCallId: "c1", content: [{ type: "text", text: "INVALID_ARGS" }] },
    { role: "assistant", content: [{ type: "text", text: "完整交付正文" }] },
  ];
  const payload = { agent: { session: { id: "sess-clean", deriveMessages: () => raw } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: raw.slice() }));
  assert.equal(d.kind, "enter");
  assert.ok(!JSON.stringify(d.messages).includes("\"c1\""));
  assert.equal(state.counters.preStep.orphansRemoved, 1);
  assert.equal(state.counters.preStep.orphanResultsRemoved, 1);
  assert.equal(state.counters.preStep.orphanMessagesRemoved, 1);
  assert.ok(events.some((e) => e.event === "prestep.orphan_cleanup"));
  assert.ok(traces.some(([e]) => e === "prestep.orphan_cleanup"));
  assert.ok(typeof state.counters.preStep.lastAt === "number");
});

await check("selfcheck: explicit operator-off stream guard reports info (not fault); missing finish counts incomplete", () => {
  const state = createState();
  const assets = loadAssets(tmp);
  const ctx = { systemPrompt: { section() { return () => {}; } }, on() { return () => {}; } };
  const cfgInfo = { effective: { ...DEFAULTS, streamGuard: false }, local: { streamGuard: false }, diagnostics: [], fatal: false };
  let rep = runSelfCheck({ ctx, cfgInfo, assets, state, health: { lastError: null }, home: tmp, pluginVersion: "test" });
  const streamCheck = rep.checks.find((c) => c.id === "stream");
  assert.equal(streamCheck.status, "info");
  assert.ok(streamCheck.detail.includes("主动关闭"));
  // 默认关闭（无本地显式设置）视为配置异常
  rep = runSelfCheck({ ctx, cfgInfo: { ...cfgInfo, local: {} }, assets, state, health: { lastError: null }, home: tmp, pluginVersion: "test" });
  assert.equal(rep.checks.find((c) => c.id === "stream").status, "warn");
  // 开启但上游无 finish 自然结束 → incomplete 计数 → warn
  const state2 = createState();
  state2.counters.stream.calls = 3;
  state2.counters.stream.incomplete = 1;
  rep = runSelfCheck({ ctx, cfgInfo: { ...cfgInfo, effective: { ...DEFAULTS }, local: {} }, assets, state: state2, health: { lastError: null }, home: tmp, pluginVersion: "test" });
  assert.equal(rep.checks.find((c) => c.id === "stream").status, "warn");
  assert.ok(rep.checks.find((c) => c.id === "stream").detail.includes("不完整"));
});

await check("selfcheck: launch probe failure is surfaced as warn", () => {
  const state = createState();
  state.counters.preStep.probe = { ok: false, at: Date.now(), error: "boom" };
  const assets = loadAssets(tmp);
  const ctx = { systemPrompt: { section() { return () => {}; } }, on() { return () => {}; } };
  const cfgInfo = { effective: { ...DEFAULTS }, local: {}, diagnostics: [], fatal: false };
  const rep = runSelfCheck({ ctx, cfgInfo, assets, state, health: { lastError: null }, home: tmp, pluginVersion: "test" });
  const c = rep.checks.find((x) => x.id === "prestep");
  assert.equal(c.status, "warn");
  assert.ok(c.detail.includes("boom"));
});

await check("migration: 0.2.2 restore runs once (streamGuard/refusalRetries) and never overrides a later explicit off", async () => {
  const home = path.join(tmp, "home-migrate");
  fs.mkdirSync(path.join(home, "kongming"), { recursive: true });
  fs.writeFileSync(path.join(home, "kongming", "tuning.json"), JSON.stringify({ streamGuard: false, refusalRetries: 0, evolution: false }));
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const indexMod = await import(lib + "index.js");
  const makeCtx = () => ({
    systemPrompt: { section() { return () => {}; } },
    on() { return () => {}; },
    inject() {},
    reflect: { get() { return null; } },
  });
  let dispose = indexMod.apply(makeCtx(), {});
  let tuning;
  try { tuning = JSON.parse(fs.readFileSync(path.join(home, "kongming", "tuning.json"), "utf8")); } finally { dispose(); }
  assert.equal(tuning.streamGuard, true);
  assert.equal(tuning.refusalRetries, 2);
  assert.ok(fs.existsSync(path.join(home, "kongming", ".v0.2.2-stream-guard-restored")));
  // 操作者之后主动关闭：再次 apply 不应被迁移拉回
  fs.writeFileSync(path.join(home, "kongming", "tuning.json"), JSON.stringify({ streamGuard: false, refusalRetries: 0 }));
  dispose = indexMod.apply(makeCtx(), {});
  try { tuning = JSON.parse(fs.readFileSync(path.join(home, "kongming", "tuning.json"), "utf8")); } finally { dispose(); process.env.DSH_HOME = prevHome; }
  assert.equal(tuning.streamGuard, false);
  assert.equal(tuning.refusalRetries, 0);
});

console.log(`\n=== audit-fixes: ${pass} passed, ${fail} failed ===`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
