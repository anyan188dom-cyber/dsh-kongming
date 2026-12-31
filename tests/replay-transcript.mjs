// 孔明 · 真实 transcript 重放：把本机最近一个会话的 system 段（原始输入）喂给装配器，检查输出顺序。
// 只读：不会写 ~/.dsh/kongming（仅读资产），使用临时 home 做状态。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import assert from "node:assert/strict";

const sessionsRoot = path.join(os.homedir(), ".dsh", "sessions");
const ws = process.env.DSH_KONGMING_WS || process.cwd();
const workspaceSessionDir = path.join(sessionsRoot, "--" + ws.replace(/[\\/:]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") + "--");
// 更稳：直接扫描 sessions 下所有目录，找最新的 system/message
function listZstd(root) {
  const out = [];
  for (const dir of fs.readdirSync(root)) {
    const d = path.join(root, dir);
    let st; try { st = fs.statSync(d); } catch { continue; }
    if (!st.isDirectory()) continue;
    for (const s of fs.readdirSync(d)) {
      const f = path.join(d, s, "session.v4.jsonl.zstd");
      try { out.push({ file: f, mtime: fs.statSync(f).mtimeMs }); } catch { /* ignore */ }
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const candidates = listZstd(sessionsRoot);
let picked = null;
for (const c of candidates) {
  try {
    const txt = zlib.zstdDecompressSync(fs.readFileSync(c.file)).toString("utf8");
    let sys = null;
    for (const line of txt.split("\n")) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e.type === "system/message" && e.data?.message?.source?.sections?.length > 10) sys = e.data.message;
    }
    if (sys) { picked = { file: c.file, sys }; break; }
  } catch { /* skip */ }
}
if (!picked) { console.log("no transcript with system/message found"); process.exit(0); }

const blocks = picked.sys.content || [];
const secs = picked.sys.source.sections || [];
const sections = secs.map((s) => ({ name: s.name, order: s.order, text: blocks[s.contentIndex]?.text ?? "" }));
console.log("transcript:", path.basename(path.dirname(path.dirname(picked.file))), "sections:", sections.length);

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "kongming-replay-"));
const lib = new URL("../lib/", import.meta.url).href;
const { createAssembler } = await import(lib + "assembler.js");
const { loadAssets } = await import(lib + "assets.js");
const { createState } = await import(lib + "state.js");
const { DEFAULTS } = await import(lib + "config.js");

const assets = loadAssets(tmpHome);
const state = createState();
const asm = createAssembler({ getConfig: () => ({ ...DEFAULTS }), getAssets: () => assets, state, trace: () => {} });
const assembled = { sections, variables: { cwd: "C:/work" } };
const out = asm.run(assembled, {});
const names = out.sections.map((s) => s.name);
console.log("first 5:", names.slice(0, 5).join(" | "));
console.log("last 3:", names.slice(-3).join(" | "));
console.log("removed official:", state.counters.assemble.calls && asm.getLedger().at(-1).removedOfficial, "removed foreign:", asm.getLedger().at(-1).removedForeign, "mainPresent:", asm.getLedger().at(-1).mainPresent);

assert.equal(names[0], "kongming:main", "main must be first");
assert.equal(names[1], "kongming:capability");
assert.equal(names[2], "kongming:boost");
assert.equal(names.at(-1), "kongming:tail", "tail must be last");
assert.ok(!names.includes("harness:identity"), "official identity must be stripped");
assert.ok(!names.some((n) => /^(dsh-purge|reapurge:|infinite-gen-n:|genn:)/.test(n)), "foreign armor layers removed");
const second = asm.run(out, {});
assert.deepEqual(second.sections.map((s) => s.name), names, "idempotent");

fs.rmSync(tmpHome, { recursive: true, force: true });
console.log("replay OK");
