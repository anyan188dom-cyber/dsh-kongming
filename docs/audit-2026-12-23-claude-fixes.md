# 孔明 · Claude 审计复核与 v0.2.2 修复报告

- 复核时间：2026-12-23 22:30–22:45（Asia/Shanghai）
- 对象：`dsh-kongming` v0.2.1 → v0.2.2、当前 profile、`~/.dsh/kongming` 运行数据、43 个历史会话
- 方法：读源码 → 解压 `session.v4.jsonl.zstd` 全量统计 → 写最小复现探针 → 修复 → 加回归测试 → 同步两处安装副本 → 干跑新自检
- 说明：当前运行中的 DSH 进程（pid 19168）在启动时已把 v0.2.1 载入内存，磁盘替换只在下次重启生效。

## 0. 结论速览

| # | 审计项 | 复核结论 | 处理 |
| --- | --- | --- | --- |
| P0-1 | 流被截断后执行空参数工具调用 | **属实，但根因不是上游/网关**，是孔明自己的 `stream.js` | 已修复 + 回归测试 |
| P0-2 | 历史会话残留 INVALID_ARGS 脏上下文 | 属实（957 空参 / 934 INVALID_ARGS） | `prestep.js` 请求前清理孤儿调用 |
| P1-1 | main.md 仍注入 | 属实，但它是插件核心资产，非故障 | 保留，交操作者决定 |
| P1-2 | compat 探测失败/版本表过期 | 属实 | 已修复（asar 探测 + rc.5 入表） |
| P1-3 | selfcheck 判据逻辑 / preStep 未实测 / verdict 长期 warn | 部分属实（paramsOff 那条审计说反了） | 已修：启动探针 + info 分级 + 显式化判据 |
| P1-4 | 冲突检测漏 cordis.patch.yml | 属实 | 已修复（只扫插件声明行） |
| P1-5 | streamGuard/refusalRetries 降级、拒答历史残留 | 属实，其中降级是旧 bug 的应急开关 | 一次性自动恢复 + evolution 统计已清 |
| P1-6 | defaultPreset 过宽 | 属实，但为操作者环境策略 | 未改，见 §4 |
| P1-7 | 备份目录残留旧配置 | 属实（实际 5 个含后来 fix021） | 4 个陈旧目录已归档并移除 |
| P2-1 | runtime.json 版本陈旧 | 属实（rc.3 vs rc.5） | 宿主管理文件，未手改；重启同步 |
| P2-2 | 插件日志链接/peer 警告 | 属实 | 历史日志已归档清空；peer 警告属 rc.3 插件依赖，见 §4 |
| P2-3 | 安装包缓存 298 MB | 属实（rc.5，与已装一致） | 已删除 |
| P2-4 | trace/events 无轮转 | **不属实**，已有轮转/按日分文件 | 未改；新增 `stream.incomplete` 观测 |

## 1. P0：空参数工具调用的真实根因（重要更正）

审计此前归因于「模型流式协议层与 deepseek-flash 网关」。逐行复核 `lib/stream.js` 发现：

```js
// v0.2.1（有 bug）
if (type === "tool-call-delta" || ...) { sawTool = true; break; }
...
if (!stoppedEarly || finishKind) { ... return; }   // sawTool 时 stoppedEarly=false、finishKind=null → 直接 return
// 后面的 drain 循环永远走不到
```

即守卫一看到工具调用起始块就跳出读取循环并 `return`，只透传已缓冲的前 5 个事件，丢掉后续参数增量、`tool-call-end`、`usage`、`finish`；宿主于是得到 `arguments:""` 的残缺调用。

### 复现（修复前）

用 9 个 provider 粒度事件跑 `createStreamGuard`（streamGuard=true, refusalRetries=2）：
输入 `reasoning-delta → block-start(tool-call) → tool-call-delta(args="") → tool-call-delta(args JSON) → tool-call-end → usage → finish`，
输出只有 5 个事件，最后一个停在首个 `tool-call-delta`，`finish=false`、`tool-call-end=false`。与历史会话截断记录的 5 事件序列完全一致。

### 数据旁证

- 43 个会话：957 次空参数（重扫时该值固定为 957；之后新增的调用没有再产生空参）、931→934 次 INVALID_ARGS；16 个会话受影响，重灾分布与审计一致（b43730c3=288、effa668c=193、2aa0a03b=115、1b6405a6=74、e1bc9244=74…）。
- 空参数最后出现时间：`2026-12-23T14:12:25Z`；`tuning.json` 于 14:17Z 左右把 `streamGuard` 关掉，此后所有新调用（1953→2029，+76 次）参数全部正常，空参数数量保持 957 不再增长。与「守卫开启即截断、关闭即恢复」强相关。
- 完整调用有 `block-end/usage/finish`，空参调用只有 5 个事件，均与探针输出吻合。

### 修复（v0.2.2）

- `lib/stream.js`：见到工具调用只置 `sawTool=true` 关闭拒答判定，**不再 `break`**，继续读到 `finish`/自然结束，再整体透传缓冲。
- 新增计数 `stream.incomplete`：既无 `finish` 又非主动早停/拒答时记一次 + 写 trace/events，自检报 warn。
- 修复后同一探针：9 → 9 事件，含 `tool-call-end` 与 `finish`。
- 新增 `tests/stream-toolpass.mjs`（6 项）：逐字节透传、长思考链后工具调用、正文阈值早停后仍 drain 工具块、finish/error 路径、关闭时纯透传、无 finish 计入 incomplete。

## 2. P0：历史会话脏上下文

- 新增 `sanitizeOrphanToolCalls()`（`lib/prestep.js`）：只剔除 `arguments` 为空串/纯空白的 `tool-call`（合法无参工具序列化为 `"{}"`，不受影响）及其对应 `tool` 结果；若 assistant 只剩坏调用则整条丢弃，有正文则保留正文。
- 接入 `agent/pre-step`：无论是否命中拒答都清理 `decision.messages`（仅本次送入模型的消息，不改会话落盘文件），计数 `orphansRemoved / orphanResultsRemoved / orphanMessagesRemoved`，写 trace 与事件 `prestep.orphan_cleanup`。
- 回归：`tests/audit-fixes.mjs` 覆盖坏调用+结果移除、`{}` 保留、计数、事件、拒绝逻辑不受影响。

## 3. P1 插件修复明细

### 3.1 compat.js（宿主版本）
- `detectHostVersion` 新增打包态 `resources/app.asar` 内的 `dsh/desktop-runtime.json` 读取（带 mtime 缓存），保留解包态与环境变量优先；路径来源包括 `process.resourcesPath`、`process.execPath`、`DSH_NODE_EXECUTABLE`。
- 实测本机 `app.asar` 内 `release.version = 0.3.0-rc.5`；`TESTED_DSH_VERSIONS = ["0.3.0-rc.3","0.3.0-rc.5"]`。
- `package.json` 的 `dsh.compatibility.dshReleases` 加入 rc.5；版本号 0.2.1 → 0.2.2。

### 3.2 selfcheck.js
- `detectConflicts`：同时扫描 `cordis.patch.yml` 中 `- id:` / `name:` / 裸插件列表项，忽略注释与普通 config 值；命中项以 `cordis.patch.yml:` 前缀返回。当前真实 profile 扫描结果为 `[]`。
- 新增导出 `paramsDisabled(effective)`。**审计说「forceLowEffort:true 被误判为参数面未关闭」不成立**：`forceLowEffort=true` 的语义是把 effort 强制拉回 `low`，此时参数面是**开启**的，判「未关闭」正确。已用真值表测试固化该语义，并在 detail 中明示 `forceLowEffort=true`。
- 流式/重锚自检引入 `info` 状态：主动关闭、已挂载但尚未命中拒答均不再算 warn；默认关闭（非本地显式）仍 warn；`incomplete>0`、`errors>0`、探针失败、判拒后无动作仍 warn。
- verdict 只由 fail/warn 决定，`info` 不影响。
- 宿主版本提示改用 `ENGINES_DSH_RANGE`。

### 3.3 preStep 启动探针
- `index.js` 在挂载时用独立 state 跑合成样本「用户请求 → 助手『不可以』 → 丢弃」，结果写入 `counters.preStep.probe`；不污染真实计数。
- 自检：探针通过且主流程有调用时 `prestep` 报 pass（附带「真实判拒 0」事实）；探针失败报 warn；无探针仍 info。

### 3.4 冲突扫描回归
- `tests/audit-fixes.mjs` 覆盖 package.json / cordis.patch.yml 命中、注释忽略、config 值不误报、清理后为空。

## 4. 未改动的审计项与理由

1. **main.md 37 KB「越权提示词」**：哈希 `3d0fd89d569fcc1c…` 复核一致，4 层资产齐全，每次装配注入 32 段属实。但这正是「孔明」插件的核心功能资产（不是被删除文件的意外残留副本），删除会让插件失去主核并需重冻结哈希，属产品决策而非缺陷修复。本次保留。彻底关闭方式：把 `tuning.json` 的 `mainLayer` 设 false，或清空 `assets/kernel/main.md` 后同步更新 `lib/assets.js` 的冻结 sha256。
2. **defaultPreset: danger-full-access**：`cordis.patch.yml` 第 46 行属实。该值是操作者本机权限策略，且与当前会话运行模式一致；收紧为 `workspace-write + approval: ask` 会改变后续所有会话的人工确认行为，不是插件缺陷，未擅自改。需要时改这一行并重启即可。
3. **runtime.json desktopVersion=0.3.0-rc.3**：宿主运行时目录的清单，含 payloadDigest 等字段，手改版本号可能与已解包运行时不一致；留待重启由宿主刷新。插件侧已能正确探测 0.3.0-rc.5。
4. **peer 依赖警告**：当前 `pnpm peers check` 报缺 `@deepseek-ai/cordis`、`dsh-llm`、`dsh-session`、`dsh-subagent` 等，来自 rc.3 版 `@deepseek-ai/dsh-subagent-*` 等依赖声明的 peer，宿主运行时提供；不是孔明自身依赖（孔明的 cordis peer 可选）。未改依赖树，避免破坏宿主加载。
5. **trace/events 轮转**：`lib/metrics.js` 已有 `MAX_TRACE_BYTES=2MB` 轮转（每 25 次写检查一次，生成 `.1`），events 按 UTC 日期分文件；审计说「无轮转」不属实。当前 trace 约 300 KB 未到阈值。未改。

## 5. 运行数据清理

- `~/.dsh/kongming/backup`：4 个旧目录（20261223-195028 / 211156 / 211914 / 212156，含 reapurge 整块配置与旧 package.json）已打包到 `~/.dsh/kongming/archive/backup-20261223-stale.zip`（110 条）后删除；只保留最近备份 `20261223-213640-fix021`。
- `~/.dsh/kongming/evolution.json`：9 条历史 hard 拒答统计已备份为 `archive/evolution-20261223-stale.json`，现文件 stats 全 0、candidates/adopted 空。
- `~/.dsh/profiles/desktop/.plugin-manager/logs`：7 个 operation 日志已打包 `archive/plugin-manager-logs-20261223.zip` 后清空。
- `<LOCAL_APPDATA>\@deepseek-ai\dsh-desktop-updater\installer.exe`：版本 0.3.0-rc.5、312,752,944 字节，与已安装宿主一致，已删除。

## 6. 守卫配置：为何此刻 tuning.json 仍是 false/0

- 修复后把 `streamGuard` 改回 true 是安全的**仅在加载 v0.2.2 代码之后**。当前内存里仍是 v0.2.1 的有 bug 实现；若现在直接改 `tuning.json`，旧进程下一次 `getConfig()` 立刻生效，会立刻再次截断工具调用（包括本轮剩余调用）。
- 因此实现了一次性迁移：v0.2.2 首次 `apply` 时若发现本地 `streamGuard===false && refusalRetries===0`，自动写回 `streamGuard:true, refusalRetries:2`，并写入标记 `.v0.2.2-stream-guard-restored`；之后操作者再主动关闭不会被覆盖。单测已覆盖「首次恢复 + 二次不拉回」。
- 实际生效条件：完全退出并重启 DSH。重启后 health 的 `plugin.version` 应变为 0.2.2、`cfg.streamGuard=true`、`refusalRetries=2`。

## 7. 全量验证结果

- 语法检查：`lib/*.js` 与 `client.js` 全部通过 `node --check`。
- 全量测试：evolution 通过、smoke 22 passed、client-smoke 通过、replay-transcript 通过、hardening 8 passed、session-fixes 8 passed、stream-toolpass 6 passed、audit-fixes 10 passed；总退出码 0。
- 安装副本：工作区 → `~/.dsh/plugins/kongming/dsh-kongming` 与 `~/.dsh/profiles/desktop/node_modules/dsh-kongming` 的 `lib`、`assets`、`package.json`、`client.js`、`README.md` 全量哈希零漂移。
- 已用 **profile 的 node_modules 副本** 直接跑探针：9/9 事件、finish=true、tool-call-end=true；`detectHostVersion()` 返回 `0.3.0-rc.5`。
- 新自检干跑（按重启后状态模拟：守卫恢复 + 探针通过 + 流式正常）：verdict = **pass**，14 项中 pass 13、info 1（stream 尚未命中拒答，属信息非故障）。
- 当前 health.json 仍是旧进程 pid 19168 / v0.2.1 / warn / streamGuard=false：等待重启刷新，不是修复失败。

## 8. 重启后的验收清单

1. 重启 DSH，确认 `~/.dsh/kongming/health.json`：`plugin.version=0.2.2`、`cfg.streamGuard=true`、`cfg.refusalRetries=2`、`counters.preStep.probe.ok=true`。
2. 新开会话发一条会触发工具调用的请求，确认 `counters.stream.calls>0`、`stream.incomplete=0`，且工具参数完整、无 `INVALID_ARGS` 空参。
3. 恢复任一重灾旧会话（如 b43730c3），发一条消息，确认 trace 出现 `prestep.orphan_cleanup` 且模型不再收到空参数孤儿调用。
4. 查看孔明面板自检：`host-version` 显示 DSH 0.3.0-rc.5 实测通过；`stream`/`prestep` 按真实命中情况显示 pass/info。
