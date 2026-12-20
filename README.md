# qq-cli

一个运行在终端里的 QQ 聊天客户端，默认基于 [Milky](https://milky.ntqqrev.org/) 协议（同时兼容 OneBot v11）连接 QQ 协议端，使用 Ink 渲染交互式 TUI。

![qq-cli 默认 agy 风格预览](docs/previews/ui-agy.svg)

## 产品定位

qq-cli 的界面目标是做成一个低干扰的终端消息工作台，而不是传统聊天软件。视觉方向参考 Codex、OpenCode、IRC 和日志面板：暗色、紧凑、文本优先、命令驱动，让 QQ 会话自然融入日常终端工作流。

设计上优先降低社交软件特征：

- 消息以结构化日志流展示，不使用聊天气泡
- 会话名、群名和联系人信息保持克制，避免在第一眼形成强聊天软件识别
- 图片、回复、@、语音、视频等 CQ 段压缩为短标签，例如 `[image]`、`[reply]`
- 输入区使用 composer / prompt 风格，保持类似 CLI 工具的操作感
- 常用操作通过 `/session`、`/contacts`、`/groups`、`/friends` 等命令完成

这个定位服务于一个实际使用场景：在工作环境里保持消息可读、可回、可切换，同时尽量让界面看起来像普通终端生产力工具。

## 功能

- 通过统一的 `ProtocolClient` 协议层连接 QQ 协议端，将 **Milky** 作为一等公民（支持 HTTP `/api` + WebSocket / SSE `/event`），同时兼容 **OneBot v11** 正向 WebSocket
- 加载好友列表和群列表
- 发送私聊和群聊文本消息
- 在群聊最近 10 条消息中检测重复内容，并通过 `/echo` 复读最新的重复消息
- 通过 `/faces` 按需探测、浏览并插入适配器提供的自定义表情
- 在群聊 composer 中通过 `@` 触发群成员提及候选
- 通过 `/audio <path>`（或 `/record <path>`）发送独立语音消息，支持 `~`、相对路径、`file://` 和 Tab 路径补全
- 接收并展示私聊、群聊消息
- 每个会话独立保留最近 500 条消息；活跃群聊只淘汰自己的旧记录，不影响其他会话。此限制仅作用于客户端内存，不删除 QQ 服务端记录。未读数继续累计，提及标记只统计保留的消息。
- 被群成员 `@` 或回复当前账号的消息时，通过 cmux 发送提醒
- 在会话切换面板和状态栏单独显示收到的提及数量
- 使用 `/session` 临时会话面板切换聊天
- 在会话面板中显示未读数和最近消息摘要
- 进入会话时清除该会话的未读和提及标记；当前会话收到的新消息不累计待处理计数
- 压缩 CQ 消息段，例如图片、回复、@、语音、视频等，避免长协议串挤压界面
- 可选展开图片引用或在支持的终端中显示图片缩略图
- 底部 boxed composer 输入框，适合持续对话操作
- JSON 日志落盘，便于排查协议连接与 API 问题

## 技术栈

- [Ink](https://github.com/vadimdemedes/ink)：React for terminal
- [ink-text-input](https://github.com/vadimdemedes/ink-text-input)：终端文本输入
- [ink-picture](https://github.com/endernoke/ink-picture)：终端图片渲染
- [ws](https://github.com/websockets/ws)：WebSocket 客户端
- TypeScript

## 环境要求

- Node.js 18 或更高版本
- npm
- 一个支持 Milky（推荐，如 LLBot Milky 插件、Lagrange.Milky）或 OneBot v11 正向 WebSocket（如 NapCat、LLBot）的 QQ 协议端

## 安装

```bash
npm install
```

安装脚本会为锁定的 Ink 7.1.0 应用有界文本缓存补丁；`dev`、`build`、`start` 和 `test` 也会在运行前检查并确保补丁已生效。升级 Ink 时需要同步更新补丁脚本中的精确版本与源码校验。

## 启动

启动时会读取当前目录的 `.env`，已有环境变量优先。

协议选择优先级：

1. 启动参数 `--protocol milky` / `--protocol onebot11`（别名：`onebot`、`ob11`）
2. 环境变量 `QQ_CLI_PROTOCOL`
3. 若配置了 `MILKY_URL`，使用 Milky
4. 若未配置 `MILKY_URL` 但配置了 `ONEBOT_WS_URL`，自动回退到 OneBot v11
5. 均未配置时，默认使用 **Milky**（`http://localhost:3010`）

### Milky（默认，推荐）

```bash
MILKY_URL=http://127.0.0.1:3010 MILKY_ACCESS_TOKEN=your-token npm run dev
```

默认使用 WebSocket 连接 `/event` 接收事件；如需改用 SSE：

```bash
MILKY_URL=http://127.0.0.1:3010 MILKY_EVENT_TRANSPORT=sse npm run dev
```

（Lagrange.Milky 默认端口通常为 `3000`，LLBot Milky 插件默认端口通常为 `3010`。）

### OneBot v11（兼容模式）

```bash
ONEBOT_WS_URL=ws://127.0.0.1:3001 ONEBOT_ACCESS_TOKEN=your-token npm run dev
```

也可以显式指定协议：

```bash
npm run dev -- --protocol onebot11
```

休眠恢复：应用每秒检查一次运行间隔，发现间隔达到 15 秒时，会在进程内重新启动界面和连接，重新加载会话索引。重连后会自动打开休眠前的会话，加载最近消息并展示最新位置；账号变化或原会话不在索引中时不恢复。未发送草稿、未读计数和其他内存状态仍会清空，运行时设置重新读取启动配置；历史文件模式会回到启动位置。会话仅在当前进程内保留，退出后重新启动不会恢复。长时间进程暂停或系统时间向前跳变也会触发此处理，短于 15 秒的休眠不触发。

自定义表情在 Milky 下自动调用标准接口 `get_custom_face_url_list`；在 OneBot v11 下默认尝试调用 NapCat 的 `fetch_custom_face` 扩展接口，连接到提供不同接口名的 OB11 适配器时可以覆盖 action：

```bash
QQ_CLI_CUSTOM_FACE_ACTION=your_custom_face_action npm run dev
```

自定义表情面板默认请求最多 500 个表情，并把全量表情索引写入系统临时目录；缩略图按当前页面按需加载。可以通过 `QQ_CLI_CUSTOM_FACE_COUNT` 调整请求数量；在 `/faces` 面板中执行 `/faces refresh` 会清理临时索引并重新加载。

默认情况下图片消息仍压缩为 `[image]`。可以通过 `QQ_CLI_IMAGE_MODE` 修改图片显示模式：

```bash
QQ_CLI_IMAGE_MODE=off npm run dev
QQ_CLI_IMAGE_MODE=inline npm run dev
```

`off` 显示可点击的 `[image]`，`inline` 会在支持的终端中显示缩略图。也可以用 `Shift+Tab` 在两种模式间切换；`off` 时状态栏不显示图片模式。

内联预览会先生成不超过 560×400 像素的静态缩略图，终端图片缓存只解码缩略图；原始尺寸和格式仍用于布局与标签，同时最多处理两张图片，以降低大图和表情分页的内存峰值。图片链接仍指向原图。

消息之间默认不留空行。需要恢复更松散的间距时，可以设置 `QQ_CLI_MESSAGE_GAP=1`。

qq-cli 提供四套可切换的终端 UI，分别模仿常见的 AI 编程 CLI：

| 风格 | 外观 |
| --- | --- |
| `codex` | 仿 Codex CLI：自己的消息为 `›` 灰底提示块，其他消息为 `•` 列表 |
| `qoder` | 仿 Qoder CLI：黑底、绿色强调、`>` 提示符、无背景色块 |
| `claude_code` | 仿 Claude Code：橙色强调、圆角输入框；他人消息显示为 `● 名字(#id, 时间)` 加 `⎿` 正文，自己的消息为灰色 `> 正文` |
| `agy`（默认） | 仿 Antigravity CLI：低对比暗灰正文与 `▸ 名字 (#id · 时间)` 消息头、柔和蓝 `>` 提示符、上下细分割线输入框与右下角极简状态徽章 |

旧配置中的 `classic` 会被识别为 `codex`；`claude-code`、`claude` 等同于 `claude_code`；`antigravity`、`antigravity-cli` 等同于 `agy`。通过 `/ui` 命令即时切换并写入 `~/.qq-cli/config.json`；启动时优先级为 `--ui` 参数 > `QQ_CLI_UI` 环境变量 > 配置文件 > `agy`：

```bash
QQ_CLI_UI=agy npm run dev
npm run dev -- --ui agy
```

```text
/ui               # 按 codex → qoder → claude_code → agy 循环切换
/ui agy           # 直接指定风格
```

Claude Code 和 Antigravity CLI 原版的消息块之间有空行，想更像的话可以搭配 `QQ_CLI_MESSAGE_GAP=1` 使用。

### 界面预览

以下预览图均基于脱敏模拟数据通过真实 Ink 组件渲染生成（可通过 `FORCE_COLOR=3 npx tsx scripts/generate-ui-previews.tsx` 重新生成）：

| `agy`（默认） | `agy` 欢迎页 |
| --- | --- |
| ![agy 风格](docs/previews/ui-agy.svg) | ![agy 欢迎页](docs/previews/ui-agy-welcome.svg) |

| `claude_code` | `qoder` |
| --- | --- |
| ![claude_code 风格](docs/previews/ui-claude-code.svg) | ![qoder 风格](docs/previews/ui-qoder.svg) |

| `codex` | |
| --- | --- |
| ![codex 风格](docs/previews/ui-codex.svg) | |

如果在 cmux workspace 中运行，qq-cli 会把当前会话最新的一条消息写入 workspace description，显示在 cmux 侧栏标题下方；默认只在收到明确提及当前账号的消息时调用 `cmux notify` 发送提醒，`@全体成员` 不会触发。第一行显示会话和发送者，第二行开始显示压缩后的正文。短时间内连续到达的消息会合并，只保留最后一条待写入内容；正文最多保留约 512 个终端单元格，cmux description 最多显示 12 行。默认自动检测 cmux；需要关闭整个 cmux 集成时可以设置：

```bash
QQ_CLI_CMUX=off npm run dev
```

mention 模式同时控制 cmux 提醒和未查看 mention 计数。默认模式是 `direct`，包括明确 `@` 当前账号和回复当前账号发出的消息；设置为 `off` 可关闭 mention 提示和计数，设置为 `all` 才会把 `@全体成员` 也作为 mention：

回复优先从已加载的当前会话消息确认原发送者，未加载的原消息通过 OneBot `get_msg` 查询；查询失败或无法确认原发送者时，不会仅凭 reply 触发提醒。同一条消息同时包含 reply 和 `@` 时只计一次 mention。

```bash
QQ_CLI_CMUX_MENTION=off npm run dev
QQ_CLI_CMUX_MENTION=all npm run dev
```

运行期间也可以在 composer 中使用 `/mention direct`、`/mention off` 或 `/mention all` 修改，直接输入 `/mention` 可查看当前模式；应用重启后会重新读取 `QQ_CLI_CMUX_MENTION`。

如果需要清理旧版本遗留的 status，且 cmux CLI 不在 `PATH` 中，可以显式指定路径：

```bash
QQ_CLI_CMUX_PATH=/Applications/cmux.app/Contents/Resources/bin/cmux npm run dev
```

提醒仅针对运行期间新收到的消息，不会因为打开历史记录而重复触发；此前版本已经产生的 notification history 不会被新通道自动删除。

运行期间在非当前会话中新收到的 mention 会按当前模式单独累计为 `mention`，不会和 `unread` 合并；`direct` 统计明确 `@` 当前账号或回复当前账号的消息，`all` 也统计 `@全体成员`，`off` 不统计 mention；消息仍会计入普通 `unread`。打开 cmux 提醒只负责聚焦对应 workspace，不会自动切换 qq-cli 会话。

在会话选择器中真正进入某个会话后，该会话已有的 `unread` 和 `mention` 会一起清除；选择器中仅移动高亮不会清除状态。composer 和选择器顶部显示的是所有会话的合计数，因此进入一个会话后仍显示数字时，表示其他会话还有待处理消息。

## 本地历史复现

可以把指定群的当前聊天记录和图片保存到 `.local/history/`，用于稳定复现渲染问题：

```bash
npm run history:capture -- --group uye群 --count 50 --output .local/history/uye-group.json
```

抓取命令会读取项目根目录的 `.env`，也支持已有的 `ONEBOT_WS_URL` 和 `ONEBOT_ACCESS_TOKEN` 环境变量。记录文件和图片资源位于已忽略的 `.local/`，不会提交聊天内容。

使用同一个聊天页组件直接渲染记录，不会连接 OneBot：

```bash
npm run dev -- --history .local/history/uye-group.json --offset 0 --image-mode inline
npm run dev -- --history .local/history/uye-group.json --offset 12 --image-mode inline
```

静态模式支持 `↑`、`↓`、`PageUp`、`PageDown`、`End` 和 `Shift+Tab`，按 `Esc` 或 `q` 退出。还可以通过 `--message-gap <行数>` 固定消息间距。

## 使用 NapCat

仓库里提供了一个基础的 `napcat-docker-compose.yaml`：

```bash
NAPCAT_UID=$(id -u) NAPCAT_GID=$(id -g) \
  docker compose -f napcat-docker-compose.yaml up -d
```

该 compose 会暴露：

- `3000`
- `3001`
- `6099`

NapCat 的配置、插件和 QQ 登录数据会分别保存在：

```text
.container-data/napcat/config
.container-data/napcat/plugins
.container-data/napcat/qq
```

这些目录只用于本机运行并已加入 `.gitignore`。删除容器不会删除其中的数据；如需清空 NapCat 的本地状态，请先停止容器，再手动删除 `.container-data/napcat`。

具体 NapCat 登录、OneBot v11 配置和 WebSocket 端口设置，请以你的 NapCat 控制台配置为准。确保 qq-cli 使用的 `ONEBOT_WS_URL` 指向 NapCat 的 OneBot v11 正向 WebSocket 地址。

## 常用命令

在 qq-cli 输入框中使用：

| 命令 | 说明 |
| --- | --- |
| `/session` 或 `/s` | 打开会话选择面板 |
| `/session <名称或 ID>` | 按名称或 ID 搜索并切换会话 |
| `/contacts [关键词]` 或 `/c` | 搜索所有联系人 |
| `/groups [关键词]` 或 `/g` | 搜索群聊 |
| `/friends [关键词]` 或 `/f` | 搜索好友 |
| `/images off\|inline` | 设置图片显示模式 |
| `/mention [direct\|off\|all]` | 设置 mention 模式和 cmux 提醒；默认统计 @ 当前账号和回复自己的消息 |
| `/faces [refresh]` | 加载并浏览自定义表情；`refresh` 清理临时索引后重载，按 Esc 返回 composer |
| `/audio <path>` 或 `/record <path>` | 发送独立语音消息；支持 `~`、相对路径、`file://` 和 Tab 补全 |
| `/echo` | 在当前群聊最近 10 条消息中找到最新的重复消息并发送 |
| `/reply <msgId>` | 设置当前会话的回复目标；消息头会显示可引用的 `#msgId` |
| `/ui [codex\|qoder\|claude_code\|agy]` | 查看或切换终端 UI 风格，选择会持久化到 `~/.qq-cli/config.json` |
| `/reload` | 重新加载登录信息、好友列表和群列表 |
| `/help` | 打开帮助面板 |
| `/exit`、`/quit` 或 `/q` | 正常退出 |

输入区支持多行草稿和自动折行，最多显示 5 行，超出后视口跟随光标滚动。粘贴的多行文本会保留换行，按 Enter 统一发送。

快捷键：

| 快捷键 | 说明 |
| --- | --- |
| `Enter` / `Shift+Enter` | 发送消息 / 在光标处换行 |
| `Esc` | 关闭面板或清空输入 |
| `?`（输入为空时） | 打开命令与快捷键面板；中文输入法的全角 `？` 照常输入 |
| `Tab` / `Enter`（候选展开时） | 接受当前补全；支持命令、会话、消息 ID 和音频路径 |
| `↑` / `↓`（候选展开时） | 选择候选；回复和转发候选显示作者及消息预览 |
| `Esc`（候选展开时） | 关闭候选，保留输入；Tab 可重新打开 |
| `Shift+Tab` | 切换内联图片显示状态 |
| `↑` / `↓` | 在草稿中上下移动光标；输入为空时滚动历史；面板中移动选择 |
| `PageUp` / `PageDown` | 在会话面板中翻页；`PageUp` 到顶部时继续加载更早的消息 |
| `Cmd+←` / `Cmd+→` 或 `Ctrl+A` / `Ctrl+E` | 跳到输入栏的行首或行尾 |
| `Ctrl+F` | 在当前光标位置打开自定义表情面板；Enter 插入，Esc 返回 |
| `@` | 在群聊当前光标位置打开群成员候选；Enter / Tab 插入，Esc 关闭 |
| `Ctrl+C` / `Ctrl+Q` | 退出 |

补全在纯文本命令的输入末尾自动显示，最多占用 5 行。补全命令后可继续选择参数；完整命令和别名（如 `/groups`、`/g`）按 Enter 直接执行；输入尚未补完时，Enter 先填入候选，再按 Enter 执行。Tab 始终用于补全。移动光标到输入中间会收起补全。

## 界面说明

主界面不会常驻显示会话列表，保持类似 Codex/OpenCode 的对话流布局：

- 顶部显示连接状态、当前账号和当前会话
- 中间显示当前会话消息
- 底部是固定 composer 输入框
- 在群聊输入框中键入 `@` 可打开轻量 mention 面板，按昵称、群名片或 QQ 号筛选成员
- 群消息里的 `@` 优先显示群名片，其次显示昵称；成员索引不可用时保留 QQ 号
- 只有执行 `/session`、`/contacts`、`/groups`、`/friends` 时才显示临时会话选择面板

连接成功后会在后台加载服务端置顶会话（Milky 通过 `get_peer_pins` 原生获取，OneBot v11 自动降级）与可选的最近会话，并读取本地按账号保存的最近活跃时间缓存（`~/.qq-cli/recent-activity.json`），不阻塞好友和群列表。运行期间收发消息或打开会话拉取历史时会自动更新本地活跃时间。会话选择面板打开时使用当时已加载的置顶状态与最后消息时间生成排序快照（置顶会话优先并带有 `pin` 标记，其余按最近活跃时间倒序），并显示未读数和最近消息摘要。面板打开期间，新消息或后台索引更新不会移动会话位置；下次打开面板时再应用最新顺序。

## 日志

默认日志目录：

```text
./logs
```

可以通过 `QQ_CLI_LOG_DIR` 修改：

```bash
QQ_CLI_LOG_DIR=/tmp/qq-cli-logs npm run dev
```

日志文件按日期生成，格式类似：

```text
logs/qq-cli-2026-05-20.log
```

## 构建

```bash
npm run build
```

构建后运行：

```bash
npm start
```

## 排障

### 一直显示 Connecting 或 Reconnecting

检查：

- OneBot 端是否已经启动
- `ONEBOT_WS_URL` 是否正确
- NapCat 是否启用了 OneBot v11 正向 WebSocket
- access token 是否和 OneBot 端配置一致
- 端口是否被防火墙或容器网络拦截

### 能连接但没有联系人

检查 OneBot 端是否支持并允许调用：

- `get_login_info`
- `get_friend_list`
- `get_group_list`

也可以查看日志里的 API 返回和 retcode。

### 消息里出现 CQ 内容

qq-cli 会尽量把常见 CQ 段压缩成短标签，例如 `[image]`、`[reply]`。群里的 `@` 会结合成员列表显示为 `@群名片` 或 `@昵称`；如果成员列表接口不可用，则回退为 `@123456`。如果遇到未识别的 CQ 类型，会显示为 `[type]`，后续可以按需要继续补映射。

## 当前限制

- 目前主要支持文本发送；语音通过 `/audio` 或 `/record` 作为独立消息发送
- `QQ_CLI_IMAGE_MODE=inline` 或 `/images inline` 会尝试显示缩略图，效果取决于终端对 Kitty、iTerm2 inline image、Sixel 或字符 fallback 的支持
- 语音、视频等消息以摘要形式显示，不做媒体预览
- 历史消息不持久化；首次打开会话请求最近 20 条，`PageUp` 到顶部时再分批请求更早记录。历史分页依赖 NapCat 的 `get_group_msg_history` / `get_friend_msg_history` 扩展接口，不属于 OneBot v11 标准；可回溯范围取决于服务端保存的记录
- 会话列表来自 OneBot 好友列表和群列表，不包含更复杂的最近会话同步

### GIF 预览

开启 `/images inline` 后，GIF 使用静态首帧预览，沿用终端支持的高清图片协议。
消息列表不解码动画帧、不启动播放定时器，以避免逐帧重绘引起闪烁和输入卡顿。
动画目前仅用于独立实验：运行 `npm run gif:demo`
可查看本地演示，也可以用 `npm run gif:demo -- /绝对路径/example.gif` 预览自己的文件。
演示中按 `h` 对比自动高清和色块模式，按 `q` 或 Esc 退出。

当前播放间隔最短为 100ms（较快的 GIF 会放慢），组件卸载时停止播放。
动画帧最多保留 560×400 像素。超过 300 帧、单帧 400 万像素、总解码 4000 万像素
或编码帧缓存 16 MiB 的 GIF 使用静态预览。裁切中的图片沿用色块模式。
