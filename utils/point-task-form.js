/** 待巡检任务「新增」表单的契约与校验工具 */
import { extractCheckpointOwners } from '@/utils/task-assignees'

/** 巡检周期定义（唯一数据源）。 */
export const CYCLE_OPTIONS = [
  { key: 'daily', level: 1, name: '日检' },
  { key: 'weekly', level: 2, name: '周检' },
  { key: 'monthly', level: 3, name: '月检' },
  { key: 'quarterly', level: 4, name: '季检' }
]

/** 周期 key → level */
export const CYCLE_LEVEL_MAP = CYCLE_OPTIONS.reduce((result, item) => {
  result[item.key] = item.level
  return result
}, {})

/** level → 周期 key（提交后跳转到目标周期标签时用） */
export const CYCLE_KEY_BY_LEVEL = CYCLE_OPTIONS.reduce((result, item) => {
  result[item.level] = item.key
  return result
}, {})

/** 合法 level 清单 */
export const CYCLE_LEVELS = CYCLE_OPTIONS.map(item => item.level)

/** 文本字段的长度上限与格式下限（与表单 maxlength / 校验 / 计数器同源，三处不会互相打架）。 */
export const POINT_TASK_LIMITS = {
  /** 检查点搜索关键字长度上限（只约束输入框，不进提交体） */
  checkpointKeyword: 50,
  checkInspection: 500,
  /** 巡检要点下限：少于 4 个字不可能说清"这次要查什么" */
  checkInspectionMin: 4,
  remark: 200,
  /** 备注下限：只在「确实填了内容」时生效，留空代表业务上的"不填" */
  remarkMin: 2
}

/** 表单「填写项契约」——把界面上的填写项与提交体里的键绑在一起。 */
export const POINT_TASK_FIELD_SPEC = [
  {
    key: 'checkpoint',
    payloadKey: 'checkpointId',
    label: '检查点',
    required: true,
    control: 'search',
    placeholder: '输入楼栋名或检查点名称搜索',
    limitKey: 'checkpointKeyword',
    hint: '仅可选择本部门在用的检查点（已停用的不会出现在下拉中）；输入 1 个字即可联想，结果优先按所属楼宇（地址）匹配、其次按检查点名称（房间）匹配，必须从下拉中点选才作数。'
  },
  {
    key: 'level',
    payloadKey: 'level',
    label: '巡检周期',
    required: true,
    control: 'cycle',
    placeholder: '',
    limitKey: '',
    hint: '决定这条任务进入哪个周期的待巡列表；提交后由后端按判定窗口计算归属，无需手填日期。'
  },
  {
    key: 'checkInspection',
    payloadKey: 'checkInspection',
    label: '巡检要点',
    required: true,
    control: 'textarea',
    placeholder: '本次巡检要检查的内容（选中检查点后自动带出）',
    limitKey: 'checkInspection',
    hint: '巡检时要逐项核对的内容，4~500 字（超出上限会被截断）。优先带出该检查点在后台配置的检查要点；未配置时带入通用要点模板，请按现场实际修改后再提交。'
  },
  {
    key: 'assignee',
    payloadKey: 'assigneeUserId',
    label: '目标责任人',
    required: true,
    control: 'assignee',
    placeholder: '',
    limitKey: '',
    hint: '任务只会出现在所选责任人的待巡列表里。默认选中「我」；指派给他人时，对方巡检完成后才计入其巡检记录。'
  },
  {
    key: 'remark',
    payloadKey: 'remark',
    label: '备注',
    required: false,
    control: 'textarea',
    placeholder: '补充说明（选填，如特殊时段、协同要求）',
    limitKey: 'remark',
    hint: '选填，最多 200 字，留空则后端不记录备注。可用于补充说明，例如进入受限区域的时间窗口、需要协同的岗位。'
  }
]

/** key → 字段契约，供页面按字段名取值 */
export const POINT_TASK_FIELD_MAP = POINT_TASK_FIELD_SPEC.reduce((result, item) => {
  result[item.key] = item
  return result
}, {})

/** 取字段契约。非法 / 缺失 key 返回 null，由调用方兜底 */
export function getPointTaskField(key) {
  const name = key === undefined || key === null ? '' : String(key)
  return POINT_TASK_FIELD_MAP[name] || null
}

function pad(value) {
  return String(value).padStart(2, '0')
}

/** Date → 'YYYY-MM-DD' */
export function formatDateOnly(date) {
  const target = date instanceof Date && !isNaN(date.getTime()) ? date : new Date()
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`
}

function shiftDays(date, days) {
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  target.setDate(target.getDate() + days)
  return target
}

/**
 * @param {number} level 1..4
 * @param {Date}   now   基准时间（默认当前时间，便于单测注入）
 * @returns {{ startDate: string, endDate: string, text: string }|null} 非法 level 返回 null
 */
export function getCycleWindow(level, now = new Date()) {
  const target = Number(level)
  const base = now instanceof Date && !isNaN(now.getTime()) ? now : new Date()
  const today = new Date(base.getFullYear(), base.getMonth(), base.getDate())

  let start
  let end

  if (target === 1) {
    start = today
    end = shiftDays(today, 1)
  } else if (target === 2) {
    // JS 的 getDay()：周日=0、周一=1；后端用 previousOrSame(MONDAY)，此处等价换算
    const weekday = today.getDay()
    const offsetToMonday = weekday === 0 ? 6 : weekday - 1
    start = shiftDays(today, -offsetToMonday)
    end = shiftDays(today, 7)
  } else if (target === 3) {
    start = new Date(today.getFullYear(), today.getMonth(), 1)
    end = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  } else if (target === 4) {
    const quarterIndex = Math.floor(today.getMonth() / 3)
    start = new Date(today.getFullYear(), quarterIndex * 3, 1)
    end = new Date(today.getFullYear(), quarterIndex * 3 + 3, 0)
  } else {
    return null
  }

  const startDate = formatDateOnly(start)
  const endDate = formatDateOnly(end)
  return { startDate, endDate, text: `${startDate} ~ ${endDate}` }
}

/**
 * 构造「目标责任人」候选。
 * @param {object} checkpoint  已归一化的检查点（见 utils/checkpoint-normalizer.js）
 * @param {object} currentUser { userId, userName } 当前登录用户
 * @returns {Array<{ userId: string, userName: string, roleLabel: string, roleKey: string }>}
 */
export function buildAssigneeCandidates(checkpoint, currentUser) {
  const candidates = []

  const push = (userId, userName, roleLabel, roleKey) => {
    const id = userId === undefined || userId === null ? '' : String(userId).trim()
    if (!id) return
    if (candidates.some(item => item.userId === id)) return
    const name = String(userName === undefined || userName === null ? '' : userName).trim()
    candidates.push({ userId: id, userName: name || `用户${id}`, roleLabel, roleKey })
  }

  const self = currentUser && typeof currentUser === 'object' ? currentUser : {}
  push(self.userId, self.userName, '我', 'self')

  if (checkpoint && typeof checkpoint === 'object') {
    const owners = Array.isArray(checkpoint.responsibleUsers) && checkpoint.responsibleUsers.length
      ? checkpoint.responsibleUsers
      : extractCheckpointOwners(checkpoint)
    if (owners.length) {
      owners.forEach(owner => {
        if (owner && owner.userId) {
          push(owner.userId, owner.userName, '第一责任人', 'responsible')
        }
      })
    } else {
      push(checkpoint.responsibleUserId, checkpoint.responsibleUserName, '第一责任人', 'responsible')
    }
    push(checkpoint.responsibleLevel2UserId, checkpoint.responsibleLevel2UserName, '二级责任人', 'responsible2')
  }

  return candidates
}

/**
 * 解析「目标责任人」的默认选中值。
 * @param {object} checkpoint  已归一化检查点，可为 null（未选点时只有"我"）
 * @param {object} currentUser { userId, userName }
 * @returns {string} userId 字符串；'' 表示无可用责任人
 */
export function resolveDefaultAssignee(checkpoint, currentUser) {
  const candidates = buildAssigneeCandidates(checkpoint, currentUser)
  const self = candidates.find(item => item.roleKey === 'self')
  const picked = self || candidates[0] || {}
  return picked.userId === undefined || picked.userId === null ? '' : String(picked.userId)
}

/** 「巡检要点」通用模板（按周期）——后台未配置检查要点时的兜底默认值。 */
export const DEFAULT_CHECK_INSPECTION_BY_LEVEL = {
  1: '逐项检查该检查点：设施设备是否完好可用、用电用气是否规范、消防通道与出口是否畅通、现场环境是否整洁；发现异常立即拍照记录。',
  2: '在本周期内复核该检查点的设施完好性、用电安全、消防通道与器材有效期，并确认上一周期发现的问题是否已整改闭环。',
  3: '对本检查点开展月度全面检查：设备台账与实物是否一致、消防设施是否完好、水电线路是否规范、卫生与秩序是否达标，并核对上月隐患的整改销号情况。',
  4: '对本检查点开展季度综合检查：设施设备完整性、消防与用电安全、隐患整改闭环情况、管理责任落实情况，形成季度检查结论。'
}

/**
 * 取某周期的通用巡检要点模板。
 * @param {number} level 1..4
 * @returns {string} 合法 level 返回模板文案；非法 level 返回 ''
 */
export function defaultCheckInspection(level) {
  return DEFAULT_CHECK_INSPECTION_BY_LEVEL[Number(level)] || ''
}

/**
 * 计算「巡检要点」的初值与来源。
 * @param {object} checkpoint 已归一化检查点，可为 null
 * @param {number} level      巡检周期
 * @returns {{ value: string, source: 'checkpoint'|'template'|'empty' }}
 */
export function buildCheckInspectionDefault(checkpoint, level) {
  const fromCheckpoint = checkpoint && typeof checkpoint === 'object'
    ? sanitizePointTaskText(checkpoint.checkInspection, { multiline: true, max: POINT_TASK_LIMITS.checkInspection })
    : ''
  if (fromCheckpoint) return { value: fromCheckpoint, source: 'checkpoint' }

  const template = defaultCheckInspection(level)
  if (template) return { value: template, source: 'template' }

  return { value: '', source: 'empty' }
}

/** 不可见字符：零宽空格 / 零宽连接符 / BOM。肉眼看不见，但会让"看着是空的"通过必填校验 */
const INVISIBLE_CHAR_RE = /[\u200B-\u200D\uFEFF]/g

/**
 * 填写内容归一化（格式约束的实际执行者）。
 * @param {*} value 原始值（任意类型，非字符串会被 toString）
 * @param {object} options { multiline?: boolean, max?: number }
 * @returns {string} 归一化后的文本
 */
export function sanitizePointTaskText(value, options = {}) {
  const multiline = options.multiline === true
  const max = Number(options.max) || 0

  let text = value === undefined || value === null ? '' : String(value)
  text = text.replace(INVISIBLE_CHAR_RE, '')
  text = text.replace(/\r\n?/g, '\n')
  text = text.replace(/[\u00A0\u3000]/g, ' ')

  if (multiline) {
    text = text
      .split('\n')
      .map(line => line.replace(/[ \t]{2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
  } else {
    text = text.replace(/\s+/g, ' ')
  }

  text = text.trim()
  if (max > 0 && text.length > max) text = text.slice(0, max)
  return text
}

/**
 * 表单校验。
 * @param {object} form
 * @param {object} ctx  { candidates?: Array<{userId}> } 可选；提供时校验责任人是否仍在候选集内
 * @returns {{ ok: boolean, field: string, message: string }} field 为出错字段名，供界面高亮
 */
export function validatePointTaskForm(form, ctx = {}) {
  const data = form && typeof form === 'object' ? form : {}
  const limits = POINT_TASK_LIMITS
  const fail = (field, message) => ({ ok: false, field, message })

  if (!String(data.checkpointId || '').trim()) {
    return fail('checkpoint', '请从候选列表中选择检查点')
  }

  if (!CYCLE_LEVELS.includes(Number(data.level))) {
    return fail('level', '请选择巡检周期')
  }

  const assigneeUserId = String(data.assigneeUserId || '').trim()
  if (!assigneeUserId) {
    return fail('assignee', '请选择目标责任人')
  }
  const candidates = Array.isArray(ctx.candidates) ? ctx.candidates : []
  if (candidates.length && !candidates.some(item => String(item && item.userId) === assigneeUserId)) {
    return fail('assignee', '目标责任人不在该检查点的可选范围内，请重新选择')
  }

  // ★ 上限判归一化前的原始长度：sanitize 会按 max 截断，若先截断再比较，超长永远判不出来
  const rawCheckInspection = data.checkInspection === undefined || data.checkInspection === null
    ? ''
    : String(data.checkInspection)
  if (rawCheckInspection.length > limits.checkInspection) {
    return fail('checkInspection', `巡检要点不能超过 ${limits.checkInspection} 字`)
  }

  const checkInspection = sanitizePointTaskText(rawCheckInspection, { multiline: true })
  if (!checkInspection) {
    return fail('checkInspection', '请填写巡检要点（可选择检查点自动带出）')
  }
  if (checkInspection.length < limits.checkInspectionMin) {
    return fail('checkInspection', `巡检要点至少 ${limits.checkInspectionMin} 个字，请写清要检查的内容`)
  }

  const rawRemark = data.remark === undefined || data.remark === null ? '' : String(data.remark)
  if (rawRemark.length > limits.remark) {
    return fail('remark', `备注不能超过 ${limits.remark} 字`)
  }

  // 备注留空是合法的不填；只有"确实填了内容"才判下限（否则一个空格也会被拦下）
  const remark = sanitizePointTaskText(rawRemark, { multiline: true })
  if (remark && remark.length < limits.remarkMin) {
    return fail('remark', `备注至少 ${limits.remarkMin} 个字；不需要备注可以留空`)
  }

  return { ok: true, field: '', message: '' }
}

/**
 * 构造提交体。
 * @param {object} form
 * @param {object} ctx { checkpoint, currentUser } 仅用于日志/排查，不进入提交体
 * @returns {{ checkpointId: string, level: number, assigneeUserId: string, checkInspection: string, remark: string }}
 */
export function buildPointTaskPayload(form, ctx = {}) {
  const data = form && typeof form === 'object' ? form : {}
  const level = Number(data.level)

  return {
    checkpointId: String(data.checkpointId || '').trim(),
    level,
    assigneeUserId: String(data.assigneeUserId || '').trim(),
    checkInspection: sanitizePointTaskText(data.checkInspection, {
      multiline: true,
      max: POINT_TASK_LIMITS.checkInspection
    }),
    remark: sanitizePointTaskText(data.remark, {
      multiline: true,
      max: POINT_TASK_LIMITS.remark
    })
  }
}

/**
 * 同周期同检查点的重复创建判定。
 * @param {object} pointData 周期巡检页的 pointData（{ daily: { pending, done }, ... }）
 * @param {object} target    { checkpointId, level }
 * @returns {object|null} 命中的既有待巡项，未命中返回 null
 */
export function findDuplicateTask(pointData, target = {}) {
  const cycleKey = CYCLE_KEY_BY_LEVEL[Number(target.level)]
  const checkpointId = String(target.checkpointId || '').trim()
  if (!cycleKey || !checkpointId) return null

  const bucket = pointData && typeof pointData === 'object' ? pointData[cycleKey] : null
  const pending = bucket && Array.isArray(bucket.pending) ? bucket.pending : []

  return pending.find(item => {
    if (!item) return false
    const itemId = item.checkpointId || item.id
    return String(itemId === undefined || itemId === null ? '' : itemId).trim() === checkpointId
  }) || null
}
