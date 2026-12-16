# 分文体写作技能：范文评分与本地稿对照

审读日期：2026-11-11。主审：Codex；已结合 [Astra 独立审查](2026-11-11-writing-skills-astra-review.md)复核，下表为复核后的主审结果，初评变化保留在文末。尺度在评分前写入[评分规约](../../.agents/skills/sun-world-blog/references/scoring.md)。本报告是编辑判断，不是客观质量测量或事实认证；分数只用于文体内诊断，不据此作跨文体排名。

## 取样与材料范围

选择既有经典作品（Orwell、PG、Jobs、Hemingway）和有代表性的专业文章（工程、研究解读与历史回顾），检查规则是否能处理不同任务。此为有目的的高质量样本，分布偏高是选择偏差，不能据此推论全网质量或技能成功率。文体为本次审读的主要任务归类，可存在次要类型。

已访问正文并审读开头、核心展开与结尾；长文通过多个正文段落和章节核对，未逐条核验其全部外链与历史事实。没有运行范文代码、重做实验、观看演讲或实际操作网页交互；图表只按正文引用与描述评价组织，不声称验收图像细节。这里不评 HTML 外壳或 Sun World 元数据符合性。

## 评分说明

A任务与读者、B材料与事实边界、C解释/论证/叙事推进、D组织与表达、E文体完成度。每项0–4，总分=(A+B+C+D+E)×5。NR表示材料不足不评分。风格适配独立判断，不因不适合本站而扣文体分。相同缺陷只在最直接的一项扣分。

## 外部样本

下表按样本任务组织而非分数排序。每篇的来源、任务、分项理由与适配意见见后文。

| 样本 | 主要技能 | A | B | C | D | E | 总分 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Cloudflare 2019 故障复盘](https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/) | case-study | 4 | 3 | 4 | 4 | 4 | 95 |
| [GitHub MySQL 高可用](https://github.blog/engineering/infrastructure/mysql-high-availability-at-github/) | design | 4 | 3 | 4 | 4 | 4 | 95 |
| [Feature Visualization](https://distill.pub/2017/feature-visualization/) | explainer | 4 | 4 | 4 | 4 | 4 | 100 |
| [SDK 体积与性能优化实践](https://juejin.cn/post/7158707413858648077) | research | 4 | 3 | 4 | 4 | 3 | 90 |
| [Java 线程池原理与美团实践](https://tech.meituan.com/2020/04/02/java-pooling-pratice-in-meituan.html) | explainer | 4 | 3 | 4 | 4 | 4 | 95 |
| [Maker's Schedule, Manager's Schedule](https://www.paulgraham.com/makersschedule.html) | opinion | 4 | 3 | 4 | 4 | 3 | 90 |
| [Politics and the English Language](https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/politics-and-the-english-language/) | opinion | 4 | 3 | 4 | 4 | 3 | 90 |
| [Jobs 2005 Stanford 演讲正式文稿](https://news.stanford.edu/stories/2005/06/youve-got-find-love-jobs-says) | personal | 4 | 3 | 3 | 4 | 4 | 90 |
| [Hemingway, The Art of Fiction No. 21](https://www.theparisreview.org/interviews/4825/the-art-of-fiction-no-21-ernest-hemingway) | interview | 4 | 3 | 4 | 4 | 4 | 95 |
| [Apollo 13 Review Board Report 历史回顾](https://www.nasa.gov/history/50-years-ago-apollo-13-review-board-report/) | case-study | 4 | 3 | 4 | 4 | 4 | 95 |

### Cloudflare 2019 故障复盘

来源：[原文](https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/)。John Graham-Cumming，2019-07-12。路由：`sun-world-write-case-study`；任务：解释事故为何发生、如何扩散及怎样修复。

A4：开头直接给影响和范围；B3：结尾对不再复发的保证强于正文证据；C4：What happened、What went wrong 与回溯附录形成因果链；D4：过程、系统背景、原因与附录分层；E4：止血、促成因素和长期措施分别呈现。

风格适配：调整后借鉴：保留因果和责任说明，收窄绝对化保证。

### GitHub MySQL 高可用

来源：[原文](https://github.blog/engineering/infrastructure/mysql-high-availability-at-github/)。Shlomi Noach，2018-06-20；网页注明2020更新。路由：`sun-world-write-design`；任务：理解跨机房高可用设计及其选择依据。

A4：High availability objectives 明确目标；B3：failure detection 的无误报观察缺明确时窗，材料呈现尚有口径限制；C4：从 VIP/DNS 失败条件推到解耦发现路径；D4：Putting the flow together 已集中串联路径，组件多本身不扣表达分；E4：正常路径、failover 与网络隔离均展开。

风格适配：可直接借鉴：学习约束到设计的推导，不复制其规模条件。

### Feature Visualization

来源：[原文](https://distill.pub/2017/feature-visualization/)。Chris Olah、Alexander Mordvintsev、Ludwig Schubert，2017-11-07。路由：`sun-world-write-explainer`；任务：理解特征可视化的机制、选择与局限。

A4：开头区分 visualization 与 attribution 并限定范围；B4：标明手选例子、优化条件和未知部分，附实现；C4：从优化目标推到多样性、交互和正则化；D4：按目标、困难和方法分节，专业门槛与预期读者一致，本次未发现足以扣分的组织缺陷；E4：比较机制和误解边界均有具体例子。100分只指正文任务，不表示视觉、实验或全部事实已验收。

风格适配：可直接借鉴：机制和材料相邻；本轮仅审读正文，不宣称图像细节或交互验收。

### SDK 体积与性能优化实践

来源：[原文](https://juejin.cn/post/7158707413858648077)。ByteDance Web Infra，2022-10-26。路由：`sun-world-write-research`；任务：理解如何定位并改善 SDK 开销。

A4：始终围绕 SDK 对业务页面的影响；B3：部分语法与压缩表述的适用工具条件不够显式；C4：拆分监听耗时并解释异步墙钟与主线程成本差别；D4：代码、测量与页面分析按问题递进；E3：测量方法有交代，环境和样本信息仍不足以支持严格复现。

风格适配：调整后借鉴：学习测量和机制，不将特定转译配置的经验变成通用禁令。

### Java 线程池原理与美团实践

来源：[原文](https://tech.meituan.com/2020/04/02/java-pooling-pratice-in-meituan.html)。致远、陆晨，2020-04-02。路由：`sun-world-write-explainer`；任务：理解线程池机制怎样影响业务配置。

A4：原理到业务实践兑现题目；B3：3.4 的故障概率改善主张缺随文观察窗口，个别运算性能表述也未测量，两者不叠加扣分；C4：execute 的创建/排队/拒绝路径与参数案例相连；D4：原理与业务实践分区可定位，Java 基础是受众条件而非表达缺陷；E4：关键源码、任务流转和误用均展开。

风格适配：调整后借鉴：按目标 JDK 查证，并收窄未经测量的性能判断。

### Maker's Schedule, Manager's Schedule

来源：[原文](https://www.paulgraham.com/makersschedule.html)。Paul Graham，2009-07。路由：`sun-world-write-opinion`；任务：论证为何不同工作节奏产生不同会议成本。

A4：两个日程模型始终服务主张；B3：广泛人群概括主要来自个人观察；C4：用时间碎片和 office hours 解释机制与应对；D4：例子递进，末段回到双方协调；E3：虽承认必要会议，协作共同时间的收益等较强反方条件展开仍少；不是按缺实验扣分。

风格适配：仅借鉴局部：保留清晰模型与例子；本站事实分析不能直接照搬人群概括。

### Politics and the English Language

来源：[原文](https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/politics-and-the-english-language/)。George Orwell，1946；基金会授权刊载。路由：`sun-world-write-opinion`；任务：论证含混语言的危害并提出修改原则。

A4：样例到写作规则围绕同一论题；B3：样例代表性与广泛语言判断超出可见材料覆盖，相关范围问题统一在B计；C4：具体坏句、类别与改写之间有可追踪推导，不为B的材料范围重复扣分；D4：分类、改写与规则结构清楚；E3：对语言仅反映社会、难以主动改善的异议呈现较简略，评论的反论点覆盖仍有空间。

风格适配：仅借鉴局部：采用具体词句分析，保留历史议论身份，不当作代表性语料研究。

### Jobs 2005 Stanford 演讲正式文稿

来源：[原文](https://news.stanford.edu/stories/2005/06/youve-got-find-love-jobs-says)。Steve Jobs，2005-06-12；Stanford 保存的准备稿。路由：`sun-world-write-personal`；任务：借三个个人故事向毕业生表达选择与反思。

A4：面向毕业生的任务明确；B3：字体史等反事实表述未在文中独立支撑，官方刊载只确认文本归属；C3：从个人经历到唯一成功路径的普遍化超出个体经验；D4：三段各自推进并回到读者；E4：经历、变化与反思相连，按个人叙述评价而非新闻。

风格适配：仅借鉴局部：可学经历与反思的连接，不移植励志立场、历史断言和虚构人生。

### Hemingway, The Art of Fiction No. 21

来源：[原文](https://www.theparisreview.org/interviews/4825/the-art-of-fiction-no-21-ernest-hemingway)。George Plimpton 采访，1958年春第18期。路由：`sun-world-write-interview`；任务：了解受访者的写作实践和观点。

A4：围绕写作方法和作品持续追问；B3：前言含人物心理推断而未逐一限定为观察解释；C4：从改写到冰山理论，有作品例子并出现对传闻的纠正；D4：问答身份清晰，追问承接前文；E4：前言披露部分回答在阅读板上完成，回答保持归属和语境。

风格适配：调整后借鉴：学习追问与归属；不能借文学口吻编造人物心理。

### Apollo 13 Review Board Report 历史回顾

来源：[原文](https://www.nasa.gov/history/50-years-ago-apollo-13-review-board-report/)。John Uri，NASA，2020-06-15。复核路由：`sun-world-write-case-study`；任务：解释事故调查如何还原原因并改变后续设计。历史回顾是载体，主要任务仍是事故调查案例；不能仅因年代与标题选history。

A4：调查与后续改进贯穿全文；B3：来源归属及可能性明确，但关键调查报告缺精确档案/章节定位，独立核验成本仍较高；C4：遥测、既往制造/测试和后续试验组成因果解释；D4：事件、调查、原因、改造顺序稳定，硬件专业性本身不扣表达分；E4：调查证据与后续处理相连，保留当时未知条件。

风格适配：可直接借鉴：用史料与条件解释演变，不能将机构回顾视为本轮已复核原始试验。

### 不足以完整评分的候选

[Roger Ebert：《2001: A Space Odyssey》1968年影评](https://www.rogerebert.com/reviews/2001-a-space-odyssey-1968)在检索快照可见正文，但本轮直接读取原页返回403。未把检索可见性等同于稳定完整访问，本表记 NR，不给推测分数；它可作为后续 reading 评论模式的候选。本轮未绕过访问限制。

## 本地三稿

评价的是本轮读取的本地文本，不代表线上文章当前版本。未重跑其中代码或复测数据；评分不包含元数据、图片渲染或部署状态。

| 本地稿 | 主要技能 | A | B | C | D | E | 总分 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [认证与权限](../blog/2026-11-10-agent-platform-identity-and-permissions.md) | design | 3 | 3 | 2 | 3 | 2 | 65 |
| [博客问答引用](../blog/2026-11-10-dsh-readonly-blog-qa-p0.md) | explainer | 4 | 4 | 3 | 3 | 3 | 85 |
| [Stars冷启动](../blog/2026-11-10-stars-cold-start-brotli.md) | research | 4 | 3 | 3 | 3 | 3 | 80 |

### 认证与权限：65

- A3：标题与保存草稿问题一致，后两节转入内部下一步，读者目标不够集中。
- B3：设计阶段区分明确，但“已独立评审”等主张没有随文可查依据；这是来源问题，不以尚未实现扣分。
- C2：“认证中心/权限中心”列出职责，却缺少权限撤销怎样进入执行决策的具体路径，机制解释不足。
- D3：从01至05可定位，但审查者和验收计划占据篇末，正文存在交接记录口吻。
- E2：缺同约束下的候选方案和代价，无法完整评估为何选择共用业务判断入口；这是设计取舍缺口，与C中的执行机制缺口区分。

只与 GitHub design 样本比较写作方法：后者把旧方案的失败条件连接到新方案；本地稿需要真实约束、契约和替代方案资料，不能照搬大型系统。两者范围、成熟度与篇幅不同，分差不代表架构本身优劣。

### 博客问答引用：85

- A4：以引用能否对应文章的问题贯穿全文。
- B4：明确模拟模型、固定文章与真实模型待验证，未将链接可访问写成语义可信。
- C3：“搜到以后读正文”说明判断机制，但缺阅读记录与回答提交衔接的关键片段，推导仍可更具体。
- D3：示例与复跑可定位，但 dsh 与 P0 工具背景对非项目读者说明较少。
- E3：已有反例和限制，但同题中的“为何选择搜索后读取”以及其他可行策略的区别展开较少。

可与 Distill explainer 样本对照“论点→具体材料→限制”的组织方式；两篇受众、技术难度与体量差异很大，不按总分决定哪篇更值得读。新增材料应围绕一次引用判断，不扩成完整 Agent 教科书。

### Stars 冷启动：80

- A4：冷启动目标、改动与结果对应。
- B3：给出多组观测和条件，但核心测量标记及采样流程缺可查脚本，独立核对路径不足。
- C3：“6毫秒分片”和“旧请求不覆盖选择”陈述了行为，缺相应执行路径来解释怎样实现。
- D3：“上线与复测”混入提交、清单、域名与健康检查，冲淡核心分析。
- E3：缺分阶段耗时或 profile 来定位初始化瓶颈；已有整体前后结果不能代替瓶颈定位证据。与B的复现入口缺口分别记录，不要求本轮补造采样。

与 SDK research 样本比较：前者的整体和编码对照已分开，后者示范如何拆小成本并连接到优化。下一步应补真实关键代码与测量入口，保留样本限制，不将总收益分摊给缺乏独立对照的某项。

## 可以与不可以据此得出的结论

- 已经有实际可读的20个技能与一套文体内评分尺度，能让不同文章采用不同材料要求。
- 本轮经典作品和专业范文对照能暴露规则是否过度技术化，并给已有稿件提出具体改法。
- 不能宣称20种成稿能力已全部验证；外部样本主要覆盖设计、案例（含历史回顾载体）、研究、解读、观点、个人与采访，其他类型仍以路由和材料不足场景检查为主。
- 没有生成重写版、没有用同一批素材做前后盲评，因此不能声称新技能将文章提高了多少分。
- 主审分数与 Astra 独立分数若有明显分歧，应保留差异与材料依据，不能把两者取平均伪装成客观测量。

## Astra 审查状态

[Astra报告](2026-11-11-writing-skills-astra-review.md)通过规则与前向路由审查，无阻塞P1/P2。覆盖25个任务场景及20类技能，附两段实际的缺材料交付。它的10篇独立评分在读取本表前完成；本地三稿仅为主审意见，未获Astra独立评分。

主审初评与Astra初评没有单项相差2级或总分相差10分，仍逐项复核。没有取平均或以审查模型身份决定分数。以下保留修改轨迹，Astra报告中的主审对照指复核前版本：

| 样本 | 主审初评 | 复核后 | 修改依据 |
| --- | --- | --- | --- |
| GitHub | B4/D3，95 | B3/D4，95 | 补计无误报观察缺时窗；原文已有集中故障流程，撤回表达扣分 |
| Distill | D3，95 | D4，100 | 未承诺零基础，专业门槛本身不构成组织缺陷；只评价正文 |
| 美团 | D3，90 | D4，95 | 原理与实践的分区清楚，Java前置知识是受众条件 |
| PG | E4，95 | E3，90 | 强反方条件覆盖仍有空间；与B的经验外推问题区分 |
| Orwell | C3/E4，90 | C4/E3，90 | 材料范围统一计B，撤回可能重复的因果扣分；另按反论点覆盖评E |
| NASA | history、B4/D3，95 | case-study、B3/D4，95 | 按主要阅读任务校准文体，补档案定位限制并撤回专业性扣分 |
| Jobs | C3，90 | C3，90 | 主审保留；Astra独立初评C4/95，后认可“唯一途径”是不同于字体史的推理问题，复核为C3/90 |

Cloudflare、字节SDK、Hemingway分项未变化。两位审读者在部分问题的初始定位不同，保留于独立报告；讨论后相同分数不表示统计一致性或客观事实。评分表已做范围与加总检查，仍没有20类真实成稿验证。

