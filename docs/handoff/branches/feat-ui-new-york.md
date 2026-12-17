# 官方 shadcn New York 迁移

2026-12-17。拾答本地阅读库、收藏、评论、测试和说明已在 `feat/zhihu-cli` 提交为 `6828cbd6`。`feat/ui-new-york` 从该提交创建，共享组件迁移提交为 `6e5da561`。

## 来源与边界

- 删除模拟样式 `new-york.css`。从 `https://ui.shadcn.com/r/styles/new-york-v4/{name}.json` 的 `files[0].content` 导入 `packages/base-ui` 的 19 个组件，升级三个 `components.json` 配置和相应的检查脚本。依赖由 `@base-ui/react` 切换为 `radix-ui`，保留工作区包名与公开入口。MIT 许可见 `packages/base-ui/LICENSE.shadcn.md`。
- 对下载的 19 份源码进行路径转换和 Prettier 格式化后与仓库逐个比较，全部一致。比较时仅对 Dialog 额外处理遮罩类名透传、关闭按钮中文读屏文案。未改官方组件样式类。保留站点配色，圆角由标准 `--radius` 和 Tailwind 级别控制。
- `packages/ui` 保留业务封装。单选处理空值和表单提交，多选使用 New York Button 与 Dropdown Menu 复选项。弹窗保留焦点返回，聊天历史按会话使用菜单，博客问答在切换模态时保留同一份草稿。AI 消息提示跟随触发器定位。更新 UI 组件文档、开发规范和本地技能中的组件来源。
- 本地说明稿 `docs/blog/2026-12-16-zhihu-cli.md` 补充问题筛选与键盘操作。沿用后端分类、Agent 和 Test 标签以及 `docs/blog/assets/zhihu-cli.svg` 流程图，未发布。

## 验证

- `corepack pnpm build:base-ui`、`corepack pnpm build:ui`、`corepack pnpm -F @sun-world/ai-ui run build` 通过。`corepack pnpm test:ui` 41 项通过，覆盖空值、多选提交和键盘交互。
- `corepack pnpm check:web` 限制 Vitest 最多 4 个 worker，58 项 AI UI 测试和 601 项 Web 测试、类型、生产构建、备案、组件边界和分包检查均通过。压缩 CSS 为 48.8 KiB，限额 50 KiB。两个线上首页 HEAD 均返回 200。
- `corepack pnpm -s build:zhihu-reader` 和启用 `ZHIHU_TEST_EDGE=1` 的 `corepack pnpm -s test:zhihu` 最终 25 项通过。首次测试 Windows 曾中断一次无效来源的 HTTP 请求，复跑通过。Edge 在 873px 浅色和 390px 深色下检查了保存的十条回答、长标题展开与收起、键盘选中和弹窗关闭。另在本地生产构建验证了登录页和问答展开、Esc、重开。
- 可通过 `corepack pnpm -s zhihu reader --no-open` 复查拾答。

## 拾答长标题提示

- 为 `SwSelect` 增加默认关闭的 `showOverflowTooltip` 属性，支持单选、多选以及收起后的选中值。按渲染宽度判断截断，鼠标悬停或键盘聚焦时用 New York Tooltip 展示全文。拾答开启该属性，删除页面标题包装、原生 title 和换行样式。
- 本次 `corepack pnpm test:ui` 43 项、`corepack pnpm build:ui`、`node scripts/check-web-ui-library.mjs`、拾答构建、Ruff 和 Edge 的 `test_reader_question_menu_shows_tooltip_only_for_overflow` 通过。另用本机十条回答在 873px 浅色与 390px 深色下检查了选项等高、短标题无提示、长标题显示全文、选中值悬停以及方向键与回车。
- 已同步组件 README 和原本地稿件的筛选说明，沿用原配图、分类与标签，未发布。当前改动仍在分支工作区，未提交或部署。

## 选项悬停闪烁

- 在 873 × 889 下从长标题移回「全部问题」时，提示框在退出动画中丢失内容，缩成 24 × 12 像素并跳到鼠标下方。浏览器记录到该选项随即失焦。
- `SwSelect` 的溢出提示现在单独控制开关，退出时保留文字和位置，提示层不拦截指针。鼠标停留 180ms 后显示，快速移出会取消，键盘切换仍直接显示。
- 组件库测试和构建、拾答构建、组件边界、Ruff、Prettier、差异检查及桌面和窄屏 Edge 筛选回归均通过。在原坐标重放鼠标移动，退出期间提示层保持原位，短选项保持高亮。沿用原稿，未发布或部署。

## 拾答单列问题与回答卡片

2026-12-17。首页按问题 ID 归组，每行一张问题卡。点击后按单列浏览回答卡，支持收藏和查看评论。打开全文后仅在同一问题的匹配回答内翻篇。页面返回按钮和浏览器后退均逐级还原列表滚动位置与焦点，保留本次筛选。搜索与我的收藏先过滤回答，再按问题归组。

- 改动集中在 `apps/web/src/modules/zhihu-reader/` 的 ReaderApp、QuestionCard、AnswerCard、AnswerView、AuthorAvatar、入口和样式。复用 New York Card、SwButton、SwSelect 和 SwTooltip。保留本机存储和 API。ReaderApp.test.tsx 与 `tools/test_zhihu.py` 覆盖同名问题、单列布局、返回、逐篇导航、收藏与评论。
- `corepack pnpm -s build:zhihu-reader`、Web 类型检查、ReaderApp 的 3 项 Vitest、组件边界检查、Prettier、Ruff 和差异检查通过。启用 `ZHIHU_TEST_EDGE=1` 的 `corepack pnpm -s test:zhihu` 最终 26 项通过。曾发现通知遮挡底部操作，已增加通知底部间距。Edge 用本机 1 个问题 10 条回答复核 320、390、873、1320 宽度，检查了明暗主题、打开回答、翻篇与返回位置。两处线上首页 HEAD 返回 200。
- 更新 `tools/zhihu.md` 和本地图文稿 `docs/blog/2026-12-16-zhihu-cli.md`，沿用后端分类、Agent 和 Test 标签与 `docs/blog/assets/zhihu-cli.svg`。未发布或部署。刷新本机 8765 端口可查看。
- 合并前复跑 `corepack pnpm check:web`，602 项 Web 测试、58 项 AI UI 测试、生产构建、体积和分包检查均通过。合并范围限本次知乎工具、阅读库与组件迁移，保留主工作区已有的本地评审材料。
