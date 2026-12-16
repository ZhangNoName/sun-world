# Sun World 项目交接

## 当前工作

2026-12-16，`main` 将「问问博客」改为首页、文章详情和普通 AI 页右下角的悬浮入口。见 `apps/web/src/modules/ai/BlogQaWidget.tsx`、`components/BlogQaPanel.tsx` 与 `layout/layout.tsx`。旧链接直接展开，首次展开才加载问答，同页收起保留输入。右上角可放大居中或还原到右下角，复用同一个问答面板。修正 `service/http.ts` 对已取消请求的网络错误误报。未改变后端或问答权限。

- `corepack pnpm check:web`（Web 587 项）、`corepack pnpm format:check`、`node scripts/check-web-ui-library.mjs` 和图标检查、测试、构建均通过。Chrome 已验证桌面和手机、明暗主题、键盘收起、登录链接和移动导航间距。放大功能另通过 20 项面板测试、类型检查和 Chrome 三种视口的居中、还原与输入保留检查。未实测登录后的模型请求，后续可用获准账号复验回答和来源。
- [架构笔记 02](blog/2026-11-10-dsh-readonly-blog-qa-p0.md) 补充面板入口和引用阅读流程，沿用分类「后端」及标签「架构笔记、Agent、DeepSeek Harness」。保留来源验证图，单个入口无需新增示意图。稿件未发布。本次只同步 GitHub，跳过旧 Docker 发布工作流，未部署。

2026-12-13，已按用户要求将 `729c5dbe` 部署到生产，宿主机 Nginx 和 systemd 运行，旧容器已移除。以[当前运行记录](current-state.md#2026-12-13-宿主机直接部署)为准。八轮开发仍暂停，详见[分支交接](handoff/branches/zxy-dsh-platform-foundation.md)。

发布前记录见下文。

2026-12-13，开发分支 `zxy/dsh-platform-foundation` 已在本地完成[第八轮后台运营总览和评论审核](reviews/2026-12-12-project-review.md#第八轮后台运营总览和评论审核)，按用户要求在本轮后暂停。此前完成普通聊天历史、附件和运行统计、文章归档与排期、写作图片库和本机画布项目。当时尚未发布。发布前核对[完整数据库迁移与运行条件](current-state.md)。验证记录、未发布稿件和未完成范围见[分支交接](handoff/branches/zxy-dsh-platform-foundation.md)。

## 最近确认的运行状态

11 月 19 日只读核实博客由 `blog.sunworld.site` 回源至 `my-frontend:8081`，主域名和 www 提供 Stars。服务归属、部署入口和最近的线上核验见[运行状态](current-state.md)。

## 历史记录

- [截至 2026-11-17 的项目检查点](handoff/archive/2026-11-19-project-checkpoints.md)保留了原主交接的历史正文，涵盖博客、管理后台、AI、部署和 DSH 开发记录。
- [2026-06-20 及此前的平台检查点](handoff/archive/2026-06-20-platform-checkpoints.md)记录早期平台和发布验收。
- 其他分支可在[分支交接目录](handoff/branches/)查找。交接写入与归档约定见[交接目录说明](handoff/README.md)。
