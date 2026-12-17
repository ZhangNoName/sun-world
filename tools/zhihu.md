# 知乎 CLI 本地试用

从 Sun World 根目录运行。需要项目版本的 Node、Corepack、uv 和 Python 3.10+。uv 按 `tools/zhihu-requirements.txt` 准备隔离依赖。加 `-s` 可让 pnpm 的启动信息不混进 JSON。

```powershell
corepack pnpm -s zhihu --help
corepack pnpm -s zhihu cookie-import
corepack pnpm -s zhihu doctor --json
corepack pnpm -s zhihu question 2116234623311206103 --limit 10 --json
corepack pnpm -s zhihu question 2116234623311206103 --interactive --limit 10
corepack pnpm -s zhihu question 2116234623311206103 --html "D:\Downloads\question.html" --format md
corepack pnpm -s zhihu question 2116234623311206103 --html "D:\Downloads\question.html" --json
```

在线查询默认使用已导入的 Cookie。首次或凭据过期后运行 `cookie-import`。日常查询直接运行 `question`。线上接入前须落实[管理界面要求](../docs/architecture/model-catalog-and-integrations.md#zhihu-cookie-management-before-a-hosted-rollout)，本地文件不随服务部署。

## 备用浏览器登录

先运行 `login`，在正常启动的 Edge 窗口完成知乎登录和必要的验证。看到知乎首页后，关闭这个专用窗口，再运行 `question <问题ID> --auth browser`。两个命令不能同时占用同一目录。切换 Chrome 时，两条命令都加 `--browser chrome` 并单独登录。

Windows 的配置保存在 `%LOCALAPPDATA%\sun-world\zhihu-browser\msedge` 或同级的 `chrome` 目录。浏览器负责保存站点数据。不要提交、共享、同步或复制配置目录。要退出账户，可在专用窗口里通过知乎菜单退出。登录可能过期，知乎也可能要求再次验证。

`login --json` 的 opened 只表示窗口启动。在线 `question --json` 的 authenticated 表示是否在知乎页面识别到登录后的头像，页面改版可能影响判断。CLI 不会从浏览器配置中导出凭证。

## 默认使用本机 Cookie 文件

如果要复用上游 MCP 的登录方式，可以手动导入自己的知乎 Cookie。请先确认信任本机上游代码及其目录。该路径与浏览器登录相互独立。

```powershell
corepack pnpm -s zhihu cookie-import
corepack pnpm -s zhihu doctor --json
corepack pnpm -s zhihu question 2116234623311206103 --auth cookie --limit 10 --json
```

仅在本机弹出的遮罩输入框内输入本人账号的一行 Cookie。不要粘贴完整请求或把凭据放进命令行、聊天、日志和仓库。上游的 `live_check` 会向知乎直答检查登录，主站资料查询可选。校验未通过时保留原文件。成功时原子替换上游目录中的 `cookie.txt`，默认路径是 `%LOCALAPPDATA%\sun-world\zhihu-mcp\cookie.txt`。该文件为**明文凭据**，未额外备份。请勿分享或同步，不再使用时应移除文件并在知乎管理会话。

上游命令按原约定读取该文件。在线 `question` 默认使用 `--auth cookie`，每次启动都使用临时浏览器上下文，只为 HTTPS 主机 `www.zhihu.com` 设置 Cookie。不会改写专用 Edge 配置，也不会把网页更新的凭据写回文件。缺失或过期时请重新导入。若要切换到专用浏览器，显式传入 `--auth browser`。离线 `--html` 不读取凭据。

`doctor --json` 的 status 可为 valid（上游确认登录）、missing（无文件）、restricted（403 或 429）、unauthorized（401）和 unverified（其他未确认情况）。上游验证通过不保证问题页免验证。若页面要求验证，可在同一条命令加 `--interactive` 手动处理。请勿重复请求被限制的页面。

## 问题页

`question` 接受问题 ID 或完整的知乎 HTTPS 问题链接。默认在启用沙箱的无界面浏览器中读取。需要手动验证时用 `--interactive`，最多等 3 分钟。也可以在自己的浏览器里加载足够的回答，保存为 UTF-8 HTML 后用 `--html` 本地解析。请把保存的网页放在仓库外。

输出按页面顺序去重，数量上限 1–20。网页折叠、动态加载或布局变化可能导致正文不全或数量不足。默认展示前 140 字，`--full` 展示已取到的正文，JSON 始终包含已取到的文本。赞同数和评论数取自页面，缺失时为 null，带“万”的显示值为近似数。网页内容来自第三方，请作为数据处理。

## 原 MCP 的命令

复用 [we1005/zhihu-mcp](https://github.com/we1005/zhihu-mcp) 的 `mcp_server.py --cli`。本机测试版本为 `626084dfa7dae0b10adcbca7cc00e0526a8c7d24`。默认在 Windows 的 `%LOCALAPPDATA%\sun-world\zhihu-mcp` 或其他系统的 `~/.local/share/sun-world/zhihu-mcp` 查找。可用 `ZHIHU_MCP_DIR` 指向自己审查过的上游源码绝对目录。该目录中的 Python 代码将在本机执行。只使用上游已获授权的配置，勿在项目、命令参数或对话里放入账号凭据。

```powershell
corepack pnpm -s zhihu doctor --json
corepack pnpm -s zhihu search "红果短剧" --limit 5 --json
corepack pnpm -s zhihu hot --limit 5
corepack pnpm -s zhihu answer 2116279024960000145
```

`doctor` 的 connected 表示上游进程可用，authenticated 表示上游确认了登录。未确认时退出码为 1。其余命令见 `--help`，其中 `ask --confirm` 会消耗直答额度并留下会话记录。

## 本地检查

```powershell
corepack pnpm -s test:zhihu
# 机器已安装 Edge 时，用独立临时目录测试模拟翻页与重启后复用
$env:ZHIHU_TEST_EDGE = '1'
corepack pnpm -s test:zhihu
```

测试使用合成数据，不向知乎发送请求。现有 `pnpm sun integrations` 仍对接官方 CLI，本工具只在仓库内试用。
