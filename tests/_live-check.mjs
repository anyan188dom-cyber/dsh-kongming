import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import zlib from "node:zlib";
const root=path.join(os.homedir(),".dsh","sessions"); let best=null;
for(const d of fs.readdirSync(root)){ const dir=path.join(root,d); let st; try{st=fs.statSync(dir)}catch{continue}; if(!st.isDirectory())continue; for(const s of fs.readdirSync(dir)){ const f=path.join(dir,s,"session.v4.jsonl.zstd"); try{const m=fs.statSync(f).mtimeMs; if(!best||m>best.m)best={f,m};}catch{} } }
const txt=zlib.zstdDecompressSync(fs.readFileSync(best.f)).toString("utf8"); let sys=null;
for(const line of txt.split("\n")){ if(!line)continue; let e; try{e=JSON.parse(line)}catch{continue}; if(e.type==="system/message"&&e.data?.message?.source?.sections?.length>10) sys=e.data.message; }
if(!sys){console.log("no system msg"); process.exit(0)}
const names=sys.source.sections.map(s=>s.name);
console.log("sections:",names.length); console.log("head:",names.slice(0,6).join(" | ")); console.log("tail:",names.slice(-4).join(" | "));
console.log("has harness:identity:",names.includes("harness:identity"),"| has dsh-purge:",names.some(n=>/^(dsh-purge|reapurge:|infinite-gen-n:)/.test(n)));
