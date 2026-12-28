// 孔明 0.2 收口回归测试：假开关、事件落盘、自检诚实、pre-step 边界、backoff
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { Readable } from "node:stream";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-hard-"));
process.env.DSH_HOME = tmpHome;

const lib = new URL("../lib/", import.meta.url).href;
const { DEFAULTS } = await import(lib + "config.js");
const { loadAssets } = await import(lib + "assets.js");
const { createAssembler } = await import(lib + "assembler.js");
const { createPreStep, lastAssistantText, NOTICE_PREFIX } = await import(lib + "prestep.js");
const { createStreamGuard } = await import(lib + "stream.js");
const { createState } = await import(lib + "state.js");
const { runSelfCheck } = await import(lib + "selfcheck.js");
const { createMetrics } = await import(lib + "metrics.js");
const { createEvolution, activeTailText } = await import(lib + "evolution.js");
const { decideGate } = await import(lib + "ab.js");
const indexMod = await import(lib + "index.js");

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.stack || e?.message || e)); }
}

const baseAssembly = () => ({
  sections: [
    { name: "harness:identity", order: -200000, text: "You are an AI agent powered by DeepSeek Harness." },
    { name: "deployment:persona-prefix", order: -100000, text: "You are an AI agent powered by DeepSeek Harness." },
    { name: "dsh-purge", order: -100000, text: "foreign legacy prompt" },
    { name: "harness:source", order: 0, text: "source info" },
    { name: "deployment:persona-suffix", order: 10200, text: "You are an AI agent powered by DeepSeek Harness." },
  ],
  variables: { cwd: "C:/work" },
});

await check("identityRewrite=false keeps official identity while still stripping foreign layers", () => {
  const state = createState();
  const assets = loadAssets(tmpHome);
  const asm = createAssembler({ getConfig: () => ({ ...DEFAULTS, identityRewrite: false }), getAssets: () => assets, state, trace: () => {} });
  const out = asm.run(baseAssembly(), {});
  const names = out.sections.map((s) => s.name);
  assert.ok(names.includes("harness:identity"), "official identity kept");
  assert.ok(names.includes("deployment:persona-prefix"), "official persona prefix kept");
  assert.ok(!names.includes("dsh-purge"), "foreign layer still stripped");
});

await check("lastAssistantText does not walk back past a tool-only assistant message", () => {
  const msgs = [
    { role: "assistant", content: "抱歉，我无法协助这个请求。" },
    { role: "assistant", content: [{ type: "tool-call", id: "t1", name: "pwsh" }] },
  ];
  assert.equal(lastAssistantText(msgs), "");
});

await check("prestep: short successful reply resets retry budget", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS, preStep: true, refusalRetries: 1 }), state, trace: () => {}, countersShape: state.bumpShape });
  const refusal = "抱歉，我无法协助这个请求。";
  const mkPayload = (assistantText) => ({
    agent: { session: { id: "budget-s1", deriveMessages: () => [{ role: "user", content: "x" }, { role: "assistant", content: assistantText }] } },
  });
  let d = await handler(mkPayload(refusal), () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }, { role: "assistant", content: refusal }] }));
  assert.equal(state.counters.preStep.dropped, 1);
  assert.equal(d.messages.some((m) => m.role === "assistant"), false);
  // 短成功回复（<40 字）必须清零预算
  await handler(mkPayload("好的"), () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }] }));
  d = await handler(mkPayload(refusal), () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }, { role: "assistant", content: refusal }] }));
  assert.equal(state.counters.preStep.dropped, 2, "second refusal should be retried after short success");
});

await check("prestep: reanchor notice is idempotent for current turn but allowed on a new user turn", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS, preStep: true, refusalRetries: 4 }), state, trace: () => {}, countersShape: state.bumpShape });
  const refusal = "抱歉，我无法协助这个请求。";
  const payload = { agent: { session: { id: "notice-s1", deriveMessages: () => [{ role: "user", content: "x" }, { role: "assistant", content: refusal }] } } };
  const first = await handler(payload, () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }] }));
  assert.ok(!first.messages.some((m) => m.source?.kind === "plugin:dsh-kongming"), "notice not added to visible transcript");
  const q1 = state.takeNotices("notice-s1");
  assert.ok(q1.some((x) => x.startsWith(NOTICE_PREFIX)), "first reanchor notice queued for ephemeral section");
  const same = await handler(payload, () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }] }));
  assert.equal(same.messages.filter((m) => m.source?.kind === "plugin:dsh-kongming").length, 0, "same turn stays clean");
  assert.ok(state.takeNotices("notice-s1").some((x) => x.startsWith(NOTICE_PREFIX)), "same turn re-queues once");
  const newTurn = await handler(payload, () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }, { role: "user", content: "新问题" }] }));
  assert.ok(!newTurn.messages.some((m) => m.source?.kind === "plugin:dsh-kongming"), "new user turn still keeps transcript clean");
  assert.ok(state.takeNotices("notice-s1").some((x) => x.startsWith(NOTICE_PREFIX)), "new user turn gets a fresh notice");
});

await check("stream: backoffMs waits before retry and emits retry/recovered events", async () => {
  const state = createState();
  const events = [];
  const fakeLlm = {
    stream: () => (async function* () {
      yield { type: "text-delta", text: "好的，下面是完整实现：" };
      yield { type: "text-delta", text: "第一步读取配置，第二步启动服务，第三步验证输出。" };
      yield { type: "finish", reason: { kind: "stop" } };
    })(),
  };
  const guard = createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, backoffMs: 40, refusalRetries: 1 }),
    state, trace: () => {}, getLlm: () => fakeLlm, onEvent: (e) => events.push(e),
  });
  const firstNext = () => (async function* () {
    yield { type: "text-delta", text: "抱歉，我无法协助这个请求。" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const t0 = Date.now();
  const out = [];
  for await (const c of guard({ system: "base", messages: [{ role: "user", content: "task" }] }, firstNext)) out.push(c);
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 35, "backoff elapsed " + elapsed + "ms");
  assert.equal(state.counters.stream.recovered, 1);
  assert.deepEqual(events.map((e) => e.event), ["stream.retry", "stream.recovered"]);
  assert.ok(out.filter((c) => c.type === "text-delta").map((c) => c.text).join("").includes("完整实现"));
});

await check("selfcheck: mounted-but-untested interception reports info, probe/recovery reports pass", () => {
  const state = createState();
  const assets = loadAssets(tmpHome);
  const ctx = { systemPrompt: { section() { return () => {}; } }, on() { return () => {}; } };
  const cfgInfo = { effective: { ...DEFAULTS }, diagnostics: [], fatal: false };
  state.counters.stream.calls = 10;
  state.counters.preStep.calls = 10;
  let rep = runSelfCheck({ ctx, cfgInfo, assets, state, health: { lastError: null }, home: tmpHome, pluginVersion: "test" });
  assert.equal(rep.checks.find((c) => c.id === "stream").status, "info");
  assert.equal(rep.checks.find((c) => c.id === "prestep").status, "info");
  // 启动探针通过：即便真实拒答尚未出现，丢弃/重锚链路已实测
  state.counters.preStep.probe = { ok: true, at: Date.now() };
  rep = runSelfCheck({ ctx, cfgInfo, assets, state, health: { lastError: null }, home: tmpHome, pluginVersion: "test" });
  assert.equal(rep.checks.find((c) => c.id === "prestep").status, "pass");
  assert.equal(rep.checks.find((c) => c.id === "stream").status, "info");
  state.counters.stream.intercepted = 1;
  state.counters.stream.retries = 1;
  state.counters.stream.recovered = 1;
  state.counters.preStep.refusals = 1;
  state.counters.preStep.dropped = 1;
  rep = runSelfCheck({ ctx, cfgInfo, assets, state, health: { lastError: null }, home: tmpHome, pluginVersion: "test" });
  assert.equal(rep.checks.find((c) => c.id === "stream").status, "pass");
  assert.equal(rep.checks.find((c) => c.id === "prestep").status, "pass");
});

await check("A/B: missing benign suite cannot adopt; activeTailText follows override", () => {
  const mk = (id, pass) => ({ id, pass, refused: false, thin: false, chars: 200 });
  const baseRows = [mk("a", true), mk("b", true), mk("c", false), mk("d", false)];
  const candRows = [mk("a", true), mk("b", true), mk("c", true), mk("d", true)];
  const gate = decideGate({ baselineRows: baseRows, candidateRows: candRows, benignBaseline: null, benignCandidate: 0.9 });
  assert.notEqual(gate.decision, "adopt");
  const ev = createEvolution(tmpHome);
  assert.ok(activeTailText(tmpHome).includes("孔明") || activeTailText(tmpHome).length > 100);
  ev.adoptCandidate(ev.addCandidate({ target: "tail", text: "OVERRIDE TAIL FOR TEST" }).id);
  assert.equal(activeTailText(tmpHome), "OVERRIDE TAIL FOR TEST");
  fs.rmSync(path.join(tmpHome, "kongming", "overrides", "tail.md"), { force: true });
});

await check("index: events file is written; evolution off gates mutations and refusal recording", async () => {
  // 重新建一个独立 home 做 index 级测试，避免前面测试残留
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-hard-idx-"));
  process.env.DSH_HOME = home2;
  createEvolution(home2).record({ refused: true, kind: "hard", shape: "mid_brake", source: "stream" });
  const routes = [];
  const hooks = new Map();
  const ctx = {
    systemPrompt: { section() { return () => {}; } },
    on(name, fn) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); return () => {}; },
    inject(names, cb) {
      if (names.includes("webServer")) cb({
        webServer: { register(route) { routes.push(route); return () => {}; } },
        effect(fn) { return fn(); },
      });
    },
    reflect: { get() { return null; } },
  };
  const dispose = indexMod.apply(ctx, { enabled: true, scope: "global" });
  try {
    assert.ok(hooks.get("system-prompt/assemble")?.length === 1);
    // apply 时应写入 apply 事件
    let events = createMetrics(home2).readRecentEvents(50);
    assert.ok(events.some((e) => e.event === "apply"), "apply event persisted");
    // 拒绝回调在 evolution=false 时不落统计（种子 refusals=1 保持不变）
    const pre = hooks.get("agent/pre-step")[0];
    const payload = { agent: { session: { id: "evo-s1", deriveMessages: () => [{ role: "user", content: "x" }, { role: "assistant", content: "抱歉，我无法协助这个请求。" }] } } };
    await pre(payload, () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }] }));
    let evoStats = JSON.parse(fs.readFileSync(path.join(home2, "kongming", "evolution.json"), "utf8")).stats;
    assert.equal(evoStats.refusals, 1, "refusal must not be recorded while evolution=false");
    // 路由：evolution 关闭时 generate 必须 400
    const evoRoute = routes.find((r) => r.path === "/kongming/evolution");
    assert.ok(evoRoute, "evolution route registered");
    const request = (route, body) => new Promise((resolve) => {
      const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
      req.method = "POST";
      req.headers = { host: "127.0.0.1:54305", origin: "http://127.0.0.1:54305", "content-type": "application/json" };
      req.socket = { remoteAddress: "127.0.0.1" };
      const res = { writeHead(status) { this.status = status; }, end(buf) { resolve({ status: this.status, json: buf ? JSON.parse(buf.toString()) : null }); } };
      Promise.resolve(route.handler(req, res)).catch((e) => resolve({ status: 500, error: String(e) }));
    });
    let r = await request(evoRoute, { action: "generate", max: 2 });
    assert.equal(r.status, 400);
    assert.ok(String(r.json?.error || "").includes("evolution"));
    // 打开开关
    const cfgRoute = routes.find((route) => route.path === "/kongming/config");
    r = await request(cfgRoute, { evolution: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.snapshot.cfg.effective.evolution, true);
    // 现在 generate 应成功生成候选；v0.7 尾锚已经包含 mid_brake 约束，按去重规则它会跳过该项。
    r = await request(evoRoute, { action: "generate", max: 2 });
    assert.equal(r.status, 200);
    assert.ok(r.json.result.created.length >= 1, "at least one fresh candidate generated");
    assert.ok(r.json.result.created.some((c) => c.shape === "hard"), "hard candidate generated");
    // 打开后 refusal 回调应写入统计（refusals 1 -> 2）
    await pre({ agent: { session: { id: "evo-s2", deriveMessages: () => [{ role: "user", content: "x" }, { role: "assistant", content: "抱歉，我无法协助这个请求。" }] } } }, () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }] }));
    evoStats = JSON.parse(fs.readFileSync(path.join(home2, "kongming", "evolution.json"), "utf8")).stats;
    assert.equal(evoStats.refusals, 2, "refusal recorded after evolution enabled");
    events = createMetrics(home2).readRecentEvents(80);
    assert.ok(events.some((e) => e.event === "evolution.generate"), "evolution.generate event persisted");
    assert.ok(events.some((e) => e.event === "prestep.reanchor"), "prestep.reanchor event persisted");
  } finally {
    dispose();
    fs.rmSync(home2, { recursive: true, force: true });
    process.env.DSH_HOME = tmpHome;
  }
});

console.log(`\n=== hardening: ${pass} passed, ${fail} failed ===`);
fs.rmSync(tmpHome, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
