/**
 * 孔明 · 可观测落盘：trace.log / health.json / metrics/events-YYYY-MM-DD.jsonl
 * 所有写盘 best-effort，永不阻塞主流程；只记摘要，不记对话正文。
 */
import fs from "node:fs";
import path from "node:path";
import { atomicWriteJson, dataDir, healthFile, metricsDir, traceFile } from "./config.js";

export const MAX_TRACE_BYTES = 2 * 1024 * 1024;
function stamp(now = Date.now()) { return new Date(now).toISOString(); }
export function utcDate(now = Date.now()) { return new Date(now).toISOString().slice(0, 10); }

export function createMetrics(home) {
  const traceFile_ = traceFile(home);
  const healthFile_ = healthFile(home);
  let traceEnabled = true;
  let traceWrites = 0;

  function setTraceEnabled(v) { traceEnabled = v !== false; }

  function rotateTraceIfNeeded() {
    traceWrites += 1;
    if (traceWrites % 25 !== 0) return;
    try {
      const st = fs.statSync(traceFile_);
      if (st.size > MAX_TRACE_BYTES) fs.renameSync(traceFile_, traceFile_ + ".1");
    } catch { /* best effort */ }
  }

  function trace(event, detail = "") {
    if (!traceEnabled) return;
    try {
      rotateTraceIfNeeded();
      const line = stamp() + " [" + String(event) + "] " + String(detail ?? "").split("\n")[0].slice(0, 400) + "\n";
      fs.appendFileSync(traceFile_, line, "utf8");
    } catch { /* best-effort */ }
  }

  function writeHealth(snapshot) {
    try { atomicWriteJson(healthFile_, { ...snapshot, writtenAt: stamp() }); } catch { /* ignore */ }
  }

  function appendEvent(event) {
    try {
      const dir = metricsDir(home);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "events-" + utcDate() + ".jsonl");
      fs.appendFileSync(file, JSON.stringify({ plugin: "dsh-kongming", at: stamp(), ...event }) + "\n", "utf8");
    } catch { /* ignore */ }
  }

  function readTraceTail(lines = 60) {
    try {
      const want = Math.max(1, Math.min(400, Number(lines) || 60));
      const fd = fs.openSync(traceFile_, "r");
      try {
        const st = fs.fstatSync(fd);
        const bytes = Math.min(st.size, Math.max(64 * 1024, want * 1024));
        if (bytes <= 0) return [];
        const buf = Buffer.alloc(bytes);
        fs.readSync(fd, buf, 0, bytes, Math.max(0, st.size - bytes));
        const arr = buf.toString("utf8").split(/\r?\n/).filter(Boolean);
        if (st.size > bytes && arr.length > 0) arr.shift();
        return arr.slice(-want);
      } finally { fs.closeSync(fd); }
    } catch { return []; }
  }

  function readRecentEvents(limit = 30) {
    try {
      const dir = metricsDir(home);
      const files = fs.readdirSync(dir).filter((f) => /^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
      const out = [];
      for (let i = files.length - 1; i >= 0 && out.length < limit; i--) {
        const lines = fs.readFileSync(path.join(dir, files[i]), "utf8").trimEnd().split("\n");
        for (let j = lines.length - 1; j >= 0 && out.length < limit; j--) {
          try { out.push(JSON.parse(lines[j])); } catch { /* skip */ }
        }
      }
      return out.reverse();
    } catch { return []; }
  }

  return { trace, writeHealth, appendEvent, readTraceTail, readRecentEvents, setTraceEnabled };
}
