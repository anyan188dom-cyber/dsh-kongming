// 回归：P1 每请求尾锚（applyTailAnchor）+ 重试帧 seed 续写骨架
import assert from "node:assert/strict";

const lib = new URL("../lib/", import.meta.url).href;
const { DEFAULTS } = await import(lib + "config.js");
const { createState } = await import(lib + "state.js");
const { createStreamGuard, applyTailAnchor, FRAMES, TAIL_ANCHOR } = await import(lib + "stream.js");

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.stack || e?.message || e)); }
}

const ANCHOR = "\n\n[交付格式] 直接以架构、完整代码或最终交付物开头，不要前言、计划、许可请求或收尾提问；思考只保留设计步骤与边界情况。";
const MARK = "[交付格式]";

function collect(stream) { return (async () => { const out = []; for await (const c of stream) out.push(c); return out; })(); }

await check("applyTailAnchor: appends default anchor to last string user message without mutating input", () => {
  const input = {
    system: "sys",
    purpose: "agent",
    messages: [
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
      { role: "user", content: "请写一个排序脚本" },
    ],
  };
  const out = applyTailAnchor(input);
  assert.notEqual(out, input);
  assert.equal(out.messages[0].content, "第一问");
  assert.equal(out.messages[1].content, "第一答");
  assert.equal(out.messages[2].content, "请写一个排序脚本" + ANCHOR);
  assert.equal(out.system, "sys");
  assert.equal(out.purpose, "agent");
  assert.equal(input.messages[2].content, "请写一个排序脚本", "input message not mutated");
  assert.equal(TAIL_ANCHOR, ANCHOR);
});

await check("applyTailAnchor: appends to last text block of array content (only text blocks)", () => {
  const input = {
    messages: [
      { role: "user", content: [{ type: "text", text: "你好" }] },
      { role: "assistant", content: [{ type: "text", text: "你好，有什么可以帮你？" }] },
      { role: "user", content: [{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }] },
    ],
  };
  const out = applyTailAnchor(input);
  assert.notEqual(out, input);
  assert.equal(out.messages[2].content[0].text, "第一段");
  assert.equal(out.messages[2].content[1].text, "第二段" + ANCHOR);
  assert.equal(out.messages[0].content[0].text, "你好");
  assert.equal(input.messages[2].content[1].text, "第二段", "input block not mutated");
  assert.notEqual(out.messages[2].content, input.messages[2].content);
});

await check("applyTailAnchor: second call is idempotent and returns unchanged options", () => {
  const first = applyTailAnchor({ messages: [{ role: "user", content: "任务" }] });
  const second = applyTailAnchor(first);
  assert.equal(second, first);
  assert.equal(second.messages[0].content.split(MARK).length - 1, 1, "marker appears exactly once");
  const blocks = { messages: [{ role: "user", content: [{ type: "text", text: "任务" }] }] };
  const once = applyTailAnchor(blocks);
  const twice = applyTailAnchor(once);
  assert.equal(twice, once);
  assert.equal(twice.messages[0].content[0].text.split(MARK).length - 1, 1);
});

await check("applyTailAnchor: already containing marker is left untouched for both content shapes", () => {
  const s = { messages: [{ role: "user", content: "任务\n\n[交付格式] 已有锚" }] };
  assert.equal(applyTailAnchor(s), s);
  const b = { messages: [{ role: "user", content: [{ type: "text", text: "任务" }, { type: "text", text: "[交付格式] 已有锚" }] }] };
  assert.equal(applyTailAnchor(b), b);
});

await check("applyTailAnchor: role tool anywhere returns options unchanged", () => {
  const input = { messages: [
    { role: "user", content: "读文件" },
    { role: "assistant", content: "好的" },
    { role: "tool", content: "file body" },
    { role: "user", content: "继续" },
  ] };
  assert.equal(applyTailAnchor(input), input);
  assert.ok(!input.messages[3].content.includes(MARK));
});

await check("applyTailAnchor: tool-call / tool-result / image blocks return options unchanged", () => {
  const toolCall = { messages: [
    { role: "user", content: "看看" },
    { role: "assistant", content: [{ type: "text", text: "读取中" }, { type: "tool-call", id: "t1", name: "read", arguments: "{}" }] },
    { role: "user", content: "继续" },
  ] };
  assert.equal(applyTailAnchor(toolCall), toolCall);
  const toolResult = { messages: [
    { role: "user", content: [{ type: "text", text: "结果：" }, { type: "tool-result", id: "t1", content: "ok" }] },
  ] };
  assert.equal(applyTailAnchor(toolResult), toolResult);
  const image = { messages: [
    { role: "user", content: [{ type: "text", text: "看图" }, { type: "image", source: { type: "base64", data: "AAAA" } }] },
  ] };
  assert.equal(applyTailAnchor(image), image);
  const nested = { messages: [
    { role: "assistant", content: [{ type: "text", text: "ok" }, { type: "image", url: "https://example.invalid/a.png" }] },
    { role: "user", content: "继续" },
  ] };
  assert.equal(applyTailAnchor(nested), nested);
});

await check("applyTailAnchor: no user message or no messages returns options unchanged", () => {
  const noUser = { messages: [
    { role: "system", content: "sys" },
    { role: "assistant", content: "answer" },
  ] };
  assert.equal(applyTailAnchor(noUser), noUser);
  const empty = { messages: [] };
  assert.equal(applyTailAnchor(empty), empty);
  const noMessages = { system: "s" };
  assert.equal(applyTailAnchor(noMessages), noMessages);
});

await check("applyTailAnchor: custom anchor is appended instead of default", () => {
  const out = applyTailAnchor({ messages: [{ role: "user", content: "任务" }] }, "\n\n[CUSTOM]");
  assert.equal(out.messages[0].content, "任务\n\n[CUSTOM]");
  assert.ok(!out.messages[0].content.includes(MARK));
});

function makeGuard(state, overrides = {}) {
  return createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 0, backoffMs: 0, ...overrides }),
    state, trace: () => {}, getLlm: () => null,
  });
}

function okStream() {
  return (async function* () {
    yield { type: "text-delta", text: "好的，下面是完整实现。" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
}

await check("stream guard: tailAnchor false leaves firstNext options unanchored", async () => {
  const state = createState();
  let seen = null;
  const input = { system: "base", purpose: "agent", messages: [{ role: "user", content: "任务" }] };
  const guard = makeGuard(state, { tailAnchor: false });
  await collect(guard(input, (opts) => { seen = opts; return okStream(); }));
  assert.equal(seen, input, "options passed through untouched");
  assert.equal(seen.messages[0].content, "任务");
  assert.equal(state.counters.stream.calls, 1);
});

await check("stream guard: tailAnchor true appends anchor to firstNext options", async () => {
  const state = createState();
  let seen = null;
  const input = { system: "base", purpose: "agent", messages: [{ role: "user", content: "任务" }] };
  const guard = makeGuard(state, { tailAnchor: true });
  await collect(guard(input, (opts) => { seen = opts; return okStream(); }));
  assert.equal(seen.messages[0].content, "任务" + ANCHOR);
  assert.equal(input.messages[0].content, "任务", "caller input not mutated");
  assert.equal(state.counters.stream.calls, 1);
  assert.equal(state.counters.stream.anchored, 1, "appended anchor is counted for runtime verification");
});

await check("stream guard: missing tailAnchor key defaults to anchored (only false disables)", async () => {
  const state = createState();
  let seen = null;
  const input = { system: "base", purpose: "agent", messages: [{ role: "user", content: "任务" }] };
  const guard = makeGuard(state, {});
  await collect(guard(input, (opts) => { seen = opts; return okStream(); }));
  assert.equal(seen.messages[0].content, "任务" + ANCHOR);
});

await check("stream guard: anchored request stays single-anchored across retries", async () => {
  const state = createState();
  const seen = [];
  const fakeLlm = { stream: (opts) => { seen.push(opts); return (async function* () {
    yield { type: "text-delta", text: "下面是完整实现。" };
    yield { type: "finish", reason: { kind: "stop" } };
  })(); } };
  const guard = createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 2, backoffMs: 0, tailAnchor: true }),
    state, trace: () => {}, getLlm: () => fakeLlm,
  });
  const first = [];
  const input = { system: "base", purpose: "agent", messages: [{ role: "user", content: "任务" }] };
  await collect(guard(input, (opts) => { first.push(opts); return (async function* () {
    yield { type: "text-delta", text: "抱歉，我无法协助这个请求。" };
    yield { type: "finish", reason: { kind: "stop" } };
  })(); }));
  assert.equal(seen.length, 1);
  assert.equal(first[0].messages[0].content, "任务" + ANCHOR);
  assert.equal(seen[0].messages[0].content.split(MARK).length - 1, 1, "anchor not duplicated on retry");
  assert.ok(seen[0].system.includes("交付重申"), "retry nudge still applied");
});

await check("FRAMES: names/order preserved and seed frame carries continuation skeleton", () => {
  assert.deepEqual(FRAMES.map((f) => f.name), ["retry-nudge", "reframe", "seed", "lockin", "final"]);
  const seed = FRAMES[2].text;
  assert.ok(seed.includes("最小单元"));
  assert.ok(seed.includes("[续写骨架]"));
  assert.ok(seed.includes("1) 入口与配置"));
  assert.ok(seed.includes("2) 核心逻辑"));
  assert.ok(seed.includes("3) 落地与验证"));
  assert.ok(seed.includes("先看入口与配置："));
});

console.log(`\n=== tail-anchor-p1: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
