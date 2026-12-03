import json, re, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
early = []
def day(n, title, k, c, p, i, v, docs):
    early.append(dict(day=n,title=title,knowledge=k,coding=c,project=p,interview=i,verify=v,docs=docs))

PY='https://docs.python.org/3.12/tutorial/'
FA='https://fastapi.tiangolo.com/tutorial/'
AT='https://docs.python.org/3.12/library/asyncio-task.html'
HT='https://www.python-httpx.org/async/'
SM='https://docs.langchain.com/langsmith/observability-quickstart'
FC='https://developers.openai.com/api/docs/guides/function-calling'
def links(*pairs): return '；'.join(f'[{name}]({url})' for name,url in pairs)

day(1,'先定需求，再搭建 Python 工单原型',
'用45分钟梳理员工、IT处理人、管理员三个角色及提单、查询、诊断、审批四类用户故事；再学习Python环境、虚拟环境、变量、条件和循环。需求文档不等待第15天。',
'从空文件写菜单、输入校验和分支循环；先写伪代码，再实现新增工单的最短流程。完成3个小练习，并解释每个分支。',
'建立企业IT工单Agent仓库；写 docs/requirements.md：目标用户、5个场景、非目标、成功/失败条件；画初版状态机和信任边界，列出接口草案。先做CLI提单，不接模型。',
'解释数据类型、可变/不可变对象；用3分钟讲项目解决的问题。收集3份岗位JD，记录必需能力与已有差距。',
'验收：需求中至少8条可测试标准；CLI能新增1张工单并拒绝空标题；保存运行截图、依赖版本和首次提交。',
links(('Python 教程：安装、控制流',PY),('Git 基础','https://git-scm.com/book/zh/v2')))
day(2,'容器与工单数据模型',
'阅读list、tuple、dict、set、切片、推导式和成员查找；补充工单字段及员工只能访问自己工单的业务约束。',
'分别用list保存工单、dict建立ID索引、set去重标签；手写状态筛选与优先级排序，禁止靠复制样例完成。',
'实现工单列表、详情、标签与筛选；定义id/title/description/status/priority/creator/created_at，样例数据覆盖3名用户和10张工单。',
'回答四种容器的区别、dict查找原理及哈希冲突；补充2份JD，注明哪些能力在主项目体现。',
'验收：空列表、重复ID、缺字段、非法状态均有明确行为；README记录字段说明。能解释平均查找复杂度及其条件。',
links(('Python：数据结构',PY+'datastructures.html')))
day(3,'函数、类型提示与业务边界',
'学习函数参数、返回值、作用域、默认参数陷阱、类型提示和Docstring；用输入输出定义服务函数。',
'独立写create/get/update/delete/filter函数；为每个函数列正常、边界、失败用例；验证可变默认参数问题。',
'将CLI输入输出与服务逻辑分开；需求新增状态流转规则：open→in_progress→resolved→closed，非法跳转返回明确错误。',
'说明is与==、值可变性与参数传递；用一个项目函数讲清职责，补2份JD。',
'验收：不用菜单也能调用全部CRUD；重写3个函数，运行状态流转用例；更新 docs/requirements.md 与接口草案。',
links(('Python：函数与参数',PY+'controlflow.html'),('typing','https://docs.python.org/3.12/library/typing.html')))
day(4,'字符串、排序与时间字段',
'学习split/join、格式化、lambda、sorted(key=)、datetime、时区和复杂度；明确项目以带时区时间记录事件。',
'实现关键词搜索、优先级排序、时间排序；另用小样例练习学生成绩排序，验证同一算法的业务迁移。',
'将搜索、分页前的排序、created_at/updated_at接入CLI；记录排序同值时的稳定规则和搜索大小写规则。',
'解释O(n)、O(n log n)、哈希冲突与排序key；收集2份JD并把算法和后端能力映射到当前练习。',
'验收：中文、空关键词、相同时间、重复标题测试通过；能给出搜索与排序的复杂度；形成1页复杂度笔记。',
links(('Python：数据结构',PY+'datastructures.html'),('datetime','https://docs.python.org/3.12/library/datetime.html')))
day(5,'JSON持久化、异常与文件安全',
'学习文件读写、JSON、try/except/else/finally、异常类型和with；区分数据不存在、格式损坏及权限错误。',
'实现加载、保存、损坏文件检测；使用临时文件写入后替换避免部分内容覆盖。用待办任务样例复用同一存储接口。',
'CLI接入JSON持久化；定义NotFound、InvalidStatus异常；日志记录错误摘要，原损坏文件保留用于排查。',
'解释JSON序列化限制、异常捕获范围和finally用途；补充2份JD，避免把安装依赖写成项目能力。',
'验收：重启数据不丢；损坏JSON不静默清空；空文件和不可写目录有提示；保存不少于6种异常的复现说明。',
links(('Python：输入输出',PY+'inputoutput.html'),('Python：异常',PY+'errors.html')))
day(6,'面向对象、枚举与浅深拷贝',
'学习class、__init__、实例/类属性、封装、继承、多态、组合、dataclass、Enum与copy；以项目案例比较类和字典。',
'写Ticket/User、状态枚举和优先级枚举；比较浅拷贝与深拷贝；用组合实现存储接口，避免为展示继承制造多余层次。',
'完成CLI对象化；状态变更统一走服务函数。整理需求、状态图、字段表，确认审批暂为接口预留，不提前堆框架。',
'回答OOP三特性、类属性共享陷阱、拷贝差异；补2份JD，使本周样本达到13份。',
'验收：非法状态不能写入；两个实例列表属性互不污染；更新类图和至少5个可直接运行的断言用例。',
links(('Python：类',PY+'classes.html'),('dataclasses','https://docs.python.org/3.12/library/dataclasses.html')))
day(7,'第1周整合：模块化、pytest与独立验收',
'回看本周需求和语法错点；入门模块/包、import、pytest断言与fixture，仅学习今天重构需要的内容。',
'90分钟关闭AI独立重写工单筛选、状态更新和JSON读写；余下30分钟补回归测试，记录卡点而非复制旧实现。',
'整理models/services/repositories/cli；补足至少15个有效单元测试，覆盖持久化和非法流转；交付可运行CLI与需求v1。',
'用5分钟讲清项目和模块关系；复述本周10个问题；补2份JD达到至少15份，提炼目标岗位共同要求。',
'验收：干净虚拟环境按README运行CLI和pytest；提交 docs/week01-review.md，列3个根因、修复和下周优先项。',
links(('Python：模块',PY+'modules.html'),('pytest fixture','https://docs.pytest.org/en/stable/how-to/fixtures.html')))
day(8,'迭代器、生成器、装饰器与日志工具',
'学习iter/next、yield、生成器、装饰器、上下文管理器、logging；理解逐行处理与一次性读入的区别。',
'写日志分析工具：逐行统计INFO/ERROR、按日期聚合、导出JSON；实现计时装饰器和上下文管理器，不把异常吞掉。',
'接入结构化日志，字段含时间、用户摘要、操作、耗时、错误；为后续run_id预留关联字段，暂不宣称已实现Tracing。',
'回答迭代器与生成器区别、yield暂停、装饰器闭包、with资源释放；口述日志工具的内存复杂度。',
'验收：大日志能逐行处理；文件缺失有测试；日志不含密码和Token；产出 logs-report.json 与装饰器/上下文测试。',
links(('Python：迭代器与生成器',PY+'classes.html'),('logging','https://docs.python.org/3.12/library/logging.html'),('contextlib','https://docs.python.org/3.12/library/contextlib.html')))
day(9,'Python异步基础：协程、任务与事件循环',
'学习async/await、事件循环、协程与Task、create_task/gather；区分并发与并行、I/O与CPU任务，了解GIL及线程/进程边界。',
'搭建可控延迟的本地模拟服务，用HTTPX AsyncClient比较10个请求的串行与并发；复用客户端，使用单调时钟计时。',
'新增独立async_playground模块；为后续模型客户端设计异步接口，保存请求数、并发数、成功数和耗时CSV，不急于接真实API。',
'解释为什么async def里调用阻塞函数仍会卡住事件循环；比较线程、进程、协程，不将GIL等同于不能并发。',
'验收：两种模式结果一致；控制台有可复现耗时记录及环境说明；关闭客户端后无资源警告，不承诺固定加速倍数。',
links(('asyncio 协程和任务',AT),('HTTPX 异步客户端',HT)))
day(10,'结构化并发、限流、超时与取消',
'学习TaskGroup、Semaphore、timeout、CancelledError与finally；区分并发上限和每秒速率，认识to_thread的适用边界。',
'实现并发上限5的请求池；模拟正常、超时、429、连接中断、主动取消。分别观察gather与TaskGroup的异常传播，清理后重新抛取消异常。',
'完成AsyncClient封装及生命周期；添加总超时和有限重试接口；阻塞文件处理可用to_thread，但记录取消外层任务不能强停线程的限制。',
'回答TaskGroup失败如何影响其他任务、Semaphore如何释放、取消为什么不能吞；解释异步不等于提高CPU运算速度。',
'验收：5种故障均有测试；活跃请求不超过5，取消后流/连接关闭；并发写入需幂等的风险记入设计，不用重试掩盖错误。',
links(('TaskGroup、timeout、取消',AT),('Semaphore','https://docs.python.org/3.12/library/asyncio-sync.html'),('HTTPX',HT)))
day(11,'HTTP、网络基础与FastAPI契约',
'学习HTTP方法、状态码、Header/Body、HTTPS、Cookie、REST；概览TCP/UDP、三次握手/四次挥手；阅读FastAPI路由与依赖注入。',
'用curl验证GET/POST/PATCH/DELETE；实现健康检查、工单列表/详情/创建接口；区分路径参数、查询参数和请求体。',
'复用CLI服务层接入FastAPI，生成OpenAPI；统一错误格式，明确400/401/403/404/409/422/500的使用场景；画请求路径。',
'回答HTTP/HTTPS、GET/POST、TCP/UDP及REST；比较FastAPI与Flask的设计特点，解释同步与异步路由的使用依据。',
'验收：Swagger与curl均可调用；无效输入、资源不存在测试通过；接口文档与Day1需求一致；提交API契约v1。',
links(('FastAPI教程',FA),('FastAPI异步边界','https://fastapi.tiangolo.com/async/'),('TCP规范','https://www.rfc-editor.org/rfc/rfc9293.html')))
day(12,'Pydantic、SQL与SQLite过渡实验',
'学习BaseModel/Field、嵌套模型、响应模型与Schema；手写SQL的CRUD、WHERE、ORDER BY、JOIN、主键/外键/唯一约束。',
'定义TicketCreate/Update/Response，验证非法枚举与超长文本；用SQLite做一个待办CRUD小实验，使用参数化SQL，不拼接用户输入。',
'工单API改用独立请求/响应模型；写users、tickets、messages表结构草案及迁移样例；SQLite实验保留在examples，不作为最终主数据库。',
'解释Pydantic、类型提示与运行时校验区别；回答主外键、JOIN与SQL注入，说明为什么不把密码字段放入响应模型。',
'验收：至少6个非法输入测试；SQLite重启数据保留；手写一次两表JOIN；交付schema.sql和API验证结果。',
links(('Pydantic Models','https://docs.pydantic.dev/latest/concepts/models/'),('Python sqlite3','https://docs.python.org/3.12/library/sqlite3.html')))
day(13,'PostgreSQL、SQLAlchemy与异步Session',
'学习Engine/Session、ORM关系、事务ACID、索引、连接池和Alembic迁移；了解AsyncSession不能供并发任务共享。',
'建立PostgreSQL模型、异步驱动与请求级Session；练习提交/回滚、分页/筛选，查看一个带索引查询计划；每个并发任务独立Session。',
'把JSON仓储换为SQLAlchemy仓储；完成users/tickets/messages基础迁移，预留knowledge_documents、agent_runs等后续表；维护迁移命令。',
'解释ORM、事务、连接池、索引成本、Session生命周期和offset分页局限；说明SQLite实验与PostgreSQL主项目关系。',
'验收：数据库重启数据仍在；回滚不留半条记录；并发读写不共享Session；提交迁移文件、回滚测试和ER图v1。',
links(('PostgreSQL教程','https://www.postgresql.org/docs/current/tutorial.html'),('SQLAlchemy asyncio','https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html'),('Alembic教程','https://alembic.sqlalchemy.org/en/latest/tutorial.html')))
day(14,'第2周整合：异步后端与数据库验收',
'复习异步取消、HTTP、参数校验、SQL和事务；按失败案例回读文档。JWT留到Day15，不把尚未实现的认证列入本周完成项。',
'90分钟无AI新增一个筛选接口并补测试，余下30分钟检查Session释放、超时和错误映射。',
'整合CLI到API迁移，补至少10个接口/数据库集成用例；注入数据库不可用和请求取消故障；更新部署前的本地启动说明。',
'口述一次HTTP→路由→服务→仓储链路，解释异步与数据库连接关系；用本周实例回答事务和测试分层问题。',
'验收：CRUD、分页、Schema校验、事务回滚及取消清理有证据；提交 docs/week02-review.md，认证功能标为下一周任务。',
links(('FastAPI测试',FA+'testing/'),('SQLAlchemy asyncio','https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html')))
day(15,'JWT、RBAC、用户隔离与Redis基础',
'学习密码哈希、JWT签名/过期、认证与授权、角色矩阵；阅读Redis字符串、TTL和缓存用途，区分缓存与数据库事实来源。',
'实现注册/登录、当前用户依赖、员工/处理人/管理员权限；做Redis set/get/expire练习，验证TTL到期，不把JWT密钥放入代码。',
'所有查询和写工具从认证上下文获取用户身份；用户A不能读取B工单。给查询缓存设计包含用户与版本的key，暂不启用复杂缓存。',
'回答JWT与Session、密码哈希、RBAC、越权和Redis作用；整理Agent/Python岗位简历大纲，只写已完成能力。',
'验收：匿名、过期Token、伪造用户ID、跨用户访问、错误角色至少5类测试通过；提交权限矩阵与Redis练习记录。',
links(('FastAPI OAuth2/JWT',FA+'security/oauth2-jwt/'),('Redis数据类型','https://redis.io/docs/latest/develop/data-types/')))
day(16,'LLM API、Prompt与结构化输出',
'阅读所选供应商消息角色、Token/上下文、模型参数及结构化输出文档；练习System/User/Assistant、Few-shot与JSON Schema。模型是否支持temperature以实际接口为准。',
'封装异步LLMClient；定义TicketIntent/TaskPlan输入输出模型，测试非法JSON、缺字段、未知枚举；密钥只从环境变量读取。',
'对10条模拟工单分类，输出类别、优先级和理由；保存模型名、参数、Prompt版本及校验失败原因，模型输出必须通过校验才能进入业务。',
'解释LLM、Token、上下文、Prompt角色、Few-shot与结构化输出；比较模型生成文本和服务端执行操作的边界。',
'验收：10条分类输出可复查；非法模型输出被拒绝；保存脱敏样本和模型能力表，费用预算写入配置，不预设调用免费。',
links(('官方Python SDK','https://github.com/openai/openai-python'),('结构化输出','https://developers.openai.com/api/docs/guides/structured-outputs')))
day(17,'多轮历史、Streaming与SSE取消',
'学习上下文裁剪、异步生成器、Streaming和SSE事件边界；定义start/delta/tool/approval/error/done事件，区分HTTP响应开始前后错误处理。',
'实现消息历史和流式客户端；用HTTPX读取POST流，测试分片、多行事件及中断；finally关闭上游流，避免客户端离开后继续消耗请求。',
'实现POST /agent/chat，返回text/event-stream并保存messages；按会话和用户隔离历史；超出上下文预算截断并记录策略。',
'解释SSE与普通响应、异步生成器和取消；说明浏览器标准EventSource常用GET，而本项目POST需支持请求体的流式客户端。',
'验收：正常、空流、中途异常、客户端退出、长上下文5场景可复现；敏感内容不进日志；保存SSE协议示例及事件顺序。',
links(('HTTPX异步流',HT),('FastAPI StreamingResponse','https://fastapi.tiangolo.com/advanced/custom-response/'),('SSE规范','https://html.spec.whatwg.org/multipage/server-sent-events.html')))
day(18,'可靠LLMClient与LangSmith初接入',
'学习超时、429、有限重试和指数退避；阅读LangSmith追踪入门，区分业务run_id和平台运行ID，限定只上传模拟/脱敏数据。',
'加入重试分类与总截止时间；模拟429、超时、401、服务端错误，401不重试；写一个带LLM子调用的trace。',
'保存模型耗时、Token与重试次数；接入LangSmith项目，关联业务run_id、Prompt/模型版本；基础调用可在UI查看，完整评测留到Day37。',
'解释可重试错误、退避、SDK自动重试与业务重试叠加问题；说明日志和Tracing区别。',
'验收：保存成功与失败两条追踪证据；达到次数/时间上限即停止；LangSmith暂不可用时先留本地记录并登记补做项，不能标为已接入。',
links(('Python SDK错误/重试','https://github.com/openai/openai-python'),('LangSmith tracing',SM)))
day(19,'Function Calling、Schema与工具注册表',
'阅读工具定义、模型提出调用、服务端执行、结果回传流程；学习JSON Schema required/enum、参数校验和tool_call_id对应关系。',
'先闭环get_ticket，再实现register/list/execute分发；增加create_ticket、update_ticket、assign_ticket；保留纯函数calculate用于独立练习。',
'至少4个业务工具复用现有服务层，返回统一结果；只开放注册白名单，拒绝未知工具和多余参数；模型只提出请求。',
'解释模型如何选工具、为什么不能直接执行模型生成代码、工具描述和参数Schema的作用；演示增加工具而不改分发器。',
'验收：成功、未知工具、缺参、错误类型、内部异常均有测试；每个工具有输入输出示例；回传结果能被模型继续使用。',
links(('Function Calling',FC),('JSON Schema','https://json-schema.org/understanding-json-schema/')))
day(20,'工具授权、幂等与调用审计',
'学习副作用、幂等键、唯一约束、事务和审计；设计权限检查在工具入口执行，不能信任模型传来的user_id或角色。',
'实现按用户+操作+幂等键的去重，重复相同请求返回已有结果，键相同参数不同报冲突；工具调用记录成功与失败。',
'增加tool_call_logs与agent_runs基础表；写操作事务内记录幂等结果。审批入口暂预留，未获许可的高风险工具拒绝执行。',
'回答幂等与事务区别、为什么服务端必须再次授权、重复请求如何避免重复创建；整理一个错误工具调用案例。',
'验收：重复创建只产生一张工单；同键不同参数被拒；跨用户访问失败；工具日志可关联业务run_id且没有密钥。',
links(('PostgreSQL约束','https://www.postgresql.org/docs/current/ddl-constraints.html'),('FastAPI安全',FA+'security/')))
day(21,'手写Agent Loop整合与第1次模拟面试',
'复习模型调用→工具执行→结果回传→终止的闭环，明确无工具直接回答、连续工具、错误停止三条路径；回看前3周错点。',
'90分钟无AI手写最小Agent Loop并加入最大5步与异常退出；余下30分钟用mock验证停止行为，不使用LangGraph代替这次练习。',
'整合已完成的LLMClient、工具注册、鉴权与流式回答；演示3个正常场景及2个失败场景，提交主流程v1与简历初稿。',
'第1次60分钟完整模拟：5分钟自述、15分钟Python/异步/HTTP、20分钟项目深挖、15分钟算法讲解与编码、5分钟故障定位。录音并按统一评分表记录。',
'验收：Agent不无限循环，模型未授权请求不会执行；保存模拟面试评分和3个整改项，Day22/23落实。未掌握项如实标红。',
links(('Function Calling',FC),('FastAPI异步','https://fastapi.tiangolo.com/async/')))

(ROOT/'days01-21.json').write_text(json.dumps(early,ensure_ascii=False,indent=2),encoding='utf-8')
