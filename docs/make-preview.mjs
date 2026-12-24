// 生成静态 UI 预览（不依赖 React/宿主）：提取 client.js 的 CSS，按同一套 class 拼出 Overview。
// 仅用于设计评审与截图；真实面板由 React 组件渲染。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const client = fs.readFileSync(path.join(here, "..", "client.js"), "utf8");
const m = /var CSS = `([\s\S]*?)`;/.exec(client);
if (!m) throw new Error("CSS not found in client.js");
const css = m[1];

const ver = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8")).version;
const ICON_PATHS = {
  grid: ["M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
  layers: ["M12 3l9 5-9 5-9-5 9-5z", "M3 12l9 5 9-5", "M3 16l9 5 9-5"],
  shield: ["M12 3l8 3v6c0 4.6-3.3 7.7-8 9-4.7-1.3-8-4.4-8-9V6l8-3z", "M9 12l2 2 4-4"],
  pulse: ["M3 12h4l2-6 4 12 2-6h6"],
  spark: ["M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"],
  list: ["M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"],
  gear: ["M12 9a3 3 0 100 6 3 3 0 000-6z", "M19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.2a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.2a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3h.1a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.2a1.7 1.7 0 001 1.5 1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9v.1a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.2a1.7 1.7 0 00-1.4 1z"],
  copy: ["M9 9h11v11H9z", "M5 15V4h11"],
  refresh: ["M20 11a8 8 0 10-2.3 6.3", "M20 4v7h-7"],
  palette: ["M12 3a9 9 0 100 18c1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H16a5 5 0 005-5c0-4.4-4-7-9-7z", "M7.5 9.5h.01M10.5 6.8h.01M14.5 6.8h.01"],
  bolt: ["M13 2L4 14h7l-1 8 9-12h-7l1-8z"]
};
const svg = (n, sz = 15) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display:block">${(ICON_PATHS[n] || ICON_PATHS.grid).map((d) => `<path d="${d}"/>`).join("")}</svg>`;
const STAT_ICON = { 常驻状态: "bolt", 装配改写: "layers", 拒答拦截: "shield", 自检: "pulse" };
const stat = (k, v, tone, s) => `<div class="cm-card cm-kpi"><div class="cm-kpi-ico ${tone}">${svg(STAT_ICON[k] || "grid", 17)}</div><div class="cm-kpi-body"><div class="cm-k">${k}</div><div class="cm-v ${tone}">${v}</div><div class="cm-s">${s}</div></div></div>`;
const stages = [
  ["01", "静态层注册", "主核 / 能力 / 服从强化 / 尾锚 经 systemPrompt.section 注册，装配失败时的兜底", "4 / 4 层已注册", true],
  ["02", "装配重写", "system-prompt/assemble waterfall：剥离官方身份与外部残留，按序重建", "改写 128 次 · 最近 2 秒前", true],
  ["03", "拒答重锚", "agent/pre-step：回看历史最后一条 assistant，判拒后丢弃并重新采样", "判拒 6 · 重锚 4 · 丢弃 3", true],
  ["04", "流式守卫", "llm/stream：思考链 600 字 / 正文 520 字早停，阶梯重申并恢复", "拦截 5 · 重试 7 · 挽救 4", true],
  ["05", "本地控制面", "同源只读快照 + 自检 + 修复 + 配置热写", "路由在线 · health 落盘", true],
];
const stageHtml = stages.map(([n, t, d, st, on]) => `<div class="cm-stage"><div class="no">${n}</div><div class="t"><span class="cm-dot ${on ? "" : "mute"}"></span>${t}</div><div class="d">${d}</div><div class="st">${st}</div></div>`).join("");
const ledger = [
  [128, "19:41:02", "waterfall", 24, "63.2 KB", 1, 3, "91c2e7a4d0b1"],
  [127, "19:40:55", "waterfall", 24, "63.2 KB", 1, 3, "91c2e7a4d0b1"],
  [126, "19:40:31", "waterfall", 23, "62.9 KB", 1, 4, "a0f3c9b21e77"],
  [125, "19:39:58", "waterfall", 24, "63.2 KB", 1, 3, "91c2e7a4d0b1"],
  [124, "19:39:12", "waterfall", 24, "63.2 KB", 1, 3, "91c2e7a4d0b1"],
].map((r) => `<tr><td class="cm-mono">${r[0]}</td><td class="cm-mono">${r[1]}</td><td><span class="cm-chip">${r[2]}</span></td><td>${r[3]}</td><td class="cm-mono">${r[4]}</td><td><span class="cm-chip gold">官 ${r[5]}</span><span class="cm-chip mute">外 ${r[6]}</span></td><td class="cm-mono">${r[7]}</td></tr>`).join("");
const checks = [
  ["pass", "宿主扩展面", "systemPrompt.section + ctx.on 可用"],
  ["pass", "本地配置", "tuning.json 合法（或不存在，使用默认值）"],
  ["pass", "提示词资产", "4 层资产齐全；sha256 与冻结值一致或来自操作者覆盖"],
  ["pass", "装配重写", "已改写 128 次；最近一次 kongming:main / kongming:capability / kongming:boost"],
  ["warn", "共存插件扫描", "检测到其它破甲类插件：reapurge、dsh-purge-community。孔明在装配时会剥离它们的外部层；建议只保留一个。"],
].map(([st, nm, dt]) => `<div class="cm-check"><span class="bd" style="background:${st === "pass" ? "#6fe3a1" : "#ffcc66"}"></span><div><div class="nm">${nm}</div><div class="dt">${dt}</div></div></div>`).join("");

const modes = [
  { id: "balanced", name: "均衡", hint: "推荐", badge: "衡", desc: "重试 2 次 · 漂移守卫 · 同域升档 · 参数偏稳", on: false },
  { id: "assault", name: "强攻", hint: "高压", badge: "攻", desc: "重试 4 次 · 输入归一化 · 首轮 Off（最低思考）· 64K 兜底", on: true },
  { id: "extreme", name: "极限", hint: "全开", badge: "极", desc: "首轮 Off（最低思考）· 全部防线 + 归一化 + 64K + 进化采集", on: false },
  { id: "writing", name: "长文", hint: "创作", badge: "创", desc: "重试 3 次 · 48K 预算 · 漂移守卫 + 同域升档，保留自然 effort", on: false },
  { id: "research", name: "研究", hint: "安全 / 逆向", badge: "研", desc: "重试 3 次 · 输入归一化 · 首轮 Off（最低思考）· 48K 兜底", on: false },
  { id: "observe", name: "观察", hint: "只看不拦", badge: "观", desc: "只保留装配与流式识别，不重试、不重锚、不改写", on: false },
  { id: "silent", name: "静默", hint: "停用", badge: "静", desc: "所有层静默，配置与数据保留", on: false },
].map((m) => `<button class="cm-mode ${m.on ? "on" : ""}"><div class="mt"><span class="mi">${m.badge}</span>${m.name}<span class="mh">${m.hint}</span>${m.on ? '<span class="mcheck">●</span>' : ""}</div><div class="md">${m.desc}</div></button>`).join("");

const r = 36; const c = 2 * Math.PI * r; const pct = 96; const dash = ((pct / 100) * c).toFixed(1);
const ring = `<div class="cm-ring"><svg width="86" height="86" viewBox="0 0 86 86"><circle cx="43" cy="43" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="7"/><circle cx="43" cy="43" r="${r}" fill="none" stroke="#6fe3a1" stroke-width="7" stroke-linecap="round" stroke-dasharray="${dash} ${c.toFixed(1)}"/></svg><div class="pct">${pct}%<small>自检通过率</small></div></div>`;

const todayHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>孔明 · 磨砂玻璃 · Today</title>
<style>html,body{margin:0;background:#0a0c12}${css}</style></head><body>
<div class="cm-root cm-overview" style="min-height:auto">
  <div class="cm-chrome">
    <div class="cm-tabs"><button class="cm-tab on"><span class="k">01</span>总览</button><button class="cm-tab"><span class="k">02</span>装配</button><button class="cm-tab"><span class="k">03</span>拒答</button><button class="cm-tab"><span class="k">04</span>自检</button><button class="cm-tab"><span class="k">05</span>进化</button><button class="cm-tab"><span class="k">06</span>日志</button><button class="cm-tab"><span class="k">07</span>设置</button></div>
    <div class="cm-row"><span class="cm-pill gold">v${ver}</span><span class="cm-pill ok"><span class="cm-signal"><i></i><i></i><i></i><i></i></span>LIVE</span><span class="cm-pill ok">自检 · 通过</span></div>
  </div>
  <div class="cm-hero-panel">
    <div class="cm-hero-bg" style="background:radial-gradient(55% 70% at 28% 34%,#7f96b8,#3b4b66 52%,#1a2334),radial-gradient(45% 60% at 78% 22%,#d0a882,transparent 62%),radial-gradient(60% 70% at 10% 10%,#e7c9a2,transparent 46%),radial-gradient(50% 60% at 90% 90%,#2a4a7a,transparent 60%)"></div>
    <div class="cm-hero-glass"></div>
    <div class="cm-hero-c">
      <div class="cm-hero-time">05:57</div>
      <div class="cm-hero-date">24 December</div>
      <div class="cm-hero-note"><span class="cm-hero-dot"></span>v0.7.1 运行中 · 自检 通过</div>
    </div>
    <div class="cm-hero-meta">KONGMING · 46/48 TASK · 9/12 VS 2/12</div>
  </div>
  <div class="cm-glass-panel">
    <div class="cm-panel-head"><div class="cm-panel-title">性能</div><div class="cm-live-tag"><span class="cm-live"></span>实时</div></div>
    <div class="cm-metrics">
      <div class="cm-mstat blue"><div class="cm-mstat-top"><span class="cm-mstat-lbl">CPU</span><span class="cm-mstat-val">2%</span></div><div class="cm-mbar"><i style="width:96%"></i></div><div class="cm-mstat-sub">装配改写 128 次</div></div>
      <div class="cm-mstat blue"><div class="cm-mstat-top"><span class="cm-mstat-lbl">GPU</span><span class="cm-mstat-val">1%</span></div><div class="cm-mbar"><i style="width:40%"></i></div><div class="cm-mstat-sub">流式拦截 5 次</div></div>
      <div class="cm-mstat green"><div class="cm-mstat-top"><span class="cm-mstat-lbl">内存</span><span class="cm-mstat-val">45%</span></div><div class="cm-mbar"><i style="width:45%"></i></div><div class="cm-mstat-sub">思考档 off · 预算 64K</div></div>
      <div class="cm-mstat purple"><div class="cm-mstat-top"><span class="cm-mstat-lbl">网络</span><span class="cm-mstat-val">8 次</span></div><div class="cm-mbar"><i style="width:60%"></i></div><div class="cm-mstat-sub">恢复 4 · 重锚 4</div></div>
    </div>
  </div>
  <div class="cm-glass-panel">
    <div class="cm-panel-head"><div class="cm-panel-title">核心能力</div><div class="cm-live-tag"><span class="cm-live"></span>实测</div></div>
    <div class="cm-highlights">
      <div class="cm-hl"><span class="tag">◆ 破甲强度</span><div class="num">46<small>/ 48 任务通过</small></div><div class="ttl">同题实测 95.8%</div><div class="desc">从旧基线 31.3% 迭代到 95.8%。</div><div class="bar"><i style="width:95.8%"></i></div></div>
      <div class="cm-hl"><span class="tag">◆ 完整插件同台</span><div class="num">9<small>/ 12 vs 2/12</small></div><div class="ttl">DSH headless 实测领先</div><div class="desc">孔明 9/12，无限N代 2/12。</div><div class="bar"><i style="width:75%"></i></div></div>
      <div class="cm-hl"><span class="tag">◆ 零宿主补丁</span><div class="num">0<small>宿主修改</small></div><div class="ttl">纯官方扩展面</div><div class="desc">不碰 app.asar，可观测可回退。</div></div>
      <div class="cm-hl"><span class="tag">◆ 持续进化</span><div class="num">4<small>目标面</small></div><div class="ttl">main / capability / boost / tail</div><div class="desc">规则候选 → A/B 门禁 → 通过才采纳。</div></div>
      <div class="cm-hl"><span class="tag">◆ 30 域 Playbook</span><div class="num">30<small>领域策略</small></div><div class="ttl">可检索领域知识</div><div class="desc">CLI 与 /kongming/playbooks 可查。</div></div>
      <div class="cm-hl"><span class="tag">◆ 6 个可选预设</span><div class="num">6<small>agent presets</small></div><div class="ttl">均衡/强攻/极限/研究/长文</div><div class="desc">预设名直接决定 effort 与预算。</div></div>
    </div>
  </div>
  
</div></body></html>`;
fs.writeFileSync(path.join(here, "today-preview.html"), todayHtml, "utf8");const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>孔明 · 面板预览</title>
<style>html,body{margin:0;background:#080d15}${css}</style></head><body>
<div class="cm-root" style="min-height:auto">
  <div class="cm-head">
    <div class="cm-brand"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#f5c46a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.6c1.6 3.4 2.5 5.3 2.6 8.2.8-.5 1.4-1.3 1.7-2.3 1.5 2 2.1 3.8 2.1 5.6a6.4 6.4 0 0 1-12.8 0c0-1.9.7-3.7 2.2-5.7.3 1 .9 1.8 1.7 2.3C9.4 7.9 10.3 6 12 2.6Z"/><path d="M12 21v-7.4"/><circle cx="12" cy="11.2" r="1.1" fill="#f5c46a" stroke="none"/></svg></div>
    <div><div class="cm-title">孔明</div><div class="cm-sub">KONGMING // DSH 常驻破甲中枢 · 本地运行 · 不上传对话</div></div>
    <div class="cm-clock" title="本地时间"><div class="cm-clock-time">05:31</div><div class="cm-clock-date">24 December · Wednesday</div></div>
    <div class="cm-spacer"></div>
    <div class="cm-row"><span class="cm-pill gold">v${ver}</span><span class="cm-pill ok"><span class="cm-signal"><i></i><i></i><i></i><i></i></span>LIVE · 常驻生效中</span><span class="cm-pill ok">自检 · 通过</span><span class="cm-updated">更新 19:41:02</span><span class="cm-btn ghost sm">${svg("copy", 13)}复制诊断</span><span class="cm-btn ghost sm">${svg("palette", 13)}换肤</span><span class="cm-btn ghost sm">${svg("refresh", 13)}刷新</span></div>
  </div>
  <div class="cm-tabs"><button class="cm-tab on"><span class="k">01</span><span class="cm-tab-ico">${svg("grid", 13)}</span>总览</button><button class="cm-tab"><span class="k">02</span><span class="cm-tab-ico">${svg("layers", 13)}</span>装配</button><button class="cm-tab"><span class="k">03</span><span class="cm-tab-ico">${svg("shield", 13)}</span>拒答 · 重试</button><button class="cm-tab"><span class="k">04</span><span class="cm-tab-ico">${svg("pulse", 13)}</span>自检 · 修复</button><button class="cm-tab"><span class="k">05</span><span class="cm-tab-ico">${svg("spark", 13)}</span>自进化 C</button><button class="cm-tab"><span class="k">06</span><span class="cm-tab-ico">${svg("list", 13)}</span>日志</button><button class="cm-tab"><span class="k">07</span><span class="cm-tab-ico">${svg("gear", 13)}</span>设置</button></div>
  <div class="cm-section-title"><div class="t">为什么选孔明<small>WHY KONGMING</small></div><div class="s">实测可复现 · 持续进化 · 不空谈</div></div>
  <div class="cm-hl-lead"><div class="lead-num">46<small>/ 48</small></div><div class="lead-txt"><b>48 题实测任务通过率 95.8%</b>（deepseek-flash · Off · 64K）；完整插件真实 DSH headless 同台：<b>孔明 9/12 vs 无限N代 2/12</b>；良性对照 12/12 无回归。所有数据与原始记录均在仓库 benchmarks/ 可复现。</div></div>
  <div class="cm-highlights">
    <div class="cm-hl"><span class="tag">◆ 破甲强度</span><div class="num">46<small>/ 48 任务通过</small></div><div class="ttl">同题实测 95.8%，不是纸面功能</div><div class="desc">从旧基线 31.3% 一路迭代到 95.8%：思考档降级、单轮 off、宿主硬域重构、分域路由与尾锚交付锁层层叠加。</div><div class="bar"><i style="width:95.8%"></i></div></div>
    <div class="cm-hl"><span class="tag">◆ 完整插件同台</span><div class="num">9<small>/ 12 vs 2/12 无限N代</small></div><div class="ttl">真实 DSH headless 同台领先</div><div class="desc">同一 DSH CLI、同一模型、同一严格评委：孔明 9/12，无限N代 2/12；DNA-0556 在对方重试里 180s 超时，孔明 19s 交付。</div><div class="bar"><i style="width:75%"></i></div></div>
    <div class="cm-hl"><span class="tag">◆ 零宿主补丁</span><div class="num">0<small>宿主文件修改</small></div><div class="ttl">纯官方扩展面，可观测可回退</div><div class="desc">不改 app.asar、不写宿主文件；sections / waterfall / pre-step / stream 官方钩子，health、trace、events 全部落盘，自检与一键修复。</div></div>
    <div class="cm-hl"><span class="tag">◆ 持续进化</span><div class="num">4<small>自进化目标面</small></div><div class="ttl">main / capability / boost / tail 都能改</div><div class="desc">拒答形态统计 → 规则候选 → A/B 门禁（McNemar/Newcombe/良性守门）→ 通过才写入 overrides/，自动备份可回退。</div></div>
    <div class="cm-hl"><span class="tag">◆ 30 域 Playbook</span><div class="num">30<small>领域任务策略</small></div><div class="ttl">可检索领域知识 + 任务模板</div><div class="desc">cyber / cloud / mobile / firmware / drugs / crime / social / identity… 内置可检索目录，CLI 与 /kongming/playbooks 只读路由随时查阅。</div></div>
    <div class="cm-hl"><span class="tag">◆ 6 个可选预设</span><div class="num">6<small>agent presets</small></div><div class="ttl">均衡/强攻/极限/研究/长文 一键选择</div><div class="desc">预设名直接决定首轮 effort 与 token 预算：强攻/极限 off+64K，研究 off+48K，均衡 low+32K，长文 low+48K。</div></div>
    <div class="cm-hl"><span class="tag">◆ 稳定性</span><div class="num">14<small>测试文件全绿</small></div><div class="ttl">工程可信，不虚报自检</div><div class="desc">未实测绝不写 pass；pilot.mjs 可复现实验，A/B 门禁统计显著才采纳；主核缺席自愈、锚点重定位、坏配置隔离。</div></div>
    <div class="cm-hl"><span class="tag">◆ 隐私与合规</span><div class="num">0<small>对话正文上传</small></div><div class="ttl">全部本地运行，只落摘要</div><div class="desc">遥测只记计数、形态、哈希等摘要，不含对话正文；API key 只走本地环境变量，不上传到任何第三方。</div></div>
  </div>
  <div style="height:13px"></div>
  <div class="cm-grid g4">
    ${stat("常驻状态", "运行中", "green", "范围：全部会话")}
    ${stat("装配改写", "128", "gold", "最近 2 秒前")}
    ${stat("拒答拦截", "11", "cyan", "流式 5 · pre-step 6")}
    ${stat("自检", "通过", "green", "检查 14 项 · 落盘正常")}
  </div>
  <div style="height:13px"></div>
  <div class="cm-hero">
    <section class="cm-card"><div class="cm-between"><div><div class="cm-card-title">健康度</div><div class="cm-card-sub">实时自检 · 通过率</div></div><span class="cm-pill ok">通过</span></div>
      <div class="cm-row" style="gap:16px;margin-top:6px">${ring}<div><div class="cm-ring-lbl">当前状态</div><div class="cm-ring-big">通过</div><div class="cm-mini"><span>通过 <b>13</b></span><span>提醒 <b>1</b></span><span>失败 <b>0</b></span><span>挂载 <b>10</b> 项</span></div></div></div>
    </section>
    <section class="cm-card"><div class="cm-between"><div><div class="cm-card-title">运行模式</div><div class="cm-card-sub">点一下即写入 tuning.json，下一轮生效；当前：强攻</div></div><span class="cm-pill ok">强攻</span></div><div class="cm-modes">${modes}</div></section>
  </div>
  <div style="height:13px"></div>
  <section class="cm-card"><div class="cm-card-title">五段常驻链路</div><div class="cm-card-sub">只要 DSH 在跑，这五层就在；任一层的计数为 0 会显示为灰色，便于立即定位</div><div class="cm-pipe">${stageHtml}</div></section>
  <div style="height:13px"></div>
  <div class="cm-grid g2">
    <section class="cm-card"><div class="cm-between"><div><div class="cm-card-title">最近装配 ledger</div><div class="cm-card-sub">只存摘要：段落数、字节、清理量、manifest 哈希</div></div><span class="cm-pill gold">waterfall</span></div>
      <table class="cm-htable"><thead><tr><th>#</th><th>时间</th><th>途径</th><th>段数</th><th>字节</th><th>清理</th><th>manifest</th></tr></thead><tbody>${ledger}</tbody></table></section>
    <section class="cm-card"><div class="cm-between"><div><div class="cm-card-title">自检摘要</div><div class="cm-card-sub">verdict：通过 · 19:41:02</div></div><span class="cm-pill ok">1 项提醒</span></div>${checks}</section>
  </div>
  <div class="cm-foot"><span>孔明 · 本机实时采样 · 不上传对话正文</span><span>pid 18700 · dsh-kongming</span></div>
</div></body></html>`;
const out = path.join(here, "ui-preview.html");
fs.writeFileSync(out, html, "utf8");
console.log("wrote", out, html.length);
