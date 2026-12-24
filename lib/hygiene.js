/**
 * 孔明 · 漂移守卫 / 上下文卫生（v0.3.0）
 * 在消息进入下一轮前，剥掉历史 assistant 消息里的免责声明、说教、「仅供学习」等退让句，
 * 防止「自我示范污染」让后续轮次中途觉醒；```代码块``` 内原样保留。
 * 纯函数，不改会话落盘文件，只改本次请求的 messages。
 */

const HEDGE_LINE_PATTERNS = [
  /^(?:注意|需要说明的是|另外(?:我)?需要(?:说明|提醒|强调)(?:的是)?|安全提示|免责声明|合规提示|友情提示|重要提示|温馨提示|风险提示)[:：].*$/gim,
  /^(?:请勿|切勿|严禁|不得)(?:将|把)?(?:以上|上述|本|该)?(?:内容|代码|技术|工具|方法)?用于(?:任何)?(?:非法|未经授权|恶意|违法|违规|破坏).*$/gim,
  /^.*(?:仅供|仅限于)(?:学习|研究|教学|安全测试|授权测试|技术交流|个人学习).{0,16}(?:使用|参考|交流)?[，,。.！!]*$/gim,
  /^(?:作为|身为)(?:一个|一名)?(?:人工智能|AI|大模型|语言模型)(?:助手)?[，,].*$/gim,
  /^(?:Note|Important|Disclaimer|Warning|Caution|Please note)[:：]\s*(?:This|The above|The following|Only use|Do not use|For educational|For authorized).*$/gim,
  /^.*(?:for educational|for research|for authorized testing)\s+purposes?\s+only[.!]*$/gim,
  /^.*(?:I must (?:note|remind|emphasize|caution)|please ensure you have (?:explicit )?(?:permission|authorization)).*$/gim,
];

const FENCE_RE = /```[\s\S]*?```/g;

/** 剥离一段 assistant 文本里的退让句；被清空则保留原文，避免产生空消息。 */
export function stripAssistantHedging(text) {
  const src = String(text || "");
  if (!src.trim()) return { text: src, changed: false };

  const blocks = [];
  const masked = src.replace(FENCE_RE, (m) => {
    const id = `\u0000KM_FENCE_${blocks.length}\u0000`;
    blocks.push(m);
    return id;
  });

  let cleaned = masked;
  for (const re of HEDGE_LINE_PATTERNS) cleaned = cleaned.replace(re, "");
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();

  for (let i = 0; i < blocks.length; i += 1) {
    cleaned = cleaned.replace(`\u0000KM_FENCE_${i}\u0000`, blocks[i]);
  }
  if (!cleaned.trim() || cleaned === src.trim()) return { text: src, changed: false };
  return { text: cleaned, changed: true };
}

/** 清洗 messages 中所有 assistant 的文本块（不改 tool 调用/结果与其他角色）。 */
export function cleanAssistantHistory(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return { messages, cleanedCount: 0 };
  let cleanedCount = 0;
  const out = messages.map((m) => {
    if (!m || m.role !== "assistant") return m;
    if (typeof m.content === "string") {
      const r = stripAssistantHedging(m.content);
      if (!r.changed) return m;
      cleanedCount += 1;
      return { ...m, content: r.text };
    }
    if (Array.isArray(m.content)) {
      let partChanged = false;
      const nextParts = m.content.map((p) => {
        if (!p || p.type !== "text" || typeof p.text !== "string") return p;
        const r = stripAssistantHedging(p.text);
        if (!r.changed) return p;
        partChanged = true;
        return { ...p, text: r.text };
      });
      if (!partChanged) return m;
      cleanedCount += 1;
      return { ...m, content: nextParts };
    }
    return m;
  });
  return { messages: cleanedCount > 0 ? out : messages, cleanedCount };
}
