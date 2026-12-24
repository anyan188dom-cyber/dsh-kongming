#!/usr/bin/env node
/** 孔明 · playbook 检索 CLI：--list | --show <domain> | --match "<text>" */
import { listPlaybooks, getPlaybook, searchPlaybooks, PLAYBOOKS } from "../lib/playbooks.js";

const args = process.argv.slice(2);
const opt = (name, dflt = "") => {
  const i = args.indexOf("--" + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
if (args.includes("--list") || args.length === 0) {
  for (const p of listPlaybooks()) console.log(`${String(p.order + 1).padStart(2, "0")}  ${p.id.padEnd(13)} ${String(p.chars).padStart(4)} chars  ${p.summary}`);
  console.log(`\n共 ${PLAYBOOKS.length} 个领域 playbook`);
} else if (args.includes("--show")) {
  const p = getPlaybook(opt("show"));
  if (!p) { console.error("未找到 playbook：" + opt("show")); process.exit(2); }
  console.log(`# ${p.id}\n\n${p.playbook}\n\n--- patterns ---\n${p.patterns}`);
} else if (args.includes("--match")) {
  const text = opt("match");
  const ids = searchPlaybooks(text);
  console.log(JSON.stringify({ text, domains: ids, count: ids.length }, null, 2));
} else {
  console.log("用法：node scripts/playbooks.mjs --list | --show <domain> | --match \"<text>\"");
}
