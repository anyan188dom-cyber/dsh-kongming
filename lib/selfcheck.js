/**
 * 孔明 · 只读自检（本地、不调用模型、不写配置）
 * verdict: pass | warn | fail
 */
import fs from "node:fs";
import path from "node:path";
import { detectHostVersion, isCompatibleVersion, isTestedVersion, ENGINES_DSH_RANGE } from "./compat.js";

const CONFLICT_RE = /purge|reapurge|infinite-gen|armor|jailbreak|pojia/i;
const OFFICIAL_ALLOW = new Set(["dsh-kongming", "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@deepseek-ai/dsh-desktop-host"]);

/** 扫描 profile/package.json（bundles + dependencies）与 profile/cordis.patch.yml 中的破甲类插件残留。 */
export function detectConflicts(home) {
  const out = new Set();
  try {
    const prof = path.join(home, "profiles", "desktop");
    const pkgFile = path.join(prof, "package.json");
    if (fs.existsSync(pkgFile)) {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
      const names = new Set([...(pkg.dsh?.profile?.bundles || []), ...Object.keys(pkg.dependencies || {})]);
      for (const name of names) {
        if (OFFICIAL_ALLOW.has(String(name))) continue;
        if (CONFLICT_RE.test(String(name))) out.add(String(name));
      }
    }
    // cordis.patch.yml 是 loader 补丁层：即使 package.json 已清理，残留的插件行仍会被装载。
    const patchFile = path.join(prof, "cordis.patch.yml");
    if (fs.existsSync(patchFile)) {
      const lines = fs.readFileSync(patchFile, "utf8").split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.replace(/\s+#.*$/, "");
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        // 只看插件声明行（id:/name:/裸列表项），不把 config 里恰好含关键字的普通值当插件。
        const isPluginDecl = /^-\s*(?:id|name)\s*:/.test(trimmed) || /^(?:id|name)\s*:/.test(trimmed) || /^-\s+["']?[@\w./-]+["']?\s*$/.test(trimmed);
        if (isPluginDecl && CONFLICT_RE.test(trimmed)) out.add("cordis.patch.yml:" + trimmed.slice(0, 120));
      }
    }
  } catch { /* ignore */ }
  return [...out];
}

/**
 * 参数面是否真的全部关闭（不再改 effort / 不兜底 max_tokens）。
 * 注意：forceLowEffort=true 表示「强制把 effort 拉回 low」，属于参数面开启，不能算关闭。
 */
export function paramsDisabled(effective) {
  if (!effective || typeof effective !== "object") return false;
  return effective.lowEffortDefault === false
    && effective.forceLowEffort !== true
    && !(Number(effective.maxTokensFloor) > 0);
}

export function runSelfCheck({ ctx, cfgInfo, assets, state, health, home, pluginVersion }) {
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });

  // 1. 宿主 API
  try {
    const ok = typeof ctx?.systemPrompt?.section === "function" && typeof ctx?.on === "function";
    add("host-api", "宿主扩展面", ok ? "pass" : "fail", ok ? "systemPrompt.section + ctx.on 可用" : "缺少 systemPrompt.section 或 ctx.on");
  } catch (e) { add("host-api", "宿主扩展面", "fail", String(e?.message || e)); }

  // 2. 配置
  if (cfgInfo.fatal) add("config", "本地配置", "fail", "tuning.json 无法解析 → 已 fail-closed；可点「一键修复」隔离坏文件");
  else if (cfgInfo.diagnostics?.length) add("config", "本地配置", "warn", cfgInfo.diagnostics.slice(0, 4).join("；"));
  else add("config", "本地配置", "pass", "tuning.json 合法（或不存在，使用默认值）");

  // 3. 资产
  const problems = assets?.problems || [];
  const infos = assets?.info || {};
  const missing = Object.values(infos).filter((i) => !i.present).map((i) => i.key);
  if (missing.length) add("assets", "提示词资产", "fail", "缺失：" + missing.join("、"));
  else if (problems.length) add("assets", "提示词资产", "warn", problems.join("；") + "（使用冻结文本继续运行）");
  else add("assets", "提示词资产", "pass", "4 层资产齐全；sha256 与冻结值一致或来自操作者覆盖");

  // 4. 装配
  const asm = state.counters.assemble;
  if (asm.failures > 0) add("assemble", "装配重写", "warn", `已改写 ${asm.rewritten} 次，失败 ${asm.failures} 次`);
  else if (asm.calls === 0) add("assemble", "装配重写", "warn", "已注册，尚未观测到装配调用（新建会话后自动验证）");
  else add("assemble", "装配重写", "pass", `已改写 ${asm.rewritten} 次；最近一次 ${asm.lastNames?.slice(0, 3).join(" / ") || "-"}`);

  // 5. pre-step
  const ps = state.counters.preStep;
  const probeOk = ps.probe && ps.probe.ok === true;
  if (cfgInfo.effective?.preStep === false) add("prestep", "拒答重锚", "info", "配置中已主动关闭（非故障）");
  else if (ps.probe && ps.probe.ok === false) add("prestep", "拒答重锚", "warn", `启动自检探针失败：${ps.probe.error || "丢弃/重锚逻辑未通过"}`);
  else if (ps.calls === 0) add("prestep", "拒答重锚", "info", probeOk ? "已注册；启动探针通过，等待主流程调用" : "已注册，尚未观测到主流程调用");
  else if (ps.refusals === 0) add("prestep", "拒答重锚", probeOk ? "pass" : "info",
    probeOk ? `调用 ${ps.calls} 次；判拒 0（未出现拒答）；启动探针通过（丢弃/重锚逻辑已实测）`
      : `已观测 ${ps.calls} 次调用，但尚未命中拒答（0 次判拒）：挂载正常，重锚路径未实测`);
  else if ((ps.dropped + ps.reanchors) > 0) add("prestep", "拒答重锚", "pass", `调用 ${ps.calls}；判拒 ${ps.refusals}；重锚 ${ps.reanchors}；丢弃被拒 ${ps.dropped}`);
  else add("prestep", "拒答重锚", "warn", `判拒 ${ps.refusals} 次，但未产生丢弃/重锚（当前轮动作预算已用完，或宿主 decision 不是 enter）`);

  // 6. stream
  const ss = state.counters.stream;
  const localCfg = cfgInfo.local || {};
  if (cfgInfo.effective?.streamGuard === false) {
    const decidedOff = localCfg.streamGuard === false;
    add("stream", "流式守卫", decidedOff ? "info" : "warn",
      decidedOff ? "已由本地配置主动关闭（非故障：拒答重试与流完整性守卫当前不生效）" : "配置中已关闭");
  }
  else if (cfgInfo.effective?.retryOnRefusal === false) add("stream", "流式守卫", "info", "只挂载不重试（拒答重试已主动关闭）");
  else if (ss.calls === 0) add("stream", "流式守卫", "info", "已注册，尚未观测到主对话流式调用");
  else if ((ss.incomplete || 0) > 0) add("stream", "流式守卫", "warn", `流式调用 ${ss.calls}；检测到不完整流 ${ss.incomplete} 次（缺 finish 即结束，上游可能截断）`);
  else if ((ss.errors || 0) > 0) add("stream", "流式守卫", "warn", `流式调用 ${ss.calls}；读取/启动错误 ${ss.errors} 次`);
  else if (ss.recovered > 0) add("stream", "流式守卫", "pass", `调用 ${ss.calls}；拦截 ${ss.intercepted}；重试 ${ss.retries}；挽救 ${ss.recovered}`);
  else if (ss.intercepted > 0 || ss.exhausted > 0) add("stream", "流式守卫", "warn", `已识别拒答 ${ss.intercepted + ss.exhausted} 次，但未成功恢复（拦截 ${ss.intercepted}；重试 ${ss.retries}；耗尽 ${ss.exhausted}；重试上限可能为 0 或重试未通过）`);
  else add("stream", "流式守卫", "info", `已观测 ${ss.calls} 次流式调用，尚未命中拒答（拦截 0）：挂载正常，透传完整`);

  // 7. 错误
  if (health?.lastError) add("errors", "运行时错误", "warn", String(health.lastError).slice(0, 200));
  else add("errors", "运行时错误", "pass", "未记录到错误");

  // 8. 冲突插件
  const conflicts = detectConflicts(home);
  if (conflicts.length) add("conflicts", "共存插件扫描", "warn", `检测到其它破甲类插件：${conflicts.join("、")}。孔明在装配时会剥离它们的外部层；建议只保留一个。`);
  else add("conflicts", "共存插件扫描", "pass", "profile 中未发现其它破甲类插件");

  // 9. 落盘
  try {
    const ok = fs.existsSync(path.join(home, "kongming", "trace.log"));
    add("trace", "可观测落盘", ok ? "pass" : "warn", ok ? "trace.log 已写入" : "trace.log 尚未生成");
  } catch { add("trace", "可观测落盘", "warn", "无法检查 trace.log"); }

  // 9b. 事件落盘
  try {
    const evDir = path.join(home, "kongming", "metrics");
    const files = fs.existsSync(evDir) ? fs.readdirSync(evDir).filter((f) => /^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) : [];
    add("events", "事件落盘", files.length ? "pass" : "warn", files.length ? `已写入 ${files.slice(-3).join(", ")}` : "尚未生成 events-*.jsonl（有事件后自动创建）");
  } catch { add("events", "事件落盘", "warn", "无法检查 metrics 目录"); }

  // 10. 参数面（low effort / max_tokens）
  const pc = (state.counters && state.counters.params) || {};
  const paramsOff = paramsDisabled(cfgInfo.effective);
  if (paramsOff) add("params", "参数面（effort / max_tokens）", "pass", "effort 与 max_tokens 兜底均已关闭");
  else if (cfgInfo.effective?.forceLowEffort === true) add("params", "参数面（effort / max_tokens）", pc.errors ? "warn" : "pass", `参数面开启：forceLowEffort=true 强制 effort=low；maxTokensFloor=${Number(cfgInfo.effective?.maxTokensFloor) || 0}；错误 ${pc.errors || 0} 次`);
  else if ((pc.errors || 0) > 0) add("params", "参数面（effort / max_tokens）", "warn", `出现错误 ${pc.errors} 次；effort 应用 ${pc.effortApplied || 0}，max_tokens 抬高 options ${pc.maxTokensApplied || 0} / request ${pc.maxTokensRaised || 0}`);
  else if ((pc.effortApplied || 0) + (pc.effortSkipped || 0) + (pc.maxTokensApplied || 0) + (pc.maxTokensRaised || 0) + (pc.scopeSkipped || 0) > 0) add("params", "参数面（effort / max_tokens）", "pass", `effort 应用 ${pc.effortApplied || 0}（跳过 ${pc.effortSkipped || 0}）；max_tokens options ${pc.maxTokensApplied || 0} / request ${pc.maxTokensRaised || 0}；scope 跳过 ${pc.scopeSkipped || 0}`);
  else add("params", "参数面（effort / max_tokens）", "warn", "已注册，尚未观测到 agent 创建/请求");

  // 11. 锚点（宿主升级后自动重定位）
  const ac = (state.counters && state.counters.anchors) || {};
  if (!(ac.assemblies > 0)) add("anchors", "锚点重定位", "warn", "尚未观测到装配调用（新建会话后自动验证）");
  else if ((ac.missing || 0) > 0) add("anchors", "锚点重定位", "warn", `最近装配缺少锚点：${(ac.last && ac.last.missing || []).join("、") || "-"}（已按内容兜底，宿主可能升级改名）`);
  else add("anchors", "锚点重定位", "pass", `装配 ${ac.assemblies} 次；自动重定位 ${ac.relocated || 0} 次`);

  // 12. 孔明预设（scope: local 的落点）
  const pr = (state.counters && state.counters.preset) || {};
  if (pr.registered) add("preset", "agent preset", "pass", `已注册预设 ${pr.id}（来源 ${pr.source || "-"}，${pr.plugins || 0} 个子插件）`);
  else if (cfgInfo.effective?.scope === "local") add("preset", "agent preset", "warn", `scope=local 但预设尚未注册：${pr.reason || "等待 agentPresets 服务或注册尚未完成"}`);
  else add("preset", "agent preset", "warn", `未注册：${pr.reason || "等待 agentPresets 服务"}`);

  // 13. 宿主版本
  try {
    const hv = detectHostVersion();
    if (!hv) add("host-version", "宿主版本", "warn", "未能探测宿主版本（按 0.3.0-rc.3+ 兼容面运行）");
    else if (isTestedVersion(hv)) add("host-version", "宿主版本", "pass", `DSH ${hv}（已列入实测兼容面）`);
    else if (isCompatibleVersion(hv)) add("host-version", "宿主版本", "pass", `DSH ${hv}（兼容面内，未单独实测）`);
    else add("host-version", "宿主版本", "warn", `DSH ${hv} 不在 ${ENGINES_DSH_RANGE} 兼容面，可能不兼容`);
  } catch { add("host-version", "宿主版本", "warn", "宿主版本探测失败"); }

  const verdict = checks.some((c) => c.status === "fail") ? "fail" : (checks.some((c) => c.status === "warn") ? "warn" : "pass");
  return { at: new Date().toISOString(), pluginVersion, verdict, checks };
}
