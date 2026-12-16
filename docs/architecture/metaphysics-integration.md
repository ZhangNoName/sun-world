# Sun World 与观象的对接说明

Sun World 复用 `chinese-metaphysics-skill` 提供的 Python 命令 `metaphysics`。在终端运行时，引擎安装在使用者的机器上，返回完整 JSON。在网页发送 `/观象` 时，引擎安装在 Sun World API 的运行环境中，聊天窗口收到计算摘要。两条路径都通过标准输入传递 JSON。显式计算无需配置大模型，继续用自然语言追问时才调用聊天模型。

本文对应 2026-11-25 本地验证的实现。引擎源码版本为 `ceaba52`，Python 包版本为 `0.2.0`，引擎 JSON 协议为 `1.0`。本次对接尚未部署到生产环境。

## 一、从入口到引擎

```mermaid
flowchart TD
    CLI["使用者终端 · sun integrations run"] --> Adapter["Node.js 观象适配器"]
    Adapter -->|"模块名 + 标准输入 JSON"| Local["使用者机器上的 metaphysics"]
    Local -->|"完整引擎 JSON"| CLI
    Guide["工具箱 · /tools/metaphysics"] -->|"查询可用性"| Probe["Sun World API · 黄历探测"]
    Probe --> Engine["API 运行环境中的 metaphysics"]
    Guide -->|"探测通过后显示入口"| Chat["AI 对话 · /aigc"]
    Chat -->|"POST /ai/v1/runs/stream"| API["Sun World 聊天服务"]
    API -->|"显式 /观象 命令"| Engine
    Engine -->|"JSON 结果"| API
    API -->|"SSE 计算摘要"| Chat
    API -->|"自然语言追问及历史摘要"| Model["所选聊天模型"]
```

工具箱是一张使用说明页。公开连接器目录的 `GET /integrations/v1/connectors/metaphysics` 列出八项本机能力及输入字段，查询服务端能否计算则使用下文的可用性接口。观象自带的 Next.js 工作台独立运行，SQLite 档案、照片和工作台模型凭据均留在该工作台。

## 二、两种入口支持什么

终端中的能力名由引擎模块名加 `.calculate` 组成。聊天只开放下表列出的三种文本命令，其余模块可用本机 CLI 传入结构化参数。

| 本机 CLI 能力 | 用途 | 聊天命令示例 |
| --- | --- | --- |
| `bazi.calculate` | 排四柱，保留候选盘 | `/观象 八字 2005-12-23 08:37 Asia/Shanghai` |
| `iching.calculate` | 按六爻求本卦、动爻和变卦 | `/观象 易经 9 7 7 7 7 7` |
| `daily.calculate` | 查询指定日期的日辰资料，聊天取黄历摘要 | `/观象 黄历 2026-11-25` |
| `study.calculate` | 研读十神与干支关系 | 仅 CLI |
| `cycles.calculate` | 计算指定流年的岁运关系 | 仅 CLI |
| `palm.calculate` | 整理手别与已观察到的掌纹 | 仅 CLI |
| `fengshui.calculate` | 按测量方位和室内观察整理说明 | 仅 CLI |
| `route.calculate` | 按请求关键词匹配研习模块 | 仅 CLI |

聊天中的八字使用公历、当地民用时和零点换日，八字与黄历的默认时区都是 `Asia/Shanghai`。省略出生时刻时，共同柱位照常显示，时柱标为「待定」。易经的六个数按初爻到上爻填写，每爻取 6、7、8、9 之一。

## 三、在本机配置并跑通一例

先按观象仓库的 README 安装引擎。以下命令适用于 macOS 或 Linux。在已安装引擎的观象仓库根目录设置路径。

```sh
export SUN_WORLD_METAPHYSICS_CLI_PATH="$PWD/.venv/bin/metaphysics"
```

在**同一终端**切换到 Sun World 仓库根目录，查看能力、检查引擎，再运行易经示例。

```sh
corepack pnpm sun integrations inspect metaphysics
corepack pnpm sun integrations doctor metaphysics
corepack pnpm sun integrations run metaphysics iching.calculate --input-json '{"lines":[9,7,7,7,7,7]}'
```

`inspect` 查看已注册的能力，`doctor` 则实际执行固定日期的黄历计算。同为 `0.2.0` 的旧 wheel 可能缺少聊天需要的 `fortune.methods` 字段，此时 `doctor` 会提示更新。也可以通过 `--binary` 为单次调用指定引擎绝对路径。

易经示例最终执行 `metaphysics iching --input -`。终端适配器保留引擎返回的完整对象，并在外层加上执行状态。示例结果的 `data.data.original.name` 为「乾」，`data.data.changing_lines` 为 `[1]`，`data.data.changed.name` 为「姤」。处理自己的资料时可用 `--input-file` 读取 UTF-8 JSON 文件。输入上限为 1 MiB，默认执行超时为 30 秒，标准输出和错误输出合计上限为 2 MiB，岁运模块为 8 MiB。[本机 CLI 使用说明](../../packages/cli/README.md)

## 四、在 API 环境启用聊天计算

API 优先使用启动进程环境中的 `SUN_WORLD_METAPHYSICS_CLI_PATH`。省略时，API 使用自身 Python 环境脚本目录中的 `metaphysics`。标准 API 镜像需要另行配备引擎及其依赖。容器部署时，路径必须在容器内可执行。在开发机上通过 `doctor` 只验证了开发机上的引擎。[API 安装步骤](../../apps/api/README.md#观象聊天命令)

启动 API 后，可用下面的命令验收。示例地址对应直接运行 `apps/api/start.sh` 的默认端口，其他启动方式请使用实际地址。

```sh
api_base=http://127.0.0.1:8000
curl -fsS "$api_base/ai/v1/metaphysics/availability"
curl -sS -N "$api_base/ai/v1/runs/stream" \
  -H 'Content-Type: application/json' \
  -d '{"message":"/观象 易经 9 7 7 7 7 7"}'
```

1. **检查引擎。** 第一个响应的 `data` 为布尔值。API 实际计算上海时区的 `2000-01-01`，检查能否读取农历、宜忌和黄历摘要。每个 API 进程缓存检查结果 60 秒。工具箱和聊天页在打开时查询，此后约每分钟复查。
2. **检查聊天。** 第二个请求沿用聊天的会话归属、限流与并发控制。API 把命令解析为固定模块和参数，限制执行时间为 10 秒、标准输出为 1 MiB，再把 JSON 提炼为摘要。成功的事件顺序为 `run.started` → `content.delta` → `message.completed`。示例应显示「本卦：乾（第 1 卦）」「动爻：1」「变卦：姤（第 44 卦）」。
3. **检查页面。** 可用时，「工具箱 → 命运 · 观象」显示「打开 AI 对话」，聊天斜杠菜单显示「观象」。引擎缺失、版本不兼容或站点 API 尚无探测接口时，工具箱仍提供本机用法。手输命令会显示提示并保留草稿。

如果收到用法示例，先检查命令名称和参数格式。命令格式正确但实际日期无效时，查看流中的 `run.failed` 事件及 `METAPHYSICS_INPUT` 错误码。出现 `METAPHYSICS_UNAVAILABLE` 时，在 **API 所在环境**检查引擎路径、执行权限和黄历字段。出现 `METAPHYSICS_TIMEOUT` 表示本次计算超过服务端时限。

## 五、输入、历史和模型分别能看到什么

| 场景 | 数据流向与保留方式 |
| --- | --- |
| 本机 CLI 计算 | 输入经标准输入交给本机 Python 子进程，完整结果写到终端。引擎离线计算。 |
| 登录后发送 `/观象` | Sun World API 收到原始命令，账号聊天记录通过 MySQL 保存原始命令和返回的文本摘要。 |
| 游客发送 `/观象` | API 收到原始命令，按游客 cookie 和会话 ID 在进程内暂存通用提示与结果摘要。空闲一小时后过期，缓存淘汰、进程重启或切换进程也可能使记录不可用。 |
| 继续向模型追问 | 历史中的观象命令替换为「请查看观象的计算结果。」。模型能看到保留的计算摘要，例如四柱、时区或黄历日期，以及用户主动写入普通聊天的内容。 |

游客连续发送两个算例后，可以在当前会话比较两个结果。编辑早先的消息或重新生成回复时，网页将服务端确认的 `user_message_id` 作为 `parent_message_id` 回传，服务端从该轮起替换历史。例如把乾卦改为坤卦后，下一次追问只会读到改后的卦象和该轮之前保留的历史。

## 六、维护时从哪里改

| 改动 | 对应源码 |
| --- | --- |
| 调整算法或引擎 JSON | 观象仓库的 `src/chinese_metaphysics/cli.py` 负责模块分发，同目录各模块实现计算。 |
| 增减本机能力或公开说明 | 同步更新 [Node.js 适配器](../../packages/cli/src/integrations/platforms/metaphysics/) 和 [API 连接器描述](../../apps/api/src/modules/integrations/adapters/metaphysics.py)。 |
| 增减聊天命令、调整摘要或探测 | [服务端命令解析与执行](../../apps/api/src/modules/ai/metaphysics.py)、[前端命令菜单](../../apps/web/src/modules/ai/composer-commands.ts)、[工具箱说明页](../../apps/web/src/pages/tools/MetaphysicsPage.tsx)。 |
| 排查消息流和模型上下文 | [AI 路由](../../apps/api/src/modules/ai/router.py)、[会话服务](../../apps/api/src/modules/ai/service.py)、[Web 聊天状态](../../apps/web/src/modules/ai/composables/useAiChat.ts)。 |
