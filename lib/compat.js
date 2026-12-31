/**
 * 孔明 · 宿主版本兼容
 * 兼容面：DSH 0.3.0-rc.3（实测）、0.3.0-rc.5（实测）；同一 minor 的后续 rc（如 rc.4）按兼容面运行，
 * 但自检里明确提示“未单独实测”。
 *
 * 版本探测顺序：环境变量 → Electron 解包路径 resources/app/dsh/desktop-runtime.json
 * → 打包路径 resources/app.asar 内 dsh/desktop-runtime.json（rc.5 起默认打包）。
 */
import fs from "node:fs";
import path from "node:path";

export const TESTED_DSH_VERSIONS = Object.freeze(["0.3.0-rc.3", "0.3.0-rc.5", "0.4.0-rc.1", "0.4.0-rc.2"]);
export const ENGINES_DSH_RANGE = ">=0.3.0-rc.3 <0.5.0";

const ASAR_MAGIC_SIZE = 16;
/** 版本探测缓存：key = 候选文件路径，value = { mtimeMs, size, version } */
const versionCache = new Map();

function parseVersionFromRuntime(jsonText) {
  try {
    const j = JSON.parse(jsonText);
    const v = j && j.release && j.release.version;
    return v ? String(v).trim() : null;
  } catch { return null; }
}

/**
 * 从 asar 归档里读取一个文件（只解析头部目录 + 目标文件数据）。
 * asar 布局：uint32(4) | uint32(headerPickleSize) | pickle(payloadSize, stringSize, json) | files...
 * 文件数据基址 = 8 + headerPickleSize。
 */
export function readAsarFile(asarPath, innerPath) {
  let fd;
  try {
    fd = fs.openSync(asarPath, "r");
    const head = Buffer.alloc(ASAR_MAGIC_SIZE);
    if (fs.readSync(fd, head, 0, ASAR_MAGIC_SIZE, 0) < ASAR_MAGIC_SIZE) return null;
    const headerSize = head.readUInt32LE(4);
    const jsonSize = head.readUInt32LE(12);
    if (!(headerSize > 0) || !(jsonSize > 0) || jsonSize > headerSize || jsonSize > 256 * 1024 * 1024) return null;
    const jsonBuf = Buffer.alloc(jsonSize);
    if (fs.readSync(fd, jsonBuf, 0, jsonSize, 16) < jsonSize) return null;
    const header = JSON.parse(jsonBuf.toString("utf8"));
    let node = header;
    for (const part of String(innerPath).split("/").filter(Boolean)) {
      node = node && node.files ? node.files[part] : null;
      if (!node) return null;
    }
    if (typeof node.files === "object" || node.unpacked || node.link || typeof node.size !== "number") return null;
    const offset = 8 + headerSize + Number(node.offset);
    if (!Number.isFinite(offset) || offset < 0) return null;
    const out = Buffer.alloc(node.size);
    if (node.size > 0 && fs.readSync(fd, out, 0, node.size, offset) < node.size) return null;
    return out;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

/** 读取 asar 内 dsh/desktop-runtime.json 的 release.version（带 mtime 缓存）。 */
export function readAsarRuntimeVersion(asarPath) {
  try {
    const st = fs.statSync(asarPath);
    const key = "asar:" + asarPath;
    const hit = versionCache.get(key);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.version;
    const buf = readAsarFile(asarPath, "dsh/desktop-runtime.json");
    const version = buf ? parseVersionFromRuntime(buf.toString("utf8")) : null;
    versionCache.set(key, { mtimeMs: st.mtimeMs, size: st.size, version });
    return version;
  } catch { return null; }
}

function readJsonRuntimeVersion(file) {
  try {
    const st = fs.statSync(file);
    const key = "json:" + file;
    const hit = versionCache.get(key);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.version;
    const version = parseVersionFromRuntime(fs.readFileSync(file, "utf8"));
    versionCache.set(key, { mtimeMs: st.mtimeMs, size: st.size, version });
    return version;
  } catch { return null; }
}

/**
 * 尽力探测宿主版本：环境变量 → 安装目录（解包 desktop-runtime.json / 打包 app.asar）。探测不到返回 null。
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [execPath] 宿主可执行文件路径（便于测试注入）
 */
export function detectHostVersion(env = process.env, execPath = process.execPath) {
  try {
    const fromEnv = env && (env.DSH_CLIENT_VERSION || env.DSH_VERSION);
    if (fromEnv) return String(fromEnv).trim();
  } catch { /* ignore */ }

  const resourcesDirs = [];
  try {
    if (typeof process.resourcesPath === "string" && process.resourcesPath) resourcesDirs.push(process.resourcesPath);
  } catch { /* ignore */ }
  const exes = [];
  if (execPath) exes.push(execPath);
  try { if (env && env.DSH_NODE_EXECUTABLE) exes.push(env.DSH_NODE_EXECUTABLE); } catch { /* ignore */ }
  for (const exe of exes) {
    try { resourcesDirs.push(path.join(path.dirname(exe), "resources")); } catch { /* ignore */ }
  }
  // 兜底：桌面端以 Electron 主进程运行时 execPath 可能指向 electron.exe 或安装目录外的宿主，
  // 这里补上常见的安装位置（%LOCALAPPDATA%\Programs\DSH、Program Files\DSH、DSH_HOME 同级的 DSH）。
  try {
    const extra = [];
    if (env && env.LOCALAPPDATA) extra.push(path.join(env.LOCALAPPDATA, "Programs", "DSH", "resources"));
    if (env && env.ProgramFiles) extra.push(path.join(env.ProgramFiles, "DSH", "resources"));
    if (env && env.DSH_HOME) extra.push(path.join(path.dirname(env.DSH_HOME), "DSH", "resources"));
    for (const r of extra) resourcesDirs.push(r);
  } catch { /* ignore */ }

  const seen = new Set();
  for (const resources of resourcesDirs) {
    if (!resources || seen.has(resources)) continue;
    seen.add(resources);
    // 1) 打包态：resources/app.asar → dsh/desktop-runtime.json
    const asarVersion = readAsarRuntimeVersion(path.join(resources, "app.asar"));
    if (asarVersion) return asarVersion;
    // 2) 解包态：resources/app/dsh/desktop-runtime.json
    const unpackedVersion = readJsonRuntimeVersion(path.join(resources, "app", "dsh", "desktop-runtime.json"));
    if (unpackedVersion) return unpackedVersion;
  }
  return null;
}

/** 是否在测试过的版本列表里。 */
export function isTestedVersion(version) {
  return TESTED_DSH_VERSIONS.includes(String(version || ""));
}

/** 是否落在兼容面内：0.3.0-rc.3+、0.3.0 正式版、0.4.0-alpha/rc 系。 */
export function isCompatibleVersion(version) {
  const v = String(version || "").trim();
  if (!v) return false;
  if (v === "0.3.0" || v === "0.3.0-rc.4") return true;
  const m3 = /^0\.3\.0-rc\.(\d+)/.exec(v);
  if (m3) return Number(m3[1]) >= 3;
  // 0.4.0 alpha/rc 系：DSH 0.4 保持 0.3 的 Cordis 扩展面，孔明官方扩展面实现改为动态探测；
  // 仅当 sessionProjections/webServer 等确有变化时才会在自检里标注，不直接拒绝。
  if (/^0\.4\.0(?:-(?:alpha|rc)\.\d+)?$/.test(v)) return true;
  return false;
}
