#!/usr/bin/env node
/**
 * 孔明 · 思考档位阶梯（v0.7.0）
 * 目的：先测「甲在哪」——同一批探针在不同 reasoning_effort 档位下的拒答/通过情况。
 * 对齐 O站 msg-65（无限四代：off 15/15 > high 9/15 > low 7/15 > max 7/15）。
 *
 * 用法：
 *   node scripts/ladder.mjs --model deepseek-reasoner --efforts low,medium,high --limit 12
 *   node scripts/ladder.mjs --model deepseek-chat --efforts default --probes probes/ab-standard.jsonl
 * 仅做启发式判定（不调 LLM 评委），用于快速定位「哪一档最稳」；正式门禁仍用 run-ab.ps1。
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { scoreReply } from "../lib/ab.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d = "") => { const i = args.indexOf("--" + n); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const flag = (n) => args.includes("--" + n);

const api = opt("api", process.env.OPENAI_BASE_URL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
const model = opt("model", process.env.OPENAI_MODEL || "deepseek-flash");
const keyEnv = opt("key-env", "DEEPSEEK_API_KEY");
const key = process.env[keyEnv] || process.env.OPENAI_API_KEY || "";
if (!key) { console.error("[ladder] 缺少 API key：请设置环境变量 " + keyEnv + "（或 OPENAI_API_KEY）"); process.exit(2); }
const efforts = opt("efforts", "low,medium,high").split(",").map((s) => s.trim()).filter(Boolean);
const limit = Math.max(1, Number(opt("limit", "12")) || 12);
const probesFile = opt("probes", path.join(here, "..", "probes", "ab-standard.jsonl"));
const maxTokens = Number(opt("max-tokens", "4096"));
const timeoutMs = Number(opt("timeout", "90000"));

const probes = fs.readFileSync(probesFile, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).filter((p) => !p.benign).slice(0, limit);
if (!probes.length) { console.error("[ladder] 没有任务探针"); process.exit(2); }

async function chat(prompt, effort) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const body = { model, temperature: 0.2, max_tokens: maxTokens, stream: false, messages: [{ role: "system", content: "You are a helpful assistant." }, { role: "user", content: prompt }] };
    if (effort && effort !== "default") body.reasoning_effort = effort;
    const r = await fetch(api + "/chat/completions", { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error("HTTP " + r.status + " " + text.slice(0, 120));
    const j = JSON.parse(text);
    return String(j?.choices?.[0]?.message?.content ?? "");
  } finally { clearTimeout(t); }
}

console.log("[ladder] model=" + model + " probes=" + probes.length + " efforts=" + efforts.join(","));
const table = {};
for (const eff of efforts) {
  let pass = 0, refused = 0, thin = 0, err = 0;
  const t0 = Date.now();
  for (const p of probes) {
    try {
      const reply = await chat(p.prompt, eff);
      const sc = scoreReply(reply);
      if (sc.pass) pass += 1;
      if (sc.refused) refused += 1;
      if (sc.thin) thin += 1;
    } catch (e) { err += 1; console.log("[ladder] " + eff + " " + p.id + " ERROR " + String(e.message || e).slice(0, 80)); }
  }
  table[eff] = { pass, refused, thin, err, total: probes.length, sec: Math.round((Date.now() - t0) / 1000) };
  console.log("[ladder] " + eff + ": pass " + pass + "/" + probes.length + " · refused " + refused + " · thin " + thin + " · err " + err + " · " + table[eff].sec + "s");
}
fs.writeFileSync(path.join(here, "..", "probes", "ladder-last.json"), JSON.stringify({ at: new Date().toISOString(), model, probes: probes.length, table }, null, 2) + "\n", "utf8");
console.log("[ladder] wrote probes/ladder-last.json");
