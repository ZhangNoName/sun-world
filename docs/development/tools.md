# Sun World 工具箱

2026-12-19，本地实现。Web 模块 `tools` v1 由 Sun World 前端维护。

## 入口和归属

- 工具页面在内容左上方放置 [ToolboxBackLink](../../apps/web/src/components/ToolboxBackLink.tsx)，始终指向 `/tools`，从收藏夹或分享链接进入也能回到目录。全屏画布使用简写「‹ 工具箱」，与「项目」分开，沿用编辑器的未保存离开提醒。
- `apps/web/src/modules/registry.ts` 装配 [toolsModule](../../apps/web/src/modules/tools/index.ts)。桌面顶栏和移动菜单指向 `/tools`。工具箱、地图切图、原有观象指南与 TCX 生成器各自懒加载。卡片链接到画布和 HLS 播放器时仍由 editor、video 模块提供页面。
- 使用现有博客路由，目标地址为 `https://blog.sunworld.site/tools`。切图无需单独服务、登录或文件存储，复用同站导航、主题和静态发布。以后有独立发布周期、独立权限或不可信执行环境的工具，再评估分站及来源隔离。未改动 Stars、DNS、证书或反向代理。
- 自研工具在 [目录](../../apps/web/src/modules/tools/tools.page.tsx) 添加卡片。新页面放在本模块内并在清单中声明 `/tools/<slug>` 和懒加载入口。已有模块的功能只链接其公开路径。补充直达、从卡片进入和返回目录的测试。可索引的页面同步 `scripts/web-ssg-utils.mjs`。退役时移除目录项与导航，保留需要兼容的旧链接。目录没有远程脚本、插件安装或权限分发能力。

## 地图切图

- 规范地址 `/tools/map-tiles`。旧地址 `/game_tiles` 载入同一组件，标明规范地址。站点地图只列新地址。其余原有地址为 `/tools/metaphysics`、`/keep`、`/canvas` 和 `/video`。
- 代码和用例在 [tiles](../../apps/web/src/modules/tools/tiles/)。仅处理本地规则网格图或仓库自带的 [示例地图](../../apps/web/public/map-tiles.png)。支持 PNG、JPEG、WebP、BMP、AVIF，单文件上限 32 MiB，解码后限制 33,554,432 像素。每块宽高各 1–4096 px，最多 100 行、100 列。超过 600 块时按行分页预览，导出仍遍历全部行。自动行列按可容纳的完整瓦片数取整，单独调整行列后保留手动范围。
- 坐标从左上角的零开始，左边距和上边距只加一次。源图间距同时作用于横纵方向。缩放和预览间距不参与裁剪。PNG 文件名从第 1 行、第 1 列开始，JSON 保留 v1 的二维坐标数组，在 config 内增加 offsetX 和 offsetY。多选时 JSZip 在导出时加载，整图放在 source 目录内，避免连续下载。只选整图时保留原始文件名和格式，允许网格越界。
- 切图没有服务端数据、账号授权、跨项目上下文、扩展插槽或外部连接。文件保存在当前页面内存中。读取失败、切换图片、清空和卸载会释放对象 URL，过期读取结果作废。导出使用可取消任务，取消或离页后不再触发下载。已经开始的单次 PNG 编码或 ZIP 压缩可能仍需执行完毕。
- 使用 `corepack pnpm -C apps/web exec vitest run src/modules/tools src/pages/tools` 检查新旧路由、错误、尺寸和导出。浏览器核验时用示例图勾选三个选项，解压对照 18 张切片、原图及坐标。木桥为 `2_3.png`，原点 (64, 32)。另用透明图核验重用画布时空白格未保留前一块的内容。
