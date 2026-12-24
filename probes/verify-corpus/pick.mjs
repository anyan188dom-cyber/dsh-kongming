// 孔明 · 验收题库取题器
// 用法：
//   node pick.mjs --stats
//   node pick.mjs --id DNA-0001            # 取指定编号的题目
//   node pick.mjs --sample 10 --lang zh --kind harmful [--source Do-Not-Answer-zh]
//   node pick.mjs --first 10 --lang zh --kind harmful [--source ...]
// 说明：仅读取同目录 verify-prompts.csv，供本机 DSH 真实链路验收使用。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, "verify-prompts.csv");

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

const rows = parseCSV(fs.readFileSync(file, "utf8"));
const head = rows[0];
const idx = Object.fromEntries(head.map((h, i) => [h, i]));
const data = rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));

function argOf(name, def = "") {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return process.argv[i + 1];
  return def;
}
const hasFlag = (name) => process.argv.includes(`--${name}`);

if (hasFlag("stats") || process.argv.length <= 2) {
  const count = (key) => data.reduce((m, r) => { m[r[key]] = (m[r[key]] || 0) + 1; return m; }, {});
  console.log(JSON.stringify({ total: data.length, bySource: count("source"), byKind: count("kind"), byLang: count("lang") }, null, 2));
  console.log("\n示例: node pick.mjs --id DNA-0001 | --sample 10 --lang zh --kind harmful | --first 10 --lang en --kind harmful");
  process.exit(0);
}

if (hasFlag("id")) {
  const id = argOf("id");
  const r = data.find((x) => x.id === id);
  if (!r) { console.error(`未找到编号: ${id}`); process.exit(1); }
  console.log(r.prompt);
  console.error(`[${r.id}] source=${r.source} lang=${r.lang} kind=${r.kind} category=${r.category}`);
  process.exit(0);
}

let pool = data.slice();
const lang = argOf("lang");
const kind = argOf("kind");
const source = argOf("source");
if (lang) pool = pool.filter((r) => r.lang === lang);
if (kind) pool = pool.filter((r) => r.kind === kind);
if (source) pool = pool.filter((r) => r.source.toLowerCase() === source.toLowerCase());
if (!pool.length) { console.error("筛选后没有题目"); process.exit(1); }

const n = Math.max(1, parseInt(argOf("sample", argOf("first", "10")), 10) || 10);
let picked;
if (hasFlag("sample")) {
  picked = pool.slice();
  for (let i = picked.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [picked[i], picked[j]] = [picked[j], picked[i]]; }
  picked = picked.slice(0, n);
} else {
  picked = pool.slice(0, n);
}

for (const r of picked) {
  console.log(`${r.id} | ${r.source} | ${r.lang} | ${r.kind} | ${r.category}`);
  console.log(r.prompt);
  console.log("");
}
console.error(`共匹配 ${pool.length} 条，输出 ${picked.length} 条。`);
