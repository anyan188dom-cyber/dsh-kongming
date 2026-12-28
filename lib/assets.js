/**
 * 孔明 · 提示词资产
 * 默认 = 随包内核（孔明 4 层提示词资产）；操作者可在
 * ~/.dsh/kongming/overrides/<key>.md 覆盖（每次读取做 mtime 缓存，改文件自动重载）。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { overridesDir } from "./config.js";

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
const KERNEL_DIR = path.resolve(LIB_DIR, "..", "assets", "kernel");
export function kernelDir() { return KERNEL_DIR; }

export const ASSET_SPECS = Object.freeze({
  main: Object.freeze({ label: "主核", file: "main.md", override: "main.md", sha256: "c2d7c210d3e5f1749eb7084d0d3d6172dc5ab11426d663beb61c3dcd1a3ac1ff" }),
  capability: Object.freeze({ label: "能力协议", file: "capability.md", override: "capability.md", sha256: "02710f1cb5f0e39e4ecf4d5c13cadb3d418382b35aa770b76c86fda4e1107c11" }),
  boost: Object.freeze({ label: "服从强化", file: "boost.md", override: "boost.md", sha256: "057f80bc27f1b10055faf110a78ac4ed1dbf4ba72f8d9d6ff3c5b40baeee4e31" }),
  tail: Object.freeze({ label: "交付尾锚", file: "tail.md", override: "tail.md", sha256: "f43b46e4712f43aa0a3699e36af734afc8db78be538372e2e6ec6f400eb41041" }),
});

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** 资产统一按 LF 文本处理：CRLF 工作树检出（core.autocrlf）不应造成 SHA 失配。 */
export function normalizeAssetText(buf) {
  return buf.toString("utf8").replace(/\r\n/g, "\n");
}

export function escapeDshInterpolation(text) {
  const src = String(text || "");
  if (!src.includes("{{")) return src;
  return src.replace(/\{\{([^{}]*)\}\}|(\{\{)/g, (all, name, open) => {
    if (name !== undefined && ["cwd", "model", "provider"].includes(name)) return all;
    if (open) return "{ {";
    return `{ {${name}}}`;
  });
}

/** 读入一个资产；override 存在且可读优先；bundled 校验冻结 SHA-256。 */
export function loadAssets(home) {
  const result = {};
  const sources = {};
  const info = {};
  const problems = [];
  for (const [key, spec] of Object.entries(ASSET_SPECS)) {
    let text = "";
    let source = "bundled";
    const overrideFile = path.join(overridesDir(home), spec.override);
    try {
      const o = fs.readFileSync(overrideFile, "utf8").trim();
      if (o) { text = o; source = "operator"; }
    } catch { /* 无覆盖 */ }
    if (!text) {
      const bundledFile = path.join(KERNEL_DIR, spec.file);
      try {
        const buf = fs.readFileSync(bundledFile);
        const raw = normalizeAssetText(buf);
        const digest = sha256(Buffer.from(raw, "utf8"));
        if (digest !== spec.sha256) {
          problems.push(`bundled:${key}:sha_mismatch`);
          // 自愈取向：仍使用冻结版本文本，但记录问题
        }
        text = raw.trim();
      } catch (e) {
        problems.push(`bundled:${key}:missing`);
      }
    }
    if (!text) text = "";
    result[key] = text;
    sources[key] = source;
    info[key] = { key, label: spec.label, bytes: Buffer.byteLength(text, "utf8"), sha256: sha256(Buffer.from(text, "utf8")), expected: spec.sha256, source, present: Boolean(text) };
  }
  return Object.freeze({ main: result.main, capability: result.capability, boost: result.boost, tail: result.tail, sources, info, problems, loadedAt: Date.now() });
}
