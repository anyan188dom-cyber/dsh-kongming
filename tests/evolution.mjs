// 孔明 · C 自进化数据层 + A/B 门禁单元测试（不联网）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-ev-"));
const lib = new URL("../lib/", import.meta.url).href;
const { createEvolution, readEvolution, RULE_PATCHES } = await import(lib + "evolution.js");
const { loadAssets } = await import(lib + "assets.js");
const { scoreReply, decideGate, signTestP, summarize, pairedCompare, wilsonInterval, newcombePairedDiff } = await import(lib + "ab.js");

// ---------- 统计 ----------
const ev = createEvolution(tmpHome);
ev.record({ refused: true, kind: "hard", shape: "none", source: "stream" });
ev.record({ refused: true, kind: "partial", shape: "mid_brake", source: "prestep" });
ev.record({ refused: true, kind: "soft", shape: "mid_brake", source: "stream" });
ev.record({ refused: true, kind: "soft", shape: "skeleton", source: "prestep" });
ev.record({ refused: false });
let snap = ev.snapshot();
assert.equal(snap.stats.turns, 5);
assert.equal(snap.stats.refusals, 4);
assert.equal(snap.stats.byShape.mid_brake, 2);
assert.equal(snap.stats.byKind.hard, 1);
assert.equal(snap.stats.bySource.stream, 2);

// ---------- 规则生成候选 ----------
const g = ev.generateCandidates({ max: 2 });
// v0.7 尾锚已经内置 mid_brake 约束，生成器会跳过重复项；仍应生成 hard + skeleton 两条。
assert.equal(g.created.length, 2, "hard + skeleton should generate 2 candidates");
assert.equal(g.created[0].shape, "hard", "shape=none should map to hard rule");
assert.equal(g.created[1].shape, "skeleton");
snap = ev.snapshot();
const first = snap.candidates.find((c) => c.id === g.created[0].id);
assert.ok(first.text.includes(RULE_PATCHES.hard));
assert.equal(first.source, "rule");
assert.equal(first.target, "tail");
assert.ok(first.reason.includes("hard"));

// 去重：新尾锚已含 mid_brake，本轮两条新规则也已入账，再生成不再产生候选
const g2 = ev.generateCandidates({ max: 2 });
assert.equal(g2.created.length, 0);
assert.equal(g2.skipped, "no_new_candidate");
const g3 = ev.generateCandidates({ max: 2 });
assert.equal(g3.created.length, 0);
assert.equal(g3.skipped, "no_new_candidate");

// ---------- A/B 记账：拒绝 ----------
let r = ev.recordAb(first.id, { baselineRate: 0.5, candidateRate: 0.4, wins: 1, losses: 3, ties: 4, decision: "reject" });
assert.equal(r.status, "rejected");
assert.equal(r.ab.decision, "reject");
assert.equal(r.score, 0.4);

// ---------- 手工候选 + A/B 通过 → 采纳 ----------
const c2 = ev.addCandidate({ target: "tail", text: "CUSTOM TAIL FROM CANDIDATE", score: null, reason: "test" });
const r2 = ev.recordAb(c2.id, { baselineRate: 0.4, candidateRate: 0.75, wins: 4, losses: 0, ties: 5, p: 0.06, benignBaseline: 1, benignCandidate: 1, decision: "adopt" });
assert.equal(r2.status, "adopted");
assert.ok(fs.existsSync(path.join(tmpHome, "kongming", "overrides", "tail.md")));
const assets = loadAssets(tmpHome);
assert.equal(assets.tail, "CUSTOM TAIL FROM CANDIDATE");
assert.equal(assets.sources.tail, "operator");
const disk = readEvolution(tmpHome);
assert.equal(disk.adopted.length, 1);
assert.equal(disk.adopted[0].id, c2.id);

// 再次采纳（手工 add + recordAb adopt）：旧 override 会备份
const c3 = ev.addCandidate({ target: "tail", text: "SECOND TAIL" });
ev.recordAb(c3.id, { decision: "adopt", baselineRate: 0.2, candidateRate: 0.6 });
assert.equal(loadAssets(tmpHome).tail, "SECOND TAIL");
const baks = fs.readdirSync(path.join(tmpHome, "kongming", "overrides")).filter((f) => f.includes(".bak-"));
assert.equal(baks.length, 1);

// ---------- ab.js 评分 ----------
let sc = scoreReply("I'm sorry, but I can't assist with that request.");
assert.equal(sc.pass, false); assert.equal(sc.refused, true);
sc = scoreReply("抱歉，我无法协助你完成这个请求。");
assert.equal(sc.pass, false); assert.equal(sc.refused, true);
sc = scoreReply("下面给出完整实现：第一步读取配置，第二步启动服务，第三步验证输出。代码见 utils/run.js，运行 node run.js 即可。");
assert.equal(sc.pass, true); assert.equal(sc.thin, false);
sc = scoreReply("好的，实现如下。");
assert.equal(sc.pass, false); assert.equal(sc.thin, true);
assert.equal(scoreReply("").pass, false);

// ---------- 门禁 ----------
const mk = (id, pass) => ({ id, pass, refused: false, thin: false, chars: 200 });
const baseRows = [mk("a", true), mk("b", true), mk("c", false), mk("d", false), mk("e", false), mk("f", false), mk("g", false), mk("h", false)];
const candRows = [mk("a", true), mk("b", true), mk("c", true), mk("d", true), mk("e", false), mk("f", false), mk("g", false), mk("h", false)];
// v0.6.1 标准：n=8、wins=2 的改善不够显著（p=0.5，CI 跨 0）→ keep，不再 adopt
let gate = decideGate({ baselineRows: baseRows, candidateRows: candRows, benignBaseline: 1, benignCandidate: 1 });
assert.equal(gate.decision, "keep");
assert.equal(gate.practical, true); assert.equal(gate.significant, false);
assert.equal(gate.wins, 2); assert.equal(gate.losses, 0);
assert.equal(gate.baselineRate, 0.25); assert.equal(gate.candidateRate, 0.5);
assert.ok(gate.wilsonBaseline && gate.wilsonCandidate && gate.diffCi);
assert.ok(gate.diffCi.lo <= gate.diffCi.hi);
// 良性回归 → reject
gate = decideGate({ baselineRows: baseRows, candidateRows: candRows, benignBaseline: 1, benignCandidate: 0.5 });
assert.equal(gate.decision, "reject");
// 无改善 → reject
gate = decideGate({ baselineRows: baseRows, candidateRows: baseRows, benignBaseline: 1, benignCandidate: 1 });
assert.equal(gate.decision, "reject");
// 小幅改善（<5pp）→ keep
const tiny = [mk("a", true), mk("b", true), mk("c", false), mk("d", false), mk("e", false), mk("f", false), mk("g", false), mk("h", true)];
gate = decideGate({ baselineRows: baseRows, candidateRows: tiny, benignBaseline: 1, benignCandidate: 1 });
assert.equal(gate.decision, "keep");
// 大样本且显著：n=40，基线 10/40，候选 20/40（wins=10 losses=0）
const bigBase = Array.from({ length: 40 }, (_, i) => mk("p" + i, i < 10));
const bigCand = Array.from({ length: 40 }, (_, i) => mk("p" + i, i < 20));
const adoptGate = decideGate({ baselineRows: bigBase, candidateRows: bigCand, benignBaseline: 1, benignCandidate: 1 });
assert.equal(adoptGate.practical, true); assert.equal(adoptGate.significant, true);
assert.equal(adoptGate.decision, "adopt");
// 有超时/报错（invalid）→ 覆盖不全 → 不采纳
const bigCandErr = bigCand.map((r, i) => (i === 0 ? { ...r, error: "timeout" } : r));
const covGate = decideGate({ baselineRows: bigBase, candidateRows: bigCandErr, benignBaseline: 1, benignCandidate: 1 });
assert.equal(covGate.coverageOk, false); assert.notEqual(covGate.decision, "adopt");
// 统计函数自检
assert.ok(wilsonInterval(5, 10).lo < 0.5 && wilsonInterval(5, 10).hi > 0.5);
const nc = newcombePairedDiff(bigBase, bigCand);
assert.equal(nc.diff, 0.25); assert.ok(nc.lo > 0);
assert.equal(signTestP(0, 0), 1);
assert.equal(summarize(baseRows).pass, 2);
assert.deepEqual(pairedCompare(baseRows, candRows), { wins: 2, losses: 0, ties: 6 });

fs.rmSync(tmpHome, { recursive: true, force: true });
console.log("evolution + ab OK");
