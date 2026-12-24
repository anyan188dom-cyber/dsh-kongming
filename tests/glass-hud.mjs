// 观象台玻璃 HUD 回归：纹样在玻璃之后、后天八卦方位、北斗连线、功能保留与亮点卡。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const client = fs.readFileSync(path.join(here, "..", "client.js"), "utf8");
let failed = 0;
function check(cond, label) {
  if (!cond) failed += 1;
  console.log((cond ? "PASS " : "FAIL ") + label);
}
function between(text, a, b) {
  const i = text.indexOf(a);
  if (i < 0) return "";
  const j = text.indexOf(b, i + a.length);
  return j < 0 ? "" : text.slice(i, j);
}

// ---- 1. 纹样层在玻璃之后（z-index 1 < plate 4），透明度低于日期时间主视觉 ----
const patternsRule = between(client, ".km2-patterns {", "}");
check(/z-index:\s*1/.test(patternsRule), "纹样层 .km2-patterns 的 z-index 为 1");
const plateRule = between(client, ".km2-plate {", "}");
check(/z-index:\s*4/.test(plateRule), "玻璃板 .km2-plate 的 z-index 为 4（纹样在其后）");
check(/backdrop-filter:\s*blur\(/.test(plateRule), "玻璃板带 backdrop-filter 磨砂效果");
const baguaRule = between(client, ".km2-bagua {", "}");
const dipRule = between(client, ".km2-dip {", "}");
const opacityOf = (rule) => { const m = /opacity:\s*([\d.]+)/.exec(rule); return m ? Number(m[1]) : NaN; };
check(opacityOf(baguaRule) > 0 && opacityOf(baguaRule) <= 0.5, "八卦纹样透明度 ≤ 0.5（低对比）");
check(opacityOf(dipRule) > 0 && opacityOf(dipRule) <= 0.6, "北斗纹样透明度 ≤ 0.6（低对比）");
check(/\.km2-time\s*\{[^}]*color:\s*var\(--km2-time\)/.test(client), "日期/时间仍用主视觉高对比色 var(--km2-time)");

// ---- 2. 后天八卦：离南、坎北、震东、兑西，上南下北（左东右西），初爻向心 ----
const artStart = client.indexOf("var ART = ") + "var ART = ".length;
const artEnd = client.indexOf(";\n", artStart);
const art = JSON.parse(client.slice(artStart, artEnd));
const bagua = art.bagua, beidou = art.beidou;
check(/<g data-position="south" data-name="离"[^>]*transform="rotate\(0\)"/.test(bagua), "离在南（顶部 rotate 0）");
check(/<g data-position="west" data-name="兑"[^>]*transform="rotate\(90\)"/.test(bagua), "兑在西（右侧 rotate 90）");
check(/<g data-position="north" data-name="坎"[^>]*transform="rotate\(180\)"/.test(bagua), "坎在北（底部 rotate 180）");
check(/<g data-position="east" data-name="震"[^>]*transform="rotate\(270\)"/.test(bagua), "震在东（左侧 rotate 270）");
check(/<g data-position="southwest" data-name="坤"[^>]*transform="rotate\(45\)"/.test(bagua), "坤在西南（右上 rotate 45）");
check(/<g data-position="northwest" data-name="乾"[^>]*transform="rotate\(135\)"/.test(bagua), "乾在西北（右下 rotate 135）");
check(/<g data-position="northeast" data-name="艮"[^>]*transform="rotate\(225\)"/.test(bagua), "艮在东北（左下 rotate 225）");
check(/<g data-position="southeast" data-name="巽"[^>]*transform="rotate\(315\)"/.test(bagua), "巽在东南（左上 rotate 315）");
check(/viewBox="-280 -280 560 560"/.test(bagua), "八卦 viewBox 居中（整圆完整显示，不再只露四分之一）");
check(/<text x="-173"[^>]*>东</.test(bagua) && /<text x="173"[^>]*>西</.test(bagua), "方位注：东在左、西在右（上南下北）");
check(/<text x="0" y="-171"[^>]*>南</.test(bagua) && /<text x="0" y="180"[^>]*>北</.test(bagua), "方位注：南在上、北在下");
// 震（左侧，rotate 270）：初爻（最内）为阳、外两爻为阴 = 破 破 实
check(/data-position="east" data-name="震"[^>]*><path d="M-24-229h8m16 0h8m16 0h8M-24-216h8m16 0h8m16 0h8M-24-203H24"/.test(bagua), "震卦卦画：初爻在内为阳（☳）");
// 兑（右侧，rotate 90）：初爻、二爻为阳、上爻为阴 = 实 实 破（由内向外）
check(/data-position="west" data-name="兑"[^>]*><path d="M-24-229h8m16 0h8m16 0h8M-24-216H24M-24-203H24"/.test(bagua), "兑卦卦画：初爻在内为阳（☱）");

// ---- 3. 北斗七星：依次相连 + 辅弼另作小星 ----
const chain = "M175 133L153 95 91 89 71 137 102 165 146 198 187 236";
check(beidou.includes('d="' + chain + '"'), "北斗七星按 天枢→天璇→天玑→天权→玉衡→开阳→摇光 连线");
for (const name of ["天枢", "天璇", "天玑", "天权", "玉衡", "开阳", "摇光", "辅", "弼"]) {
  check(beidou.includes(">" + name + "<"), "北斗标注：" + name);
}
check(!beidou.includes("M191 209L217 199"), "辅、弼不与七星连线（另作小星）");
check(/stroke-width="1\.05"/.test(beidou) && /stroke-width="3\.2"/.test(beidou), "北斗连线为细线（1.05，带柔光）");

// ---- 4. 功能保留：7 个标签页 + 所有动作入口 + 孔明亮点 ----
for (const tab of ["运行总览", "装配资产", "拒答与重试", "自检修复", "自进化", "本机日志", "配置"]) {
  check(client.includes("'" + tab + "'"), "标签页：" + tab);
}
for (const fn of ["onSelfcheck", "onRepair", "onMode", "onToggle", "onGenerate", "onSave", "copyDiagnostics"]) {
  check(client.includes("function " + fn + "("), "动作函数保留：" + fn);
}
check(client.includes("孔明亮点 · 核心能力") && client.includes("km2-hls"), "孔明亮点卡（46/48、9/12、30 域、6 预设、14 测试、0 上传）");
check(client.includes("km2-perf") && client.includes("CPU") && client.includes("GPU"), "性能 HUD（CPU / GPU / 内存 / 网络）保留");
check(client.includes("km2-steps") && client.includes("main / capability / boost / tail"), "多目标自进化 UI 保留");
check(client.includes("复制诊断") && client.includes("同步此刻"), "复制诊断 / 同步此刻 入口保留");
check(["星图", "极光", "星云", "熔芯", "冬至"].every((x) => client.includes("name: '" + x + "'")), "4 套 HUD 主题 + 冬至 保留");
check(client.includes("TOGGLE_GROUPS") && client.includes("preheat") && client.includes("tailAnchor") && client.includes("domainStance"), "开关（含 v0.7 补充层 21 项）保留");
check(client.includes("window.__ATELIER_PREVIEW__") && client.includes("fallbackSnapshot"), "离线外观预览模式保留");

console.log(failed ? ("\n" + failed + " check(s) failed") : "\nall glass HUD checks passed");
process.exit(failed ? 1 : 0);

// ---- 5. 流式布局：不再固定 1920 缩放；字号有下限 ----
check(!/width:\s*1920px/.test(client) && !client.includes("scale(' + zoom + ')"), "stage 不再固定 1920×1080，也不整体 scale 缩放");
check(client.includes("width: 100%; height: 100%") && client.includes("left: 0; top: 0"), "stage 铺满面板");
check(client.includes("clamp("), "关键字号用 clamp() 设下限");
check(!client.includes("Math.min(r.width / 1920"), "旧的 1920 缩放计算已移除");
check(client.includes("km2-verse-2"), "第二行题字改为流式定位（无内联 px）");
// ---- 6. 入口合并：只保留状态胶囊一个入口，移除「功能与状态」按钮 ----
check(!client.includes("km2-enter") || client.includes(".km2-enter { display: none !important; }"), "无独立「功能与状态」按钮（旧 km2-enter 已隐藏）");
check(client.includes("km2-tag") && client.includes("打开功能与状态"), "状态胶囊（孔明 · 守护中）为唯一面板入口");
check(client.includes("aria-controls': 'km2-atelier-sheet'") || client.includes('aria-controls": "km2-atelier-sheet"'), "状态胶囊带 aria-controls");
check(!/className: 'km2-btn km2-open km2-enter'/.test(client), "JSX 中已移除功能与状态按钮");