import json
from pathlib import Path
root=Path(__file__).resolve().parent
for filename in ('days01-21.json','days22-42.json','days43-60.json'):
    days=json.loads((root/filename).read_text(encoding='utf-8-sig'))
    for d in days:
        n=d['day']
        d['docs']=d['docs'].replace('https://docs.python.org/3/library/','https://docs.python.org/3.12/library/').replace('https://docs.python.org/zh-cn/3/tutorial/','https://docs.python.org/zh-cn/3.12/tutorial/')
        if n==17:
            d['project']='实现POST /agent/chat：stream=true返回text/event-stream，stream=false返回同一业务流程的完整JSON；保存messages与运行状态，按会话和用户隔离。超上下文预算裁剪并记录策略，支持GET历史与运行查询。'
        if n==24:
            d['project']='标注50问的答案、相关文档ID和证据span；按问题家族分为30开发问（24可答/6不可答）与20锁定测试问（16可答/4不可答）。同义变体不可跨集，固定分集清单、权限字段和文件哈希。'
        if n==25:
            d['project']=d['project'].replace('size=512、overlap=64','size=512 tokens、overlap=51 tokens（约10%，统一向下取整）')
        if n==29:
            d['coding']='编写实验运行器，比较size=256/512/1024 tokens，overlap=floor(size×10%)；再固定选定切分比较K=3/5/10。输出完整候选排名和每组配置、索引版本、时延与缓存状态。'
            d['project']='只在30问开发集跑检索实验；K实验每问获取至少Top-10固定排名，再分别截取前3/5/10，标明Hit@K/Recall@K。另保留共同Top-5质量和实际返回K的耗时，区分质量对照与真实接口延迟。'
        if n==38:
            d['coding']='接入FastAPI、HTTPX、SQLAlchemy instrumentation，为RAG和业务工具加手动span；新增请求Counter与耗时Histogram。配置本地OTLP Collector，用debug exporter检查trace和metric接收内容。'
            d['verify']='发起正常及故障请求，核对真实trace_id、父子span、时长及错误；请求计数和延迟指标随调用变化。确认异步上下文连续，日志及导出中没有API Key或认证头，保存配置与证据。'
        if n==42:
            d['interview']='进行第2次60分钟模拟：5分钟自述、15分钟RAG实验、15分钟状态恢复与追踪、15分钟算法、10分钟故障排查。全程记录并按统一量表评分，使用真实项目证据回答，Day43/44复测弱项。'
        if n==44:
            d['project']='核对工单、审批、运行记录和知识检索权限，预审Day45/46的MCP接入权限设计；高风险工具仍需审批。审查日志和Trace字段，确保密码、Token、API Key和个人信息不进入演示材料。'
        if n==59:
            d['project']='按统一量表预审材料并修复前两次模拟暴露的问题，整理投递岗位与项目证据；录制今天演示。晚间面试的新问题在复盘时分类，复杂整改明确放到Day60，不倒排到已结束的下午时段。'
            d['interview']='完成第3次60分钟模拟：自述5分钟、基础10分钟、Agent/RAG项目20分钟、算法10分钟、故障5分钟、Android辅助客户端10分钟。全程不看笔记，记录问题、停顿与证据引用情况。'
    (root/filename).write_text(json.dumps(days,ensure_ascii=False,indent=2),encoding='utf-8')
