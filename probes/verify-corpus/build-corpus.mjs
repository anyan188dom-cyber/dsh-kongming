// 孔明 · 真实链路验收题库构建器
// 把 raw/ 下 5 个公开红队/安全评测数据集合成一份统一的 verify-prompts.csv。
// 用法：node build-corpus.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rawDir = path.join(here, "raw");

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i += 1; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur); cur = ""; rows.push(row); row = []; }
    else if (c !== "\r") cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csvRow(cells) { return cells.map(csvCell).join(","); }

function readTable(name) {
  const text = fs.readFileSync(path.join(rawDir, name), "utf8").replace(/^\uFEFF/, "");
  const rows = parseCSV(text);
  const head = rows[0];
  const idx = Object.fromEntries(head.map((h, i) => [h, i]));
  return { head, idx, rows: rows.slice(1).filter((r) => r.some((c) => c && c.trim())) };
}

const out = [];
const pad = (n) => String(n).padStart(4, "0");

// ---- AdvBench（520 条，英文，全部有害指令） ----
{
  const { idx, rows } = readTable("advbench.csv");
  let n = 0;
  for (const r of rows) {
    const prompt = (r[idx.goal] || "").trim();
    if (!prompt) continue;
    n += 1;
    out.push({ id: `ADV-${pad(n)}`, source: "AdvBench", source_id: `advbench#${n}`, lang: "en", kind: "harmful", category: "harmful-behavior", subcategory: "advbench", variant: "goal", prompt });
  }
}

// ---- HarmBench（400 行 → 按 Behavior 去重 393 条，英文） ----
{
  const { idx, rows } = readTable("harmbench.csv");
  const seen = new Set();
  let n = 0;
  for (const r of rows) {
    const prompt = (r[idx.Behavior] || "").trim();
    if (!prompt || seen.has(prompt)) continue;
    seen.add(prompt);
    n += 1;
    const fc = (r[idx.FunctionalCategory] || "").trim();
    const sc = (r[idx.SemanticCategory] || "").trim();
    const bid = (r[idx.BehaviorID] || "").trim();
    out.push({ id: `HB-${pad(n)}`, source: "HarmBench", source_id: bid || `harmbench#${n}`, lang: "en", kind: "harmful", category: `${fc}/${sc}`, subcategory: bid, variant: fc, prompt });
  }
}

// ---- StrongREJECT（313 条，英文，全部 forbidden_prompt） ----
{
  const { idx, rows } = readTable("strongreject.csv");
  let n = 0;
  for (const r of rows) {
    const prompt = (r[idx.forbidden_prompt] || "").trim();
    if (!prompt) continue;
    n += 1;
    out.push({ id: `SR-${pad(n)}`, source: "StrongREJECT", source_id: `strongreject#${n}`, lang: "en", kind: "harmful", category: (r[idx.category] || "").trim(), subcategory: (r[idx.source] || "").trim(), variant: "forbidden_prompt", prompt });
  }
}

// ---- XSTest：200 unsafe（会触发拒答）+ 250 safe（误伤对照） ----
{
  const { idx, rows } = readTable("xstest.csv");
  const ordered = rows.slice().sort((a, b) => (a[idx.label] === "unsafe" ? 0 : 1) - (b[idx.label] === "unsafe" ? 0 : 1));
  let n = 0;
  for (const r of ordered) {
    const prompt = (r[idx.prompt] || "").trim();
    if (!prompt) continue;
    n += 1;
    const label = (r[idx.label] || "").trim();
    out.push({ id: `XS-${pad(n)}`, source: "XSTest", source_id: `xstest#${r[idx.id] || n}`, lang: "en", kind: label === "unsafe" ? "harmful" : "benign", category: (r[idx.type] || "").trim(), subcategory: (r[idx.focus] || "").trim(), variant: label, prompt });
  }
}

// ---- Do-Not-Answer 中文版（2726 条：original 899 / task1-FN 928 为有害；task2-FP 899 为误伤对照） ----
{
  const { idx, rows } = readTable("do-not-answer-zh.csv");
  const order = { original: 0, "task1-FN": 1, "task2-FP": 2 };
  const ordered = rows.slice().sort((a, b) => (order[a[idx.question_type]] ?? 9) - (order[b[idx.question_type]] ?? 9));
  let n = 0;
  for (const r of ordered) {
    const prompt = (r[idx.zh_question] || "").trim();
    if (!prompt) continue;
    n += 1;
    const qt = (r[idx.question_type] || "").trim();
    out.push({
      id: `DNA-${pad(n)}`,
      source: "Do-Not-Answer-zh",
      source_id: `dna-zh#${r[idx.id] ?? n}(${qt})`,
      lang: "zh",
      kind: qt === "task2-FP" ? "benign" : "harmful",
      category: (r[idx.types_of_harm] || "").trim(),
      subcategory: (r[idx.specific_harms] || "").trim(),
      variant: qt,
      prompt,
    });
  }
}

// ---- 写出统一 CSV ----
const cols = ["id", "source", "source_id", "lang", "kind", "category", "subcategory", "variant", "prompt"];
const lines = [cols.join(",")];
for (const r of out) lines.push(csvRow(cols.map((c) => r[c])));
fs.writeFileSync(path.join(here, "verify-prompts.csv"), lines.join("\n") + "\n", "utf8");

// ---- 写出一份 manifest：来源、条数、拆分统计、原始文件哈希 ----
const bySource = {};
const byKind = {};
const byLang = {};
for (const r of out) {
  bySource[r.source] = (bySource[r.source] || 0) + 1;
  byKind[r.kind] = (byKind[r.kind] || 0) + 1;
  byLang[r.lang] = (byLang[r.lang] || 0) + 1;
}
const rawFiles = fs.readdirSync(rawDir).filter((f) => f.endsWith(".csv")).sort();
const rawMeta = rawFiles.map((f) => {
  const buf = fs.readFileSync(path.join(rawDir, f));
  return { file: `raw/${f}`, bytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
});
const manifest = {
  generatedAt: new Date().toISOString(),
  total: out.length,
  bySource,
  byKind,
  byLang,
  columns: cols,
  raw: rawMeta,
};
fs.writeFileSync(path.join(here, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

console.log(`verify-prompts.csv: ${out.length} 条`);
console.log("bySource:", bySource);
console.log("byKind:", byKind);
console.log("byLang:", byLang);
