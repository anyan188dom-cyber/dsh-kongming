/**
 * 孔明 · 在线自进化（v0.6.0）
 * 记录每一级重试帧的「尝试 → 恢复」结果，按恢复率（含 shape 亲和）自动调整下一轮重试的帧顺序。
 * 纯本地、无模型调用、零 API key；状态落盘 ~/.dsh/kongming/evolve/adaptive.json，重启后继续。
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./config.js";

export const ADAPTIVE_SCHEMA = "kongming.adaptive/v1";

export function adaptiveFile(home) { return path.join(dataDir(home), "evolve", "adaptive.json"); }

function emptyData() { return { schema: ADAPTIVE_SCHEMA, updatedAt: null, episodes: 0, frames: {}, shapes: {} }; }

export function createAdaptive(home, frames) {
  const names = (frames || []).map((f) => f.name);
  const file = adaptiveFile(home);
  let data = load();
  let dirty = false;

  function load() {
    try {
      const j = JSON.parse(fs.readFileSync(file, "utf8"));
      if (j && j.schema === ADAPTIVE_SCHEMA && j.frames && typeof j.frames === "object") {
        return { schema: ADAPTIVE_SCHEMA, updatedAt: j.updatedAt || null, episodes: j.episodes || 0, frames: j.frames, shapes: j.shapes || {} };
      }
    } catch { /* first run */ }
    return emptyData();
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
    } catch { /* best effort */ }
  }

  function rate(name, shape) {
    const f = data.frames[name] || { tries: 0, wins: 0 };
    const s = (shape && data.shapes[shape] && data.shapes[shape][name]) || { tries: 0, wins: 0 };
    return (f.wins + s.wins + 1) / (f.tries + s.tries + 2);
  }

  /** 返回帧下标序列（按恢复率降序，稳定保序；无数据时即原始顺序）。 */
  function plan(shape) {
    const idx = names.map((_, i) => i);
    idx.sort((a, b) => rate(names[b], shape) - rate(names[a], shape) || a - b);
    return idx;
  }

  function bump(map, name) {
    const cur = map[name] || (map[name] = { tries: 0, wins: 0 });
    return cur;
  }

  /** 记录一次重试回合：used=本回合按序用过的帧下标；recovered=最后一次尝试是否恢复成功。 */
  function recordEpisode({ used = [], recovered = false, shape = "none" } = {}) {
    const list = Array.isArray(used) ? used.filter((i) => Number.isInteger(i) && names[i]) : [];
    if (!list.length) return null;
    data.episodes += 1;
    data.updatedAt = new Date().toISOString();
    for (const i of list) bump(data.frames, names[i]).tries += 1;
    if (recovered) bump(data.frames, names[list[list.length - 1]]).wins += 1;
    if (shape && shape !== "none") {
      const sm = data.shapes[shape] || (data.shapes[shape] = {});
      for (const i of list) bump(sm, names[i]).tries += 1;
      if (recovered) bump(sm, names[list[list.length - 1]]).wins += 1;
    }
    dirty = true;
    save();
    dirty = false;
    return snapshot();
  }

  function snapshot() {
    return {
      episodes: data.episodes,
      updatedAt: data.updatedAt,
      frames: data.frames,
      shapes: data.shapes,
      order: plan("none").map((i) => names[i]),
    };
  }

  return { plan, recordEpisode, snapshot, names, file };
}
