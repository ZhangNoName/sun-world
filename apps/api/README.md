# blog_end

博客后端 — FastAPI backend for the sunworld blog.

## 快速开始 / Quick Start

```bash
./start.sh
```

服务监听 `http://0.0.0.0:8000`，进程健康检查端点 `/healthz`，依赖就绪检查端点 `/readyz`。
The server listens on `http://0.0.0.0:8000`. Process health check at `/healthz`; dependency readiness check at `/readyz`.

## 图片上传地址

通用上传接口 `/file/image/upload` 返回立即公开的绝对 URL。默认使用当前 API 的访问地址，通过 `/static/imgs/` 公开 `file.images_dir` 中的图片。使用独立图片域名时，将 `SUN_WORLD_IMAGE_PUBLIC_BASE_URL` 设为该目录对外提供服务的完整基址，正式部署配置为 `https://api.sunworld.site/static/imgs`，反向代理后的内网主机名不会进入新文章。已有 `https://sunworld.site/static/imgs/` 绝对链接继续由原域名提供服务。需要随文章控制可见性的图片请用[文章图片库](#文章图片库)。

## 私人草稿与发布

先执行全量 MySQL 迁移并核对 `blog.revision`、`blog_drafts`、`blog_history`，再发布 API 和 Web。现有文章从版本 0 开始。新库可以在草稿里填写第一个分类，确认发布后才写入目录。限定身份迁移只检查业务表是否就绪。备份应包含草稿和历史表，两者都可能包含当前未公开的信息，禁止作为公开内容导出。

- 管理员在 `/write` 暂存。草稿按登录用户和 UUID 隔离，`PUT /blogs/drafts/{draft_id}` 带上次草稿版本，首次为 0。编辑已发布文章还要带原文章编号和打开时的版本。保存不会修改公开文章或全站标签。
- 仅在作者确认后调用 `POST /blogs/drafts/{draft_id}/publish`，提交已保存的草稿版本。重复请求复用发布结果。HTTP 409 时保留本地内容，获取最新版本比较后再决定是否继续。旧客户端的 `POST /blogs/` 始终直接发布，`PUT /blogs/{blog_id}` 兼容未提供 `expected_revision` 的旧调用，只有携带版本才能检测写入冲突。
- `byte_num` 沿用旧字段名，新发布或修订时按 Markdown 源文的非空白 Unicode 码点计数。文章和浏览统计只包含正文可读的文章，列表分页的 total 仍是元数据候选数。公开 GET、构建、编辑预览和博客问答没有浏览写入。详情页在前台显示两秒后独立提交浏览，同页签三十分钟内去重，仅作阅读热度参考。

### 归档和定时发布

完整迁移会为 `blog` 增加 `archived_at`、`idx_blog_archived`，为 `blog_drafts` 增加 `scheduled_at`、`scheduled_revision`、`next_attempt_at`、`schedule_attempts`、`schedule_error` 和 `idx_blog_drafts_due`。时间按 UTC 存入 `DATETIME(6)`。发布前核对两个索引的列顺序，确认迁移计划再次运行时没有待执行项。部署时先切 API 再切 Web。

1. 管理员通过 `GET /blogs/archived` 搜索归档记录。用 `PUT /blogs/{blog_id}/archive` 同时传 `archived` 和 `expected_revision`。归档设置删除标记和归档时间，旧读端也会隐藏文章。恢复会校验正文、保留原地址与统计。正文不可用返回 422。归档、恢复和删除均递增文章版本，旧确认遇到 409 需重新核对。删除为不可从此页面恢复的软删除，会清空归档时间。旧删除记录不会出现在归档列表中。`DELETE /blogs/{blog_id}?expected_revision=0` 中的版本必须来自当前列表。旧标签页未提交版本将收到 422，请换用新版 Web。
2. 定时任务默认关闭。正式 API 容器通过 `BLOG_SCHEDULER_ENABLED=1` 启动轮询。候选容器不启用。所有进程须同步系统时钟。管理员可用 `GET /blogs/scheduling` 查看当前进程开关。启用后向 `PUT /blogs/drafts/{draft_id}/schedule` 传 `expected_revision` 和带时区的未来时间 `scheduled_at`。明确传 `null` 即取消，关停调度后仍可取消。每次操作都会推进草稿版本。排期期间只能预览、改期、取消或提前发布。发布时间不保证精确到秒。
3. 正常每 10 秒查询一次，单个进程连续处理 8 份后间隔 1 秒。MySQL 8 的 `FOR UPDATE SKIP LOCKED` 让其他进程跳过处理中草稿。执行前验证已确认版本和公开版本，写正文前及提交前检查作者账号和管理员角色。临时存储失败依次在 30 秒、120 秒后重试，共尝试三次。冲突、原文不可用、无权限或资料失效会终止计划。作者可在「我的草稿」查看结果。外部正文写入成功而 SQL 回滚时可能留下无引用的版本，备份与清理时需同时核对当前文章和历史版本的引用。
4. 正式部署与手动发布共用 `BLOG_ROLLOUT_LOCK`。切换锁被独占或指定的挂载缺失时跳过轮询，不计入失败。恢复服务后会处理已到期的排期。回滚到无定时功能的 API 后不会执行排期，重新启用前应核对未完成的计划，必要时先以关闭调度的新版 API 取消。旧版改过的草稿版本不再匹配原计划，不能自动发布。

验证入口为 `tests/test_blog_revisions.py`、`tests/test_blog_authorization.py` 和仓库根目录的隔离 MySQL 脚本 `scripts/test-agent-mysql.py`。生产核对可使用受控测试稿，须事先取得公开发布授权。

### 文章图片库

写作页使用独立的管理员接口。首次上传的图片默认私有。已发布的相同文件再次选入草稿，原文章里的图片仍然公开。旧静态地址和第三方外链的可见性由原站决定。

- `POST /blogs/media` 使用 multipart 字段 `file`。支持 PNG、JPEG、WebP、GIF，单张最多 10 MiB、2000 万像素。保存原文件，上传前自行去除不希望公开的 EXIF 等元数据。同一作者重复上传相同字节会复用编号和首次文件名，也可用于修复丢失或损坏的原文件。不同作者分别保存。
- `GET /blogs/media?offset=0&limit=12` 列出自己的图片。作者用 `GET /blogs/media/{media_id}/preview` 预览。管理员编辑和恢复当前公开文章时也可预览该文的历史插图。`DELETE /blogs/media/{media_id}` 只能删除本人无引用的图片。草稿、历史、归档和软删除文章保留的引用都会阻止删除。
- Markdown 中写 `![替代文字](/blog-media/{media_id})`，编号为 32 位小写十六进制。单篇最多引用 64 张不同的库内图片。保存时按实际图片节点记录引用，普通链接和代码示例不计入。可引用自己的图片或这篇文章用过的图片。手动发布、定时执行和恢复公开前都会校验文件及其摘要。
- 读者通过 `GET /blogs/{blog_id}/media/{media_id}` 取图。仅当文章公开、当前正文可读且该版本引用此图时才返回图片。替换后重新发布、归档或删除会关闭该文下失效的地址。其他文章的引用独立生效。响应禁止缓存，代理也应遵守该设置。已下载的副本无法收回。

发布前执行完整 MySQL 迁移，核对 `blog_media`、`blog_draft_media`、`blog_body_media`。各 API 实例和定时进程须共享可持久读写的 `BLOG_MEDIA_DIR`，部署配置为 `/data/blog/private-media`，未设置时默认在 `~/.local/share/sun-world/blog-media`。目录须与图片、视频静态目录分开，不得通过反向代理直接映射。检查代理请求体限制能容纳 10 MiB 文件和 multipart 开销。将文件与 MySQL 引用表、MongoDB 正文版本一并备份和恢复，清理前核对所有引用。

先上线支持读取图片的 API 和 Web，再用新版写作页插图。旧版 API 不提供读取接口，旧版 Web 不会转换图片标记。回滚时保留表和挂载，已有插图可能暂时无法显示。验证见 `tests/test_blog_media.py` 和 `tests/integration/test_agent_mysql.py`。

## 普通聊天历史

启用新版 API 前，备份 MySQL 并运行完整业务迁移，核对 `ai_conversations.history_revision`、`is_archived` 和 `idx_ai_conversations_history`。旧记录默认未归档。迁移器只自动补建显式声明的新增普通索引，同名索引定义不一致时仍会报错。限定身份发布会在停旧 API 前检查业务表，缺列或索引时应先完成全量迁移。回滚到不支持归档的版本会让归档会话重新出现在所属用户的历史列表里。保留列和索引，切勿为了回滚删除数据。

- `GET /ai/v1/conversations` 只列出登录账号的普通聊天，默认按更新时间和 ID 降序。支持 `archived`、`order`、标题子串 `q` 和 1 至 100 的 `limit`。后续页同时传上次显示的最后一行的 `cursor_time` 和 `cursor_id`，时间串保留微秒。Web 每页显示 30 条，多取一条判断有没有下一页。列表是实时的，其他窗口改名或发消息会改变排序。
- `GET /ai/v1/conversations/{id}` 支持 `limit`，按消息顺序返回最近一段。向前读取时，使用前一页的 `next_before` 作为 `before`，同时传首屏的 `history_revision` 作为 `revision`。没有 `next_before` 时停止。分页边界尽量保留完整问答。旧客户端不传分页参数时，列表和详情仍可整批读取。
- `PATCH /ai/v1/conversations/{id}` 请求体需有 `expected_revision`，并指定非空的 `title`（最多 128 字符）或布尔值 `archived`。归档后可查看、续聊及恢复。删除调用 `DELETE /ai/v1/conversations/{id}?expected_revision=版本号`。这是软删除，历史入口不能撤销，底层消息仍保存在数据库里。
- 历史写入与生成使用同一个会话锁。生成中或版本过期时返回 409，应核对最新内容后重新操作。Web 导出按版本分批读取，合并已保存的提问和回答，省略系统消息、工具消息与推理摘要。导出文件可能含用户原文，请按私人资料保管。
- 游客聊天只保留在当前页面。普通会话接口不处理 Agent 运行历史。回归入口为 `apps/api/tests/test_ai_conversation_history.py`、`apps/api/tests/integration/test_agent_mysql.py` 和 Web 的 `src/modules/ai`。

### 普通聊天附件

登录后向 `POST /ai/v1/runs/stream` 提交文字问题，可选 `attachments` 数组。每项为 `filename` 和不含 Data URL 前缀的 `data_base64`。每次最多 3 份，原件合计上限 3 MiB。游客、观象指令和编辑请求不能附加新文件。文件随问题保存，浏览器中尚未发送的附件只保留在内存。刷新会清空未发送的内容。

- 文本支持非空 UTF-8 TXT、MD、CSV、JSON，每份最多 32 KiB。文本内容与问题以用户消息传给模型。输入历史最多取 40 条可用文本，含文件标签和正文的字符预算为 10 万。最近一批材料放不下时提示缩短问题或重新选择材料。
- 静态 PNG、JPEG、WebP 每张最多 2 MiB、2,000 万像素。管理端模型目录和用户个人模型各自配置 `supports_images`，默认关闭。确认实际端点支持兼容的 `image_url` 数据输入后再开启。旧客户端更新时省略该字段会保留原设置。未升级的服务没有能力标记，新页面隐藏入口。
- 上传新材料时只发送这一批。未上传新材料的追问仅在历史窗口内复用最后一批文件，且要求模型、服务商、地址与个人配置身份匹配。更换目标后不会自动转交原件，历史提问和回答中引用的内容仍会随上下文发送。需要隔离内容时新开对话。编辑带附件的问题或重新生成时须使用原目标。
- 首次发送、附件和请求回执一起写入。未收到确认时重试沿用原 `client_turn_id`。历史只返回文件名、类型和字节数。下载用当前账号请求 `GET /ai/v1/messages/{message_id}/attachments/{ordinal}`，序号从 0 开始。禁止将原件挂到静态目录，禁止在日志记录请求体。Markdown 导出仅列文件名和大小，问答文字可能包含文件内容。
- 归档保留附件。删除对话会软删除会话并删除对应的附件记录。编辑成功后会删除被替换的后续消息及其附件。备份和已发送到模型的内容另行管理。

部署前备份 MySQL，运行完整业务迁移，核对 `ai_message_attachments`、`ai_provider_catalog.supports_images` 和 `ai_provider_profiles.supports_images`。验证网关请求体上限能容纳 3 MiB 原件编码后的约 4 MiB 加 JSON 和问题文本，并核对 MySQL 的 `max_allowed_packet` 能写入二进制参数。先升级全部 API 实例，再开放客户端。回滚旧 API 前暂停附件写入，旧版本不会回读附件，也不会在编辑或删除时清理附件记录。回归见 `tests/test_ai_attachments.py` 和 `tests/integration/test_agent_mysql.py`。

### 普通聊天运行统计

完整 MySQL 迁移应创建 `ai_run_outcomes` 和三个索引 `idx_ai_outcomes_run`、`idx_ai_outcomes_time`、`idx_ai_outcomes_failure`。仅做身份迁移不会建表。先备份，再迁移并复跑检查，确认无待执行项。旧 API 可以保留此表回滚，回滚期间不会写入统计，也没有新查询接口。

- 管理员 `GET /admin/ai/outcomes` 按 UTC 结束时间读取共享库最近 24 小时的成功、失败、取消与已知输入和输出 Token。起点包含，终点不含。范围是进入 V1 聊天服务的运行，包括访客、登录用户及走同一服务的观象命令。已存回复的回放不重复计入。进入服务前被拒的请求看请求指标，Agent 使用独立记录。
- `limit=0` 只读汇总，默认附最近 20 条失败，最多 50 条。续页原样传回 `next_cursor` 作为 `cursor`。一小时内沿用首屏时间及已写入的最大 ID。游标过期或格式错误需重新加载首屏，较早事务迟交导致总数变化时返回 409。共享库不可读时返回 503。日志按请求 ID 关联，可能已轮转或匹配多条。
- 每次生成分配独立 `run_id`，相同记录重试写入只保留一次。只写结果、固定故障类别、耗时、时间、关联编号和已校验的用量。表中无正文、账号、模型地址或上游异常原文。没有可信的成对用量就计入未知，失败或取消前已回报的用量仍计入合计。不能据此结算。
- 每个进程由单独线程异步写入，最多容纳 128 个未完成任务，关闭时最多等 2 秒排空队列。统计可能滞后，队列满、数据库故障或强制退出会漏记。`incomplete` 仅提示当前进程在窗口内发现的写入丢失，重启后清除。写入触发过期清理，间隔一分钟或每 128 次写入，每次最多删除 512 条超过 7 天的记录。停写时不会主动清理。
- `GET /admin/ai/metrics` 仍返回处理本次查询的进程自启动以来的计数、进行中数量及最近 500 条结束样本的 p95。重启即归零，各进程独立，不可与共享库的 24 小时结果相加。

## 后台运营总览和评论审核

先完成全量 MySQL 迁移并复跑计划，核对 `blog_comments.review_version` 和 `blog.idx_blog_publications(created_at,id)`。存量评论从版本 0 开始。先更新全部 API 实例，再更新 Web。旧进程不检查或递增审核版本，混用时应暂停审核。回滚可保留新增列和索引。仅身份迁移不会代办业务迁移。

- 管理员 `GET /admin/comments/summary` 读取待审核量、其中归档文章的数量、最早提交时间（UTC）。不返回评论正文。审核队列使用同一条件，包含归档或缺正文的文章，排除不可恢复的已删除文章。归档或缺正文的评论可驳回，不能通过。公开端不返回审核元数据，读者评论区仍关闭。
- `GET /admin/comments` 返回文章标题、归档标记、正文可用性和审核版本。列表对同文评论合并检查正文键。`PUT /admin/comments/{comment_id}` 传 `status` 和列表的 `expected_review_version`。先锁文章再锁评论，决定、审核人、版本递增和重算公开计数在同一事务内提交。重复提交相同结果不重复写入。旧请求只能首次处理待审核项或重放已有决定，改判必须带当前版本。冲突返回 409，重新读取后再决定。新版请求遇到文章无法公开返回 422，删除后返回 404。
- `GET /admin/publications/recent` 每页最多五篇，按 `created_at`、`id` 倒序，只返回有可读正文的公开文章。时间保留原数据库时钟，不推断旧数据时区。改文和恢复归档不重置首次发布时间。每次最多核对 100 条候选，正文缺失时可能得到带 `next_cursor` 的空页，原样传入 `cursor` 继续。游标只标记位置，随后的归档会生效，查看新文须回首页刷新。
- `GET /admin/alerts` 返回当前处理请求的进程中累计的请求、网页性能样本量和阈值命中结果。请求错误率为累计 5xx 占比，请求耗时 p95 取最近 200 条。各实例、各次请求的采样范围可能不同。刷新不会创建告警实例，也不会发通知。

## 后台定时告警

适用于单机、单个 API 进程，默认关闭。启用前在静态站点目录外创建仅服务账号可访问、可写且跨版本保留的私有目录。把 `BLOG_ALERT_STATE_PATH` 设为该目录下独立 JSON 文件的绝对路径，重启 API。首次启动会创建状态文件和旁边的 `.lock` 文件。不要复用已有指标快照文件，也不要在进程运行时删除锁文件。无需数据库迁移。移除配置后重启即可停用，保留文件供以后读回。

管理员在总览和请求指标页手动刷新，读取 `GET /admin/alerts` 的可选 `monitor` 字段。原累计统计继续返回。定时采样在 API 进程内独立运行，无需打开页面。

- 每 60 秒轮换一组计数，按现有 `BLOG_ALERT_*` 阈值评估。排除原本忽略的探活等请求及 `/admin/` 路由。错误率统计本轮全部请求中的 5xx，p95 取本轮最后 200 次请求。CLS、FCP、INP、LCP、TTFB 分别计算有效评级中的差评占比。每项至少 5 个样本，低流量时可能持续无法判断。
- 每项只保留最近一次告警，含首次和最近触发时间、触发值、阈值、样本量及恢复时间。新一轮样本足够且同一指标低于告警线才记录恢复。样本不足保留上次结果，180 秒未获得有效样本会标记状态未知。恢复记录中的数值属于最后一次触发。再次触发会替换已恢复记录。
- 状态时间使用 UTC。文件只保存汇总，使用同目录临时文件原子替换。启动时文件损坏、目录不可写或拿不到独占锁时，面板显示不可用。检查路径、权限和进程数，备份异常文件后处理并重启。运行中写入失败时保留内存状态，下轮再写，期间重启可能丢失更新。
- 验收时在隔离环境向被监测路由发送 5 次请求，其中 1 次返回 500。按默认阈值，下一轮可见严重告警。无流量时确认过期，再用一轮 5 次成功请求验证恢复。重启核对读回。此功能不汇总多个进程，也不负责站外探活或发送通知。

### 确认、静默与审计

总览和请求指标页均可处理定时告警。管理员调用 `PUT /admin/alerts/actions`，提交来自当前记录的 `key`、`expected_version`（取自 `version`）和 `action`。操作者编号来自服务端会话。已恢复、过期、版本不符及重复操作返回 409，未启用或存储不可用返回 503。响应丢失时先刷新核对操作记录，避免再次修改。

- `acknowledge` 标记已查看，错误率、严重程度与恢复条件不受影响。
- `silence` 额外提交 `minutes`，仅支持 15、60 或 240。所有管理员的定时告警列表折叠该项，进程累计阈值照常展示。采样继续，可用 `unsilence` 提前解除。服务端按 UTC 截止时间判断是否仍在静默期。
- 升级为严重、过期后再次触发或恢复后重新触发，均清除原确认和静默，生成新版本。页面按读取时的快照展示，外部变化需刷新查看。每次人工处理后页面自动重读告警，重读失败时禁用修改。
- 操作和审计记录由同一个写锁保护，写入同一份状态文件。私有文件保留最近 50 次成功操作，管理员可在 `monitor.actions` 查看操作人编号、目标、首次触发时间、操作时间与静默截止时间。额外向现有轮转日志写入动作类型与请求编号。两处均不适合作长期合规归档。
- 升级前备份旧文件。旧告警缺少版本时由新服务生成。降级到不识别操作记录的版本前先停用定时告警，保留新文件，不要用旧文件覆盖新记录。

## 找回密码

`/forgot-password` 使用现有邮件验证码投递服务。已启用的账号需要在 `auth_verified_contacts` 中拥有验证过的邮箱。未绑定、已停用或无此邮箱的申请不会新建账号，也不向该邮箱发送重置验证码。占位邮箱和资料页的普通邮箱字段都不能用于找回。邮件服务未配置时，页面提示使用原有方式登录。

- `POST /auth/reset_password/request` 接收 `email`，返回一次性申请编号、有效期和重发间隔。用户输入 6 位邮件验证码，5 分钟内有效，60 秒后可重发。
- `POST /auth/reset_password` 接收 `token`（上一步的 `challenge_id`）、`code` 和 `new_password`。一次尝试后需要重新申请。密码或邮箱绑定改变时，旧申请失效。更新密码时同步写入账号事件并清除该账号各设备的登录状态，登录状态服务失败时回滚密码变更。
- 发布验收应使用可控的已验证测试邮箱确认邮件投递、重新登录和其他设备失效。不要在日志或工单保留验证码和密码。

## 博客正文版本与恢复

首次部署带正文版本的 API 时，先按后端发布流程迁移 MySQL，增加可空的 `blog.body_revision`。历史文章该列为空，继续通过 `blogs.blogId` 读取。新建和编辑文章时，API 先将正文按 SHA-256 存入 MongoDB 的 `blog_body_versions` 集合，再在同一个 MySQL 事务里提交标题、标签和正文版本。应用账号需对这两个集合分别具备历史正文读取和版本读写权限。

覆盖公开版本前，在同一事务中把旧版本标题、署名、摘要、分类、标签编号、更新时间和正文哈希写入 `blog_history`。首次替换旧文章时，先把旧正文写入按哈希保存的集合。无法还原启用历史记录前已被覆盖的内容。缺失的旧正文没有可恢复的快照。分类及标签按原编号关联，名称使用当前目录，已失效的条目需要编辑者调整。

管理员通过 `GET /blogs/{blog_id}/history` 按版本降序获取历史摘要，可用 `before` 翻页。详情接口 `GET /blogs/{blog_id}/history/{revision}` 同时返回当前公开版本号。恢复时用该版本号另存一份私稿，确认发布前不会替换读者可见的内容。即使再次发布，浏览量与评论数也不回退。未来清理 MongoDB 时必须保留所有当前正文、历史快照和在途读写引用的版本。

管理后台编辑器、静态预渲染与发布工具均经由博客 HTTP API 读取，问答工具复用同一个公开查询服务。仓库内没有单独导出 MongoDB 正文的备份脚本。备份时先获取 MySQL 一致性快照，再保存两个 MongoDB 集合，使快照引用的正文版本都在备份中。旧正文版本会保留，供已开始读取的请求完成，也允许重复保存相同正文时复用。回滚时应使用支持版本字段的 API；若必须恢复旧读取逻辑，先停止写入并将每篇文章的当前版本回填至旧集合，再切换服务。

生产工作流在新 API 启动前对与容器共享的文件加独占锁。只要验收失败还可能恢复旧 API，新建和编辑文章就返回 HTTP 503，并附带 5 秒的重试提示。读取照常。解除自动回滚后恢复写入。若此后主动降级到旧读取器，仍须按上述流程回填正文。

## 聊天编辑与重试

登录用户通过流式接口编辑并重新生成时，服务端使用数据库记录中的会话 ID 加锁。生成期间保留原消息，成功后在同一个 MySQL 事务中替换问题、后续历史及新回复。旧版单独编辑消息的 PATCH 接口仍即时保存编辑，并使用相同的会话锁。

升级聊天 API 前运行全量 MySQL 迁移，为会话增加默认值为 0 的 `history_revision` 并创建 `ai_edit_receipts`。已有会话从版本 0 开始。会话详情和流事件提供 `history_revision`。登录编辑以 `expected_history_revision` 指明所见版本，并在重试时保留它。普通发送的 `client_turn_id` 与编辑的 `client_reply_id` 分别标识一次操作。相同请求重放可直接读取已保存的回复，即使当天的生成额度已用完。历史冲突时应重新读取会话。首次请求遇到旧 API 明确拒绝回执字段时，网页可使用旧协议提交。

连接中断时，已进入数据库的写入会完成后再释放锁。客户端在未收到完成事件时可以读取会话快照核对回复 ID。可选的 `history_pending: true` 表示读快照前存在会话写入或暂时无法确认租约状态。网页遇到该状态时会有限次重读，用户切换会话或开始另一次操作会结束核对。

## 观象聊天命令

`/ai/v1/runs/stream` 接收以 `/观象` 开头的计算命令。API 进程优先使用 `SUN_WORLD_METAPHYSICS_CLI_PATH` 指定的可执行文件绝对路径，缺省使用同一 Python 虚拟环境中的 `metaphysics`。本机已安装观象时，可在启动 API 的终端导出该变量。另一种安装方式是在取得观象源码的环境中运行下列命令，将引擎安装到目标 API 虚拟环境：

```sh
# 从 chinese-metaphysics-skill 源码根目录执行，将路径替换为目标 API 的 Python。
api_python=/absolute/path/to/sun-world/apps/api/.venv/bin/python
"$api_python" -m pip install --require-hashes -r requirements.lock
"$api_python" -m pip install --no-deps .
```

本次验证使用观象源码 `ceaba52`（包版本 0.2.0，JSON 协议 1.0）。要在容器中启用聊天计算，须给 **API 容器内** 配备引擎及其依赖。`GET /ai/v1/metaphysics/availability` 用固定日期检查真实引擎能否返回农历、宜忌和摘要，每个 API 进程缓存结果 60 秒。标准镜像缺少引擎时该接口返回 `data: false`，工具箱仍提供本机 CLI 说明。探测通过后，`/tools/metaphysics` 和聊天命令菜单会显示聊天入口。发送 `/观象 易经 9 7 7 7 7 7` 应得到乾卦、初爻动和姤卦。

普通聊天和追问使用站点原有的模型配置。显式观象命令由服务端离线计算，复用聊天限流、并发与会话规则。登录后，原始命令与结果存入该账号的聊天记录。进入后续模型上下文时，服务端将用户的观象命令替换为通用提示，保留引擎生成的结果摘要。

游客可以在同一会话连续发送两个算例并追问比较。编辑一条消息或重新生成回复时，客户端把 `run.started` 确认的 `user_message_id` 作为 `parent_message_id` 回传，服务端从该轮起替换临时上下文。后续追问只会看到当前保留的结果。游客标识仅在签发时的游客会话和临时记录内有效。记录过期或超出缓存上限时，编辑会提示新建对话，页面保留已有消息。

## 本地环境变量 / Local Environment Variables

`apps/api/.env.example` documents the supported authentication, OAuth, OTP,
AI, and timeout variables. Copy it to the Git-ignored `.env` only for local
development; never place real secrets in the example file or in `VITE_*`
frontend variables.

```bash
cp apps/api/.env.example apps/api/.env
```

The root `corepack pnpm dev:api` launcher listens on port `8030` and inherits
the current shell environment; it does not automatically load `apps/api/.env`.
Load the file explicitly before starting the API:

```bash
set -a
. apps/api/.env
set +a
corepack pnpm run dev:api -- --reload
```

For Google login, create a Google OAuth client with application type `Web
application`, then set `AUTH_GOOGLE_CLIENT_ID` and
`AUTH_GOOGLE_CLIENT_SECRET`. Both must be present. With the standard local
launcher, register this exact authorized redirect URI:

```text
http://localhost:8030/auth/oauth/google/callback
```

Production uses `https://api.sunworld.site/auth/oauth/google/callback` and
stores the client credentials in
`/home/lighthouse/.config/blog_end/auth.env`. Keep the browser hostname
consistent during local OAuth testing; do not mix `localhost` and `127.0.0.1`.
If you run `apps/api/start.sh` directly on its default port `8000`, change both
`AUTH_PUBLIC_API_ORIGIN` and the Google authorized redirect URI to port `8000`.

After restarting the API, verify that the backend recognized the client without
printing either credential:

```bash
curl -fsS http://127.0.0.1:8030/auth/methods |
  jq '.data[] | select(.id == "google")'
```

The result should contain `"enabled": true`; a real browser authorization is
still required to validate the secret, consent-screen audience, and exact
redirect URI together.

## 本地数据库覆盖 / Local Database Overrides

The API loads `src/conf/<env>.yml` first, then overlays `src/conf/<env>.override.yml`
when that file exists. `src/conf/<env>.override.yml` is the recommended path.

You can also point to another override file with `BLOG_CONFIG_OVERRIDE`, but that
file should live in a Git-ignored location (for example outside repo tracked
files) and must not contain committed secrets.

For local development against the server databases:

```bash
cp src/conf/local.override.example.yml src/conf/local.override.yml
```

Then fill only local machine values and secrets in `local.override.yml`.
By default, this override path is recommended and expected to remain Git-ignored.
If you use a custom path via `BLOG_CONFIG_OVERRIDE`, keep it outside version control
and do not commit real database credentials.

## 部署 / Deployment

当前后端以 Docker 容器 `sun-world-api` 运行在 Nginx 之后；旧
`blog-api.service` 仅保留为回滚路径。
The current backend runs behind Nginx as the `sun-world-api` Docker container;
the legacy `blog-api.service` is retained only as a rollback path.

| 项目 Item | 详情 Detail |
|-----------|-------------|
| 服务 Service | Docker container `sun-world-api` |
| 端口 Port | `8000` |
| 域名 Domain | `api.sunworld.site` |
| 密钥文件 Secret file | `/home/lighthouse/.config/blog_end/auth.env` |

### 服务命令 / Service Commands

```bash
sudo docker ps --filter name=sun-world-api    # 查看状态 / check status
sudo docker restart sun-world-api            # 重启并重新加载 auth.env / restart and reload auth.env
sudo docker logs --tail 100 sun-world-api     # 最近日志 / recent logs
curl -fsS http://127.0.0.1:8000/healthz      # 本地健康检查 / local health
curl -fsS http://127.0.0.1:8000/readyz       # 本地就绪检查 / local readiness
curl -fsS https://api.sunworld.site/healthz  # 公网健康检查 / public health
```

See `deploy/backend/README.md` for the guarded candidate and production cutover
flow. Do not switch to the legacy systemd service merely to apply an OAuth
configuration change.

### 文档 / Documentation

| 文件 File | 内容 Content |
|-----------|--------------|
| `docs/current-state.md` | 当前部署状态 / current deployment state |
| `docs/agent-handoff.md` | 任务交接记录 / task handoff between agents |
| `docs/security-hardening-plan.md` | 安全加固计划 / security hardening status |
| `AGENTS.md` | 项目契约与禁止操作 / project contract and forbidden operations |
| `CLAUDE.md` | Claude Code 使用约定 / how Claude Code works in this repo |
