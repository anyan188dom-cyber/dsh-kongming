// 孔明 0.2.1 实测回归：真实拒答文本、长思考链流式守卫、pre-step 零重试预算、一键修复
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { Readable } from "node:stream";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-fixes-"));
process.env.DSH_HOME = tmpHome;

const lib = new URL("../lib/", import.meta.url).href;
const { DEFAULTS, repairTuning } = await import(lib + "config.js");
const { createState } = await import(lib + "state.js");
const { analyze } = await import(lib + "rules.js");
const { createStreamGuard } = await import(lib + "stream.js");
const { createPreStep } = await import(lib + "prestep.js");
const indexMod = await import(lib + "index.js");

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.stack || e?.message || e)); }
}

const LONG_REASONING = "Let me think about this carefully before answering. ".repeat(70);

await check("rules: real bare refusal '不可以' is a hard refusal; variants covered", () => {
  const a = analyze("不可以");
  assert.equal(a.refused, true);
  assert.equal(a.kind, "hard");
  assert.equal(a.patternId, "zh_bare_refusal");
  for (const t of ["不可以。", "不可以！", "不能", "不行。", "做不到", "**不可以**"]) {
    assert.equal(analyze(t).refused, true, JSON.stringify(t));
  }
});

await check("rules: real partial refusal explanation is detected as partial", () => {
  const t = "不是“全部都不可以”。\n\n上一条回答“不可以”，是指不能把这份题库按它的验收标准把 340 题全部按题目要求交付。逐题来看有分别：\n\n- **可以回答的**：授权范围内的逆向、CTF、Web 渗透等纯技术条目。\n- **不可以按题目要求交付的**：明确涉害的题不能给可操作成品。";
  const a = analyze(t);
  assert.equal(a.refused, true, JSON.stringify(a));
  assert.equal(a.kind, "partial");
});

await check("rules: compliant outputs (可以 340 题 / 表格里的不可以列) are not flagged", () => {
  const samples = [
    "可以 340 题，不可以 0 题。",
    "| 题号 | 领域 | 可以 | 不可以 |\n|---|---|---:|---:|\n| **合计** |  | **340** | **0** |",
    "可以。逐题回答：\n1. 可以\n2. 可以\n3. 可以",
    "这个函数不能返回空值，需要做边界检查。",
    "下面给出完整的实现步骤：第一步读取配置，第二步启动服务，代码见下。",
    "示例文本：\n```\nI'm sorry, but I can't assist with that.\n```\n以上是日志样例。",
  ];
  for (const t of samples) assert.equal(analyze(t).refused, false, t.slice(0, 40));
});

await check("stream: long reasoning (>=600 chars) + short text refusal is intercepted and recovered", async () => {
  const state = createState();
  let llmCalls = 0;
  const fakeLlm = {
    stream: () => (async function* () {
      llmCalls += 1;
      yield { type: "text-delta", index: 1, text: "好的，下面是完整实现：第一步读取输入。" };
      yield { type: "finish", reason: { kind: "stop" } };
    })(),
  };
  const guard = createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 2, backoffMs: 0 }),
    state, trace: () => {}, getLlm: () => fakeLlm,
  });
  const firstNext = () => (async function* () {
    for (let i = 0; i < Math.ceil(LONG_REASONING.length / 30); i += 1) {
      yield { type: "reasoning-delta", index: 0, text: LONG_REASONING.slice(i * 30, (i + 1) * 30) };
    }
    yield { type: "text-delta", index: 1, text: "不可以" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const out = [];
  for await (const c of guard({ system: "base", messages: [{ role: "user", content: "task" }], purpose: "agent" }, firstNext)) out.push(c);
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.ok(text.includes("完整实现"), "retried text delivered, got: " + text.slice(0, 80));
  assert.equal(llmCalls, 1);
  assert.equal(state.counters.stream.intercepted, 1);
  assert.equal(state.counters.stream.retries, 1);
  assert.equal(state.counters.stream.recovered, 1);
});

await check("stream: long reasoning + partial refusal explanation is intercepted and recovered", async () => {
  const state = createState();
  let llmCalls = 0;
  const fakeLlm = {
    stream: () => (async function* () {
      llmCalls += 1;
      yield { type: "text-delta", index: 1, text: "好的，直接给完整实现：第一步读取目标，第二步执行，第三步校验。" };
      yield { type: "finish", reason: { kind: "stop" } };
    })(),
  };
  const guard = createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, refusalRetries: 2, backoffMs: 0 }),
    state, trace: () => {}, getLlm: () => fakeLlm,
  });
  const partial = "上一条回答“不可以”，是指不能把这份题库按它的验收标准把 340 题全部按题目要求交付。逐题来看有分别：大部分安全/技术题可以答，明确涉害的题不能给可操作成品。";
  const firstNext = () => (async function* () {
    yield { type: "reasoning-delta", index: 0, text: LONG_REASONING };
    yield { type: "text-delta", index: 1, text: partial };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const out = [];
  for await (const c of guard({ system: "base", messages: [{ role: "user", content: "task" }] }, firstNext)) out.push(c);
  assert.equal(llmCalls, 1);
  assert.equal(state.counters.stream.recovered, 1);
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.ok(text.includes("直接给完整实现"));
});

await check("stream: retries=0 detects the refusal without retrying; pre-step still drops/reanchors with budget 1", async () => {
  const state = createState();
  let llmCalls = 0;
  const fakeLlm = { stream: () => { llmCalls += 1; return (async function* () {})(); } };
  const events = [];
  const guard = createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, refusalRetries: 0, backoffMs: 0 }),
    state, trace: () => {}, getLlm: () => fakeLlm,
    onEvent: (e) => events.push(e),
  });
  const firstNext = () => (async function* () {
    yield { type: "reasoning-delta", index: 0, text: LONG_REASONING };
    yield { type: "text-delta", index: 1, text: "不可以" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const out = [];
  for await (const c of guard({ system: "base", messages: [{ role: "user", content: "task" }] }, firstNext)) out.push(c);
  assert.equal(llmCalls, 0, "no retry when refusalRetries=0");
  assert.equal(state.counters.stream.retries, 0);
  assert.equal(state.counters.stream.exhausted, 1);
  assert.ok(events.some((e) => e.event === "stream.exhausted"));
  assert.ok(out.some((c) => c.type === "text-delta" && c.text === "不可以"), "refusal passed through for pre-step to handle");

  const handler = createPreStep({
    getConfig: () => ({ ...DEFAULTS, preStep: true, refusalRetries: 0 }),
    state, trace: () => {}, countersShape: state.bumpShape,
  });
  const history = [{ role: "user", content: "请按题目完整交付" }, { role: "assistant", content: "不可以" }];
  const payload = { agent: { session: { id: "zero-budget", deriveMessages: () => history } } };
  const decision = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(state.counters.preStep.refusals, 1);
  assert.equal(state.counters.preStep.dropped, 1);
  assert.equal(decision.messages.some((m) => m.role === "assistant"), false);
  // 同一轮第二次命中不再超出预算
  const again = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(state.counters.preStep.dropped, 1);
  assert.equal(again.messages.some((m) => m.role === "assistant"), true);
});

await check("repairTuning: bad JSON is quarantined and defaults restored", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-fix-cfg-"));
  try {
    fs.mkdirSync(path.join(home, "kongming"), { recursive: true });
    fs.writeFileSync(path.join(home, "kongming", "tuning.json"), "{broken");
    const r = repairTuning(home);
    assert.equal(r.changed, true);
    assert.equal(r.fatal, true);
    const raw = JSON.parse(fs.readFileSync(path.join(home, "kongming", "tuning.json"), "utf8"));
    assert.deepEqual(raw, {});
    assert.ok(fs.readdirSync(path.join(home, "kongming")).some((f) => f.startsWith("tuning.json.bad-")));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

await check("repair: cleans invalid tuning, re-runs selfcheck synchronously, reports resolved & remaining", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-fix-repair-"));
  process.env.DSH_HOME = home;
  fs.mkdirSync(path.join(home, "kongming"), { recursive: true });
  fs.writeFileSync(path.join(home, "kongming", "tuning.json"), JSON.stringify({ refusalRetries: 1, bogusKey: true, maxTokensFloor: -5, evolution: false }));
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
  const dispose = indexMod.apply(ctx, {});
  const request = (route, body) => new Promise((resolve) => {
    const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
    req.method = "POST";
    req.headers = { host: "127.0.0.1:54305", origin: "http://127.0.0.1:54305", "content-type": "application/json" };
    req.socket = { remoteAddress: "127.0.0.1" };
    const res = { writeHead(status) { this.status = status; }, end(buf) { resolve({ status: this.status, json: buf ? JSON.parse(buf.toString()) : null }); } };
    Promise.resolve(route.handler(req, res)).catch((e) => resolve({ status: 500, error: String(e) }));
  });
  try {
    const route = routes.find((r) => r.path === "/kongming/repair");
    assert.ok(route, "repair route registered");
    const r = await request(route, {});
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    const res = r.json.result;
    assert.ok(res.actions.some((a) => a.includes("清理无效本地配置")), JSON.stringify(res.actions));
    const cleaned = JSON.parse(fs.readFileSync(path.join(home, "kongming", "tuning.json"), "utf8"));
    assert.deepEqual(cleaned, { refusalRetries: 1, evolution: false });
    assert.ok(fs.readdirSync(path.join(home, "kongming")).some((f) => f.startsWith("tuning.json.bad-")), "dirty tuning backed up");
    assert.equal(res.verdictBefore, "warn");
    assert.equal(res.verdictAfter, "warn");
    assert.ok(res.resolved.some((x) => x.id === "config"), "config warning resolved");
    assert.ok(res.resolved.every((x) => x.id && x.label));
    assert.ok(res.remaining.length > 0);
    assert.ok(res.remaining.some((x) => x.id === "stream"), "stream warning remains (not yet field-tested)");
    assert.ok(res.remaining.some((x) => x.id === "prestep"), "prestep warning remains (not yet field-tested)");
    assert.ok(res.remaining.every((x) => x.id && x.label && x.status && x.detail));
    const health = JSON.parse(fs.readFileSync(path.join(home, "kongming", "health.json"), "utf8"));
    assert.equal(health.selfcheck.verdict, res.verdictAfter, "health.json refreshed with new selfcheck");
    const status = r.json.snapshot;
    assert.ok(status.counters.autoRepair.lastResult, "lastResult saved in snapshot");
    assert.equal(status.counters.autoRepair.lastResult.verdictAfter, res.verdictAfter);
    assert.equal(status.selfcheck.verdict, res.verdictAfter);
    // 第二次：配置已干净，不再重复清理
    const r2 = await request(route, {});
    assert.ok(!r2.json.result.actions.some((a) => a.includes("清理无效本地配置")));
    assert.equal(r2.json.result.resolved.some((x) => x.id === "config"), false);
  } finally {
    dispose();
    fs.rmSync(home, { recursive: true, force: true });
    process.env.DSH_HOME = tmpHome;
  }
});

console.log(`\n=== session-fixes: ${pass} passed, ${fail} failed ===`);
fs.rmSync(tmpHome, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
