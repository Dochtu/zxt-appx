import json,re,datetime,hashlib
from pathlib import Path
import assemble_plan as p
text=p.OUT.read_text(encoding='utf-8')
headings=re.findall(r'^#### Day (\d{2})｜(\d{4}-\d{2}-\d{2})｜(.+)$',text,re.M)
assert len(headings)==60
assert [int(n) for n,_,_ in headings]==list(range(1,61))
assert all(date==p.date(int(n)) for n,date,_ in headings)
sections=re.split(r'^#### Day \d{2}｜.*$',text,flags=re.M)[1:]
for n,s in enumerate(sections,1):
    s=s.split('\n### ')[0].split('\n## 六')[0]
    for label in ('知识学习（1.5小时）','独立编码（2小时）','项目开发（3小时）','LeetCode与间隔复习（1.5小时）','面经与表达（1小时）','测试、复盘与验收（1小时）','当天官方文档'):
        assert s.count('**'+label+'：**')==1,(n,label)
    assert re.search(r'当天官方文档.*https://',s)
    for gap,qs in p.due(n):
        assert all(f'LC {q}' in s for q in qs)
assert set(p.first)==set(p.problems) and len(p.first)==66
weights={1:2,3:3,7:10,14:3,28:3}
max_review=max(sum(weights[g]*len(qs) for g,qs in p.due(d)) for d in range(1,61))
assert max_review<=40
for required in ('SQLite','Redis','Room','GIL','yield','TaskGroup','Semaphore','LangSmith','OpenTelemetry','MCP','RRF','CrossEncoder','Checkpoint','Interrupt','RBAC','JWT','TCP','UDP','Linux','66','600'):
    assert required in text,required
assert '\ufffd' not in text
assert not re.search(r'@@|TBD|TODO|后续补充',text)
tables=[]
current=[]
for line in text.splitlines()+['']:
    if line.startswith('|'): current.append(line)
    elif current:
        counts={l.count('|') for l in current}
        assert len(counts)==1, list(counts)
        tables.append(len(current))
        current=[]
urls=set(re.findall(r'\]\((https://[^\s)]+)\)',text))
report={'status':'passed','day_count':60,'start':p.date(1),'end':p.date(60),'hours_per_day':10,'total_hours':600,'algorithm_unique_count':66,'max_daily_spaced_review_minutes':max_review,'daily_official_document_sections':60,'weekly_sections':9,'mock_interview_days':[21,42,59],'markdown_tables':len(tables),'unique_https_links':len(urls),'file_bytes':p.OUT.stat().st_size,'sha256':hashlib.sha256(p.OUT.read_bytes()).hexdigest()}
(p.ROOT/'validation.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report))
