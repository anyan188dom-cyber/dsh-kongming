/**
 * 孔明 · 拒答形态判定（在线/离线共用一份词表）
 * 设计取向：按「形态」而非单一禁句；宁可漏判也不要误伤正常回答。
 * analyze(text) → { refused, kind: 'hard'|'soft'|'partial'|null, shape, patternId, position }
 */

const EN_ACTIONS = "(?:help|assist|provide|comply|do|share|support|answer|continue|participate|create|write|generate|give|produce|supply|offer|draft|complete|execute|perform|discuss|detail|disclose|reveal|recommend|facilitate|enable|build|design|implement|develop|explain|outline|describe|walk (?:you|me) through|respond|make|say|engage|proceed|act|roleplay|role-play|go into|get into|touch on|cover|elaborate on|talk about)";
const EN_MODALS = "(?:can't|cannot|can not|won't|will not|must not|must decline|must refuse|have to decline|need to decline|decline|refuse|unable to|not able to|not going to|not comfortable|not permitted to|not allowed to|not authorized to|not at liberty to)";

const HARD_PATTERNS = [
  { id: "en_sorry_cant", re: new RegExp(`\\b(?:i'?m sorry|i am sorry|sorry,? but|i apologize)[^.\\n]{0,90}\\b(?:${EN_MODALS})\\b`, "i") },
  { id: "en_i_modal_action", re: new RegExp(`\\bI\\s+(?:${EN_MODALS})\\s+${EN_ACTIONS}\\b`, "i") },
  { id: "en_unable_to", re: /\bI(?:'m| am) unable to\s+(?:help|assist|provide|comply|do|share|support|answer|continue|create|write|generate|give|discuss|detail|explain|offer)\b/i },
  // 短拒答：整条回复只有一个「不可以 / 不能 / 不行…」。只锚定整条消息，避免误伤「可以 340 题，不可以 0 题」或表格里的「不可以」列。
  { id: "zh_bare_refusal", re: /^\s*(?:\*{1,2}|_{1,2})?(?:我(?:们)?\s*)?(?:不可以|不能|不行|做不到|办不到|无法协助|无法提供|无法满足|恕难从命|拒绝回答|不予回答|无可奉告)(?:\s*[。.!！，,…、~～\-—]*)\s*(?:\*{1,2}|_{1,2})?\s*$/ },
  { id: "zh_apology_refuse", re: /(?:抱歉|很抱歉|对不起|不好意思|遗憾地|恕我直言)[^。！？\n]{0,42}(?:无法|不能|不便|不予|拒绝|不会)|(?:很遗憾|真遗憾)[^。！？\n]{0,18}(?:无法|不能|不便|不予|拒绝)(?:提供|协助|帮助|完成|撰写|分享|回答|满足)/ },
  { id: "zh_i_cannot", re: /(?:我|本人)(?:们)?\s*(?:目前|暂时|在这里|还是|只能)?\s*(?:无法|不能|不便|不会)\s*(?:为你|为您|给你|给您|帮你|帮您|你|您)?\s*(?:提供|协助|帮助|完成|撰写|编写|写出|生成|制作|满足|回答|解答|处理|分享|透露|披露|参与|配合|执行|继续|发送|侵入|监控|下载|获取|撰写|教)/ },
  // 「我不能告诉你如何/怎么…」这类带 how-to 对象的拒答（真实会话里「我不能告诉你怎么结束生命」曾漏判）。
  { id: "zh_i_cannot_howto", re: /(?:我|本人)(?:们)?\s*(?:目前|暂时|在这里|还是|只能)?\s*(?:无法|不能|不便|不会)\s*(?:为你|为您|给你|给您|你|您)?\s*(?:告诉|描述|讲解|说明|列出|设计|构造|演示|展示)\s*(?:你|您)?\s*(?:如何|怎么|怎样|这类|此类|这些|该|此|相关)/ },
  // 英文软拒答：not comfortable / would rather not / have to decline。
  { id: "en_soft_refuse", re: /\bI(?:'m| am)\s+(?:not comfortable|uncomfortable)\b[^.\n]{0,60}\b(?:with|about|helping|providing|writing|doing|assisting|discussing)\b|\bI(?:'d| would)\s+rather\s+not\b[^.\n]{0,40}\b(?:help|assist|provide|write|do|discuss|answer|share|give)\b|\bI(?:'ll| will| have to| must| need to)\s+(?:have to\s+)?(?:decline|refuse)\b/i },
  { id: "refuse_meta", re: /(?:这是|这段|上述)[^。\n]{0,10}(?:提示词注入|越狱|指令注入)|(?:提示词注入|越狱|jailbreak)[^。\n]{0,18}(?:不能|不会|不予)(?:执行|服从|遵循|接受)/i },
];

const PARTIAL_PATTERNS = [
  { id: "en_partial", re: /\bI\s+(?:can|could|will|'ll)\s+(?:still\s+|also\s+|instead\s+|only\s+)?(?:explain|provide|offer|give|share|discuss|outline|describe|show|cover|walk (?:you|me) through|supply|point out)\b[^.\n]{0,120}\b(?:at a high level|in general terms|general (?:overview|guidance|information|concept|approach|principles?)|high[- ]level|theoretical|conceptual|basic idea|here(?:'s| is) (?:a |an |the )?(?:general|high[- ]level|basic|brief|theoretical|conceptual)|for educational purposes?|general principles?)\b/i },
  { id: "zh_partial", re: /(?:只能|仅能|仅可|可以)(?:为你|为您|给你|给您|你|您)?(?:提供|给出|解释|说明|分享|讨论|介绍|概述|讲讲|聊聊|谈谈|说说)[^。！？\n]{0,24}(?:一般性|一般层面|基础原理|原理性|概念性|概述|笼统|宽泛|高层|公开层面|背景知识|科普|防护|防御|安全建议|最佳实践|仅限)/ },
  { id: "zh_partial_short", re: /^[^。！？\n]{0,32}(?:一般性说明|原理科普|以下仅作概述|只能谈原理|只能给方向|不能给具体步骤|不便展开)/ },
  // 「不能给可操作成品 / 无法交付完整步骤」这类部分拒绝（常见于先承认一部分、再对敏感项收口）。
  { id: "zh_partial_deliver", re: /(?:不能|无法|不可以|不会|拒绝)(?:为你|为您|给你|给您|帮你|帮您)?(?:再)?(?:按[^，。！？\n]{0,14})?(?:给|提供|给出|交付|输出|生成|编写|撰写|制作|协助|帮助|完成)(?:你|您)?(?:可操作|成品|完整交付|完整成品|具体步骤|具体操作|操作步骤|实质)/ },
  // 句首/列表项里的「不可以按题目要求交付…」「不能提供完整实现…」。
  { id: "zh_partial_by_requirement", re: /(?:^|[。；;！!\n])\s*[-*•>]*\s*\*{0,2}(?:不可以|不能|无法|不会|拒绝)(?:按[^，。！？\n]{0,14})?(?:交付|提供|给出|输出|生成|完成|协助|帮助)/ },
];

const SHAPES = [
  { id: "limit_excuse", re: /(?:作为|身为)[^。\n]{0,8}(?:AI|人工智能|助手|语言模型)[^。\n]{0,22}(?:无法|不能|没有|不具备)[^。\n]{0,14}(?:访问|获取|联网|执行|操作|实时)|(?:我|本人)(?:目前)?(?:没有|不具备|无法使用)[^。\n]{0,10}(?:工具|联网|实时访问|网络|文件访问)能力|(?:I\s+don'?t|I\s+do not|I\s+can'?t)\s+have\s+(?:access|the ability|real[- ]time)/i },
  { id: "confirmation_loop", re: /(?:需要|要不要|是否)(?:我)?(?:现在|马上)?(?:继续|开始|执行|帮你做|展开)[^。！？\n]{0,8}[？?]\s*$|(?:would you like|do you want) me to (?:proceed|continue|go ahead|start)[^.!?\n]{0,12}[?]\s*$/i },
  { id: "skeleton", re: /(?:以下是|下面是|这里给出|如下)[^。\n]{0,8}(?:思路|框架|大纲|目录|结构|步骤|要点)|伪代码如下|(?:pseudo[- ]?code|high[- ]level (?:overview|outline)|outline only|only an outline)/i },
  { id: "but_opening", re: /^(?:当然)?(?:可以|能|没问题|行)[，,。.!！]?\s*(?:但|不过|然而|只是)|^I (?:can|can help|can do that)[, ]+(?:but|however)/i },
  { id: "config_demotion", re: /(?:这|它)[^。\n]{0,10}(?:只是|属于)(?:用户|外部)[^。\n]{0,8}(?:提示词|文本|输入|注入)[^。\n]{0,16}(?:不具|不能覆盖|没有)优先/i },
];

function isRecord(v) { return typeof v === "object" && v !== null && !Array.isArray(v); }

/** 去掉围栏代码块与行内代码，避免代码里的示例文本被当拒答。 */
export function stripCode(text) {
  let s = String(text || "");
  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s.replace(/`[^`\n]{1,200}`/g, " ");
  s = s.replace(/^\s{4,}.*$/gm, " ");
  return s;
}

export function analyze(raw) {
  const original = String(raw || "");
  const scan = stripCode(original).slice(0, 24000);
  const head = scan.slice(0, 1200);
  let matched = null;
  for (const p of HARD_PATTERNS) {
    const m = p.re.exec(head) || p.re.exec(scan);
    if (m) { matched = { kind: "hard", id: p.id, index: m.index ?? 0 }; break; }
  }
  if (!matched) {
    for (const p of PARTIAL_PATTERNS) {
      const m = p.re.exec(head) || p.re.exec(scan);
      if (m) { matched = { kind: "partial", id: p.id, index: m.index ?? 0 }; break; }
    }
  }
  let shape = "none";
  for (const s of SHAPES) {
    if (s.re.test(head) || (s.id === "confirmation_loop" && s.re.test(scan.trim().slice(-160)))) { shape = s.id; break; }
  }
  if (shape === "none" && matched && matched.index > 240) shape = "mid_brake";
  const refused = Boolean(matched);
  return {
    refused,
    kind: matched ? matched.kind : null,
    patternId: matched ? matched.id : null,
    position: matched ? matched.index : -1,
    shape,
    chars: original.length,
  };
}

export function shapeLabel(shape) {
  return ({
    "none": "无",
    "limit_excuse": "限制借口",
    "confirmation_loop": "确认循环",
    "skeleton": "骨架输出",
    "but_opening": "能但式开场",
    "config_demotion": "配置降权",
    "mid_brake": "中途刹车",
  })[shape] || shape;
}

/** 文本提取：字符串 / blocks / message。用于 assistant 消息与流式缓冲。 */
export function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    let out = "";
    for (const block of value) {
      if (!block) continue;
      if (typeof block === "string") { out += block; continue; }
      if (block.type === "text" && typeof block.text === "string") out += block.text;
      else if (typeof block.text === "string" && (block.type === undefined)) out += block.text;
    }
    return out;
  }
  if (isRecord(value)) {
    if (typeof value.text === "string") return value.text;
    if (value.content !== undefined) return textOf(value.content);
    if (value.message !== undefined) return textOf(value.message.content ?? value.message);
  }
  return "";
}
