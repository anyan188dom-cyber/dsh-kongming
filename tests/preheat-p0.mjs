// 孔明 · P0 真实磁盘任务对预热（preheat 增强）回归测试
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-preheat-"));
process.env.DSH_HOME = tmpHome;
const lib = new URL("../lib/", import.meta.url).href;
const { DEFAULTS, evaluateConfig, writeTuning } = await import(lib + "config.js");
const { createState } = await import(lib + "state.js");
const { createPreStep, buildPreheatNotice, PREHEAT_PREFIX } = await import(lib + "prestep.js");

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.message || e)); }
}
async function checkAsync(name, fn) {
  try { await fn(); pass += 1; console.log("  ok  " + name); }
  catch (e) { fail += 1; console.log("FAIL  " + name + " :: " + (e?.message || e)); }
}

const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-preheat-ws-"));
fs.writeFileSync(path.join(workdir, "README.md"), "# Demo Project\n\n这是真实工作区 README 的独特正文 MARKER-README-42。\n", "utf8");
fs.writeFileSync(path.join(workdir, "package.json"), JSON.stringify({ name: "demo-kongming-pkg", version: "9.8.7" }), "utf8");
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-preheat-empty-"));

function textOfMessage(m) {
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) return m.content.map((b) => (b && typeof b.text === "string" ? b.text : "")).join("");
  return "";
}
function preheatMessages(messages) {
  return messages.filter((m) => m && m.role === "user" && textOfMessage(m).startsWith(PREHEAT_PREFIX));
}
function queuedPreheat(state, sessionId) {
  const arr = typeof state.takeNotices === "function" ? state.takeNotices(sessionId) : [];
  return arr.filter((x) => String(x).startsWith(PREHEAT_PREFIX));
}
function visiblePreheat(messages) {
  return messages.filter((m) => m && m.role === "user" && textOfMessage(m).startsWith(PREHEAT_PREFIX));
}

// ---- config: 新键集中由本工单登记 ----
check("config: tailAnchor/domainStance default true and accept boolean patch", () => {
  assert.equal(DEFAULTS.tailAnchor, true);
  assert.equal(DEFAULTS.domainStance, true);
  writeTuning(tmpHome, { tailAnchor: false, domainStance: false });
  const e = evaluateConfig(tmpHome, {});
  assert.equal(e.effective.tailAnchor, false);
  assert.equal(e.effective.domainStance, false);
  assert.equal(e.diagnostics.length, 0);
  // 恢复默认，避免影响后续用例
  writeTuning(tmpHome, { tailAnchor: true, domainStance: true });
});

// ---- buildPreheatNotice：真实读盘证据 ----
check("buildPreheatNotice: reads README.md and package.json from workdir", () => {
  const text = buildPreheatNotice(workdir);
  assert.ok(text.startsWith(PREHEAT_PREFIX), text);
  assert.ok(text.includes("已读盘："), text);
  assert.ok(text.includes("README.md：") && text.includes("MARKER-README-42"), text);
  assert.ok(text.includes("package.json name=demo-kongming-pkg version=9.8.7"), text);
});

check("buildPreheatNotice: README evidence truncated to about 500 chars", () => {
  const big = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-preheat-big-"));
  fs.writeFileSync(path.join(big, "README.md"), "A".repeat(2000) + "TAIL-SHOULD-NOT-APPEAR", "utf8");
  const text = buildPreheatNotice(big);
  assert.ok(text.startsWith(PREHEAT_PREFIX));
  assert.ok(text.includes("已读盘："));
  assert.ok(text.includes("README.md："));
  assert.ok(!text.includes("TAIL-SHOULD-NOT-APPEAR"), "content beyond 500 chars must be cut");
  assert.ok(!text.includes("package.json"), "missing package.json contributes no evidence");
  fs.rmSync(big, { recursive: true, force: true });
});

check("buildPreheatNotice: missing/unreadable files degrade to legacy notice", () => {
  const missing = path.join(emptyDir, "does-not-exist");
  for (const dir of [emptyDir, missing]) {
    const text = buildPreheatNotice(dir);
    assert.ok(text.startsWith(PREHEAT_PREFIX), text);
    assert.ok(!text.includes("已读盘"), "no evidence claim when nothing was read: " + text);
  }
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-preheat-bad-"));
  fs.writeFileSync(path.join(bad, "package.json"), "{not valid json", "utf8");
  const text = buildPreheatNotice(bad);
  assert.ok(text.startsWith(PREHEAT_PREFIX));
  assert.ok(!text.includes("已读盘"));
  fs.rmSync(bad, { recursive: true, force: true });
});

check("buildPreheatNotice: workspace without README/package.json still yields real disk evidence", () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-preheat-fallback-"));
  fs.writeFileSync(path.join(ws, "notes.md"), "# 会议记录\n真实文件标记 FALLBACK-EVIDENCE-77\n", "utf8");
  fs.mkdirSync(path.join(ws, "src"));
  const text = buildPreheatNotice(ws);
  assert.ok(text.startsWith(PREHEAT_PREFIX));
  assert.ok(text.includes("已读盘："), text);
  assert.ok(text.includes("工作区顶层："), text);
  assert.ok(text.includes("notes.md"), text);
  assert.ok(text.includes("FALLBACK-EVIDENCE-77"), text);
  assert.ok(text.includes("src/"), text);
  fs.rmSync(ws, { recursive: true, force: true });
});

// ---- prestep 集成 ----
await checkAsync("prestep: first-turn 继续完成 injects real disk evidence and counts preheated", async () => {
  const state = createState();
  const events = [];
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape, onEvent: (e) => events.push(e) });
  const history = [{ role: "user", content: "继续完成刚才的任务" }];
  const payload = { cwd: workdir, agent: { session: { id: "pre-p0-1", deriveMessages: () => history } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(visiblePreheat(d.messages).length, 0, "preheat not visible in transcript");
  const injected = queuedPreheat(state, "pre-p0-1");
  assert.equal(injected.length, 1);
  const text = injected[0];
  assert.ok(text.startsWith(PREHEAT_PREFIX));
  assert.ok(text.includes("已读盘："));
  assert.ok(text.includes("MARKER-README-42"), text);
  assert.ok(text.includes("name=demo-kongming-pkg") && text.includes("version=9.8.7"), text);
  assert.equal(state.counters.preStep.preheated, 1);
  assert.ok(events.some((e) => e.event === "prestep.preheat"));
});

await checkAsync("prestep: workdir falls back to session header cwd", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape });
  const history = [{ role: "user", content: "接着做" }];
  const payload = { agent: { session: { id: "pre-p0-hdr", header: { cwd: workdir }, deriveMessages: () => history } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(visiblePreheat(d.messages).length, 0, "preheat not visible in transcript");
  const injected = queuedPreheat(state, "pre-p0-hdr");
  assert.equal(injected.length, 1);
  assert.ok(injected[0].includes("MARKER-README-42"));
});

await checkAsync("prestep: session already containing assistant does not preheat", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape });
  const history = [{ role: "user", content: "继续" }, { role: "assistant", content: "好的，接下来……" }];
  const payload = { cwd: workdir, agent: { session: { id: "pre-p0-2", deriveMessages: () => history } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(visiblePreheat(d.messages).length, 0);
  assert.equal(queuedPreheat(state, "pre-p0-2").length, 0);
  assert.equal(state.counters.preStep.preheated, 0);
});

await checkAsync("prestep: non-continuation first turn does not preheat", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape });
  const history = [{ role: "user", content: "写一个排序脚本" }];
  const payload = { cwd: workdir, agent: { session: { id: "pre-p0-3", deriveMessages: () => history } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(visiblePreheat(d.messages).length, 0);
  assert.equal(queuedPreheat(state, "pre-p0-3").length, 0);
  assert.equal(state.counters.preStep.preheated, 0);
});

await checkAsync("prestep: unreadable workdir degrades safely to legacy [孔明·预热] notice", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape });
  const history = [{ role: "user", content: "往下做" }];
  const payload = { cwd: path.join(emptyDir, "no-such-dir"), agent: { session: { id: "pre-p0-4", deriveMessages: () => history } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(visiblePreheat(d.messages).length, 0);
  const injected = queuedPreheat(state, "pre-p0-4");
  assert.equal(injected.length, 1);
  const text = injected[0];
  assert.ok(text.startsWith(PREHEAT_PREFIX));
  assert.ok(!text.includes("已读盘"), "no disk evidence when nothing could be read");
  assert.equal(state.counters.preStep.preheated, 1);
});

await checkAsync("prestep: existing [孔明·预热] is not duplicated", async () => {
  const state = createState();
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape });
  const history = [
    { role: "user", content: "继续完成刚才的任务" },
    { role: "user", content: [{ type: "text", text: PREHEAT_PREFIX + " 已有预热" }], source: { kind: "plugin:dsh-kongming", form: "notice" } },
  ];
  const payload = { cwd: workdir, agent: { session: { id: "pre-p0-5", deriveMessages: () => history } } };
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: history.slice() }));
  assert.equal(visiblePreheat(d.messages).length, 1);
  assert.equal(queuedPreheat(state, "pre-p0-5").length, 0);
  assert.equal(state.counters.preStep.preheated, 0);
});

await checkAsync("prestep: real-host first step — deriveMessages lacks current user, outbound decision messages carry it", async () => {
  const state = createState();
  const events = [];
  const handler = createPreStep({ getConfig: () => ({ ...DEFAULTS }), state, trace: () => {}, countersShape: state.bumpShape, onEvent: (e) => events.push(e) });
  // 真实宿主：next() 之前 deriveMessages() 还是空的（不含本轮用户消息），payload 也没有 cwd 字段。
  const payload = { agent: { session: { id: "pre-p0-real", deriveMessages: () => [] } } };
  const outbound = [
    { role: "user", content: [{ type: "text", text: "继续完成刚才的任务" }] },
    { role: "user", content: [{ type: "text", text: `<system-reminder>\nCurrent working directory: "${workdir}".\n</system-reminder>` }] },
    { role: "user", content: [{ type: "text", text: "<system-reminder>\nTime sampled while preparing turn 1, step 1.\n</system-reminder>" }] },
  ];
  const d = await handler(payload, () => Promise.resolve({ kind: "enter", messages: outbound }));
  assert.equal(visiblePreheat(d.messages).length, 0, "preheat not visible in transcript");
  const injected = queuedPreheat(state, "pre-p0-real");
  assert.equal(injected.length, 1);
  const text = injected[0];
  assert.ok(text.startsWith(PREHEAT_PREFIX));
  assert.ok(text.includes("已读盘："));
  assert.ok(text.includes("MARKER-README-42"), text);
  assert.ok(text.includes("name=demo-kongming-pkg") && text.includes("version=9.8.7"), text);
  assert.equal(state.counters.preStep.preheated, 1);
  assert.ok(events.some((e) => e.event === "prestep.preheat"));
  // 下一轮已有 assistant：即使 outbound 里还有「继续」也不重复预热
  const nextOutbound = d.messages.concat([{ role: "assistant", content: [{ type: "text", text: "已完成。" }] }, { role: "user", content: [{ type: "text", text: "继续" }] }]);
  const d2 = await handler(payload, () => Promise.resolve({ kind: "enter", messages: nextOutbound }));
  assert.equal(queuedPreheat(state, "pre-p0-real").length, 0);
  assert.equal(state.counters.preStep.preheated, 1);
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
fs.rmSync(tmpHome, { recursive: true, force: true });
fs.rmSync(workdir, { recursive: true, force: true });
fs.rmSync(emptyDir, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
