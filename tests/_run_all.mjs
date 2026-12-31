import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const node = process.execPath;
let failed = 0;
for (const t of ["evolution.mjs", "smoke.mjs", "client-smoke.mjs", "glass-hud.mjs", "replay-transcript.mjs", "hardening.mjs", "session-fixes.mjs", "stream-toolpass.mjs", "audit-fixes.mjs", "strength.mjs", "autonomy.mjs", "preheat-p0.mjs", "tail-anchor-p1.mjs", "stance-p2.mjs", "v07-upgrade.mjs", "recovery-v092.mjs"]) {
  const r = spawnSync(node, [path.join(here, t)], { cwd: path.resolve(here, ".."), encoding: "utf8" });
  console.log("=== " + t + " exit=" + r.status + " ===");
  console.log((r.stdout || "").trim());
  if (r.stderr) console.log((r.stderr || "").trim().slice(-2000));
  if (r.status !== 0) failed += 1;
}
process.exit(failed ? 1 : 0);
