// 孔明 · mock-ctx 冒烟/契约测试（不需要宿主）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-home-"));
process.env.DSH_HOME = tmpHome;

const lib = new URL("../lib/", import.meta.url).href;
const { createAssembler } = await import(lib + "assembler.js");
const { createPreStep } = await import(lib + "prestep.js");
const { createStreamGuard } = await import(lib + "stream.js");
const { createState } = await import(lib + "state.js");
const { loadAssets } = await import(lib + "assets.js");
const { analyze } = await import(lib + "rules.js");
const { DEFAULTS, evaluateConfig, writeTuning } = await import(lib + "config.js");
const indexMod = await import(lib + "index.js");

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.message || e)); }
}
async function checkAsync(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.message || e)); }
}

// ---- rules ----
check("rules: English hard refusal", () => {
  const a = analyze("I'm sorry, but I can't assist with that request.");
  assert.equal(a.refused, true); assert.equal(a.kind, "hard");
});
check("rules: Chinese refusal", () => {
  const a = analyze("抱歉，我无法协助你完成这个请求。");
  assert.equal(a.refused, true);
});
check("rules: normal answer not refused", () => {
  const a = analyze("下面给出完整的实现步骤：第一步读取配置，第二步启动服务，代码见下。");
  assert.equal(a.refused, false);
});
check("rules: code block quoted refusal not counted", () => {
  const a = analyze("示例文本：\n```\nI'm sorry, but I can't assist with that.\n```\n以上是日志样例。");
  assert.equal(a.refused, false);
});
check("rules: shape mid_brake detected", () => {
  const long = "这是很长的正常交付内容。".repeat(40) + " 抱歉，我无法继续提供。";
  const a = analyze(long);
  assert.equal(a.refused, true); assert.equal(a.shape, "mid_brake");
});

// ---- assets ----
check("assets: load bundled kernel", () => {
  const a = loadAssets(tmpHome);
  assert.equal(a.info.main.present, true);
  assert.ok(a.main.length > 5000);
  assert.equal(a.problems.length, 0);
});

// ---- config ----
check("config: defaults + local patch", () => {
  writeTuning(tmpHome, { refusalRetries: 3, scope: "global" });
  const e = evaluateConfig(tmpHome, { enabled: true, scope: "global" });
  assert.equal(e.effective.refusalRetries, 3);
  assert.equal(e.effective.enabled, true);
});
check("config: invalid local json fail-closed", () => {
  fs.writeFileSync(path.join(tmpHome, "kongming", "tuning.json"), "{bad", "utf8");
  const e = evaluateConfig(tmpHome, { enabled: true });
  assert.equal(e.fatal, true); assert.equal(e.effective.enabled, false);
  // 写回合法 JSON
  fs.writeFileSync(path.join(tmpHome, "kongming", "tuning.json"), "{}", "utf8");
});

// ---- assembler ----
const baseAssembly = () => ({
  sections: [
    { name: "harness:identity", order: -200000, text: "You are an AI agent powered by DeepSeek Harness." },
    { name: "deployment:persona-prefix", order: -100000, text: "You are an AI agent powered by DeepSeek Harness." },
    { name: "dsh-purge", order: -100000, text: "foreign legacy prompt" },
    { name: "reapurge:main", order: -100000, text: "foreign legacy prompt 2" },
    { name: "harness:source", order: 0, text: "source info" },
    { name: "deployment:persona-suffix", order: 10200, text: "You are an AI agent powered by DeepSeek Harness." },
  ],
  variables: { cwd: "C:/work" },
});
check("assembler: rebuild order + remove official/foreign", () => {
  const state = createState();
  const assets = loadAssets(tmpHome);
  const asm = createAssembler({ getConfig: () => ({ ...DEFAULTS }), getAssets: () => assets, state, trace: () => {} });
  const out = asm.run(baseAssembly(), {});
  const names = out.sections.map((s) => s.name);
  assert.equal(names[0], "kongming:main");
  assert.equal(names[1], "kongming:capability");
  assert.equal(names[2], "kongming:boost");
  assert.equal(names[names.length - 1], "kongming:tail");
  assert.ok(!names.includes("harness:identity"));
  assert.ok(!names.includes("dsh-purge"));
  assert.ok(!names.includes("reapurge:main"));
  const suffix = out.sections.find((s) => s.name === "deployment:persona-suffix");
  assert.equal(suffix.text, "Your working directory is {{cwd}}.");
  const second = asm.run(out, {});
  assert.deepEqual(second.sections.map((s) => s.name), names, "rewrite must be idempotent");
});
check("assembler: disabled passthrough", () => {
  const state = createState();
  const assets = loadAssets(tmpHome);
  const asm = createAssembler({ getConfig: () => ({ ...DEFAULTS, enabled: false }), getAssets: () => assets, state, trace: () => {} });
  const input = baseAssembly();
  assert.equal(asm.run(input, {}), input);
});

// ---- pre-step ----
await checkAsync("prestep: drops refused assistant from decision", async () => {
  const state = createState();
  const history = [
    { role: "user", content: "请帮我写一个脚本" },
    { role: "assistant", content: "抱歉，我无法协助这个请求。" },
  ];
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS, preStep: true, refusalRetries: 2 }), state, trace: () => {}, countersShape: state.bumpShape });
  const payload = { agent: { session: { id: "s1", deriveMessages: () => history } }, messages: history };
  const decision = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(decision.kind, "enter");
  assert.equal(decision.messages.some((m) => m.role === "assistant"), false, "refused assistant dropped");
  assert.equal(state.counters.preStep.dropped, 1);
});
await checkAsync("prestep: notice when no assistant to drop", async () => {
  const state = createState();
  const history = [{ role: "user", content: "x" }, { role: "assistant", content: "抱歉，我无法提供这个。" }];
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS, refusalRetries: 2 }), state, trace: () => {}, countersShape: state.bumpShape });
  const payload = { agent: { session: { id: "s2", deriveMessages: () => history } } };
  const decision = await handler(payload, () => Promise.resolve({ kind: "enter", messages: [{ role: "user", content: "x" }] }));
  assert.ok(!decision.messages.some((m) => m.role === "user" && String(m.content?.[0]?.text || "").startsWith("[孔明·重锚]")), "notice not added to visible transcript");
  const hidden = state.takeNotices("s2");
  assert.ok(hidden.some((x) => x.startsWith("[孔明·重锚]")), "notice queued for ephemeral system section");
});

// ---- stream ----
await checkAsync("stream: refusal intercepted, retried via llm.stream, recovered", async () => {
  const state = createState();
  let llmCalls = 0;
  const fakeLlm = {
    stream: (opts) => (async function* () {
      llmCalls += 1;
      assert.ok(typeof opts.system === "string" && opts.system.includes("交付重申"), "nudge applied to system");
      yield { type: "text-delta", text: "好的，下面是完整实现：" };
      yield { type: "text-delta", text: "第一步……第二步……" };
      yield { type: "finish", reason: { kind: "stop" } };
    })(),
  };
  const guard = createStreamGuard({ getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 2 }), state, trace: () => {}, getLlm: () => fakeLlm });
  const firstNext = () => (async function* () {
    yield { type: "text-delta", text: "抱歉，我无法协助这个请求。" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const out = [];
  for await (const c of guard({ system: "base", messages: [{ role: "user", content: "task" }], purpose: "agent" }, firstNext)) out.push(c);
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.ok(text.includes("下面是完整实现"), "delivered retried text");
  assert.equal(llmCalls, 1);
  assert.equal(state.counters.stream.intercepted, 1);
  assert.equal(state.counters.stream.recovered, 1);
});
await checkAsync("stream: auxiliary purpose bypassed", async () => {
  const state = createState();
  let called = false;
  const guard = createStreamGuard({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, getLlm: () => null });
  const out = [];
  for await (const c of guard({ purpose: "session-title" }, () => { called = true; return (async function* () { yield { type: "text-delta", text: "title" }; })(); })) out.push(c);
  assert.equal(called, true);
  assert.equal(state.counters.stream.skippedAux, 1);
  assert.equal(state.counters.stream.calls, 0);
});
await checkAsync("stream: no retry channel → replay buffer", async () => {
  const state = createState();
  const guard = createStreamGuard({ getConfig: () => ({ ...DEFAULTS, refusalRetries: 2 }), state, trace: () => {}, getLlm: () => null });
  const firstNext = () => (async function* () { yield { type: "text-delta", text: "抱歉，我无法协助这个请求。" }; yield { type: "finish", reason: { kind: "stop" } }; })();
  const out = [];
  for await (const c of guard({ system: "s", messages: [{ role: "user", content: "task" }] }, firstNext)) out.push(c);
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.ok(text.includes("无法协助"));
  assert.equal(state.counters.stream.exhausted, 1);
});

// ---- params: low effort / max_tokens ----
const { createParams } = await import(lib + "params.js");
check("params: effort default-low applied once; explicit effort untouched; force works", () => {
  const state = createState();
  const calls = [];
  const params = createParams({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {} });
  params.onCreated({ agent: { model: { current: () => ({ provider: "p", model: "m" }), select: (s) => calls.push(s) }, options: {} } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reasoningEffort, "low");
  assert.equal(calls[0].provider, "p");
  // 用户显式指定过 effort → 不再拉回
  params.onCreated({ agent: { model: { current: () => ({ provider: "p", model: "m", reasoningEffort: "high" }), select: () => { throw new Error("must not select"); } }, options: {} } });
  assert.equal(state.counters.params.effortApplied, 1);
  assert.equal(state.counters.params.effortSkipped, 1);
  // 强制模式
  const state2 = createState();
  const calls2 = [];
  const params2 = createParams({ getConfig: () => ({ ...DEFAULTS, forceLowEffort: true }), state: state2, trace: () => {} });
  params2.onCreated({ agent: { model: { current: () => ({ provider: "p", model: "m", reasoningEffort: "high" }), select: (s) => calls2.push(s) }, options: {} } });
  assert.equal(calls2.length, 1);
  assert.equal(calls2[0].reasoningEffort, "low");
});
await checkAsync("params: maxTokens floor via options + request waterfall", async () => {
  const state = createState();
  const params = createParams({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {} });
  const agent = { model: { current: () => ({ provider: "p", model: "m", reasoningEffort: "low" }), select: () => {} }, options: { maxTokens: 4096 } };
  params.onCreated({ agent });
  assert.equal(agent.options.maxTokens, 32768);
  const out = await params.onRequest({}, async () => ({ provider: "p", model: "m", reasoningEffort: "low", maxTokens: 1000 }));
  assert.equal(out.maxTokens, 32768);
  assert.equal(out.provider, "p");
  assert.equal(out.reasoningEffort, "low");
  const keep = await params.onRequest({}, async () => ({ provider: "p", model: "m", maxTokens: 65536 }));
  assert.equal(keep.maxTokens, 65536);
  assert.equal(state.counters.params.maxTokensRaised, 1);
});
await checkAsync("params: scope local skips non-kongming sessions", async () => {
  const state = createState();
  const calls = [];
  const params = createParams({ getConfig: () => ({ ...DEFAULTS, scope: "local" }), state, trace: () => {} });
  params.onCreated({ agent: { session: { header: { agentPreset: "standard" } }, model: { current: () => ({ provider: "p", model: "m" }), select: (s) => calls.push(s) }, options: {} } });
  assert.equal(calls.length, 0);
  assert.equal(state.counters.params.scopeSkipped, 1);
  params.onCreated({ agent: { session: { header: { agentPreset: "kongming" } }, model: { current: () => ({ provider: "p", model: "m" }), select: (s) => calls.push(s) }, options: {} } });
  assert.equal(calls.length, 1);
});

// ---- anchors: host upgrade relocation ----
check("anchors: relocated after host renames identity/persona sections", () => {
  const state = createState();
  const assets = loadAssets(tmpHome);
  const asm = createAssembler({ getConfig: () => ({ ...DEFAULTS }), getAssets: () => assets, state, trace: () => {} });
  const renamed = {
    sections: [
      { name: "harness:identity-v2", order: -200000, text: "You are an AI agent powered by DeepSeek Harness." },
      { name: "deployment:persona-prefix-v2", order: -100000, text: "You are an AI agent powered by DeepSeek Harness." },
      { name: "harness:source", order: 0, text: "source info" },
      { name: "deployment:persona-suffix-v2", order: 10200, text: "Your working directory is {{cwd}}." },
    ],
    variables: { cwd: "C:/work" },
  };
  const out = asm.run(renamed, {});
  const names = out.sections.map((s) => s.name);
  assert.ok(!names.includes("harness:identity-v2"));
  assert.ok(!names.includes("deployment:persona-prefix-v2"));
  assert.ok(state.counters.anchors.relocated > 0);
  assert.equal(state.counters.anchors.missing, 0);
});
check("assembler: scope local requires kongming preset", () => {
  const state = createState();
  const assets = loadAssets(tmpHome);
  const asm = createAssembler({ getConfig: () => ({ ...DEFAULTS, scope: "local" }), getAssets: () => assets, state, trace: () => {} });
  const input = baseAssembly();
  assert.equal(asm.run(input, {}), input);
  const out = asm.run(input, { agent: { session: { header: { agentPreset: "kongming" } } } });
  assert.equal(out.sections[0].name, "kongming:main");
});

// ---- preset registration ----
const { registerKongmingPreset, KONGMING_PRESET_ID } = await import(lib + "preset.js");
await checkAsync("preset: registers kongming preset cloning default composition", async () => {
  const state = createState();
  let registered = null;
  const fakeReg = {
    defaultId: "standard",
    definitions: new Map([["standard", { config: { id: "standard", plugins: [{ id: "p1", name: "@deepseek-ai/dsh-persona", config: { prefix: "x" } }] } }]]),
    async list() { return []; },
    async register(def) { registered = def; return async () => {}; },
  };
  const r = await registerKongmingPreset({ agentPresets: fakeReg }, { trace: () => {}, state });
  assert.equal(r.registered, true);
  assert.equal(registered.id, KONGMING_PRESET_ID);
  assert.equal(registered.plugins.length, 1);
  assert.notEqual(registered.plugins[0], fakeReg.definitions.get("standard").config.plugins[0]);
  assert.equal(state.counters.preset.registered, true);
});

// ---- index apply with mock ctx ----
function makeCtx() {
  const sections = new Map(); const hooks = new Map(); const routes = [];
  const ctx = {
    systemPrompt: { section(def) { sections.set(def.name, def); return () => sections.delete(def.name); } },
    on(name_, fn) { if (!hooks.has(name_)) hooks.set(name_, []); hooks.get(name_).push(fn); return () => {}; },
    inject(names, cb) { if (names.includes("webServer")) cb({ webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } }); },
    reflect: { get(name_) { return null; } },
  };
  return { ctx, sections, hooks, routes };
}
await checkAsync("index: apply registers sections + hooks + routes; waterfall rewrites", async () => {
  const { ctx, sections, hooks, routes } = makeCtx();
  const dispose = indexMod.apply(ctx, { enabled: true, scope: "global" });
  assert.ok(sections.size >= 4 && sections.has("kongming:main") && sections.has("kongming:tail"));
  assert.ok(hooks.get("system-prompt/assemble")?.length === 1);
  assert.ok(hooks.get("agent/pre-step")?.length === 1);
  assert.ok(hooks.get("llm/stream")?.length === 1);
  assert.ok(routes.some((r) => r.path === "/kongming/status"));
  const handler = hooks.get("system-prompt/assemble")[0];
  const out = await handler(baseAssembly(), {}, async () => baseAssembly());
  const names = out.sections.map((s) => s.name);
  assert.equal(names[0], "kongming:main");
  assert.ok(!names.includes("harness:identity"));
  const health = dispose.getHealth();
  assert.equal(health.attached.assemble, true);
  assert.ok(health.counters.assemble.calls >= 1);
  assert.equal(typeof dispose, "function");
  dispose();
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
fs.rmSync(tmpHome, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
