// 孔明 · 每日诗词数据：本地诗词池 + 可选在线同步（GitHub raw JSON，失败回退本地）。
// 只读、不发送用户数据；每日按日期轮换，打开 DSH 时可由客户端请求 /kongming/poems 触发一次在线更新。
export const POEM_REMOTE = "https://raw.githubusercontent.com/anyan188dom-cyber/dsh-kongming/main/poems.json";

export const POEMS = [
  { n: "王维·鹿柴", p: "空山不见人", q: "但闻人语响" },
  { n: "王维·山居秋暝", p: "明月松间照", q: "清泉石上流" },
  { n: "李白·独坐敬亭山", p: "相看两不厌", q: "只有敬亭山" },
  { n: "杜甫·绝句", p: "两个黄鹂鸣翠柳", q: "一行白鹭上青天" },
  { n: "张继·枫桥夜泊", p: "月落乌啼霜满天", q: "江枫渔火对愁眠" },
  { n: "王之涣·登鹳雀楼", p: "白日依山尽", q: "黄河入海流" },
  { n: "孟浩然·宿建德江", p: "野旷天低树", q: "江清月近人" },
  { n: "王昌龄·出塞", p: "秦时明月汉时关", q: "万里长征人未还" },
  { n: "李白·静夜思", p: "床前明月光", q: "疑是地上霜" },
  { n: "刘禹锡·秋词", p: "晴空一鹤排云上", q: "便引诗情到碧霄" },
  { n: "苏轼·水调歌头", p: "但愿人长久", q: "千里共婵娟" },
  { n: "苏轼·题西林壁", p: "不识庐山真面目", q: "只缘身在此山中" },
  { n: "王安石·泊船瓜洲", p: "春风又绿江南岸", q: "明月何时照我还" },
  { n: "陆游·游山西村", p: "山重水复疑无路", q: "柳暗花明又一村" },
  { n: "朱熹·观书有感", p: "问渠那得清如许", q: "为有源头活水来" },
  { n: "杨万里·晓出净慈寺", p: "接天莲叶无穷碧", q: "映日荷花别样红" },
  { n: "李清照·如梦令", p: "兴尽晚回舟", q: "误入藕花深处" },
  { n: "辛弃疾·西江月", p: "稻花香里说丰年", q: "听取蛙声一片" },
  { n: "柳宗元·江雪", p: "孤舟蓑笠翁", q: "独钓寒江雪" },
  { n: "李白·望庐山瀑布", p: "飞流直下三千尺", q: "疑是银河落九天" },
  { n: "王勃·送杜少府", p: "海内存知己", q: "天涯若比邻" },
  { n: "高适·别董大", p: "莫愁前路无知己", q: "天下谁人不识君" },
  { n: "王维·使至塞上", p: "大漠孤烟直", q: "长河落日圆" },
  { n: "岑参·白雪歌", p: "忽如一夜春风来", q: "千树万树梨花开" },
  { n: "杜牧·山行", p: "停车坐爱枫林晚", q: "霜叶红于二月花" },
  { n: "白居易·赋得古原草送别", p: "野火烧不尽", q: "春风吹又生" },
  { n: "曹操·观沧海", p: "日月之行", q: "若出其中" },
  { n: "陶渊明·饮酒", p: "采菊东篱下", q: "悠然见南山" },
  { n: "王羲之·兰亭集序", p: "仰观宇宙之大", q: "俯察品类之盛" },
  { n: "范仲淹·岳阳楼记", p: "先天下之忧而忧", q: "后天下之乐而乐" },
  { n: "欧阳修·醉翁亭记", p: "醉翁之意不在酒", q: "在乎山水之间也" },
  { n: "荀子·劝学", p: "不积跬步", q: "无以至千里" },
  { n: "孔子·论语", p: "逝者如斯夫", q: "不舍昼夜" },
  { n: "庄子·逍遥游", p: "北冥有鱼", q: "其名为鲲" },
  { n: "屈原·离骚", p: "路漫漫其修远兮", q: "吾将上下而求索" },
  { n: "李商隐·无题", p: "春蚕到死丝方尽", q: "蜡炬成灰泪始干" },
  { n: "李白·将进酒", p: "天生我材必有用", q: "千金散尽还复来" },
  { n: "杜甫·望岳", p: "会当凌绝顶", q: "一览众山小" },
  { n: "张若虚·春江花月夜", p: "江畔何人初见月", q: "江月何年初照人" },
  { n: "李煜·虞美人", p: "问君能有几多愁", q: "恰似一江春水向东流" },
  { n: "文天祥·过零丁洋", p: "人生自古谁无死", q: "留取丹心照汗青" },
  { n: "林升·题临安邸", p: "山外青山楼外楼", q: "西湖歌舞几时休" },
  { n: "杜牧·江南春", p: "千里莺啼绿映红", q: "水村山郭酒旗风" },
  { n: "王维·竹里馆", p: "独坐幽篁里", q: "弹琴复长啸" },
  { n: "孟郊·游子吟", p: "谁言寸草心", q: "报得三春晖" },
  { n: "李白·黄鹤楼送孟浩然", p: "孤帆远影碧空尽", q: "唯见长江天际流" },
  { n: "鲁迅·自嘲", p: "横眉冷对千夫指", q: "俯首甘为孺子牛" },
  { n: "毛泽东·沁园春·雪", p: "江山如此多娇", q: "引无数英雄竞折腰" }
];

export const MOTTOS = [
  "千秋一局 · 一卷人间", "星移斗转 · 山河入卷", "浮生一瞥 · 万象归明",
  "观星守时 · 听潮问月", "清昼入卷 · 长夜观星", "一卷春秋 · 半窗星斗",
  "天高地迥 · 心远地偏", "云卷云舒 · 星隐星明", "松风入卷 · 月影登台",
  "一灯如豆 · 万籁俱寂", "天枢所指 · 北斗常明", "四时有序 · 万象含章",
  "道法自然 · 心游太玄", "晨昏更替 · 星月交辉", "人间烟火 · 天上星河",
  "仰观俯察 · 见微知著"
];

let cached = null;
let cachedAt = 0;
const CACHE_MS = 6 * 3600 * 1000;

/** 拉取远端 poems.json（同构 github raw），失败返回 null；6 小时缓存。 */
export async function fetchOnlinePoems(fetchImpl = fetch) {
  if (cached && Date.now() - cachedAt < CACHE_MS) return { ok: true, source: "cache", ...cached };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetchImpl(POEM_REMOTE, { signal: controller.signal, headers: { "user-agent": "dsh-kongming", accept: "application/json" } });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: "HTTP " + res.status };
    const j = await res.json();
    const poems = Array.isArray(j && j.poems) ? j.poems.filter((x) => x && x.p && x.q).map((x) => ({ n: String(x.n || ""), p: String(x.p), q: String(x.q) })) : [];
    const mottos = Array.isArray(j && j.mottos) ? j.mottos.map(String).filter(Boolean) : [];
    if (!poems.length && !mottos.length) return { ok: false, error: "empty payload" };
    cached = { poems, mottos }; cachedAt = Date.now();
    return { ok: true, source: "remote", ...cached };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

export function localPoems() { return { poems: POEMS, mottos: MOTTOS }; }
