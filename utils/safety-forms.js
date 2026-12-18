/** 安全检查管理处 —— 三张表（日检表 / 周巡表 / 月调度表）的结构定义与模型工厂 */

export const HAZARD_LEVELS = [
  { key: 'general', label: '一般' },
  { key: 'relatively_major', label: '较大' },
  { key: 'major', label: '重大' },
  { key: 'especially_major', label: '重大事故隐患' }
]

/** 文字 → 等级 key 的容错映射。 */
export const HAZARD_LEVEL_ALIAS = {
  一般: 'general',
  一般隐患: 'general',
  较大: 'relatively_major',
  较大隐患: 'relatively_major',
  重大: 'major',
  重大隐患: 'major',
  重大事故隐患: 'especially_major',
  // 历史措辞：曾用过 / 后端字典里可能仍是这个字序，保留映射避免老数据认不出
  事故重大隐患: 'especially_major',
  特别重大: 'especially_major',
  特别重大隐患: 'especially_major',
  general: 'general',
  relatively_major: 'relatively_major',
  major: 'major',
  especially_major: 'especially_major',
  l: 'general',
  m: 'relatively_major',
  h: 'major',
  c: 'especially_major',
  low: 'general',
  medium: 'relatively_major',
  high: 'major',
  critical: 'especially_major'
}

/** 把任意文字归一成 HAZARD_LEVELS 的 key；识别不出返回 '' */
export function normalizeHazardLevel(value) {
  if (value === undefined || value === null) return ''
  const text = String(value).trim()
  if (!text) return ''
  return HAZARD_LEVEL_ALIAS[text] || HAZARD_LEVEL_ALIAS[text.toLowerCase()] || ''
}

/** 等级 key → 展示文字（识别不出原样返回，便于把后端原值透出而不是吞掉） */
export function hazardLevelLabel(key) {
  const item = HAZARD_LEVELS.find(level => level.key === key)
  return item ? item.label : (key === undefined || key === null ? '' : String(key))
}

/** 等级任意值 → 展示文字：中文名、码值（general / especially_major）、旧字典字母码 */
export function hazardLevelText(value) {
  if (value === undefined || value === null) return ''
  const raw = String(value).trim()
  if (!raw) return ''
  const normalized = normalizeHazardLevel(raw)
  return normalized ? hazardLevelLabel(normalized) : raw
}

/**
 * 等级展示文字（**以码值为准**，文案仅作兜底）。
 *
 * 为什么不能只认文案：字典 `campus_safety_issue_level` 的 `dictLabel` 是后端数据，
 * 措辞随时会变（历史版本出现过「重大风险」「事故重大隐患」等字序/用词错误），
 * 而码值稳定。界面上显示什么，必须由码值决定，否则字典一改文案，App 就跟着漂。
 *
 * @param {string} code 码值（general/relatively_major/major/especially_major，或旧字典 L/M/H/C）
 * @param {string} desc 文案兜底（dictLabel / issueLevelDesc），码值认不出时才用
 * @returns {string} 展示文字
 */
export function hazardLevelDisplay(code, desc) {
  const byCode = normalizeHazardLevel(code)
  if (byCode) return hazardLevelLabel(byCode)
  return hazardLevelText(desc)
}

/**
 * 等级 key → 模板原样的勾选框文字（附件 1-1/1-2 里「隐患等级」列印的就是这种竖排勾选框）。
 * @param {string} key 等级 key（可为空）
 * @returns {string} 多行勾选框文本，行数 === HAZARD_LEVELS.length
 */
export function hazardLevelCell(key) {
  const value = key === undefined || key === null ? '' : String(key).trim()
  const normalized = normalizeHazardLevel(value)
  // 空值 → 全部未勾选；认不出的值 → 原样透出（不渲染一张全是空框的假表）
  if (value && !normalized) return value
  return HAZARD_LEVELS
    .map(level => `${level.key === normalized ? '☑' : '□'} ${level.label}`)
    .join('\n')
}

/** 按「列自带的 options」把码值翻译成展示文字。 */
export function selectOptionLabel(col, value) {
  const text = value === undefined || value === null ? '' : String(value).trim()
  if (!text) return ''
  const options = (col && col.options) || []
  const item = options.find(option => String(option.key) === text)
  return item ? item.label : text
}

// 隐患处置状态（issueStatus）

export const ISSUE_STATUS = {
  PENDING: '0',
  DOING: '1',
  CLOSED: '2'
}

/** 处置状态下拉选项。形状与 HAZARD_LEVELS 一致（{key,label}）—— 表格列的 options 直接消费 */
export const ISSUE_STATUS_OPTIONS = [
  { key: ISSUE_STATUS.PENDING, label: '未整改' },
  { key: ISSUE_STATUS.DOING, label: '整改中' },
  { key: ISSUE_STATUS.CLOSED, label: '已闭环' }
]

/** 文字 → 状态码的容错映射。 */
export const ISSUE_STATUS_ALIAS = {
  未整改: ISSUE_STATUS.PENDING,
  待整改: ISSUE_STATUS.PENDING,
  未闭环: ISSUE_STATUS.PENDING,
  整改中: ISSUE_STATUS.DOING,
  处理中: ISSUE_STATUS.DOING,
  已闭环: ISSUE_STATUS.CLOSED,
  已整改: ISSUE_STATUS.CLOSED,
  已整改销号: ISSUE_STATUS.CLOSED,
  已销号: ISSUE_STATUS.CLOSED,
  已办结: ISSUE_STATUS.CLOSED,
  完成: ISSUE_STATUS.CLOSED,
  pending: ISSUE_STATUS.PENDING,
  doing: ISSUE_STATUS.DOING,
  closed: ISSUE_STATUS.CLOSED,
  done: ISSUE_STATUS.CLOSED
}

/**
 * 把任意值归一成 ISSUE_STATUS 的码值。
 * @returns {string} '0' | '1' | '2' | ''
 */
export function normalizeIssueStatus(value) {
  if (value === undefined || value === null) return ''
  const text = String(value).trim()
  if (!text) return ''
  if (text === ISSUE_STATUS.PENDING || text === ISSUE_STATUS.DOING || text === ISSUE_STATUS.CLOSED) {
    return text
  }
  return ISSUE_STATUS_ALIAS[text] || ISSUE_STATUS_ALIAS[text.toLowerCase()] || ''
}

/** 是否已闭环（后端据此统计 closedCount / computeRate） */
export function isIssueClosed(value) {
  return normalizeIssueStatus(value) === ISSUE_STATUS.CLOSED
}

/** 处置状态展示文字（按 options 取 label；识别不出原样返回，空值返回 ''） */
export function getIssueStatusLabel(value) {
  return selectOptionLabel({ options: ISSUE_STATUS_OPTIONS }, value)
}

export const CHECK_RECORD_STATUS = {
  /** 未处理：发起检查即入表，任务已下发给负责人，尚未提交处理结果 */
  UNPROCESSED: '0',
  /** 待审核：负责人已提交处理结果，等安全员审核（★ 入表后、闭环前的最后一关） */
  REVIEWING: '1',
  /** 已完成：安全员审核通过，本行闭环（时间/处理情况一并落定） */
  COMPLETED: '2',
  /** 已超时：超过期限仍未完成（后端按 deadlineTime 判定） */
  OVERDUE: '3'
}

/** 状态列的取值域。形状与 HAZARD_LEVELS 一致（{key,label}），直接给表格列当 options */
export const CHECK_RECORD_STATUS_OPTIONS = [
  { key: CHECK_RECORD_STATUS.UNPROCESSED, label: '未处理' },
  { key: CHECK_RECORD_STATUS.REVIEWING, label: '待审核' },
  { key: CHECK_RECORD_STATUS.COMPLETED, label: '已完成' },
  { key: CHECK_RECORD_STATUS.OVERDUE, label: '已超时' }
]

/** 文字 → 状态码的容错映射（只服务于「读历史数据 / 后端自由文本」）。 */
export const CHECK_RECORD_STATUS_ALIAS = {
  未处理: CHECK_RECORD_STATUS.UNPROCESSED,
  待整改: CHECK_RECORD_STATUS.UNPROCESSED,
  待处理: CHECK_RECORD_STATUS.UNPROCESSED,
  待审核: CHECK_RECORD_STATUS.REVIEWING,
  已提交: CHECK_RECORD_STATUS.REVIEWING,
  已完成: CHECK_RECORD_STATUS.COMPLETED,
  已通过: CHECK_RECORD_STATUS.COMPLETED,
  已审核通过: CHECK_RECORD_STATUS.COMPLETED,
  超时: CHECK_RECORD_STATUS.OVERDUE,
  已超时: CHECK_RECORD_STATUS.OVERDUE,
  unprocessed: CHECK_RECORD_STATUS.UNPROCESSED,
  pending: CHECK_RECORD_STATUS.REVIEWING,
  reviewing: CHECK_RECORD_STATUS.REVIEWING,
  completed: CHECK_RECORD_STATUS.COMPLETED,
  overdue: CHECK_RECORD_STATUS.OVERDUE
}

/** 任意值 → 状态码；认不出返回 ''（不猜，与 normalizeIssueStatus 同口径） */
export function normalizeCheckRecordStatus(value) {
  if (value === undefined || value === null) return ''
  const text = String(value).trim()
  if (!text) return ''
  const known = CHECK_RECORD_STATUS_OPTIONS.some(item => item.key === text)
  if (known) return text
  return CHECK_RECORD_STATUS_ALIAS[text] || CHECK_RECORD_STATUS_ALIAS[text.toLowerCase()] || ''
}

/** 状态码 → 展示文字（识别不出原样透出，空值返回 ''） */
export function getCheckRecordStatusLabel(value) {
  return selectOptionLabel({ options: CHECK_RECORD_STATUS_OPTIONS }, value)
}

/** 该表块是否为「记录驱动」块（行由安全检查任务自动填充，不再纯手填）。 */
export function isRecordBlock(block) {
  return !!block && block.source === 'checkRecord'
}

/* =====================================================================
 * 条件列（汇总专用列）
 * ===================================================================== */

/** 单元格文字（非字符串一律转字符串；空值返回 ''） */
function cellText(row, key) {
  if (!row || typeof row !== 'object') return ''
  const value = row[key]
  return value === undefined || value === null ? '' : String(value).trim()
}

/**
 * 表格块在**当前数据**下真正要显示的列 —— 渲染层与导出共用的唯一判据。
 *
 * 普通列恒显示；`mergedOnly` 列（日检表的「来源网格员」）只有至少一行有值时才出现。
 * 这样做的目的：附件 1-1 的纸质版式是 9 列，不能让"新增了汇总能力"变成
 * "所有人的日检表都多一列空白"，只在真的汇总出数据的那张表上补这一列。
 * @param {Object} block 表格块
 * @param {Array} rows 该块的数据行
 * @returns {Array} 列定义数组（顺序与 schema 一致）
 */
export function visibleTableColumns(block, rows) {
  const cols = block && Array.isArray(block.columns) ? block.columns : []
  if (!cols.length) return []
  const list = Array.isArray(rows) ? rows : []
  return cols.filter(col => {
    if (!col || col.mergedOnly !== true) return true
    return list.some(row => cellText(row, col.key) !== '')
  })
}

/** 该行是否为「汇总进来的行」（带来源标注） */
export function isMergedRow(row) {
  return cellText(row, 'source') !== ''
}

/* =====================================================================
 * 手写签名
 * ===================================================================== */

/** · 手写签名 → 一张 PNG 的 data URL（`data:image/png;base64,...`），由签名板画出来 */
const SIGNATURE_DATA_URL = /^data:image\/(png|jpe?g|gif);base64,/i

/** 是不是手写签名图 */
export function isSignatureImage(value) {
  return SIGNATURE_DATA_URL.test(String(value === undefined || value === null ? '' : value).trim())
}

/** 取值里的手写签名图（data URL）；不是签名图返回 '' */
export function signatureImageOf(value) {
  const str = String(value === undefined || value === null ? '' : value).trim()
  return isSignatureImage(str) ? str : ''
}

/** 取值里的文字部分（姓名）；是签名图时返回 '' —— base64 不进任何文本输出 */
export function signatureTextOf(value) {
  const str = String(value === undefined || value === null ? '' : value).trim()
  if (!str) return ''
  return isSignatureImage(str) ? '' : str
}

/* =====================================================================
 * 版面尺寸（印刷 / 导出用）
 * ===================================================================== */

/** 列宽（字符数）—— 三张表**共用同一套**，逐列取自参照表 */
export const SAFETY_EXPORT_COLUMNS = [6, 20, 26, 26, 15, 22, 18]

/**
 * 日检表导出列宽：独立一套，不与周巡表/月调度表共用。
 * 末尾多给一位，供「来源网格员」这列在汇总后出现时使用（附件 1-1 原版是 9 列 + 序号）。
 */
export const DAILY_EXPORT_COLUMNS = [6, 20, 14, 12, 26, 15, 26, 15, 17, 13, 14]

/* =====================================================================
 * 表一：日检表（附件 1-1）
 * ===================================================================== */
const DAILY_FORM = {
  key: 'daily',
  name: '日检表',
  attachment: '附件 1-1',
  title: '每日巡查记录表',
  desc: '发起一次现场检查即生成一行；网格员按日填报后提交给安全员汇总，安全总监可查看。',
  // ★ 2026-11-17：日检表由「安全员专属」改为**两个执行身份**共用。
  //   · 网格员：各自填自己那张，提交给上级安全员；
  //   · 安全员：把各网格员的表逐行汇总成一张，再交安全总监。
  //   roleKeys[0] 仍是 safety_officer —— 它代表"这张表的主归属身份"，
  //   用于后端 aggregate/默认提交角色等无法区分身份的场景（见 inspection-access.js）。
  roleKeys: ['safety_officer', 'network_inspector'],
  moduleName: '每日巡查',
  roleBar: '网格员（按日填报） · 安全员（发起、汇总） · 安全总监（可查看）',
  /** 列宽（字符数）：日检表独立一套，见 DAILY_EXPORT_COLUMNS */
  exportColumns: DAILY_EXPORT_COLUMNS,
  headerFields: [],
  blocks: [
    {
      type: 'table',
      key: 'items',
      source: 'checkRecord',
      /** 记录块在 App 上的标题与主操作文案（渲染层直接消费，不在组件里写死中文） */
      title: '检查记录',
      actionLabel: '安全检查',
      emptyText: '还没有检查记录，点上方「安全检查」开始',
      columns: [
        { key: 'point', label: '检查地点 / 点位', inputType: 'text', width: 210, required: true },
        { key: 'checkDate', label: '检查日期', inputType: 'date', width: 180 },
        { key: 'checkTime', label: '检查时间', inputType: 'time', width: 120 },
        { key: 'problem', label: '发现隐患 / 问题描述', inputType: 'textarea', width: 250 },
        { key: 'level', label: '隐患等级', inputType: 'select', options: HAZARD_LEVELS, width: 140 },
        { key: 'handle', label: '处理情况', inputType: 'textarea', width: 230 },
        { key: 'handler', label: '负责人', inputType: 'text', width: 140 },
        { key: 'handleTime', label: '处理时间', inputType: 'text', width: 240, readonly: true },
        { key: 'status', label: '状态', inputType: 'select', options: CHECK_RECORD_STATUS_OPTIONS, width: 120 },
        // ★ 2026-11-17：汇总专用列。安全员把各网格员的日检表逐行合并后，必须能看出这一行是谁查的，
        //   否则汇总表无法追溯、也无法追责。`mergedOnly` 的含义：
        //   附件 1-1 原表**没有**这一列，只有真的汇总出数据时才渲染/导出（见 visibleTableColumns），
        //   网格员本人、以及当天没做汇总的安全员，看到的仍是原版 9 列。
        { key: 'source', label: '巡查人', inputType: 'text', width: 150, readonly: true, mergedOnly: true }
      ],
      // 纸面模板行数（导出时补空白行用）；屏幕上一个空行都不铺 —— 见 createSafetyFormModel
      rowCount: 5
    },
    {
      type: 'check',
      key: 'zeroReport',
      label: '零报告（今日未发现隐患、无异常）',
      title: '零报告',
      hint: '今日未发现安全隐患、无异常？点击选择零报告。',
      // 导出/印刷版式仍按附件 1-1 的完整文案，屏幕与纸面各按各自读者精简
      exportText: '零报告  {box}  今日未发现安全隐患、无异常情况（零报告）'
    },
    {
      type: 'sign',
      fields: [
        { key: 'inspectorSign', label: '检查人员签字', inputType: 'sign' }
        // ★ 2026-10-26：删除「安全总监审阅」签字位。日检表改为**提交即确认**，
        //   安全总监不再签字（既不签收也不签批），纸面与 App 都不再需要这一格。
      ]
    },
    {
      type: 'note',
      text: '说明：1．本表由网格员或安全员发起现场检查后自动填充，每检查一个地点一条记录；2．隐患等级分为一般、较大、重大、重大事故隐患四级；3．发起检查即生成一行（状态「未处理」），负责人处理并经发起人审核通过后转为「已完成」；严禁事后补记台账；4．本表保存期限不少于三年；5．隐患等级依据《教育系统重大事故隐患判定指南》判定；6．本表按天生成，次日自动切换为空白表。'
    }
  ]
}

/* =====================================================================
 * 表二：周巡表（附件 1-2）
 * ===================================================================== */
const WEEKLY_FORM = {
  key: 'weekly',
  name: '周巡表',
  attachment: '附件 1-2',
  title: '每周检查治理报告',
  desc: '汇总本周安全员提交的日检表，形成周检查治理报告；提交即确认。',
  roleKeys: ['safety_director'],
  moduleName: '每周检查治理',
  roleBar: '安全总监（汇总填写、提交，提交即确认） · 第一责任人（查看）',
  /** 列宽（字符数）：三表共用，见 SAFETY_EXPORT_COLUMNS */
  exportColumns: SAFETY_EXPORT_COLUMNS,
  headerFields: [],
  blocks: [
    { type: 'section', text: '一、本人调度和检查情况' },
    {
      type: 'fields',
      fields: [
        { key: 'reportStart', label: '报告周期', inputType: 'date' },
        { key: 'reportEnd', label: '至', inputType: 'date', labelHidden: true },
        // 检查组织人 = 安全总监本人；日检表推不出来，留空由用户填（或一键填"本人"）。
        { key: 'organizer', label: '检查组织人', inputType: 'text', full: true, placeholder: '默认本人，可修改' },
        // ★ 以下三项「汇总」时会自动带出（参与人员=本周提交日检表的安全员、
        //   检查范围=日检表里出现过的点位），仍可手改。
        { key: 'participants', label: '检查参与人员', inputType: 'text', full: true, placeholder: '汇总后自动带出本周提交日检表的安全员' },
        { key: 'checkTime', label: '检查时间', inputType: 'text', full: true, placeholder: '如：每日 08:30—09:30' },
        { key: 'checkScope', label: '检查范围 / 部位', inputType: 'text', full: true, placeholder: '汇总后自动带出本周检查过的点位' }
      ]
    },
    { type: 'section', text: '二、本周日巡查执行情况汇总' },
    {
      type: 'metrics',
      headers: { label: '统计指标', value: '数值' },
      // ★ 标签按 filled-weekly.xlsx 带单位，省掉用户猜"这一格填的是项还是人"。
      //   键名一个字都不能改：汇总结果（utils/safety-daily-summary.js）与
      //   utils/safety-form-page.js#applyAggregate 之间就靠这些键对接。
      items: [
        { key: 'foundTotal', label: '本周日巡查共发现隐患', unit: '项', inputType: 'number' },
        { key: 'generalCount', label: '其中：一般隐患', unit: '项', inputType: 'number' },
        { key: 'majorCount', label: '其中：重大隐患', unit: '项', inputType: 'number' },
        { key: 'fixedOnSite', label: '已当场整改', unit: '项', inputType: 'number' },
        { key: 'reportedPending', label: '上报待办', unit: '项', inputType: 'number' },
        { key: 'closedCount', label: '已整改销号', unit: '项', inputType: 'number' },
        { key: 'completeRate', label: '整改完成率', unit: '%', inputType: 'computed' },
        // 跨周数据不在本周窗口内 → 汇总时**留空**（不写 0），必须人工确认。
        { key: 'lastWeekPending', label: '上周未完成整改', unit: '项', inputType: 'number' },
        { key: 'weekClosedCount', label: '本周整改销号', unit: '项', inputType: 'number' }
      ]
    },
    { type: 'section', text: '三、本周检查发现问题清单（可附表）', tone: 'yellow' },
    {
      type: 'table',
      key: 'issues',
      // 序号列由渲染层自动生成（components/SafetyFormTable），schema 不重复声明。
      columns: [
        { key: 'point', label: '检查项目 / 点位', inputType: 'text', width: 210 },
        { key: 'problem', label: '问题描述', inputType: 'textarea', width: 260 },
        { key: 'level', label: '隐患等级', inputType: 'select', options: HAZARD_LEVELS, width: 150 },
        // 日检表没有"整改要求"字段 → 汇总后本列为空，等用户按现场情况补写。
        { key: 'rectify', label: '整改要求', inputType: 'textarea', width: 240 },
        { key: 'owner', label: '责任人 / 期限', inputType: 'text', width: 190 },
        // ★ M7-a：同 hazards.recheck，改下拉产出结构化处置状态（列数不变）
        { key: 'closed', label: '销号情况', inputType: 'select', options: ISSUE_STATUS_OPTIONS, width: 160 }
      ],
      rowCount: 5
    },
    { type: 'section', text: '四、反复出现问题分析、制度漏洞及建议' },
    { type: 'textarea', key: 'analysis', rows: 3, rowHeight: 24 },
    {
      type: 'sign',
      layout: 'right',
      fields: [
        { key: 'directorSign', label: '安全总监（签字）', inputType: 'sign' },
        // 附件 1-2 签字日期那行印的就是这句（前导空格有无按模板照抄）
        { key: 'signDate', label: '日期', inputType: 'date', placeholder: '年        月        日' }
      ]
    },
    { type: 'spacer', count: 1 },
    {
      type: 'note',
      text: '说明：1．本表依据本周各安全员提交的日检表汇总填写，点「一键填充」可自动填入统计指标与问题清单，仍可人工修改；2．“整改完成率”由公式自动计算（已整改销号 ÷ 发现隐患总数）；3．「上周未完成整改」跨周期，需手工确认；4．隐患等级依据《教育系统重大事故隐患判定指南》判定；5．本表提交即确认，无需上级签字，提交后锁定为只读；6．本表按周生成，次周自动切换为空白表。'
    }
  ]
}

/* =====================================================================
 * 表三：月调度表（附件 1-3）
 * ===================================================================== */
const MONTHLY_FORM = {
  key: 'monthly',
  name: '月调度表',
  attachment: '附件 1-3',
  title: '每月调度会议纪要',
  desc: '汇总本月周巡表，形成月调度会议纪要并留痕。',
  roleKeys: ['first_responsible'],
  moduleName: '每月调度会议',
  roleBar: '主持人 · 记录人 · 参会人员',
  /** 列宽（字符数）：三表共用，见 SAFETY_EXPORT_COLUMNS */
  exportColumns: SAFETY_EXPORT_COLUMNS,
  headerFields: [
    {
      key: 'meetingName',
      label: '会议名称',
      inputType: 'text',
      full: true,
      placeholder: '如：2026 年 10 月学校安全专题调度会议',
      // 附件 1-3 该格里印的是待填空的样式文字，没填时按模板原样输出
      exportBlank: '        年        月学校安全专题调度会议'
    },
    { key: 'meetingDate', label: '会议时间', inputType: 'date' },
    { key: 'meetingTime', label: '时间点', inputType: 'time', labelHidden: true },
    { key: 'meetingPlace', label: '会议地点', inputType: 'text', full: true },
    { key: 'host', label: '主持人', inputType: 'text' },
    { key: 'recorder', label: '记录人', inputType: 'text' },
    { key: 'attendees', label: '参会人员', inputType: 'text', full: true },
    { key: 'absentees', label: '缺席人员及原因', inputType: 'text', full: true }
  ],
  blocks: [
    { type: 'caption', text: '会议主要内容和议定事项' },
    // 这四个小标题在附件 1-3 里是浅蓝底黑字（不是蓝底白字的主分节），故显式标 tone: 'muted'
    { type: 'section', text: '一、上月调度会议决议落实情况', tone: 'muted' },
    { type: 'textarea', key: 'secLastMonth', rows: 4, rowHeight: 26 },
    { type: 'section', text: '二、本月学校安全形势分析', tone: 'muted' },
    { type: 'textarea', key: 'secSituation', rows: 4, rowHeight: 26 },
    { type: 'section', text: '三、会议议定事项', tone: 'muted' },
    { type: 'textarea', key: 'secResolutions', rows: 4, rowHeight: 26 },
    { type: 'section', text: '四、下一步工作部署及要求', tone: 'muted' },
    { type: 'textarea', key: 'secDeploy', rows: 4, rowHeight: 26 },
    { type: 'spacer', count: 1 },
    { type: 'note', text: '说明：会议议定事项应明确责任人与完成时限；会后由记录人整理归档，并在下月调度会上通报上月决议落实情况。' }
  ]
}

/** 三张表登记表（顺序即界面展示顺序） */
export const SAFETY_FORM_LIST = [DAILY_FORM, WEEKLY_FORM, MONTHLY_FORM]

/** key → 表单定义 */
export const SAFETY_FORMS = SAFETY_FORM_LIST.reduce((acc, item) => {
  acc[item.key] = item
  return acc
}, {})

/** 取表单定义；非法 key 返回 null（调用方自行决定兜底，不在本文件里猜） */
export function getSafetyForm(key) {
  if (key === undefined || key === null) return null
  return SAFETY_FORMS[String(key)] || null
}

/** 新标准/校级别名 → 规范角色 key（不反向依赖 safety-role，避免循环引用） */
const FORM_ROLE_ALIAS = {
  primary_responsible: 'first_responsible',
  grid_member: 'network_inspector',
  school_primary_responsible: 'first_responsible',
  school_safety_director: 'safety_director',
  school_safety_officer: 'safety_officer',
  school_grid_member: 'network_inspector'
}

function normalizeFormRoleKey(roleKey) {
  if (roleKey === undefined || roleKey === null) return ''
  const raw = String(roleKey).trim().toLowerCase().replace(/^role_/, '')
  return FORM_ROLE_ALIAS[raw] || raw
}

/** 按角色 key 取该角色应填写的表；一个角色只对应一张表 */
export function getFormByRoleKey(roleKey) {
  const key = normalizeFormRoleKey(roleKey)
  if (!key) return null
  return SAFETY_FORM_LIST.find(form => form.roleKeys.includes(key)) || null
}

/**
 * 该角色是否「以**任务卡片**为交付物」—— 即它**没有登记任何检查表**。
 * @param {string} roleKey 角色 key
 * @returns {boolean} true = 只填任务卡片、无固定表格岗位
 */
export function isCardOnlyRole(roleKey) {
  return getFormByRoleKey(roleKey) === null
}

/**
 * 「三张检查表的负责人身份」集合 —— 即**需要提交表单**的角色。
 * <p>
 * 由 `SAFETY_FORM_LIST` 的 `roleKeys` 派生（日检表=安全员 / 周巡表=安全总监 / 月调度表=第一责任人），
 * 不在本文件另抄一份角色名单：新增/调整表的归属时，这里自动跟随，不会与 `getFormByRoleKey` 分叉。
 * @returns {Array<string>}
 */
export function getFormOwnerRoleKeys() {
  const keys = []
  SAFETY_FORM_LIST.forEach(form => {
    ;(form.roleKeys || []).forEach(key => {
      if (keys.indexOf(key) === -1) keys.push(key)
    })
  })
  return keys
}

/**
 * 该身份是否属于「三张表的负责人」（需要按身份提交/查看表单记录）。
 * <p>
 * 管理员、未识别身份一律返回 false ——
 * 这些身份的「我的记录」展示的是**已完成的任务记录**，不是表单记录。
 * @param {string} roleKey 角色 key
 * @returns {boolean}
 */
export function isFormOwnerRole(roleKey) {
  const key = normalizeFormRoleKey(roleKey)
  if (!key) return false
  return getFormOwnerRoleKeys().indexOf(key) !== -1
}

/** 日检表「零报告」隐藏角色名单（网格员与安全员统一开放无限制零报告，保持为空） */
const ZERO_REPORT_HIDDEN_ROLES = []

export function isZeroReportHiddenForRole(roleKey) {
  const key = normalizeFormRoleKey(roleKey)
  if (!key) return false
  return ZERO_REPORT_HIDDEN_ROLES.indexOf(key) !== -1
}

export const NO_HAZARD_TEXT = '无隐患'
export const ZERO_REPORT_UNFILLED_TEXT = '未填写'
export const ZERO_REPORT_SCOPE_TEXT = '零报告'
export const PENDING_SCOPE_TEXT = '待检查'

function pad2ZeroTime(value) {
  return String(value).padStart(2, '0')
}

/** 生成当前本地零报告时间戳（YYYY-MM-DD HH:mm:ss） */
export function currentZeroReportTimestamp(date = new Date()) {
  const d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date()
  return `${d.getFullYear()}-${pad2ZeroTime(d.getMonth() + 1)}-${pad2ZeroTime(d.getDate())} ${pad2ZeroTime(d.getHours())}:${pad2ZeroTime(d.getMinutes())}:${pad2ZeroTime(d.getSeconds())}`
}

/** 解析零报告时间戳，返回表格与卡片所需的日期、时分与合并展示串 */
export function parseZeroReportDateTime(value) {
  const raw = value === undefined || value === null ? '' : String(value).trim()
  if (!raw || raw === ZERO_REPORT_UNFILLED_TEXT) {
    return { date: '', time: '', full: '' }
  }
  const normalized = raw.replace('T', ' ')
  const parts = normalized.split(/\s+/)
  const date = parts[0] || ''
  const timeRaw = parts[1] || ''
  const time = timeRaw ? timeRaw.slice(0, 5) : ''
  const full = date && time ? `${date} ${time}` : (date || time)
  return { date, time, full }
}

const DAILY_ITEM_COLUMN_KEYS = [
  'point',
  'checkDate',
  'checkTime',
  'problem',
  'level',
  'handle',
  'handler',
  'handleTime',
  'status'
]

/** 生成 1 条零报告「未填写」只读占位行 */
export function createZeroReportPlaceholderRow(overrides = {}) {
  const row = {
    zeroReportPlaceholder: true
  }
  DAILY_ITEM_COLUMN_KEYS.forEach(key => {
    row[key] = ZERO_REPORT_UNFILLED_TEXT
  })
  if (overrides && typeof overrides === 'object') {
    Object.keys(overrides).forEach(key => {
      if (overrides[key] !== undefined) row[key] = overrides[key]
    })
  }
  return row
}

/** 是否为后端固定检查范围生成的点位行（顺序固定、不允许在表内手动删除） */
export function isFixedScopeRow(row) {
  return !!(row && typeof row === 'object' && row.fixedScope === true)
}

/** 是否为固定检查范围下未检查的「零报告」点位行 */
export function isUnscannedZeroRow(row) {
  if (!row || typeof row !== 'object' || isTableRowEmpty(row)) return false
  if (row.unscannedZero === true) return true
  if (row.unscannedPending === true) return false
  if (isZeroReportPlaceholderRow(row) || isNoHazardCheckRow(row)) return false
  const level = cellText(row, 'level')
  const problem = cellText(row, 'problem')
  return level === '' && problem === ZERO_REPORT_SCOPE_TEXT
}

/** 是否为固定检查范围下尚未现场检查、也尚未勾选零报告的「待检查」点位行 */
export function isUnscannedPendingRow(row) {
  if (!row || typeof row !== 'object' || isTableRowEmpty(row)) return false
  return row.unscannedPending === true
}

/** 是否为零报告「未填写」占位行（含本人占位行及汇总带入的下级未扫码零报告行） */
export function isZeroReportPlaceholderRow(row) {
  if (!row || typeof row !== 'object') return false
  if (row.zeroReportPlaceholder === true) return true
  if (cellText(row, 'recordId') || cellText(row, 'sourceRecordId')) return false
  return cellText(row, 'point') === ZERO_REPORT_UNFILLED_TEXT
    && cellText(row, 'problem') === ZERO_REPORT_UNFILLED_TEXT
}

/** 是否为本人零报告占位行（不含带 source 的下级汇总行） */
export function isOwnZeroReportPlaceholderRow(row) {
  return isZeroReportPlaceholderRow(row) && !isMergedRow(row)
}

/** 是否为实质检查记录行（非空且非本人零报告占位行；下级汇总带入的占位行属于真实汇总记录） */
export function isSubstantiveCheckRow(row) {
  return !isTableRowEmpty(row) && !isOwnZeroReportPlaceholderRow(row)
}

/** 是否为扫码「无隐患」检查行 */
export function isNoHazardCheckRow(row) {
  if (!row || typeof row !== 'object' || isTableRowEmpty(row)) return false
  if (isZeroReportPlaceholderRow(row)) return false
  if (row.noHazard === true) return true
  const level = cellText(row, 'level')
  const problem = cellText(row, 'problem')
  return level === '' && (problem === NO_HAZARD_TEXT || problem === '无')
}

/** 是否为有隐患记录行（非空、非占位行、非无隐患、非未检零报告、非待检查，且填有隐患等级或有效问题描述） */
export function isEffectiveHazardRow(row) {
  if (!row || typeof row !== 'object' || isTableRowEmpty(row)) return false
  if (
    isZeroReportPlaceholderRow(row)
    || isNoHazardCheckRow(row)
    || isUnscannedZeroRow(row)
    || isUnscannedPendingRow(row)
  ) return false
  const level = cellText(row, 'level')
  const problem = cellText(row, 'problem')
  return level !== '' || (
    problem !== ''
    && problem !== '无'
    && problem !== NO_HAZARD_TEXT
    && problem !== ZERO_REPORT_SCOPE_TEXT
    && problem !== PENDING_SCOPE_TEXT
  )
}

/**
 * 判断日检表当前是否存在任何隐患记录（固定检查点已查出隐患、表内存在有效隐患行、或附加隐患块非空）。
 */
export function hasDailyFormHazards(model) {
  if (!model || typeof model !== 'object') return false
  if (Array.isArray(model.scopePoints) && model.scopePoints.length > 0) {
    const hasPointHazard = model.scopePoints.some(pt => {
      if (!pt || typeof pt !== 'object') return false
      const mode = cellText(pt, 'checkMode').toUpperCase()
      return pt.hasHazard === true
        || mode === 'SCANNED_HAZARD'
        || (Array.isArray(pt.issues) && pt.issues.length > 0)
    })
    if (hasPointHazard) return true
  } else if (model.scopeConfigured === true && model.scopeSummary && Number(model.scopeSummary.scannedHazardCount) > 0) {
    return true
  }
  if (Array.isArray(model.items) && model.items.some(row => isEffectiveHazardRow(row))) {
    return true
  }
  if (Array.isArray(model.hazards) && model.hazards.some(row => !isTableRowEmpty(row))) {
    return true
  }
  return false
}

/**
 * 判断日检表当前是否已有检查点完成了现场「安全检查」（含「无隐患」或「有隐患」，以及范围外安全检查记录）。
 * 业务规则：一旦在表格内完成了任何安全检查，外围「零报告」即不可再点击，剩余未检点位须在检查表格内处理。
 */
export function hasCompletedDailySafetyCheck(model) {
  if (!model || typeof model !== 'object') return false
  if (hasDailyFormHazards(model)) return true
  if (Array.isArray(model.scopePoints) && model.scopePoints.length > 0) {
    const hasScannedPoint = model.scopePoints.some(pt => {
      if (!pt || typeof pt !== 'object') return false
      const mode = cellText(pt, 'checkMode').toUpperCase()
      return pt.scanned === true
        || pt.hasHazard === true
        || mode === 'SCANNED_HAZARD'
        || mode === 'SCANNED_SAFE'
        || (Array.isArray(pt.issues) && pt.issues.length > 0)
    })
    if (hasScannedPoint) return true
  } else if (model.scopeConfigured === true && model.scopeSummary) {
    if (
      Number(model.scopeSummary.scannedCount) > 0
      || Number(model.scopeSummary.scannedHazardCount) > 0
      || Number(model.scopeSummary.scannedSafeCount) > 0
    ) {
      return true
    }
  }
  if (Array.isArray(model.items)) {
    const hasCheckedRow = model.items.some(row => {
      if (!row || typeof row !== 'object' || isTableRowEmpty(row)) return false
      if (
        isZeroReportPlaceholderRow(row)
        || isUnscannedZeroRow(row)
        || isUnscannedPendingRow(row)
      ) return false
      return true
    })
    if (hasCheckedRow) return true
  }
  return false
}

const HAZARD_LEVEL_RANK = {
  especially_major: 4,
  major: 3,
  relatively_major: 2,
  general: 1
}

function hazardLevelRankOf(row) {
  const normalized = normalizeHazardLevel(row && row.level)
  return HAZARD_LEVEL_RANK[normalized] || 0
}

function dailyCheckTimeText(row) {
  if (!row || typeof row !== 'object') return ''
  const d = cellText(row, 'checkDate')
  const t = cellText(row, 'checkTime')
  const datePart = d === ZERO_REPORT_UNFILLED_TEXT ? '' : d
  const timePart = t === ZERO_REPORT_UNFILLED_TEXT ? '' : t
  return `${datePart} ${timePart}`.trim()
}

function compareCheckTimeDesc(leftRow, rightRow) {
  const left = dailyCheckTimeText(leftRow)
  const right = dailyCheckTimeText(rightRow)
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1
  return left < right ? 1 : (left > right ? -1 : 0)
}

function dailyRowPriority(row) {
  if (isTableRowEmpty(row)) return 4
  if (isZeroReportPlaceholderRow(row)) return 3
  if (isUnscannedPendingRow(row)) return 2.9
  if (isUnscannedZeroRow(row)) return 2.8
  if (isEffectiveHazardRow(row)) return 1
  if (isNoHazardCheckRow(row)) return 2
  return 2.5
}

function sortNonFixedDailyRows(list) {
  if (list.length <= 1) return list.slice()
  return list
    .map((row, index) => ({ row, index, priority: dailyRowPriority(row) }))
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority
      if (a.priority === 1) {
        const rankDiff = hazardLevelRankOf(b.row) - hazardLevelRankOf(a.row)
        if (rankDiff !== 0) return rankDiff
        const timeDiff = compareCheckTimeDesc(a.row, b.row)
        if (timeDiff !== 0) return timeDiff
        return a.index - b.index
      }
      if (a.priority === 2 || a.priority === 2.5) {
        const timeDiff = compareCheckTimeDesc(a.row, b.row)
        if (timeDiff !== 0) return timeDiff
        return a.index - b.index
      }
      return a.index - b.index
    })
    .map(entry => entry.row)
}

/**
 * 日检表行排序：
 *   - 含固定检查范围行（fixedScope === true）时：严格保持后端传入的固定检查点顺序，
 *     范围外通过「安全检查」额外新增的记录按隐患优先排列并追加在后；
 *   - 自由模式时：按三段式（有隐患等级+时间倒序 → 扫码无隐患 → 零报告未填写）排列。
 */
export function sortDailyCheckRows(rows) {
  const list = Array.isArray(rows) ? rows : []
  if (list.length <= 1) return list.slice()
  if (list.some(row => isFixedScopeRow(row))) {
    const fixed = list.filter(row => isFixedScopeRow(row))
    const extra = list.filter(row => !isFixedScopeRow(row))
    return fixed.concat(sortNonFixedDailyRows(extra))
  }
  return sortNonFixedDailyRows(list)
}

/**
 * 同步本人零报告「未填写」占位行生命周期并保持排序：
 *   - 固定检查范围模式（scopeConfigured === true）下不生成本人「未填写」占位行，保持固定点位顺序；
 *   - 自由模式下：zeroReport === true 且无实质记录生成 1 条「未填写」占位行，否则移除本人占位行。
 */
export function syncZeroReportPlaceholderRows(model) {
  if (!model || typeof model !== 'object') return { rows: [], changed: false }
  const current = Array.isArray(model.items) ? model.items : []
  const withoutOwnPlaceholder = current.filter(row => !isOwnZeroReportPlaceholderRow(row))
  let zeroReset = false
  if (model.zeroReport === true && hasCompletedDailySafetyCheck(model)) {
    model.zeroReport = false
    zeroReset = true
  }

  let next
  let timeChanged = false
  if (model.scopeConfigured === true) {
    next = sortDailyCheckRows(withoutOwnPlaceholder)
  } else {
    const hasSubstantive = withoutOwnPlaceholder.some(row => !isTableRowEmpty(row))
    if (model.zeroReport === true && !hasSubstantive) {
      if (!cellText(model, 'zeroReportTime')) {
        model.zeroReportTime = currentZeroReportTimestamp()
        timeChanged = true
      }
      const parsedTime = parseZeroReportDateTime(model.zeroReportTime)
      const expectedDate = parsedTime.date || ZERO_REPORT_UNFILLED_TEXT
      const expectedTime = parsedTime.time || ZERO_REPORT_UNFILLED_TEXT
      const expectedHandleTime = parsedTime.full || ZERO_REPORT_UNFILLED_TEXT
      const existingOwn = current.find(row => isOwnZeroReportPlaceholderRow(row))
      if (
        existingOwn
        && existingOwn.checkDate === expectedDate
        && existingOwn.checkTime === expectedTime
        && existingOwn.handleTime === expectedHandleTime
      ) {
        next = [existingOwn]
      } else {
        next = [createZeroReportPlaceholderRow({
          checkDate: expectedDate,
          checkTime: expectedTime,
          handleTime: expectedHandleTime
        })]
      }
    } else {
      if (model.zeroReport !== true && cellText(model, 'zeroReportTime')) {
        model.zeroReportTime = ''
        timeChanged = true
      }
      next = sortDailyCheckRows(withoutOwnPlaceholder)
    }
  }

  const same = Array.isArray(model.items)
    && next.length === current.length
    && next.every((row, idx) => row === current[idx])

  if (!same) {
    model.items = next
  }
  return { rows: model.items, changed: !same || zeroReset || timeChanged }
}

/* =====================================================================
 * 模型工厂
 * ===================================================================== */

/** 生成一行空白数据（rowCount 与「增行」共用同一份列定义，避免两处漂移） */
export function createTableRow(tableBlock) {
  const row = {}
  ;(tableBlock.columns || []).forEach(col => {
    row[col.key] = ''
  })
  return row
}

/** 生成 n 行空白数据 */
export function createTableRows(tableBlock, count) {
  const total = Math.max(0, Number(count) || 0)
  const rows = []
  for (let i = 0; i < total; i += 1) rows.push(createTableRow(tableBlock))
  return rows
}

/** 表格块的**默认显示行数**：1 行。 */
export const DEFAULT_TABLE_ROWS = 1

/** 按 schema 生成一份完整空白模型。 */
export function createSafetyFormModel(formKey) {
  const form = getSafetyForm(formKey)
  if (!form) return { formKey: String(formKey || ''), updatedAt: '' }

  const model = { formKey: form.key, updatedAt: '' }
  if (form.key === 'daily') {
    model.zeroReportCheckpointIds = []
    model.zeroReportTime = ''
    model.zeroReportCheckpointTimes = {}
  }

  ;(form.headerFields || []).forEach(field => {
    model[field.key] = ''
  })

  ;(form.blocks || []).forEach(block => {
    switch (block.type) {
      case 'table':
        model[block.key] = isRecordBlock(block)
          ? []
          : createTableRows(block, DEFAULT_TABLE_ROWS)
        break
      case 'fields':
      case 'sign':
        (block.fields || []).forEach(field => {
          model[field.key] = ''
        })
        break
      case 'metrics':
        (block.items || []).forEach(item => {
          model[item.key] = ''
        })
        break
      case 'textarea':
        model[block.key] = ''
        break
      case 'check':
        model[block.key] = false
        break
      default:
        break
    }
  })

  return model
}

/* =====================================================================
 * 增删行
 * ===================================================================== */

/** 表格块行数上限（取消原 40 行人为限制，不阻断长台账） */
export const MAX_TABLE_ROWS = Infinity

/**
 * 在表格块末尾追加一行。
 * @returns {{ model?: Object, added: boolean, reason?: string }}
 */
export function addTableRow(model, blockKey, tableBlock) {
  if (!model || !tableBlock) return { added: false, reason: 'invalid-args' }
  const rows = model[blockKey]
  if (!Array.isArray(rows)) return { added: false, reason: 'not-a-table' }
  if (Number.isFinite(MAX_TABLE_ROWS) && rows.length >= MAX_TABLE_ROWS) return { added: false, reason: 'max-rows' }
  rows.push(createTableRow(tableBlock))
  return { added: true }
}

/** 删除某一行；至少保留 1 行（模板零行的表没有意义） */
export function removeTableRow(model, blockKey, index, tableBlock) {
  if (!model) return { removed: false, reason: 'invalid-args' }
  const rows = model[blockKey]
  if (!Array.isArray(rows)) return { removed: false, reason: 'not-a-table' }
  if (index < 0 || index >= rows.length) return { removed: false, reason: 'out-of-range' }
  // ★ 记录驱动块（日检表）的"至少一行"是 **0 行**：它的行来自安全检查记录，
  //   一条都还没检查时本来就是空表，用 1 做下限会让用户无法删掉最后一行的空行。
  const floor = isRecordBlock(tableBlock) ? 0 : 1
  if (rows.length <= floor) return { removed: false, reason: 'last-row' }
  rows.splice(index, 1)
  return { removed: true }
}

/* =====================================================================
 * 计算字段
 * ===================================================================== */

/** 「整改完成率」的分子 / 分母字段（导出时写公式也要用同一对 key，不能两处各写一遍） */
export const COMPLETE_RATE_KEYS = { numerator: 'closedCount', denominator: 'foundTotal' }

/** 「整改完成率」＝ 已整改销号 ÷ 发现隐患总数；分母为 0/空时返回 ''（不是 0，避免误读为「一项都没改」） */
export function computeCompleteRate(model) {
  if (!model) return ''
  const total = Number(model[COMPLETE_RATE_KEYS.denominator])
  const closed = Number(model[COMPLETE_RATE_KEYS.numerator])
  if (!Number.isFinite(total) || total <= 0) return ''
  if (!Number.isFinite(closed) || closed < 0) return ''
  return Math.round((closed / total) * 1000) / 10
}

/** 全部 computed 字段的求值表（渲染层按 key 取，避免在模板里写公式） */
export function computeFieldMap(model) {
  return { completeRate: computeCompleteRate(model) }
}

/* =====================================================================
 * 校验 / 序列化
 * ===================================================================== */

/** 判断一行是否完全为空（增行后没填的行，提交时应被忽略） */
export function isTableRowEmpty(row) {
  if (!row || typeof row !== 'object') return true
  return Object.keys(row).every(key => {
    const value = row[key]
    return value === undefined || value === null || String(value).trim() === ''
  })
}

/**
 * 提交前校验。
 * @returns {Array<{key, message}>} 空数组 = 通过
 */
export function validateSafetyForm(formKey, model, options = {}) {
  const form = getSafetyForm(formKey)
  const errors = []
  if (!form || !model) return [{ key: 'form', message: '表单不存在' }]

  const text = value => (value === undefined || value === null ? '' : String(value).trim())
  const hideZeroReport = isZeroReportHiddenForRole(options && options.roleKey)

  if (form.key === 'daily') {
    const hasHazards = hasDailyFormHazards(model)
    const hasCompletedChecks = hasCompletedDailySafetyCheck(model)
    if (model.zeroReport && hasCompletedChecks) {
      errors.push({
        key: 'zeroReport',
        message: hasHazards ? '当前存在隐患记录，不可勾选零报告' : '已有检查点完成安全检查，不可勾选外围零报告'
      })
    }
    const hasScopedPoints = model.scopeConfigured === true
      && ((Array.isArray(model.scopePoints) && model.scopePoints.length > 0)
        || (Array.isArray(model.items) && model.items.some(row => isFixedScopeRow(row))))
    const rows = Array.isArray(model.items) ? model.items.filter(row => isSubstantiveCheckRow(row)) : []
    if (hasScopedPoints) {
      const pendingNames = []
      const zeroSet = new Set(
        (Array.isArray(model.zeroReportCheckpointIds) ? model.zeroReportCheckpointIds : [])
          .map(id => text(id))
          .filter(Boolean)
      )
      if (Array.isArray(model.scopePoints) && model.scopePoints.length > 0) {
        model.scopePoints.forEach(pt => {
          if (!pt || typeof pt !== 'object') return
          const mode = text(pt.checkMode).toUpperCase()
          const scanned = pt.scanned === true
            || pt.hasHazard === true
            || mode === 'SCANNED_HAZARD'
            || mode === 'SCANNED_SAFE'
            || (Array.isArray(pt.issues) && pt.issues.length > 0)
          if (scanned) return
          const cpId = text(pt.checkpointId || pt.pointId || pt.id)
          const selectedZero = (cpId && zeroSet.has(cpId)) || pt.zeroReported === true || mode === 'UNSCANNED_ZERO'
          if (!selectedZero) {
            pendingNames.push(text(pt.displayName || pt.pointName || pt.roomNum || cpId) || '未命名检查点')
          }
        })
      } else if (Array.isArray(model.items)) {
        model.items.forEach(row => {
          if (isUnscannedPendingRow(row)) {
            pendingNames.push(text(row.point || row.checkpointId) || '未命名检查点')
          }
        })
      }
      if (pendingNames.length > 0) {
        const sample = pendingNames.slice(0, 2).join('、')
        const more = pendingNames.length > 2 ? ' 等' : ''
        const sampleText = sample ? `（如：${sample}${more}）` : ''
        const actionGuide = hasCompletedChecks
          ? '请在检查表格点击「安全检查」完成巡查，或在检查表格内「选择零报告」勾选未检检查点'
          : '请点击外围「零报告」自动将全部检查点设为零报告，或在检查表格点击「安全检查」完成巡查'
        errors.push({
          key: 'items',
          message: `还有 ${pendingNames.length} 个检查点未处理${sampleText}，${actionGuide}`
        })
      }
    } else {
      if (hideZeroReport) {
        if (rows.length === 0) {
          errors.push({ key: 'items', message: '请至少完成一次安全检查' })
        }
      } else {
        if (!model.zeroReport && rows.length === 0) {
          errors.push({ key: 'items', message: '请至少完成一次安全检查，或勾选零报告' })
        }
      }
    }
    // ★ 2026-10-25 移除「待审核记录不允许交表」的阻断。
    //   交表不是审核动作，不该被下级的办理/审核进度卡住 —— 记录行的状态
    //   由表格自己如实展示（未处理 / 待审核 / 已完成 / 超时），读者看得见。
    //   硬拦的实际后果是：安全员因为一条记录"办完还没审"就交不了当天的表，
    //   而推进那条审核本来不是他交表前的义务。
  }

  if (form.key === 'weekly') {
    if (!text(model.reportStart) || !text(model.reportEnd)) {
      errors.push({ key: 'reportStart', message: '请选择报告周期' })
    }

    // ★ 2026-10-28：补齐「内容闸门」。
    //   原实现只校验周期 + 一条除法勾稽，而 prefillPeriod 已自动写入报告周期，
    //   于是"指标全空、清单空、分析空"的表也能提交（既有报告 P1-6）。日检表早有
    //   「至少一条记录或勾选零报告」的同类闸门，这里按同一语义补齐。
    const totalRaw = text(model.foundTotal)
    const total = Number(totalRaw)
    const closedRaw = text(model.closedCount)
    const closed = Number(closedRaw)
    const generalRaw = text(model.generalCount) || '0'
    const majorRaw = text(model.majorCount) || '0'
    const general = Number(generalRaw)
    const major = Number(majorRaw)

    // ① 实质内容下限：发现隐患总数必须填写（可以是 0，0 即「本周零隐患」的显式声明）
    if (!totalRaw) {
      errors.push({ key: 'foundTotal', message: '请填写「本周日巡查共发现隐患」，零隐患请填 0' })
    } else if (!Number.isFinite(total) || total < 0) {
      errors.push({ key: 'foundTotal', message: '「本周日巡查共发现隐患」应为不小于 0 的数字' })
    }

    // ② 指标勾稽：分项之和不得超过总数（填错方向会把完成率算成负数或超 100%）
    if (totalRaw && Number.isFinite(total)) {
      if (Number.isFinite(general) && Number.isFinite(major) && general + major > total) {
        errors.push({ key: 'majorCount', message: '一般隐患 + 重大隐患不应大于发现隐患总数' })
      }
      if (closedRaw && Number.isFinite(closed) && closed > total) {
        errors.push({ key: 'closedCount', message: '已整改销号不应大于发现隐患总数' })
      }
    }

    // ③ 明细行完整性：填了问题描述却不定等级，汇总统计会漏项（等级为空不计入一般/重大）
    const issueRows = (Array.isArray(model.issues) ? model.issues : []).filter(row => !isTableRowEmpty(row))
    const missingLevel = issueRows.some(row => text(row.problem) && !text(row.level))
    if (missingLevel) {
      errors.push({ key: 'issues', message: '问题清单中填写了问题描述的行，请补充隐患等级' })
    }

    // ④ 有隐患就必须有清单：数字与清单不符的周报无法回溯
    if (Number.isFinite(total) && total > 0) {
      const hasProblem = issueRows.some(row => text(row.problem))
      if (!hasProblem) {
        errors.push({ key: 'issues', message: '发现隐患数大于 0，请至少填写一条问题清单' })
      }
    }
  }

  if (form.key === 'monthly') {
    if (!text(model.meetingName)) errors.push({ key: 'meetingName', message: '请填写会议名称' })
    if (!text(model.meetingDate)) errors.push({ key: 'meetingDate', message: '请选择会议时间' })
    if (!text(model.host)) errors.push({ key: 'host', message: '请填写主持人' })
    if (!text(model.recorder)) errors.push({ key: 'recorder', message: '请填写记录人' })
  }

  return errors
}

/** 判断整张表是否一个字都没填（用于「未填写，是否放弃」提示） */
export function isSafetyFormBlank(model) {
  if (!model) return true
  return Object.keys(model).every(key => {
    if (
      key === 'formKey'
      || key === 'updatedAt'
      || key === 'removedRecordIds'
      || key === 'scopeConfigured'
      || key === 'scopePoints'
      || key === 'scopeSummary'
      || key === '_hasZeroReportCheckpointIds'
      || key === 'zeroReportTime'
      || key === 'zeroReportCheckpointTimes'
    ) return true
    const value = model[key]
    if (key === 'zeroReportCheckpointIds') {
      return !Array.isArray(value) || value.every(id => !String(id === undefined || id === null ? '' : id).trim())
    }
    if (Array.isArray(value)) {
      return value.every(row => isTableRowEmpty(row) || (!model.zeroReport && isOwnZeroReportPlaceholderRow(row)))
    }
    if (typeof value === 'boolean') return value === false
    if (value && typeof value === 'object') {
      return Object.keys(value).every(inner => !String(value[inner] || '').trim())
    }
    return !String(value === undefined || value === null ? '' : value).trim()
  })
}

/** 把模型压成纯文本，供「复制 / 分享 / 保存到本地」使用。 */
export function formatSafetyFormText(formKey, model) {
  const form = getSafetyForm(formKey)
  if (!form || !model) return ''

  const lines = []
  const text = value => (value === undefined || value === null ? '' : String(value).trim())

  lines.push(`【${form.attachment}】${form.title}`)
  lines.push('')

  ;(form.headerFields || []).forEach(field => {
    const value = text(model[field.key])
    if (value) lines.push(`${field.labelHidden ? '' : `${field.label}：`}${value}`)
  })

  ;(form.blocks || []).forEach(block => {
    switch (block.type) {
      case 'section':
        lines.push('')
        lines.push(block.text)
        break
      case 'caption':
        lines.push('')
        lines.push(block.text)
        break
      case 'table': {
        const rawRows = (model[block.key] || []).filter(row => !isTableRowEmpty(row))
        const rows = isRecordBlock(block) ? sortDailyCheckRows(rawRows) : rawRows
        if (!rows.length) break
        const cols = visibleTableColumns(block, rows)
        lines.push(cols.map(col => col.label).join(' | '))
        rows.forEach((row, index) => {
          const cells = cols.map(col => {
            if (col.key === 'level' && isNoHazardCheckRow(row) && !text(row[col.key])) {
              return NO_HAZARD_TEXT
            }
            if ((col.key === 'level' || col.key === 'status') && isUnscannedZeroRow(row) && !text(row[col.key])) {
              return ZERO_REPORT_SCOPE_TEXT
            }
            if (col.key === 'status' && isUnscannedPendingRow(row) && !text(row[col.key])) {
              return PENDING_SCOPE_TEXT
            }
            // ★ 判据是 inputType（下拉一律取值域的 label），取值表由**列自带的 options**提供。
            //   不要在这里写 hazardLevelLabel —— 处置状态也是 select，取值域却不同。
            return col.inputType === 'select'
              ? selectOptionLabel(col, row[col.key])
              : text(row[col.key])
          })
          lines.push([String(index + 1)].concat(cells).join(' | '))
        })
        break
      }
      case 'metrics': {
        const filled = (block.items || []).filter(item => item.inputType !== 'computed' && text(model[item.key]))
        if (!filled.length) break
        filled.forEach(item => {
          lines.push(`${item.label}：${text(model[item.key])}${item.unit || ''}`)
        })
        const rate = computeCompleteRate(model)
        if (rate !== '') lines.push(`整改完成率：${rate}%`)
        break
      }
      case 'textarea': {
        const value = text(model[block.key])
        if (value) lines.push(value)
        break
      }
      case 'fields':
      case 'sign': {
        ;(block.fields || []).forEach(field => {
          const raw = model[field.key]
          // 签字格：手写签名没法压成文字，只写「已签名」；老草稿里的姓名文本照旧输出
          const value = field.inputType === 'sign'
            ? (signatureImageOf(raw) ? '已签名' : signatureTextOf(raw))
            : text(raw)
          if (value) lines.push(`${field.label}${field.labelHidden ? '' : '：'}${value}`)
        })
        break
      }
      case 'check':
        if (model[block.key]) lines.push(`☑ ${block.label}`)
        break
      case 'note':
        break
      default:
        break
    }
  })

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
