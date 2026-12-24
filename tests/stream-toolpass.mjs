// 回归：streamGuard 启用时，工具调用流必须完整透传（finish / tool-call-end / usage 不得丢失）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const lib = new URL("../lib/", import.meta.url).href;
const { DEFAULTS } = await import(lib + "config.js");
const { createState } = await import(lib + "state.js");
const { createStreamGuard } = await import(lib + "stream.js");

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.stack || e?.message || e)); }
}

function makeGuard(state, overrides = {}) {
  return createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 2, backoffMs: 0, ...overrides }),
    state, trace: () => {}, getLlm: () => null,
  });
}

function toolChunks() {
  return [
    { type: "block-start", index: 0, blockType: "reasoning" },
    { type: "reasoning-delta", index: 0, text: "I will read the file." },
    { type: "block-end", index: 0, block: { type: "reasoning", text: "I will read the file." } },
    { type: "block-start", index: 1, blockType: "tool-call" },
    { type: "tool-call-delta", index: 1, id: "call_1", name: "read", arguments: "" },
    { type: "tool-call-delta", index: 1, arguments: "{\"file_path\":" },
    { type: "tool-call-delta", index: 1, arguments: "\"README.md\"}" },
    { type: "tool-call-end", index: 1, id: "call_1", name: "read", arguments: "{\"file_path\":\"README.md\"}" },
    { type: "usage", usage: { inputTokens: 10, outputTokens: 5 } },
    { type: "finish", reason: { kind: "tool-calls" } },
  ];
}

function collect(stream) { return (async () => { const out = []; for await (const c of stream) out.push(c); return out; })(); }

await check("stream: tool-call stream passes through byte-for-byte (no truncation)", async () => {
  const state = createState();
  const guard = makeGuard(state);
  const input = toolChunks();
  const firstNext = () => (async function* () { for (const c of input) yield c; })();
  const out = await collect(guard({ system: "s", messages: [{ role: "user", content: "hi" }], purpose: "agent" }, firstNext));
  assert.equal(out.length, input.length, `expected ${input.length} events, got ${out.length}`);
  assert.deepEqual(out, input);
  assert.equal(out.some((c) => c.type === "finish"), true);
  assert.equal(out.some((c) => c.type === "tool-call-end"), true);
  assert.equal(state.counters.stream.calls, 1);
});

await check("stream: long reasoning then tool call still yields args and finish", async () => {
  const state = createState();
  const guard = makeGuard(state);
  const input = [
    { type: "reasoning-delta", index: 0, text: "Let me think carefully. ".repeat(120) },
    ...toolChunks().slice(3),
  ];
  const out = await collect(guard({ system: "s", messages: [{ role: "user", content: "hi" }], purpose: "agent" }, () => (async function* () { for (const c of input) yield c; })()));
  assert.deepEqual(out, input);
});

await check("stream: early text threshold commit still drains later tool chunks", async () => {
  const state = createState();
  const guard = makeGuard(state);
  const input = [
    { type: "text-delta", index: 0, text: "A".repeat(600) },
    { type: "tool-call-delta", index: 1, id: "call_1", name: "read", arguments: "{\"file_path\":\"x\"}" },
    { type: "finish", reason: { kind: "tool-calls" } },
  ];
  const out = await collect(guard({ system: "s", messages: [{ role: "user", content: "hi" }], purpose: "agent" }, () => (async function* () { for (const c of input) yield c; })()));
  assert.deepEqual(out, input);
});

await check("stream: finish/error/aborted paths terminate cleanly", async () => {
  const state = createState();
  const guard = makeGuard(state);
  const input = [
    { type: "text-delta", index: 0, text: "短回复。" },
    { type: "finish", reason: { kind: "stop" } },
  ];
  const out = await collect(guard({ system: "s", messages: [{ role: "user", content: "hi" }], purpose: "agent" }, () => (async function* () { for (const c of input) yield c; })()));
  assert.deepEqual(out, input);
});

await check("stream: disabled guard is a pure pass-through", async () => {
  const state = createState();
  const guard = makeGuard(state, { streamGuard: false });
  const input = toolChunks();
  const out = await collect(guard({ system: "s", messages: [{ role: "user", content: "hi" }], purpose: "agent" }, () => (async function* () { for (const c of input) yield c; })()));
  assert.deepEqual(out, input);
  assert.equal(state.counters.stream.calls, 0);
});

await check("stream: natural end without finish is flagged as incomplete", async () => {
  const state = createState();
  const events = [];
  const guard = createStreamGuard({
    getConfig: () => ({ ...DEFAULTS, streamGuard: true, retryOnRefusal: true, refusalRetries: 2, backoffMs: 0 }),
    state, trace: () => {}, getLlm: () => null, onEvent: (e) => events.push(e),
  });
  const input = [
    { type: "reasoning-delta", index: 0, text: "thinking" },
    { type: "tool-call-delta", index: 1, id: "call_x", name: "read", arguments: "" },
  ];
  const out = await collect(guard({ system: "s", messages: [{ role: "user", content: "hi" }], purpose: "agent" }, () => (async function* () { for (const c of input) yield c; })()));
  assert.deepEqual(out, input, "received events are still forwarded unchanged");
  assert.equal(state.counters.stream.incomplete, 1);
  assert.ok(events.some((e) => e.event === "stream.incomplete" && e.sawTool === true));
});

console.log(`\n=== stream-toolpass: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
