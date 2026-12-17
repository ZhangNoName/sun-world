# Sun World 项目交接

## 当前工作

2026-12-17，[拾答阅读库](../tools/zhihu.md)按问题、回答和全文分层浏览，两个列表均采用单列卡片。共享组件迁移至官方 shadcn New York，详见[组件与阅读库交接](handoff/branches/feat-ui-new-york.md)。Web 全量检查和含 Edge 的 26 项知乎测试通过。阅读库与登录凭据留在本机，未发布文章或执行部署。

2026-12-17，在仓库内新增[知乎 CLI 本地试用工具](../tools/zhihu.md)，保留现有官方 CLI 适配器。仅同步代码和文档，未部署。

- `package.json` 增加 `zhihu` 和 `test:zhihu`。`tools/zhihu.py` 接入上游命令，`tools/zhihu_auth.py` 在本机窗口导入 Cookie，在线校验成功后才替换仓库外的明文文件。`tools/zhihu_question.py` 在线读回答时默认使用已导入的 Cookie，可用 `--auth browser` 切换到专用浏览器。读取离线 HTML 时无需凭据。
- 本地实测 `corepack pnpm -s zhihu doctor --json` 返回 valid，`corepack pnpm -s zhihu question 2116234623311206103 --limit 10 --json` 识别到登录，页面当时显示 579 条回答，前 10 条链接唯一、正文非空。设置 `ZHIHU_TEST_EDGE=1` 后运行 `corepack pnpm -s test:zhihu`，18 项通过。Ruff 和格式检查通过。
- 上线前需实现[凭据管理界面](architecture/model-catalog-and-integrations.md#zhihu-cookie-management-before-a-hosted-rollout)，不得部署本机 Cookie 或浏览器配置。[试验稿与配图](blog/2026-12-16-zhihu-cli.md)分类「后端」，标签「Agent、Test」，未发布。

2026-12-17，`main` 本地完成第九、十轮[后台定时告警和管理员处置](../apps/api/README.md#后台定时告警)。本次仅同步 GitHub，跳过旧 Docker 发布流程，未部署，告警默认关闭。

- `apps/api/src/core/alert_{window,monitor}.py`、`app_instance.py` 和管理接口接入单进程定时采样、状态持久化、过期与恢复。同步共享契约及 Linux VM 源清单。总览与指标页共用 `apps/web/src/modules/admin/ui/PeriodicAlerts.tsx`。第十轮通过 `useAlertActions.ts`、`AlertActions.tsx` 和 `PUT /admin/alerts/actions` 接入确认、限时静默、提前解除及最近 50 次操作审计。上线前核对单进程和私有状态路径。下一步可做独立站外探活，多进程汇总和外部通知待做。
- `corepack pnpm check:api` 1,200 项、`corepack pnpm check:web` 593 项及构建、备案、分包、体积通过。首次 Web 检查中画布保存后离页监听清理断言失败，单测复跑 15 项通过，改为等待 React 清理后全量通过。另通过 `corepack pnpm format:check`、`node scripts/check-web-ui-library.mjs`、`git diff --check`。本地 Chrome 用模拟管理员和合成采样结果核验 320、390、1440 像素下两页布局及键盘展开恢复记录。
- 第十轮复验 `corepack pnpm check:api` 1,207 项、`corepack pnpm check:web` 599 项、`corepack pnpm test:contracts` 6 项，以及格式、UI 和空白检查通过。新增管理员接口后同步两处守卫数量断言到 58。首次 Web 检查中图片上传预览释放断言早于 Effect 清理，改为等待后全量通过。Chrome 三种宽度、两个页面通过本机 FastAPI TestClient 和模拟管理员验收确认、静默 1 小时、解除、审计读回与旧版本 409 自动刷新，未访问生产。
- [告警采样设计稿](blog/2026-12-16-alert-sampling.md)分类「后端」，标签「运行监控、告警、FastAPI」。以时间和样本数对照表说明过期条件，第四节用并发案例解释旧版本冲突，截图不能证明并发写入顺序，未另配图。已检查桌面、手机、四节定位及离线预览，未发布。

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
