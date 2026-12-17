# 知乎 CLI 本机阅读库

2026-12-17，`feat/zhihu-cli` 在 `6db8b208` 基础上新增「拾答」。本次变更保留在功能分支工作树，未部署。用户希望在获取回答后能收藏并重新阅读。

- 从工作树根目录执行 `corepack pnpm -s zhihu reader`。[操作指南](../../../tools/zhihu.md)包含从网页添加问题和命令行 `question --save` 两种入口。收藏只保存在本机 SQLite 中。仓库、阅读库和凭据目录相互独立。未接入线上账号或知乎收藏夹。
- `tools/zhihu_library.py` 负责快照与收藏，`tools/zhihu_reader.py` 只监听本机，阅读界面已迁入下方的 React 入口。同步更新 `tools/zhihu.py`、`tools/zhihu_question.py` 和 `tools/test_zhihu.py`。读取时合并行内标签并保留分段。
- 实测问题 2116234623311206103，最初只加载到 5 条，后续按同一读取逻辑取到 10 条，ID 唯一、正文非空。桌面 Edge 验证实际阅读库从第一条到第十条、搜索和收藏入口。检查 320 到 1320 像素布局。收藏写入和取消只在临时库测试。设置 `ZHIHU_TEST_EDGE=1` 后 `corepack pnpm -s test:zhihu` 22 项通过，含模拟导入、重启后从收藏入口离线读取和窄屏返回。Ruff、Prettier、`node scripts/check-web-ui-library.mjs` 通过。
- [本地试验稿](../../blog/2026-12-16-zhihu-cli.md)增加回看步骤，分类「后端」，标签「Agent、Test」。保留原登录流程图，新增的简单步骤使用文字和命令，未发布。
- 后续若接入线上，先落实[凭据管理界面](../../architecture/model-catalog-and-integrations.md#zhihu-cookie-management-before-a-hosted-rollout)和用户间数据隔离。不要把此本机服务直接暴露到公网。

## 2026-12-17 评论阅读

- 点击作者旁的评论数后，`tools/zhihu_comments.py` 通过正常浏览器打开已保存回答的评论面板。仅提取首屏可见一级评论和随附回复的昵称、日期、点赞数与文本。通过 `zhihu_reader.py`、`zhihu_library.py` 和 `zhihu-reader/` 提供本机缓存、手动刷新及原文入口。初次访问需要 Cookie，已有快照可离线打开。
- 8765 端口已重启。实测第一条回答保存 10 条一级评论、3 条回复，第二条保存 10 条一级评论、2 条回复。知乎曾返回 403，访问受限时请保留上次快照，稍后再试。暂未提供全部翻页或写入知乎的能力。
- 设置 `ZHIHU_TEST_EDGE=1` 后运行 `corepack pnpm -s test:zhihu`，24 项通过，含正文安全显示、按回答缓存、无凭据回看、刷新受限与窄屏返回。已补充原操作说明和试验稿，分类、标签、配图保持不变，未发布。

## 2026-12-17 阅读页统一组件

- 在知乎工作树拉取 GitHub 的 `main` 和 `feat/zhihu-cli`。当前分支与远端功能分支同为 `6db8b208`，已包含 `main` 的 `58d3b47c`。原始 main 工作目录有混合改动，保持原样。
- 阅读页源文件在 `apps/web/src/modules/zhihu-reader/`，通过 `@sun-world/ui` 的按钮、输入框、选择器、列表、弹窗、工具提示和通知，配合 Base UI 卡片、徽标、骨架屏、项目图标和明暗主题令牌。保留拾答标志。原手写页面与控件已移除。没有在公共博客路由中挂载本机阅读库。
- 工作区依赖安装后运行 `corepack pnpm -s zhihu reader`。首次启动或源文件变动时，`tools/zhihu_reader.py` 使用 `corepack pnpm build:zhihu-reader` 和 `apps/web/vite.zhihu.config.ts` 生成本机静态文件。打包结果由 Git 忽略。8765 本机服务已切换到新版，实测原有 10 个回答、已缓存的讨论和长标题筛选，覆盖 320 至 1320 像素、明暗配色和 Esc 关闭弹窗。
- 已通过 `corepack pnpm check:web`（601 项 React 测试、类型、构建、备案与体积）、`corepack pnpm test:ui`（39 项）、图标边界/测试/构建（4 项）、`node scripts/check-web-ui-library.mjs`、Ruff、Prettier、差异检查和开启 Edge 的 `corepack pnpm -s test:zhihu`（24 项）。首次直接运行前端类型检查缺少 AI 包声明，先构建本地依赖后复验通过。
- 同步更新使用说明和原稿的首次安装步骤，沿用既有配图、后端分类和 Agent、Test 标签，未发布。改动未提交、未部署。后续上线前仍需要用户隔离和凭据管理。

## 2026-12-17 问题筛选框

- `ReaderApp.tsx` 继续使用 `@sun-world/ui/sw-select`，改用默认尺寸，弹层留出 4px 内边距。通过公开的选项标签和 `popupClassName` 处理长标题，删除针对组件内部结构的无效样式。未修改共享组件的全局外观。
- 873 × 889 下原长标题单行超出 206px 宽的选项。修订后，触发器、弹层、搜索框的圆角均为 12px。选项展开换行，选中后收起显示省略号。实测 390、873、1320 像素和明暗主题。新增桌面和窄屏 Edge 回归测试，`ZHIHU_TEST_EDGE=1` 时 `corepack pnpm -s test:zhihu` 25 项通过。沿用原试验稿，未发布或部署。
