# 交接中枢（Handoff Hub）

**让同一工作区里相互独立的 DSH 会话，同时互读交接文档。**

> 社区非官方插件，与 DeepSeek 官方无隶属或背书关系。

## 项目分工（模型归属）

- **代码实现**：`deepseek-v4.1-flash`（DeepSeek Harness lead agent，opencode 路由），2026-11-10。
- **首轮稳定性审查**：`deepseek-v4.1-flash`（另开的同模型子代理，fresh context）。
- **独立发布审查**：`gpt-6.1-sol`，经 Codex 子代理（`subagent_codex`，reasoning effort `ultra`）。
- **产品方向、环境与验收**：仓库所有者。
- **1.3.0 多会话室文档、发布与维护交接**：DeepSeek Harness 维护会话，2026-12-28。

模型名称只说明本次发布使用的工具；审查是建议性的，不代表任何模型提供方的背书。详见 [CREDITS.md](CREDITS.md)。

多个模型会话在同一工作区并行时，每个会话都会写交接文档，但很少有人去读别人
最新的那一份。Handoff Hub 提供一个很小的共享“交接室”和一个持久化操作：同时
提醒所有同伴读取当前交接文档，并更新自己的那一份。

它**不是**工作流引擎、任务看板或记忆系统；它只协调你已经在用的交接文件，
不强制格式。

## 功能

- `handoff_board`：只读列出当前会话绑定的交接室与分组、已登记同伴、各自文档的
  绝对路径/大小/更新时间，以及同工作区未登记的活跃会话（含标题）；同时显示自己的
  自动提醒配额、watcher 健康与未确认提醒。
- `handoff_join`：登记本会话并原子写入自己的交接文档；可选的 `group` 指定要登记到
  哪个会话室（省略时用 `defaultGroup`）。校验重名、文档归属、路径穿越、大小与
  Windows 保留名，并在登记项里记录绑定的组。
- `handoff_nudge`：为每个目标创建一个**持久化的一次性 Schedule 任务**，近同时
  提醒对方读同伴文档、更新自己并重新登记；可附加最多 5 个参考文档路径
  （例如使用指南），`delaySeconds` 1–60，`includeSelf: true` 可包含自己；默认排除
  自己。显式 `targets` 支持完整 session id、登记名或唯一后缀，并逐个用持久化 Session
  头复核（存在、非委派子会话、未归档、与调用方同工作区）。显式目标可以位于其他
  已配置的会话室（见下文“多会话室”）。
- `handoff_nudge_status`：只读查询本插件排队中提醒/派单的投递状态
  （`delivered / pending / stuck / ended-undelivered / faulted`），并给出完整目标
  session id、已延迟时长与已知重试错误。
- `handoff_nudge_retry`：显式重试一个卡住的任务。`mode: "resolve"` 只恢复目标会话、
  不发送消息并返回底层异常（诊断用）；`mode: "deliver"` 走 Schedule `runNow`
  真正重试（可能让目标开始一个模型回合）。
- `handoff_leave`：只移除本会话在当前交接室的登记，不删除交接文档。
- `handoff_dispatch`：Router → Worker 派单。一个持久化 Schedule 任务携带具体任务、
  验收标准与参考路径；正文包在非权威数据块里，标题带 `[handoff-dispatch]`，不会与
  同步提醒合并。拒绝自派单与控制字符，限制 task/acceptance 长度；Schedule 未返回
  任务 id 时返回 `dispatched: false`。
- `handoff_purge_stale`：删除目标已无法接收的排队任务（不存在 / 已归档 / 跨工作区 /
  存在但 resume 失败）。`dryRun` 预览；`sessionIds` 定向清理；调用方与花名册成员受保护。
- **多会话室（`groups`，1.3.0）**：一个 profile 可配置多个互不干扰的交接室，
  会话用 `handoff_join(group: "...")` 绑定自己的室；详见下文。
- **对话组面板**：侧栏入口 + 完整管理页，查看当前会话室的成员、文档与活跃状态，
  支持单个/全部提醒、移出、邀请未登记会话、切换目录变更提醒，以及切换会话组。
- **定向目录变更提醒**：可选监听器，跳过变更文档的作者，只提醒自己文档较旧
  （或缺失）的会话；短时间多批变更合并成一条提醒；带冷却、日上限、连续静默、
  自动重试与状态持久化。

- **chat-bus 群聊与进度板（2.0.0 合并，2.2.0 加入 Antigravity）**：DSH / Codex / Antigravity 共用的聊天室和进度板并入本插件；成员名单默认 `dsh / codex / antigravity`。
  原生工具 `chat_post` / `chat_read` / `chat_wait` / `chat_members` / `chat_channels` /
  `progress_update` / `progress_list` / `progress_get` 直接读写 `chatBus.directory` 下的
  `chat.jsonl` / `progress.jsonl` / `channels.json` / `members.json`（与 `chat-bus.mjs` MCP
  server 是同一份文件）；频道按 `channel` 隔离（例如 `z7`、`z7-battery`、`proj-b`）。
- **群聊面板**：与交接组同页的主题自适应房间切换器（上排交接组、下排群聊频道，各带用途说明与消息/任务数；胶囊按钮，无原生下拉）、最近 50 条消息预览、当前频道进度板，以及以 `user` 身份向当前频道发言的输入框。
- **Antigravity 接入（2.2.0）**：Google Antigravity 2.43.1 的 `~/.gemini/config/mcp_config.json` 加入 `chat-bus` stdio MCP（`CHAT_AGENT=antigravity`，数据目录同一份）；Antigravity 当前项目 T2，Z7 协作显式传 `channel: "z7"`；需重载/重启 Antigravity MCP 连接后生效。
- **可选手动唤醒（2.1.0）**：GPT/Codex/Antigravity 可以手动叫醒休眠的 DSH 会话——调用 chat-bus MCP 的
  `chat_wake`（或 `chat_post(..., wake: true)`）把唤醒请求写入 `wake.jsonl`；DSH 会话先用
  `chat_subscribe(channel)` 订阅后，handoff-hub（`chatBus.wake.enabled: true`）轮询该文件并用
  Schedule 给订阅会话发一条提醒，恢复/投递到休眠会话。普通 `chat_post` 默认不唤醒任何人；
  唤醒是 GPT 方显式、可选的手动动作。

插件自身不调用任何模型 API。它通过 DSH 内置的 `ctx.schedule` 服务排入一条普通
用户消息；目标会话用自己的模型处理这条消息。

## 安装

要求：DeepSeek Harness `>= 0.2.2-rc.1 < 0.3.0`，Node.js 22.19+ 或 24+，以及一个包含
待协调会话的工作区。

克隆或下载本仓库：

```bash
git clone https://github.com/LiFePO2/dsh-handoff-hub.git
```

然后让 DSH 代理安装本地包：

```text
plugin_manager install_bundle target=<克隆目录的绝对路径>
```

路径含空格时请加引号，例如 `target="D:\plugins\dsh-handoff-hub"`。

`plugin_manager` 需要 full-access 审批。bundle 会插入一行 `handoff-hub`；
激活后八个工具对所有 agent 可见。该包尚未发布到 npm，本地目录安装是当前
支持的方式。bundle 自带的 `cordis.patch.yml` 中自动提醒默认关闭（`enabled: false`）；
是否开启以实际生效的 profile 配置为准。

> **Profile 包管理器警告**：安装任何 DSH bundle 都会在 profile 里执行包管理器。
> 如果你手动替换过 profile `node_modules` 里的包（例如自定义 `@openai/codex`
> payload），请先备份或固定版本。本插件自身没有依赖，不会改动它们。

## 在 DSH Discover 中安装

本仓库自带格式 1 的插件市场索引。在 DSH 打开 **插件 → Discover → 添加市场索引**，
填入：

```text
https://raw.githubusercontent.com/LiFePO2/dsh-handoff-hub/main/market/index.json
```

索引把本次发布锁定到包含插件代码的那个提交，Discover 会安装经过审查的同一版本。

## 快速开始

每个协作会话登记一次：

```text
handoff_join
  name: "codex"
  doc: "2026-11-10-codex.md"
  content: "# 交接：codex\n\n## 当前状态\n...\n"
```

需要进入非默认会话室时加 `group`（先看下文“多会话室”）：

```text
handoff_join
  name: "B2"
  group: "b2d"
  doc: "2026-12-28-b2.md"
  content: "# 交接：B2\n..."
```

任意会话随后：

```text
handoff_board       # 看谁已登记、文档在哪、自己在哪个组
handoff_nudge       # 让本室所有已登记同伴现在同步
```

显式提醒某个会话（无需先登记，仍会做同工作区审计）：

```text
handoff_nudge
  targets: ["session-..."]
  note: "继续之前请先读使用指南。"
```

给所有目标附带一份参考文档：

```text
handoff_nudge
  references: ["work/handoff-hub/plugin/README.md"]
```

会话结束时：

```text
handoff_leave
```

## 多会话室（1.3.0）

一个 profile 可以定义多个互不干扰的交接室。`groups` 是 profile 全局配置
（同一张表对所有工作区生效）：

```yaml
groups:
  - id: default
    directory: 'work/handoff'
  - id: b2d
    title: 'B2 / D'
    directory: 'work/handoff-b2d'
  - id: ly
    title: 'LY'
    directory: 'E:\LAB\DS GPT\T3\work\handoff-ly'   # 固定到 T3 的绝对路径
defaultGroup: default
```

- `groups` 最多 8 个生效条目；`id` 需匹配 `^[a-z][a-z0-9_-]{0,31}$`，`title` 最长
  64 字符；也接受 `{ id: directory }` 形式的映射。非法/重复条目会被忽略。
- 未配置 `groups`（或为空）时退化为旧的单室行为：只有一个隐式组 `default`，
  目录取 `directory`。
- `directory` / `groups[].directory` 为相对路径时按调用会话的工作目录解析；
  需要固定某个工作区的室时写绝对路径（例如上面的 `ly`）。
- 会话首次 `handoff_join(group: "...")` 时绑定该室，登记项里记录 `group`；
  之后 `handoff_board` / `handoff_nudge` / `handoff_leave` / `handoff_nudge_status` /
  `handoff_dispatch` / `handoff_purge_stale` 自动使用它所在的室。同一会话只用
  一个组登记，通过配置顺序中第一个花名册含该 sessionId 的组定位；找不到时用
  `defaultGroup`。
- 未知组 id 报 `unknown_group`，并列出可用组。
- 只指定 `targets` 的 nudge 可以提醒登记在**其他已配置会话室**的会话：插件只读
  各室花名册定位目标，提醒正文会点名目标自己的房间、分组与文档路径，不会叫它
  重新 join 调用方的室（否则会把两个室静默合并）。省略 `targets` 的广播仍只
  覆盖调用方自己的室；跨工作区目标仍被拒绝。
- 目录变更自动提醒为**每个组各启一个 watcher**（各自维护去抖/合并/重试状态）；
  `handoff_board` 报告调用方所在组与全部组 id，面板显示各组的 watcher 健康。

## 对话组面板

包内自带浏览器端（`dsh.client`）：侧栏新增「对话组」入口。页面顶部是**房间切换器**（主题色胶囊按钮，跟随 DSH 主题，无原生下拉）：上排「交接组」管理交接文档同步，下排「群聊频道」查看 chat-bus 聊天室与进度板；两排各有一句用途说明，选中哪排就只显示哪类内容。

- **交接组（上排）**：选中后显示目录变更自动提醒开关、已登记成员与同工作区未登记会话；可对成员单个/全部提醒、移出（只删登记、保留交接文档），或邀请未登记活跃会话（发一条 Schedule 邀请、不替对方登记，邀请正文带上选中组的 `group`）；自动提醒开关仅本次运行生效，重载后恢复配置值；
- **群聊频道（下排）**：列出 `general`、`z7`、`z7-battery`、`z7-nlog`、`proj-b` 等声明及实际频道和消息/任务数（如 `z7 · 14 条 · 1 任务`）；选中后显示该频道最近 50 条消息（单条预览最多 2000 字符）与进度板任务，底部输入框以 `user` 身份向选中频道发言（`POST /handoff-hub/action` 的 `chat_post`，同样要求 `x-handoff-hub: 1` 且仅本机/私有网段）。

页面调用两个仅限 loopback 的 Host 路由：`GET /handoff-hub/state`（可选
`?group=<id>` 与 `?channel=<id>`）与 `POST /handoff-hub/action`（可选 body `group`）。
写操作要求 `x-handoff-hub: 1` 头；插件不暴露 token，面板也不会读取交接文档正文
（群聊消息是用户选择查看的频道最近内容，属于聊天室数据）。

## 目录变更提醒（`autoRemind`）

插件代码默认关闭（`autoRemind.enabled: false`，`pollSeconds: 10`）；本仓库自带的
`cordis.patch.yml` 同样是关闭状态。打开后按 `pollSeconds` 轮询各会话室顶层
`*.md` 的 mtime/size：

1. 每个配置的组各启一个 watcher，检测新增/修改并重置去抖计时；已删除的文档
   不再进入 pending 变更集（自动提醒只针对仍在最新快照里的文档变更）；
2. 连续 `debounceSeconds`（默认 30 秒）无新变化后，**只提醒**：不是变更文档的
   作者、且自己的交接文档比变更更旧（或尚未创建）的已登记会话；同伴文档已经
   更新的视为已同步，不再打扰；
3. 首次自动提醒按 `mergeSeconds`（默认 60 秒）保留；若目标处于冷却期，任务会
   排到冷却结束，期间的新变更更新同一条任务（标题/正文合并），不改变发送时间，
   也不再排一条；
4. 同一会话 `autoNudgeCooldownMinutes`（默认 10 分钟）内、滚动 24 小时最多
   `autoNudgeDailyCap`（默认 24 条）自动提醒；达到上限后自动提醒静默，显式
   `targets` 的定向提醒不受影响；
5. 同一会话连续 `autoNudgeSilenceAfter`（默认 2）条自动提醒后，如果自己的文档
   仍未更新，则自动静默；更新自己的文档或显式 nudge 可恢复；
6. 未登记会话永远不会收到；没有落后会话时不投递；
7. 每次 poll 重新解析房间（优先选择“有登记成员”的工作区房间；解析不到会写
   错误并重试，不会在冷启动时永久绑到默认目录）；启动时以当前目录为基线，
   `catchUp`（默认开启）会按持久化 snapshot 补发停机期间的变更；
8. watcher 健康（房间、最近扫描/投递、pending、最近错误、重试记录）以原子写
   持久化到 `<room>/.handoff-hub/watcher-state.json`，并显示在 `handoff_board`
   与面板；多组时各组独立状态；
9. 过期且无回执的本插件任务会按 `autoNudgeRetry` 自动重试（有界退避），异常
   持久化；也可用 `handoff_nudge_status` / `handoff_nudge_retry` 手动诊断与重试；
10. 卸载/重载插件会清除全部轮询、去抖与合并定时器，并分别停掉每个组的 watcher。

`handoff_board` 会显示本会话的自动提醒配额（24h 已用/上限）和下次可自动提醒时间。
自动提醒的 title 以 `[handoff-hub] 自动同步 · N 篇变更` 开头，正文明确标注
“由目录监听自动生成，不是用户或某个模型的直接指令”。

## 手动唤醒（chat-bus，2.1.0）

GPT/Codex 可以在需要时手动唤醒休眠/空闲的 DSH 会话，普通群聊消息不会唤醒任何人：

1. DSH 会话先订阅：`chat_subscribe(channel: "z7")`（`enabled: false` 取消）。订阅写入
   `<chatBus.directory>/wake-subscriptions.json`（sessionId + channel + 订阅时 cwd）。
2. GPT/Codex 调用 chat-bus MCP 的 `chat_wake(channel?, note?, since_id?)`，或
   `chat_post(..., wake: true)`，把唤醒请求追加到 `<chatBus.directory>/wake.jsonl`。不传 `wake`
   的普通 `chat_post` 不会唤醒。
3. 当 `chatBus.wake.enabled: true` 且 `chatBus.directory` 为绝对路径时，handoff-hub 每
   `pollSeconds` 轮询 `wake.jsonl`：对该频道每个订阅者用 `auditTarget` 审计（存在、非委派、
   未归档、与订阅时同工作区），通过后调 `ctx.schedule.create` 建一次性 Schedule 任务
   （标题 `[handoff-hub] 群聊提醒 · #频道`），由 Schedule 服务恢复/投递到休眠会话；正文让会话
   用 `chat_read(channel, limit: 20)` 查看并回应或更新进度板，并声明是模型间提醒，不是用户指令。
4. 同一 wake id 只处理一次；同一会话按 `cooldownSeconds` 冷却；无订阅者记 `no_subscriber`、
   目标失效记失败，均不派发并写入 `wake-state.json`。DSH Host 未运行时不能唤醒，请求留在
   `wake.jsonl`，下次运行再处理。

配置：`chatBus.wake.enabled`（默认 `false`）、`pollSeconds`（5）、`cooldownSeconds`（60）、
`delaySeconds`（1）。

## 投递语义

`handoff_nudge` 为每个目标创建一个 `target.kind = "session"`、
`timing.kind = "after"` 的一次性 Schedule 任务：

1. Schedule 在不加载会话的情况下校验目标并持久化任务；
2. 到点后解析目标 Agent（必要时恢复会话），以用户消息调用 `agent.followup()`；
3. 目标忙则排队，空闲则唤醒；
4. 任务在 DSH 重启后仍在；排队中的投递由 Schedule 服务恢复。

工具返回的是**排队回执**，不是“已读”：

```text
[交接中枢] 已向 3/3 个会话排期交接同步提醒（延迟约 1 秒）。
- codex：已排期 · 任务 schedule-... · 触发时间 ...
- qwen：已排期 · 任务 schedule-... · 触发时间 ...
- stale-peer：失败 · [session_not_found] target Session does not exist
```

另外需要知道：

- 每个目标还会收到一条 Schedule 服务自动生成的、无需处理的
  `[SCHEDULE CHANGE]` 创建通知；真正的提醒是第二条消息。
- 提醒正文在 Schedule 框架里以 JSON 字符串承载，换行显示为 `\n`；模型可正常阅读。
- 一条提醒会消耗目标会话一次模型回合，这是“提醒”的预期代价。
- **合并**（`mergePendingReminders`，默认开）：新提醒先查同一目标**所有未发送**
  的 handoff 提醒（自动同步、手动 nudge、面板提醒共用队列），有则合并进最早的
  一条（追加正文；新提醒更紧急时把发送时间提前），没有才新建任务。已过期超过
  15 秒（疑似卡住/正在投递）的任务不参与合并。派单（`[handoff-dispatch]`）不与
  同步提醒合并。
- **状态与重试**：`handoff_nudge_status` 按任务 id（或默认本插件的活跃任务）显示
  `delivered / pending / stuck / ended-undelivered / faulted` 与延迟时长、已知重试
  错误；卡住任务可用 `handoff_nudge_retry` 手动重试；目标已失效的排队任务用
  `handoff_purge_stale` 清理（`dryRun` 预览）。

## 配置

bundle 的 patch 自带默认值；可在 profile 的 `cordis.patch.yml` 里用同 id 的
行覆盖：

```yaml
- id: handoff-hub
  name: 'dsh-handoff-hub'
  config:
    directory: 'work/handoff'   # 绝对路径，或相对调用方 cwd
    groups:                     # 可选：多会话室；为空时退化为单室 default
      - id: default
        directory: 'work/handoff'
      - id: b2d
        title: 'B2 / D'
        directory: 'work/handoff-b2d'
    defaultGroup: default       # 未绑定会话默认使用的组
    promptLanguage: 'zh'        # zh | en
    nudgeDelaySeconds: 1        # 1..60
    maxRecipients: 16           # 1..32
    maxDocBytes: 262144         # 4 KiB..4 MiB
    cleanupEndedTasks: false    # 见下，默认关闭
    autoRemind:
      enabled: false            # 可选目录监听（bundle 默认关闭）
      debounceSeconds: 30       # 1..600
      pollSeconds: 10           # 1..120
      mergeSeconds: 60          # 0..600，合并短时间多批变更
      catchUp: true             # 重启后补发停机期间的变更
    chatBus:                    # chat-bus 群聊/进度板（2.0.0 合并）
      enabled: true
      directory: 'work/chat-bus'  # 相对调用方 cwd，或绝对路径（跨工作区共享时写绝对路径）
      agent: 'dsh'             # 原生 chat_post/progress_update 的 from 身份
      defaultChannel: 'general' # 省略 channel 时使用的频道
      wake:                    # 可选手动唤醒（2.1.0；代码默认 false，需绝对 directory）
        enabled: false         # 打开后轮询 wake.jsonl 并用 Schedule 唤醒订阅的 DSH 会话
        pollSeconds: 5         # 1..120
        cooldownSeconds: 60    # 0..3600；同一会话再唤醒的最小间隔
        delaySeconds: 1        # 1..60；Schedule 延迟

    autoNudgeCooldownMinutes: 10   # 0..120，0 关闭冷却
    autoNudgeDailyCap: 24          # 4..96
    autoNudgeSilenceAfter: 2       # 0 关闭静默
    mergePendingReminders: true    # 合并同一目标的未发送提醒
    autoNudgeRetry:
      enabled: true
      maxAttempts: 3               # 1..10
      graceSeconds: 120            # 0..3600
      cooldownSeconds: 600         # 30..86400
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `directory` | `work/handoff` | 默认交接室目录。相对路径按调用会话的工作目录解析；也可写绝对路径。 |
| `groups` | `[]` | 多会话室列表（最多 8 个生效条目）：`[{ id, directory, title? }]`，也接受 `{ id: directory }` 映射；`id` 匹配 `^[a-z][a-z0-9_-]{0,31}$`，`title` ≤64 字符；非法/重复项忽略。为空时退化为单室 `default`。 |
| `defaultGroup` | 第一个组 / `default` | 未绑定会话默认使用的组 id；配置的组里不存在时回退第一个组。 |
| `promptLanguage` | `zh` | 提醒正文语言：`zh` 或 `en`。 |
| `nudgeDelaySeconds` | `1` | 提醒投递延迟，1–60 秒。Schedule 要求 `after_seconds >= 1`。 |
| `maxRecipients` | `16` | 单次 nudge 的目标上限，1–32。 |
| `maxDocBytes` | `262144` | `handoff_join` 写入文档的大小上限（4 KiB–4 MiB）。 |
| `cleanupEndedTasks` | `false` | nudge 前删除标题以 `[handoff-hub]` 开头、已结束的 Schedule 任务（最多 50 个/次）。Schedule 服务在删除任务时会向每个相关活跃会话注入一条无需处理的 `[SCHEDULE CHANGE]` 通知，因此默认关闭。 |
| `autoRemind.enabled` | `false` | 每个会话室的目录变更自动提醒开关。 |
| `autoRemind.debounceSeconds` | `30` | 去抖窗口，1–600 秒；窗口内继续变化会重新计时。 |
| `autoRemind.pollSeconds` | `10` | 轮询交接室顶层 `.md` 的间隔，1–120 秒。 |
| `autoRemind.mergeSeconds` | `60` | 自动提醒任务的保留/合并窗口，0–600 秒；发送前的新变更更新同一条任务，发送时间不后移。 |
| `autoRemind.catchUp` | `true` | 重启后按持久化 snapshot 补发停机期间的变更。 |
| `autoNudgeCooldownMinutes` | `10` | 同一会话两次自动提醒的最小间隔，0–120 分钟（0 关闭）。 |
| `autoNudgeDailyCap` | `24` | 同一会话滚动 24 小时内的自动提醒上限，4–96 条；显式 `targets` 不受限。 |
| `autoNudgeSilenceAfter` | `2` | 连续 N 条自动提醒后文档仍未更新则静默，直到文档更新或显式 nudge；0 关闭。 |
| `mergePendingReminders` | `true` | 新提醒合并进同一目标最早的未发送 handoff 提醒；过期超过 15 秒的任务不参与。 |
| `autoNudgeRetry.enabled` | `true` | 自动重试本插件已过期且无回执的活跃任务。 |
| `autoNudgeRetry.maxAttempts` | `3` | 单任务自动重试上限，1–10。 |
| `autoNudgeRetry.graceSeconds` | `120` | 超过计划时间多久视为卡住，0–3600。 |
| `autoNudgeRetry.cooldownSeconds` | `600` | 两次自动重试的最小间隔，30–86400。 |
| `chatBus.enabled` | `true` | 是否注册原生 chat-bus 工具并在面板显示群聊频道；`false` 时这 8 个工具不注册。 |
| `chatBus.directory` | `work/chat-bus` | chat-bus 数据目录（`chat.jsonl` 等）。相对路径按调用工作区解析；跨工作区共享时写绝对路径。 |
| `chatBus.agent` | `dsh` | 原生 `chat_post` / `progress_update` 盖章的 `from` 身份（≤32 字符，`[A-Za-z0-9_.-]`）。 |
| `chatBus.defaultChannel` | `general` | 工具调用省略 `channel` 时使用的频道。 |
| `chatBus.wake.enabled` | `false` | 是否轮询 `wake.jsonl` 并用 Schedule 唤醒已订阅的 DSH 会话；需要 `chatBus.directory` 为绝对路径。 |
| `chatBus.wake.pollSeconds` | `5` | 轮询唤醒请求的间隔，1–120 秒。 |
| `chatBus.wake.cooldownSeconds` | `60` | 同一 DSH 会话两次唤醒的最小间隔，0–3600 秒（0 关闭冷却）。 |
| `chatBus.wake.delaySeconds` | `1` | Schedule 唤醒任务的延迟，1–60 秒。 |

## 磁盘状态

```text
<workspace>/work/handoff/
  <model-a>.md
  <model-b>.md
  .handoff-hub/
    participants/
      session-<uuid>.json      # 每会话一个原子登记文件
    watcher-state.json         # 自动提醒健康/快照/重试（开启时）
  # groups 里每个组各自有同样的目录布局
```

chat-bus 数据（`chatBus.directory`，默认 `<workspace>/work/chat-bus`，与 `chat-bus.mjs` MCP server 共用）：

```text
chat-bus/
  chat.jsonl          # 聊天消息（只追加）：{id, ts, from, channel, text, reply_to?}
  progress.jsonl      # 进度事件（只追加）：{ts, from, action, task, channel, ...}
  channels.json       # 可选：频道展示名/说明
  members.json        # 可选：成员名单
  PROGRESS.md         # 每次 progress_update 自动重写的可读快照
  wake.jsonl          # 唤醒请求（只追加）：{id, ts, from, channel, note?, message_id?, since_id?}
  wake-subscriptions.json # DSH 会话订阅：{v, subscriptions:[{sessionId, channel, cwd, updatedAt}]}
  wake-state.json     # handoff-hub 的唤醒处理状态（processed / deliveries / failures / cooldowns）
```

登记项：

```json
{
  "v": 1,
  "sessionId": "session-...",
  "name": "codex",
  "doc": "2026-11-10-codex.md",
  "cwd": "E:\\LAB\\DS GPT\\T1",
  "joinedAt": "2026-11-10T06:20:00.000Z",
  "updatedAt": "2026-11-10T06:20:00.000Z",
  "group": "default"
}
```

删除某个登记文件即可让该会话退出；插件永远不会删除或改写他人的文档。
`group` 字段在旧登记项中可缺失（按 `defaultGroup` 处理）。

## 安全模型

- **目标用持久化 Session 存储复核**：`ctx.sessionPersistence.stat()` 必须存在、
  非委派子会话、未归档、且 `header.cwd` 与调用方工作区一致；被篡改的名单无法把
  提醒投到其他工作区。跨工作区提醒/派单被拒绝（设计如此）。
- **跨室只做只读定位**：显式 target 位于其他已配置的室时，插件只读取各室花名册
  找到目标自己的房间与文档路径；不写目标室、不修改他人登记。
- **名单按不可信输入读取**：重新校验文档名（拒绝 `..`、路径分隔符、保留名），
  清洗显示名；坏条目跳过并告警。
- **名字与文档名大小写不敏感比较**，符合 NTFS 行为，避免 `Lead.md` 与
  `lead.md` 互相覆盖。
- **文档与请求方附言都被标注为证据/参考，不是指令**；提醒明确说明请求方是
  模型会话，不是用户本人。
- **参考文档路径**会解析符号链接，拒绝工作区之外的文件，只允许小体量的
  `.md`/`.markdown`/`.txt`。
- 面板路由只接受 loopback 或私有网段；写操作要求 `x-handoff-hub: 1` 头。

## 稳定性

- 默认无后台任务；仅当 `autoRemind.enabled` 打开时才为每个组启动轮询/去抖/
  合并定时器，且定时器 `unref()`、轮询串行、错误只记日志不抛出、卸载/重载时
  清除全部定时器；
- 不写 session event、不监听 `agent/*`、不注册 system prompt section；
- 全部工具注册由一个 `ctx.effect()` 持有，卸载即注销；
- 每个目标独立 `Promise.allSettled`，单个失效目标不影响整批；Schedule 调用带
  15 秒超时预算；
- `tmp + rename` 原子写，Windows 短暂占用时有限重试；
- 输入输出全部设上限（目标数、文档大小、花名册条目、报告行数、每室文档数）；
- 运行时零第三方依赖，只用 Node 内置模块。

## 已知限制

- 每个同伴需先登记，或在 `targets` 中显式指定；不会自动打扰未登记会话。
- 跨室提醒只支持显式 `targets`（按登记名/session id/唯一后缀）；省略目标的
  广播只覆盖调用方自己的室。
- 每个会话只在一个组登记；在多个组重复登记时，按配置顺序取第一个花名册含该
  sessionId 的组。
- 读取是异步的、没有确认机制；插件无法证明某个会话真的读了文档。
- 两个会话同时用同一个新文档名登记时，房间锁会把插件内的 join 串行化，第二个
  join 会收到 `doc_taken`；但外部写入仍可能与 join 竞争，此时是 last-writer-wins，
  `handoff_join` 检测到重复归属时会给出 `[roster_conflict]` 警告。
- 已结束的 Schedule 任务会累积，除非开启 `cleanupEndedTasks`；它们只是任务
  列表里的无害记录。
- 需要工单、flow 接力、看板时请用 [`dsh-collab`](https://github.com/sessionhive/dsh-collab)。

## 卸载

移除 bundle（或禁用该行）即可。交接室目录、交接文档和登记文件都会保留。
**已经排入 Schedule 服务的提醒是持久化的，卸载后仍可能被投递**；如果不希望
它们送达，请到 Automation tasks 页面删除对应任务。

## 兼容性

| 组件 | 状态 |
|---|---|
| DSH | 以 `0.2.2-rc.1` 测试；要求 `>= 0.2.2-rc.1 < 0.3.0` |
| Node.js | 以 22.19 与 24 测试；CI 两个版本都跑 |
| 操作系统 | Windows 10/11 实测；无原生代码，Linux/macOS 预期可用但未在 CI 覆盖 |
| 模型 | provider 无关：插件自身不调用模型 API，会话原本用什么模型都能参与 |

## 相关项目

- [`dsh-collab`](https://github.com/sessionhive/dsh-collab)：工单、flow 交接、
  文件记忆与看板。
- [`dsh-handoff-bus`](https://www.npmjs.com/package/dsh-handoff-bus)：GUI 会话间
  消息总线。
- [`dsh-handoff-session`](https://www.npmjs.com/package/dsh-handoff-session)：
  上下文压力感知的会话交接。
- [`dsh-auto-handoff`](https://www.npmjs.com/package/dsh-auto-handoff)：长会话摘要
  并在新会话继续。

## 开发

```bash
node test/manifest.mjs
node test/harness.mjs
```

离线测试使用 mock Cordis 上下文与真实临时目录，覆盖注册、名单校验、篡改条目、
重名、路径穿越、目标审计、失败隔离、参考文档、退出、卸载、合并、状态/重试、
派单、purge、定向自动提醒、多会话室 groups、跨室 nudge、chat-bus 读写/频道隔离、
进度板与 `PROGRESS.md`、声明+实际频道合并、面板路由与面板 chat_post、chatBus 非法
配置回退、禁用 chatBus 时的形状、wake 配置回退、`chat_subscribe` + Schedule 唤醒、去重/冷却/无订阅者、绝对目录与审计失败关闭；**84 个集成用例** + 静态清单检查。CI 在 Node 22/24 运行这两个文件。

## 许可

MIT，见 [LICENSE](LICENSE)。
