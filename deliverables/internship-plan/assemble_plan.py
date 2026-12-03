import json, re, datetime
from pathlib import Path
ROOT=Path(__file__).resolve().parent
START=datetime.date(2026,11,16)
OUT=ROOT/'2027春季实习备战计划_逐日执行版_完整优化.md'
schedule={1:[1],2:[217,242],3:[49,283],4:[125,167],5:[11],6:[3],8:[209],9:[438,567],10:[20,155],11:[232,739],12:[206,21],13:[141,19],15:[704,35],16:[34,33],17:[94,104],18:[226,102],19:[200],20:[695,733],22:[994],23:[78],24:[46,77],25:[39],26:[121,55],27:[45],29:[763],30:[70,746],31:[198],32:[322],33:[300],34:[62,64],36:[1143],37:[215],38:[347],39:[56,973],40:[560],41:[53],43:[238,128],44:[207],45:[210],46:[133],47:[208],48:[146],50:[54],51:[88,160],52:[101,75]}
raw='''1|两数之和|two-sum
217|存在重复元素|contains-duplicate
242|有效的字母异位词|valid-anagram
49|字母异位词分组|group-anagrams
283|移动零|move-zeroes
125|验证回文串|valid-palindrome
167|两数之和 II|two-sum-ii-input-array-is-sorted
11|盛最多水的容器|container-with-most-water
3|无重复字符的最长子串|longest-substring-without-repeating-characters
209|长度最小的子数组|minimum-size-subarray-sum
438|找到字符串中所有字母异位词|find-all-anagrams-in-a-string
567|字符串的排列|permutation-in-string
20|有效的括号|valid-parentheses
155|最小栈|min-stack
232|用栈实现队列|implement-queue-using-stacks
739|每日温度|daily-temperatures
206|反转链表|reverse-linked-list
21|合并两个有序链表|merge-two-sorted-lists
141|环形链表|linked-list-cycle
19|删除链表的倒数第 N 个结点|remove-nth-node-from-end-of-list
704|二分查找|binary-search
35|搜索插入位置|search-insert-position
34|在排序数组中查找元素的第一个和最后一个位置|find-first-and-last-position-of-element-in-sorted-array
33|搜索旋转排序数组|search-in-rotated-sorted-array
94|二叉树的中序遍历|binary-tree-inorder-traversal
104|二叉树的最大深度|maximum-depth-of-binary-tree
226|翻转二叉树|invert-binary-tree
102|二叉树的层序遍历|binary-tree-level-order-traversal
200|岛屿数量|number-of-islands
695|岛屿的最大面积|max-area-of-island
733|图像渲染|flood-fill
994|腐烂的橘子|rotting-oranges
78|子集|subsets
46|全排列|permutations
77|组合|combinations
39|组合总和|combination-sum
121|买卖股票的最佳时机|best-time-to-buy-and-sell-stock
55|跳跃游戏|jump-game
45|跳跃游戏 II|jump-game-ii
763|划分字母区间|partition-labels
70|爬楼梯|climbing-stairs
746|使用最小花费爬楼梯|min-cost-climbing-stairs
198|打家劫舍|house-robber
322|零钱兑换|coin-change
300|最长递增子序列|longest-increasing-subsequence
62|不同路径|unique-paths
64|最小路径和|minimum-path-sum
1143|最长公共子序列|longest-common-subsequence
215|数组中的第 K 个最大元素|kth-largest-element-in-an-array
347|前 K 个高频元素|top-k-frequent-elements
56|合并区间|merge-intervals
973|最接近原点的 K 个点|k-closest-points-to-origin
560|和为 K 的子数组|subarray-sum-equals-k
53|最大子数组和|maximum-subarray
238|除自身以外数组的乘积|product-of-array-except-self
128|最长连续序列|longest-consecutive-sequence
207|课程表|course-schedule
210|课程表 II|course-schedule-ii
133|克隆图|clone-graph
208|实现 Trie（前缀树）|implement-trie-prefix-tree
146|LRU 缓存|lru-cache
54|螺旋矩阵|spiral-matrix
88|合并两个有序数组|merge-sorted-array
160|相交链表|intersection-of-two-linked-lists
101|对称二叉树|symmetric-tree
75|颜色分类|sort-colors'''
problems={int(line.split('|')[0]):line.split('|')[1:] for line in raw.splitlines()}
first={q:d for d,qs in schedule.items() for q in qs}
assert len(first)==66 and set(first)==set(problems)
def qlink(q):
    name,slug=problems[q]
    return f'[LC {q} {name}](https://leetcode.cn/problems/{slug}/)'
def date(d): return (START+datetime.timedelta(days=d-1)).isoformat()
def due(d):
    return [(gap,schedule.get(d-gap,[])) for gap in (1,3,7,14,28) if schedule.get(d-gap)]
def alg(d):
    new=schedule.get(d,[])
    a=('新题：'+'；'.join(qlink(q) for q in new)+'。') if new else '不安排新题；完成到期复习，再从红色错题中限时复写2题。'
    rev='；'.join(f'首做+{gap}天：'+ '、'.join(f'LC {q}' for q in qs) for gap,qs in due(d))
    return a+(' 今日到期复习：'+rev+'。' if rev else ' 暂无到期题，余时补边界测试和复杂度解释。')+' 按第六节的90分钟规则执行，超时题记入补缺队列。'

header='''# 2027春季实习备战计划（60天逐日执行·完整优化版）

**学习日期：2026年11月16日—2027年1月14日，共60天。**  
**投入：每天10小时净学习时间，总计600小时。**  
**主攻：Agent / 大模型应用开发实习生、Python后端实习生。**  
**辅助：Android / Kotlin实习生；Android仅作为主项目的辅助客户端。**  
**主项目：企业 IT 工单智能处理 Agent。**  
**修订日期：2026年11月15日。**

## 一、修订说明与执行原则

本版直接基于《2027春季实习备战计划_逐日执行版 (1).md》完整重排，保留原日期、60天、每天10小时、主项目和全部技术方向。同时对照《2027 春季实习备战计划.md》补回早期范围中遗漏的技术点和题目。本文是完整执行计划，可替代逐日原稿。

| 优化项 | 本版具体落点 |
| --- | --- |
| 需求提前 | Day01形成需求与验收草案，Day03状态机，Day07需求v1，后续随实现维护 |
| Python异步 | Day09—10系统练习；Day13异步数据库，Day16—18异步模型与流式取消，Day40故障复验 |
| RAG对比实验 | Day24先建评测集；Day28基线；Day29切块/Top-K；Day30混合检索；Day31重排消融与保留测试集 |
| LangSmith / OpenTelemetry | Day18初接LangSmith；Day37评测追踪；Day38 OTel；Day39关联与失败回放 |
| 算法间隔复习 | 66题并集；首做+1/+3/+7/+14/+28天，逐日列出到期题，末期不再集中塞13题 |
| 模拟面试 | Day21、Day42、Day59三次完整60分钟面试，均有评分、整改和复测 |
| Android辅助定位 | Day50—55集中完成薄客户端；保留Kotlin/Compose/Room/协程等原范围，Agent和授权逻辑留在后端 |
| 每周安排与验收 | 8个完整周+第9周4天，逐日学习、算法、官方文档、可验收产物一一对应 |

不把“看过”记为“掌握”：每项至少留下代码/测试/实验报告/口头讲解中的可核验证据。概念覆盖不等于生产级精通；600小时用于达到实习项目的独立实现、验证和讲解能力。所有业务数据使用本地合成样例，不连接真实企业系统。

## 二、每天10小时的固定安排

为容纳间隔复习，将原来文档学习的30分钟移入算法时段；独立编码和项目开发时间保留。

| 时间 | 内容 | 净时长 | 60天合计 |
| --- | --- | --- | --- |
| 08:00—09:30 | 官方文档、概念和设计笔记 | 1.5小时 | 90小时 |
| 09:45—11:45 | 独立编码训练 | 2小时 | 120小时 |
| 13:00—16:00 | 主项目实现、实验与调试 | 3小时 | 180小时 |
| 16:15—17:45 | LeetCode新题与间隔复习 | 1.5小时 | 90小时 |
| 19:00—20:00 | 面经、项目表达或模拟面试 | 1小时 | 60小时 |
| 20:15—21:15 | 测试、验收和复盘 | 1小时 | 60小时 |
| **合计** | **餐饮、休息不计入** | **10小时** | **600小时** |

Day07/14/21/28/35/42/49/56以整合、复习、修复为主；少量新概念只服务当周整合，不称为休息日。每个周整合日的90分钟无AI独立编码放在原2小时编码时段中，余下30分钟整理。Day60再做一次最终独立抽测。模拟面试占当天1小时面经，不另加时。

若单日卡住，记录具体未完成项，用Day53—60算法无新题时段和Day56—58技术复测时段回补；不挤占睡眠、不把未通过项改成“完成”。优先保住需求闭环、主后端、评测和恢复，再缩减UI美化、额外文档数量与无关重构，原定技术练习仍须完成。发生较大延误时如实标明未完成项，不通过虚报验收维持“全会”。

## 三、主项目需求、范围和交付物

### 3.1 用户故事与边界

员工提出电脑、网络、软件、账号问题；Agent分类并检索IT知识库，给出有依据的建议，必要时提出工具调用；服务端授权后执行。高风险修改/分派先进入人工审批，批准后重新验证权限和参数，再恢复执行。不会自动操作真实电脑或重置真实账号。

Day01先写这8条验收故事：员工可提单；员工仅可看自己的工单；处理人按权限处理；管理员可审批；有依据时引用文档；无依据时拒答或转人工；重复提单不重复写入；中断后可恢复且不重复执行副作用。Day23/35/41补足审批与恢复证据。

### 3.2 技术范围（全部必学）

| 范围 | 必须覆盖 | 主要日期 |
| --- | --- | --- |
| Python | 容器、控制流、函数、类型提示、字符串、lambda、日期、文件/JSON、异常、OOP/拷贝、模块、迭代器/生成器/yield、装饰器、上下文、GIL、asyncio、pytest | D01—10，D13—18 |
| 网络与后端 | HTTP/HTTPS/REST、TCP/UDP/握手挥手、FastAPI/依赖注入/OpenAPI、Pydantic、SQL/SQLite、PostgreSQL/SQLAlchemy/迁移/事务/索引/连接池、JWT/RBAC、Redis | D11—15，D43 |
| LLM与Agent | Prompt/Few-shot/角色、Token/上下文、结构化输出、Streaming/SSE、Function Calling/Schema、注册/分发、手写Loop、计划依赖、单/多Agent边界、人工审核 | D16—23 |
| RAG | PDF/文本解析、Chunk/Overlap、Embedding/余弦、Chroma持久化/更新、Metadata Filter、Top-K、关键词/混合检索、Rerank、引用/拒答、评测与消融 | D24—31 |
| 工作流 | LangGraph State/Node/Edge/Conditional Edge、Checkpoint/thread_id、Interrupt/Resume、会话隔离、HITL | D32—35，D41 |
| 评测与可观测 | Agent成功率/工具选择/参数准确率、LangSmith数据集/实验/Tracing、OpenTelemetry Trace/Span/Metric/OTLP、ID关联、失败回放 | D18，D28—31，D36—39 |
| 可靠性与安全 | 超时/取消/重试/退避/降级、幂等/事务/断点恢复、Token成本/配额/限流、最小权限、Prompt Injection、用户隔离、密钥与日志脱敏 | D10，D20，D40—44 |
| 协议与工程化 | MCP Host/Client/Server、Tools/Resources/Prompts、传输与发现、Python SDK、两个只读工具；Git、Linux、Docker/Compose/卷/健康检查、测试分层 | D01起，D45—49 |
| Android | Kotlin空安全/集合/Lambda/扩展/Data/Sealed Class、四组件/Activity生命周期、Compose/State/ViewModel/MVVM、Retrofit/OkHttp、协程/Flow/StateFlow/取消、Room、SSE/错误恢复 | D50—55 |
| 算法与求职 | 两版原稿题目并集66题、间隔复习、面经、3次模拟面试、两版简历、JD与投递、架构图/演示/真实Bug复盘 | 每日及D58—60 |

原小Demo以同等能力保留：学生信息管理映射工单CRUD与成绩排序练习；待办JSON映射工单CLI；日志分析保留独立工具；SQLite待办保留独立实验；Task API映射工单后端；LLMClient、Mini Tool Agent、知识库与Android聊天界面继续独立可运行。工具示例create_task/list_tasks对应create_ticket/list_tickets，calculate保留为纯函数练习。

### 3.3 数据、接口与目录

核心表：users、tickets、messages、knowledge_documents、agent_runs、tool_call_logs、approval_records；按实现增加会话、chunk元数据、幂等记录、checkpoint存储。工单状态与审批状态分开，避免把“待审批”混成所有工单状态。认证上下文提供用户身份，模型和客户端不能自行赋权。

核心接口：`POST /auth/register`、`POST /auth/login`、`GET/POST /tickets`、`GET/PATCH /tickets/{id}`、`POST /agent/chat`、`GET /agent/runs/{id}`、`POST /approvals/{id}/decision`、`POST /knowledge/documents`、`GET /health`。为历史补`GET /conversations/{id}/messages`，为审批补列表/详情；每项均校验归属。SSE固定使用POST聊天接口，移动端使用支持POST请求体的流式消费。

建议目录：`backend/`、`android/`、`examples/`、`tests/`、`evals/`、`docs/`、`infra/`。版本、数据集、实验配置、依赖锁文件随项目保存；Python采用3.12系列作为教学基线，实际安装兼容补丁版本；其他依赖选互相兼容的稳定版本并锁定，不在中途无理由升级。官方文档入口核对时间为2026-11-15，执行时按锁定版本阅读。

建议证据目录：`docs/requirements.md`、`docs/architecture.md`、`docs/api-contract.md`、`docs/weekNN-review.md`、`evals/rag/`、`evals/agent/`、`docs/observability/`、`docs/mock-interviews/`、`docs/bug-reports/`。本文里的文件名是未来学习产物要求，不表示这些项目功能已经完成。

## 四、每周详细安排总览

每周表中的题目是首次学习范围，逐日部分另列具体题号和到期复习。每周验收只要求已排到当周的功能。

'''

weeks=[
(1,7,'Python、早期需求与CLI','D01需求/控制流；D02容器；D03函数/状态机；D04字符串/排序；D05JSON；D06OOP；D07整合','需求v1、状态图、工单CLI、JSON持久化、至少15个单元测试、15份JD摘要'),
(8,14,'Python异步与后端基础','D08日志/生成器；D09异步基础；D10取消/限并发；D11HTTP/FastAPI；D12Pydantic/SQLite；D13PostgreSQL/ORM；D14整合','日志工具、异步故障实验、可运行CRUD API、迁移/回滚与接口测试；本周不提前验收JWT'),
(15,21,'鉴权、LLM与手写Agent','D15JWT/RBAC/Redis；D16模型/结构化；D17SSE；D18LangSmith入门；D19工具；D20幂等；D21Loop/模拟1','隔离测试、LLMClient、4个业务工具、手写Loop、成功/失败trace、模拟面试1及简历初稿'),
(22,28,'计划、审批与RAG基线','D22计划/边界；D23审批；D24文档/标注；D25切块/Embedding；D26Chroma；D27引用/过滤；D28评测','审批状态机、20文档、50问分集、纯向量基线报告，30开发/20封存测试隔离'),
(29,35,'RAG对比与LangGraph','D29Chunk/Top-K实验；D30混合；D31重排/消融；D32图基础；D33路由；D34Checkpoint；D35中断恢复','参数与策略对比报告、测试集实测、图工作流、持久化恢复和人工审批证据'),
(36,42,'评测、可观测与可靠性','D36Agent评测；D37LangSmith；D38OTel；D39关联回放；D40超时重试；D41幂等恢复；D42模拟2','20个Agent场景、两种追踪证据、3个失败回放、崩溃后无重复副作用、模拟面试2'),
(43,49,'成本、安全、MCP与部署','D43成本/Redis；D44安全；D45MCP基础；D46Server/Client；D47Linux/Git/Docker；D48Compose；D49后端验收','成本报告、隔离/注入测试、2个MCP只读工具、Compose持久化与后端端到端报告'),
(50,56,'Android辅助客户端与整合','D50Kotlin/组件；D51Compose；D52网络/协程；D53SSE/Flow；D54Room/错误；D55客户端验收；D56整合','登录/查单/聊天/引用/流式/Room历史客户端，断网/401/取消测试，前后端整合证据'),
(57,60,'复测、材料与最终面试','D57故障/性能复测；D58README/简历/视频；D59模拟3；D60最终验收/投递','完整测试与实验归档、2版简历、3—5分钟视频、3次模拟面试记录、投递表')]

footer='''## 六、算法完整清单与间隔复习机制

### 6.1 范围与90分钟分配

原16周计划64题，原逐日稿51题，合并去重后66题。恢复逐日稿遗漏的LC 19、33、45、55、77、94、121、128、209、322、438、567、733、763、973，保留逐日稿新增的LC 133、210。题目官方链接在下面清单与首次学习日均可直接打开。

每天按这套时间上限执行：单新题日40分钟新题+40分钟到期复习+10分钟错因/复杂度；双新题日每题25分钟+40分钟到期复习；无新题日40分钟到期复习+40分钟两道红题复写+10分钟归档。没有到期任务的时间用于边界测试和同题不同解法。

首轮时间是学习预算，不是假定每道中等题都能25分钟独立做出。先独立尝试，卡住可读一层提示，关闭答案重写，并标记“提示后通过”；未完成进入红题队列。Day53—60不排新题，是补做/复写缓冲，不是新增技术日程。若题目完成日期改变，间隔日期以实际首做日重算。

| 间隔 | 当天动作 | 每题预算 |
| --- | --- | --- |
| 首做+1天 | 闭卷说出思路、复杂度、一个边界 | 2分钟 |
| 首做+3天 | 手写关键循环/递归条件/状态转移，检查易错点 | 3分钟 |
| 首做+7天 | 闭卷完整复写并跑边界；超时即记红题 | 10分钟 |
| 首做+14天 | 解释正确性、换一个边界、与相似题比较 | 3分钟 |
| 首做+28天 | 迁移回忆与核心代码；每周选薄弱题补完整复写 | 3分钟 |

“到期复习”不等于当天所有题都完整编码；完整复写主要放在+7、每周整合和红题时段。任何不能独立解释或测试失败的题都在次日进入红题优先队列，替换重复口述；占用超过40分钟时把一题首次学习移到Day53—58补缺位，并更新实际排期，不能静默跳过复习。掌握标准：闭卷完整通过两次（至少间隔7天），能解释复杂度和边界；否则最终清单记“已学习、待巩固”。

错题表字段：题号、专题、首次尝试日、是否用了提示、错误根因、+1/+3/+7/+14/+28实际复习日、最近独立通过日、下一次复习日、红/黄/绿状态。不要只记“已AC”。

### 6.2 66题与具体复习日

表中D61及以后只是60天结束后的维护队列，不增加本轮天数或600小时，也不假装晚学题已在本轮完成28天复习。D61为2027-01-15，D80为2027-02-03；后续按当天空余时间延续维护。

'''

tail='''## 七、RAG实验执行规范与报告模板

### 7.1 数据集先行

Day24固定20份合成IT知识文档，含PDF和Markdown/文本；扫描PDF若无法解析先明确报告，不假装提取成功。50问分为30开发、20封存测试：开发集24可答+6不可答，测试集16可答+4不可答；可答题中包含同义表达、精确故障码、跨段证据。相近问题按题目家族分组后划分，避免同义改写跨集。知识库共享，测试问题、参考答案与评分信息不用于调参。

标注字段：question_id、question、family、answerable、reference_answer、relevant_document_ids、evidence_spans（稳定文档ID+页码/标题+证据文本位置）、required_role。不能只用某种切块下的chunk_id作金标准。版本化语料、分集清单和标注，实验换chunk时仍能比较同一证据。

### 7.2 必做实验矩阵

| 实验 | 改动 | 固定项 | 执行与验收 |
| --- | --- | --- | --- |
| E0 基线 | 纯向量；chunk=512 tokens、overlap约10%、Top-K=5 | 语料、Embedding、权限过滤、查询集 | D28开发集跑通，逐题保存排名、来源和耗时 |
| E1 切分 | chunk=256/512/1024 tokens | overlap比例10%、Top-K=5、其余同E0 | D29在30开发问比较，明确tokenizer和实际切块长度 |
| E2 K值 | Top-K=3/5/10 | 开发集选定chunk与其余参数 | D29记录Hit@K/Recall@K及上下文量；不同K不能只比较一个不标K的“准确率” |
| E3 混合检索 | BM25、纯向量、BM25+向量RRF | 相同授权候选范围和最终K=5 | D30对比精确术语/故障码与同义表达，中文分词规则固定 |
| E4 重排 | 同一候选Top-20直接取前5，与CrossEncoder重排后前5 | 候选集合、reranker版本、K=5 | D31记录重排增益和新增延迟，召回不到的证据不算重排可修复问题 |
| E5 消融 | 选中组合移除混合或移除重排 | 其他参数、生成配置、上下文预算 | D31开发集解释各组件价值；无收益可保留简单方案 |
| E6 封存测试 | E0与开发集最终选中方案 | 20测试问，固定模型/Prompt/过滤/生成预算 | 冻结配置后一次性评估两方案；不可看测试结果继续调参后仍称其封存测试 |

先做低成本检索比较，再仅对E0和最终方案做完整生成。设定统一最大上下文token预算并记录截断位置；检索指标在截断前统计，证据进入实际生成上下文的覆盖率另记。超预算就减少探索配置或使用固定mock排查链路，不混合mock与真实模型的效果数字。所有预算与指标都是计划验收要求，不是已经获得的结果。

### 7.3 指标定义

对可答问题q，G(q)为相关文档ID集合，R_k(q)为前k个chunk对应的去重文档ID集合：Hit@k=是否有交集，Recall@k=交集数/相关文档数；报告全体可答问题均值。MRR取首个相关结果排名的倒数后平均。无答案题不塞进Recall分母，单列正确拒答率；可答题另记误拒率。

答案质量至少人工核查10条固定问题，包含错误引用和无答案样例；以题目为单位判断答案正确、引用是否实际支持关键结论。自动LLM裁判仅作补充，保留评分理由，不代替人工标注。多文档题补证据覆盖率，避免单文档命中掩盖缺失依据。

性能记录检索、重排、生成及端到端耗时、p50/p95、输入/输出Token与费用。注明硬件、模型、缓存冷热、并发与样本数；先记录原始次数再算百分比，小样本p95仅供本地对照。最终生成默认两方案各一次；如果预算允许重复3轮，须在查看测试结果前固定轮数并报告全部轮次。

报告文件：`evals/rag/configs/`、`dataset.jsonl`、`runs.jsonl`、`summary.csv`、`report.md`。CSV列含experiment_id、split、版本、chunk/overlap/K、检索策略、重排、Hit/Recall/MRR、答案正确/引用支持/拒答、p50/p95、Token、费用。结果未跑前留“未测”，不能写虚构提升。报告解释至少5个失败案例及相应修复层：解析、切块、召回、重排、生成、权限。

参考：[Chroma查询](https://docs.trychroma.com/docs/querying-collections/query-and-get)、[检索与重排](https://www.sbert.net/examples/sentence_transformer/applications/retrieve_rerank/README.html)、[LangSmith RAG评测](https://docs.langchain.com/langsmith/evaluate-rag-tutorial)。

## 八、异步、可观测和恢复的验收标准

| 能力 | 最小证据 | 不算通过的情况 |
| --- | --- | --- |
| 异步并发 | 可控本地服务10请求的串行/并发对照，最大活跃请求≤5 | 仅把def改成async def；同步阻塞仍在事件循环中 |
| 超时/取消 | 正常、429、超时、断流、取消5类测试；清理资源后传播取消 | 无限重试，吞掉CancelledError，退出后仍有遗留任务 |
| 数据库异步 | 每请求/每并发任务独立Session，回滚/连接释放测试 | 并发复用同一个AsyncSession |
| LangSmith | 成功与失败trace，模型/检索/工具调用，数据集与版本实验 | 只有截图，没有run/版本/输入输出的对应记录 |
| OpenTelemetry | 真实父子span、HTTP入口与业务span、OTLP导出、请求数/延迟指标 | 给日志随手加随机trace_id就称全链路追踪 |
| 两套系统关联 | 业务run_id关联OTel trace_id与LangSmith run ID，故障可定位 | 假定开两个SDK就自动生成统一trace |
| 断点恢复 | checkpoint重启恢复、审批通过/拒绝/过期、权限重验 | 只有内存状态，重启后无法恢复 |
| 幂等与副作用 | 写入成功后、checkpoint推进前崩溃，恢复仅有一次业务写入 | 把checkpoint当事务，直接重跑所有写工具 |

LangSmith用于观察LLM/检索/工具和评测；OTel用于HTTP、数据库、外部调用及运行指标。先独立跑通再关联；选用手动或自动插桩时检查重复span。模拟数据也要做字段白名单和脱敏；失败回放默认用mock或只读工具，真正重试写工具必须使用原幂等键和服务端授权。`to_thread`的调用者取消并不保证工作线程停止。

参考：[Python异步任务](https://docs.python.org/3.12/library/asyncio-task.html)、[LangSmith入门](https://docs.langchain.com/langsmith/observability-quickstart)、[OTel Python](https://opentelemetry.io/docs/languages/python/instrumentation/)、[OTel导出](https://opentelemetry.io/docs/languages/python/exporters/)、[LangGraph恢复](https://docs.langchain.com/oss/python/langgraph/interrupts)。

## 九、面经、三次模拟面试与求职安排

### 9.1 每日面经方法

普通日1小时：20分钟解释当天2—3题，20分钟结合项目代码举例，10分钟回答追问，10分钟记录录音卡点。周整合日回看当周弱项，不机械堆新题。每个答案含原理、实际代码位置、一个失败案例和一个取舍；文档记得再多也不能替代口述。

必考范围：Python容器/参数/OOP/生成器/装饰器/上下文/GIL/异步；HTTP/TCP/REST/FastAPI/Pydantic/SQL/索引/事务/连接池/JWT/RBAC/Redis；LLM/Token/Prompt/结构化/流式/重试；工具注册/Schema/授权/幂等；Loop/计划/预算/单多Agent；RAG切块/Embedding/过滤/重排/混合/指标/拒答/RAG与微调；LangChain与LangGraph区别、状态/持久化/恢复；LangSmith、OTel、评测/失败回放；成本/限流/安全/MCP；Git/Linux/Docker/测试分层；Android全范围；项目贡献/选型/架构/3个Bug/扩展方案。

### 9.2 三次完整模拟

| 日期 | 阶段 | 60分钟安排 | 必交成果与整改 |
| --- | --- | --- | --- |
| D21 / 12-06 | 基础与手写Agent | 自述5 + Python/异步/HTTP15 + 项目20 + 算法15 + 故障5 | 录音、评分、3个问题；D22/23复测 |
| D42 / 12-27 | RAG与工程深挖 | 自述5 + RAG实验15 + 状态/追踪15 + 算法15 + 故障10 | 解释真实实验与恢复证据；D43/44复测 |
| D59 / 01-13 | 求职综合面试 | 自述5 + 基础10 + Agent项目20 + 算法10 + 故障5 + Android10 | 两版简历各自追问点；D60复测并记录剩余弱项 |

每轮算法从已学红/黄题随机抽一题，面试中的短编码不算额外新题。邀请同学或AI按岗位JD追问，事后再看参考答案；面试中不实时求助。评分100分：基础20、项目深度30、编码20、排障20、表达10；75分为本计划自定达标线，越权/重复副作用等关键错误必须修正。未达标记录弱项，不为了达标改分。

### 9.3 投递节奏

| 周期 | 动作 | 占用的已有时段 |
| --- | --- | --- |
| D01—14 | 至少15—20份Agent/AI应用/Python后端/Android JD，记录要求频次 | 面经和周复盘时段 |
| D15—28 | Agent简历初稿；主流程能演示后少量试投，未完成模块标在做 | 项目材料整理和面经时段 |
| D29—42 | 用真实RAG实验、图恢复与评测更新简历，每周3—5个匹配岗位 | 周整合/面经时段 |
| D43—56 | 部署与演示稳定后持续投递；Android只作为客户端能力补充 | 周整合/面经时段 |
| D57—60 | 两版简历定稿、仓库/视频/实验材料校验、按目标岗位投递 | 当日已列项目时段 |
| 2027-01-15起 | 持续投递、面试、错题维护和针对性补缺 | 本轮60天之外的维护阶段 |

两版简历区分表达重点：Agent版突出后端、工具安全、RAG实验、评测与恢复；Android版突出Compose/MVVM/协程/网络/Room和与Agent后端协作。均只写亲手实现且能展示证据的功能，不把本地实验称为真实企业生产落地。

## 十、AI使用、每日记录与最终验收

允许AI解释概念、给局部提示、分析报错、审查代码和补边界用例；核心语法、SQL、工具分发、手写Loop、RAG、状态恢复、鉴权与客户端主流程必须可独立复写。每次按“需求/输入输出→伪代码→独立实现→官方文档→局部提示→测试→关闭AI讲解”的顺序执行。生成的样板代码也要能解释。

每日记录字段：日期/Day、六时段实际用时、当天提交、测试命令与结果、实验配置/证据路径、算法首次与复习状态、面经卡点、真实Bug根因、未完成项、明日优先项。每周整理一次，不把未通过测试的产物勾选完成。

### 最终交付清单

- [ ] 60天日程按真实记录执行；工时不含吃饭休息，调整有记录。
- [ ] 需求、角色权限矩阵、工单状态机、API契约、架构图、ER图与实现一致。
- [ ] Python CLI/日志/SQLite练习和异步5类故障实验可独立解释与复写。
- [ ] FastAPI/PostgreSQL/SQLAlchemy/JWT/RBAC/Redis基础可运行，至少15个核心单元测试及10个接口/数据库集成用例通过。
- [ ] LLMClient支持结构化输出、多轮历史、Streaming、超时/取消/有限重试和Token记录。
- [ ] 4个工单业务工具、服务端授权、幂等日志、最大5步手写Loop、结构化计划与人工审核完整。
- [ ] 20份知识文档、50问分集、Chunk/Top-K/混合/重排/消融报告存在；保留测试集未用于调参；真实引用与拒答可演示。
- [ ] LangGraph节点/条件路由、持久化checkpoint、thread_id隔离、Interrupt/Resume及崩溃恢复通过。
- [ ] 至少20个Agent场景评测有逐条结果、版本、成功率与失败分类，不用单次成功代表全部通过。
- [ ] LangSmith和OpenTelemetry均实际接入；能关联一次请求，解释3个失败案例并安全回放。
- [ ] 超时、幂等、事务、重试、预算、限流、Prompt Injection、用户隔离、日志脱敏有故障或安全测试证据。
- [ ] MCP Server的get_ticket/list_tickets两个只读工具可通过测试Client发现和调用，未授权请求失败。
- [ ] Docker Compose干净启动可复现；数据库、Chroma与checkpoint持久化；健康检查和数据恢复已验证。
- [ ] Android辅助客户端支持登录、工单查询、聊天/引用、SSE、Room历史和错误恢复；不保存模型Key，不在端上决定权限或执行Agent工具。
- [ ] 66道算法均有学习记录，掌握与待巩固分开；间隔复习日期明确，60天后队列已登记。
- [ ] 3次完整模拟面试及整改复测、两版简历、至少15—20份JD表、投递记录、3—5分钟演示和3个真实Bug复盘齐全。
- [ ] 最终能从登录演示“提单→分类→RAG引用→工具→审批→恢复→审计”，能现场改一个小功能并验证。

最终验收以可运行、可复现、可解释的证据为准。保留全部技术学习范围，同时让Agent后端成为主线，Android承担展示与交互，算法和表达通过每日间隔练习持续推进。
'''

def build():
    days=[]
    for filename in ('days01-21.json','days22-42.json','days43-60.json'):
        days.extend(json.loads((ROOT/filename).read_text(encoding='utf-8-sig')))
    days.sort(key=lambda x:x['day'])
    assert [x['day'] for x in days]==list(range(1,61))
    text=header
    text+='| 周次与日期 | 主线与每天重点 | 首学LeetCode | 周验收成果 |\n| --- | --- | --- | --- |\n'
    for w,(s,e,title,detail,accept) in enumerate(weeks,1):
        qs=[q for d in range(s,e+1) for q in schedule.get(d,[])]
        text+=f'| 第{w}周 · D{s:02d}—D{e:02d}<br>{date(s)}—{date(e)} | **{title}**<br>{detail} | '+ '、'.join(str(q) for q in qs)+f' | {accept} |\n'
    text+='\n## 五、按周展开的60天逐日执行表\n\n每一天均为1.5+2+3+1.5+1+1=10小时。官方链接只需读当天主题对应章节，不要求整本读完；“验收”是当天应产生的成果。算法间隔详见第六节。\n\n'
    for w,(s,e,title,detail,accept) in enumerate(weeks,1):
        text+=f'### 第{w}周｜{date(s)}—{date(e)}｜{title}\n\n'
        for item in days[s-1:e]:
            d=item['day']
            text+=f'#### Day {d:02d}｜{date(d)}｜{item["title"]}\n\n'
            for label,key in [('知识学习（1.5小时）','knowledge'),('独立编码（2小时）','coding'),('项目开发（3小时）','project')]:
                text+=f'- **{label}：** {item[key]}\n'
            text+=f'- **LeetCode与间隔复习（1.5小时）：** {alg(d)}\n'
            text+=f'- **面经与表达（1小时）：** {item["interview"]}\n'
            text+=f'- **测试、复盘与验收（1小时）：** {item["verify"]}\n'
            text+=f'- **当天官方文档：** {item["docs"]}\n\n'
        text+=f'**本周交付：** {accept}。未通过项记录在本周复盘中，不能提前勾选下周内容。\n\n'
    text+=footer
    text+='| 题目 | 首做日 | +1天 | +3天 | +7天完整复写 | +14天 | +28天 |\n| --- | --- | --- | --- | --- | --- | --- |\n'
    for q,d in first.items():
        text+='| '+qlink(q)+' | '+ ' | '.join(f'D{x:02d}' for x in (d,d+1,d+3,d+7,d+14,d+28))+' |\n'
    text+='\n'+tail
    OUT.write_text(text,encoding='utf-8')
    print(json.dumps(dict(path=str(OUT),days=len(days),problems=len(first),hours=60*10,characters=len(text),lines=len(text.splitlines())),ensure_ascii=False))

if __name__=='__main__': build()
