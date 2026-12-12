# @sun-world/cli

Sun World 的第一方命令行客户端。它面向两类使用场景：

- 通过 Sun World 公共 API 查询模型并发起 AI 请求；
- 通过本地适配器调用飞书、知乎 CLI 或观象离线计算引擎。

仓库内可直接使用 `pnpm sun`。发布到 npm 后可全局安装：

```bash
npm install --global @sun-world/cli
sun-world inspect
```

```bash
sun-world ai models
sun-world ai ask --message "用一句话说明今天的访问趋势"

sun-world integrations list
sun-world integrations inspect zhihu
sun-world integrations run zhihu content.search \
  --binary /absolute/path/to/zhihu-cli \
  --input-json '{"query":"大模型推理优化","count":5}'
```

使用 `sun-world ai ask --conversation-id <上轮会话 ID> --message "继续"` 可在同一 API 续聊。CLI 把该会话的游客凭据保存在 `$XDG_STATE_HOME/sun-world/guest-sessions`，默认位于 `~/.local/state/sun-world/guest-sessions`。凭据文件仅供当前用户读取，按来源和会话隔离，过期后停止使用。若本轮回答已完成但本地凭据保存失败，命令仍成功退出。`--json` 保留回答和会话 ID，并在 `data.warning` 中提示续聊可能受限。文本模式把回答写到标准输出，提示写到标准错误。

平台 CLI 必须通过 `--binary` 或对应环境变量提供绝对路径：

- `SUN_WORLD_FEISHU_CLI_PATH`
- `SUN_WORLD_ZHIHU_CLI_PATH`
- `SUN_WORLD_METAPHYSICS_CLI_PATH`

写操作默认拒绝执行。使用 `--dry-run` 预演，确认后显式添加 `--confirm`。CLI
使用固定 argv 映射和 `shell: false`，不会接受任意 shell 命令透传。

## 本地运行观象

先在已取得的 `chinese-metaphysics-skill` 仓库按其 README 安装 Python 环境。
在该仓库根目录设置引擎路径并指向一个示例文件，再从 Sun World 仓库运行命令。

```bash
# 在观象仓库根目录
export SUN_WORLD_METAPHYSICS_CLI_PATH="$PWD/.venv/bin/metaphysics"
export GUANXIANG_EXAMPLE="$PWD/examples/iching.json"

# 在 Sun World 仓库根目录
corepack pnpm sun integrations inspect metaphysics
corepack pnpm sun integrations doctor metaphysics
corepack pnpm sun integrations run metaphysics iching.calculate --input-file "$GUANXIANG_EXAMPLE"
```

`doctor` 用固定日期运行日辰计算，并检查聊天黄历所需的农历、摘要和宜忌字段。若提示版本不兼容，请更新引擎并重新运行检查。
使用自己的资料时，将 `--input-file` 指向该模块的 UTF-8 JSON 文件。例如，易卦可用
`{"lines":[9,7,7,7,7,7]}`，从初爻往上填写。CLI 通过标准输入将最多 1 MiB
的 JSON 交给引擎。计算结果以 JSON 写入本机终端，`data` 保留观象原始返回格式。
岁运计算的子进程输出上限为 8 MiB，其他模块为 2 MiB。
输入文件和输出都可能包含个人资料。

支持 `bazi.calculate`、`study.calculate`、`cycles.calculate`、
`daily.calculate`、`palm.calculate`、`fengshui.calculate`、
`iching.calculate` 和 `route.calculate`。可用相同参数运行
`integrations preview` 查看将执行的模块与参数名。
