/** 安全检查管理处 —— 把填好的表格导出成 Excel（.xlsx） */

import {
  buildXlsx,
  bytesToBase64,
  STYLE,
  columnWidthToPx,
  rowHeightToPx,
  parseImageDataUrl,
  pngSize
} from '@/utils/xlsx-lite'
import {
  getSafetyForm,
  computeCompleteRate,
  isRecordBlock,
  isTableRowEmpty,
  isUnscannedPendingRow,
  isUnscannedZeroRow,
  hazardLevelCell,
  hazardLevelLabel,
  selectOptionLabel,
  signatureImageOf,
  signatureTextOf,
  sortDailyCheckRows,
  COMPLETE_RATE_KEYS,
  SAFETY_EXPORT_COLUMNS,
  HAZARD_LEVELS,
  PENDING_SCOPE_TEXT,
  ZERO_REPORT_SCOPE_TEXT,
  visibleTableColumns
} from '@/utils/safety-forms'

/** 导出目录（App 端 _doc 下），与草稿分开，便于用户在文件管理器里找到 */
const EXPORT_DIR = 'safety-export'

/** 兜底列宽（schema 没给 exportColumns 时用）—— 与 SAFETY_EXPORT_COLUMNS 同一套，别写第二份 */
const DEFAULT_COLUMNS = SAFETY_EXPORT_COLUMNS

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** 版面尺寸（磅），逐项取自《校园安全巡查表_日检_周检_月检.xlsx》。 */
const LAYOUT = {
  subtitle: 20,
  title: 32,
  roleBar: 20,
  field: 24,
  tableHead: 30,
  tableRow: 28,
  section: 22,
  subSection: 26,
  /** 指标块的表头行（「统计指标 ｜ 数值」）：参照表里比普通指标行高一点 */
  metricHead: 26,
  metricRow: 22,
  check: 24,
  signInline: 32,
  signLabel: 30,
  signValue: 26,
  noteRow: 18,
  sampleRow: 42
}

/** 手写签名在签字格里的尺寸策略（磅）。 */
const SIGN_MIN_HEIGHT_PT = 34
const SIGN_MAX_HEIGHT_PT = 56

/**
 * 导出件不印的签字段。
 * <p>
 * 目前为空：日检表的「安全总监审阅」签字位已于 2026-10-26 从 schema 里删除
 * （日检表提交即确认，安全总监不再签字）。保留这个开关是为了将来出现
 * 「只存在于纸面模板、App 内无对应环节」的签字格时，仍有一处集中的排除口。
 */
const EXPORT_HIDDEN_SIGN_KEYS = []

/* =====================================================================
 * 文本工具
 * ===================================================================== */

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}

function pad(value) {
  return String(value).padStart(2, '0')
}

/** 视觉宽度：中文/全角按 2 个字符宽算（估行高、估换行都要用它） */
function visualWidth(value) {
  const str = text(value)
  let width = 0
  for (let i = 0; i < str.length; i += 1) {
    width += str.charCodeAt(i) > 0x2e80 ? 2 : 1
  }
  return width
}

/** 一段文字在给定列宽（字符数）下大致占几行 */
function wrappedLines(value, columnsWidth) {
  const width = Math.max(8, Number(columnsWidth) || 0)
  const lines = text(value).split('\n')
  return Math.max(1, lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(visualWidth(line) / width)), 0))
}

/** 文件名安全化：去掉文件系统不认的字符，并限长 */
export function sanitizeFileName(name) {
  return text(name).replace(/[\\/:*?"<>|\r\n\t]/g, '').replace(/\s+/g, ' ').slice(0, 80)
}

let exportSequence = 0

/** 每次导出使用独立文件，避免同一分钟覆盖。 */
export function buildExportFileName(formKey, date = new Date()) {
  const form = getSafetyForm(formKey)
  const label = form ? form.name : '安全检查表'
  const d = date instanceof Date ? date : new Date(date)
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  return sanitizeFileName(`安全检查_${label}_${stamp}_${Date.now().toString(36)}-${String(++exportSequence).padStart(8, '0')}`) + '.xlsx'
}

/* =====================================================================
 * 字段 → 行
 * ===================================================================== */

/**
 * 整组都没填时，这一格上印的占位文字。
 * 下面几句是附件 1-1~1-3 上**原样印着的**空格样式（含空格个数），按模板抄，别"美化"——
 * 它决定了打印出来的表格和纸质模板长得是否一样。
 */
function groupBlankHint(group) {
  const types = group.map(field => field.inputType).join('+')
  const table = {
    date: '        年        月        日',
    time: '        时        分',
    'date+date': '        年        月        日  至        年        月        日',
    'time+time': '        时        分 至        时        分',
    'date+time': '        年        月        日        时        分'
  }
  if (table[types]) return table[types]
  // exportBlank 是模板上的字样（前导空格也是字样的一部分），这里不做 trim
  return group.length === 1 ? String(group[0].exportBlank || '') : ''
}

/** 日期 / 时间类字段能两两并排一行（附件 1-1 的"检查日期 ｜ 检查时间"就是这么排的） */
function isCompactGroup(group) {
  return group.every(field => field.inputType === 'date' || field.inputType === 'time')
}

/** 把 labelHidden 的字段并进前一个字段所在的行（"检查时间 09:00 至 10:30"） */
function groupFields(fields) {
  const groups = []
  ;(fields || []).forEach(field => {
    if (field.labelHidden && groups.length) {
      groups[groups.length - 1].push(field)
    } else {
      groups.push([field])
    }
  })
  return groups
}

/** 组内有值时的连接符：同类型（日期+日期 / 时间+时间）用"至"，日期+时间直接连写 */
function groupJoiner(group) {
  if (group.length < 2) return ''
  const first = group[0].inputType
  return group.every(field => field.inputType === first) ? ' 至 ' : ' '
}

/** 一组的单元格文字：整组空 → 模板占位文字；有值 → 把非空的部分接起来 */
function groupValue(group, model) {
  const values = group.map(field => text(model[field.key]))
  if (values.every(value => value === '')) return groupBlankHint(group)
  return values.filter(value => value !== '').join(groupJoiner(group))
}

/** 表头字段 / 表内字段块 → 行；宽度 7 时"检查日期 + 检查时间"会并成一行 */
function buildFieldRows(fields, model, columnCount, valueStyle, labelStyle) {
  const groups = groupFields(fields)
  const rows = []
  let index = 0
  while (index < groups.length) {
    const current = groups[index]
    const next = groups[index + 1]
    if (isCompactGroup(current) && next && isCompactGroup(next)) {
      rows.push({
        height: LAYOUT.field,
        cells: [
          { v: current[0].label, s: labelStyle, colspan: 2 },
          { v: groupValue(current, model), s: valueStyle, colspan: 2 },
          { v: next[0].label, s: labelStyle, colspan: 1 },
          { v: groupValue(next, model), s: valueStyle, colspan: 2 }
        ]
      })
      index += 2
    } else {
      rows.push({
        height: LAYOUT.field,
        cells: [
          { v: current[0].label, s: labelStyle, colspan: 2 },
          { v: groupValue(current, model), s: valueStyle, colspan: columnCount - 2 }
        ]
      })
      index += 1
    }
  }
  return rows
}

/* =====================================================================
 * 表格 / 指标 / 文本块
 * ===================================================================== */

/**
 * 数据行输出多少行：模板行数与实际内容的较大者。
 *   · 模板 5 行、屏幕只填了 1 行 → 印 5 行（纸表上剩下的空行本来就该留着）
 *   · 又加了 3 行、填到第 7 行 → 印 7 行
 *   · 全部为空                  → 仍印模板行数（附件 1-1 的空白行是纸面版式的一部分）
 * ★ 2026-10-15：模型默认行数从 rowCount 改为 1（屏幕求简洁，见 safety-forms.js#DEFAULT_TABLE_ROWS），
 *   故本函数不再以 list.length 封顶 —— 否则新建表单导出来只剩 1 行，纸表版式就变了。
 *   屏幕行数与纸面行数自此分成两件事：屏幕按需添加，纸表按模板补齐。
 */
function emitRowCount(block, model) {
  const list = model[block.key]
  if (!Array.isArray(list)) return 0
  const template = Math.max(0, Number(block.rowCount) || 0)
  let lastFilled = -1
  list.forEach((row, index) => {
    if (!isTableRowEmpty(row)) lastFilled = index
  })
  return Math.max(template, lastFilled + 1)
}

function tableHeaderCells(block) {
  return [{ v: '序号', s: STYLE.HEAD }].concat(
    (block.columns || []).map(col => ({ v: col.label, s: STYLE.HEAD }))
  )
}

function tableRowCells(block, row, index, columnsWidth) {
  const cells = [{ v: index + 1, s: STYLE.CENTER, t: 'n' }]
  // 「隐患等级」列在附件 1-1 主表 / 1-2 问题清单里印两行勾选框并居中；
  // 附件 1-1 的「隐患登记表」那张表没印勾选框、也是左对齐 —— 由 block.levelHint 区分。
  const levelHint = block.levelHint !== false
  let lines = 1
  ;(block.columns || []).forEach((col, columnIndex) => {
    // ★ 判据是**列 key**，不是 inputType。
    //   M7-a 之后 hazards.recheck / issues.closed 也是 select，若按 inputType 判，
    //   这两列会被当成隐患等级渲染：走 hazardLevelLabel() 查不到 '0'/'1'/'2' →
    //   hazardLevelLabel 原样透出码值，而 hazardLevelCell 会给出一张错的勾选框。
    if (col.key === 'level') {
      if (isUnscannedZeroRow(row) && !text(row && row[col.key])) {
        cells.push({
          v: ZERO_REPORT_SCOPE_TEXT,
          s: levelHint ? STYLE.EDIT_CENTER : STYLE.EDIT
        })
        return
      }
      if (isUnscannedPendingRow(row) && !text(row && row[col.key])) {
        cells.push({
          v: PENDING_SCOPE_TEXT,
          s: levelHint ? STYLE.EDIT_CENTER : STYLE.EDIT
        })
        return
      }
      const raw = row && row[col.key]
      // 勾选框文字是竖排的、宽度固定，因此**不参与横向换行的行数估算**
      //（若按 visualWidth 算，一列 `□ 一般\n□ 较大…` 会被当成超长单行，把行高算爆）。
      cells.push({
        v: levelHint ? hazardLevelCell(raw) : (raw ? hazardLevelLabel(raw) : ''),
        s: levelHint ? STYLE.EDIT_CENTER : STYLE.EDIT
      })
      // ★ 2026-10-15：隐患等级由 2 级扩为 4 级后，勾选框的**行数不再固定为 2**，
      //   必须按等级数参与行高估算 —— 否则第 3 / 第 4 个勾选框会被单元格裁掉
      //   （屏幕上看得见、打印出来少两个，是最难被发现的一类缺陷）。
      //   只对 levelHint 为真的列生效：附件 1-1 的「需上报及待办隐患登记表」不印勾选框
      //   （levelHint: false，它在模板里是单行文字），不该被撑到 4 行高。
      if (levelHint) lines = Math.max(lines, HAZARD_LEVELS.length)
      return
    }
    // 其余下拉列（处置状态）存的是码值，必须翻成 label 再输出，否则表里会出现 '0'/'1'/'2'。
    // 走下面与文本列**完全相同**的路径：M7-a 之前这两列本来就是文本列，排版结果不变。
    const value = (col.key === 'status' && isUnscannedZeroRow(row) && !text(row && row[col.key]))
      ? ZERO_REPORT_SCOPE_TEXT
      : ((col.key === 'status' && isUnscannedPendingRow(row) && !text(row && row[col.key]))
        ? PENDING_SCOPE_TEXT
        : (col.inputType === 'select'
          ? selectOptionLabel(col, row && row[col.key])
          : text(row && row[col.key])))
    cells.push({ v: value, s: STYLE.EDIT })
    // 估行数要按"可用宽度"算：列宽再减 2（单元格左右各留一点内边距）。
    // 与上面 textarea / note 的 `totalWidth - 2` 是同一套口径 —— 用整列宽去套会少算一行，
    // 参照表里日检第 8 行（B 列 20 个视觉宽度塞进 20 字符列）与第 14 行就是靠这个差出来的。
    const usableWidth = Math.max(8, (columnsWidth[columnIndex + 1] || 20) - 2)
    lines = Math.max(lines, Math.ceil(visualWidth(value) / usableWidth))
  })
  return { cells, height: Math.max(LAYOUT.tableRow, Math.min(160, lines * 15 + 10)) }
}

/** 指标块 → 表头行 + 9 行数值；「整改完成率」写成公式（与模板一致） */
function buildMetricRows(block, model, rows) {
  const list = block.items || []
  const headers = block.headers || {}
  rows.push({
    // 行高必须显式给：不给就落回工作簿默认行高，指标表头会比参照表矮一截
    height: LAYOUT.metricHead,
    cells: [
      { v: headers.label || '统计指标', s: STYLE.HEAD, colspan: 2 },
      { v: headers.value || '数值', s: STYLE.HEAD, colspan: 5 }
    ]
  })

  const rowOf = {}
  list.forEach(item => {
    // 指标名带上单位（模板把"（项）""（%）"印在名字里），值只写数字，公式才能参与计算
    const label = item.unit ? `${item.label}（${item.unit}）` : item.label
    const raw = text(model[item.key])
    const numeric = Number(raw)
    const isNumber = raw !== '' && Number.isFinite(numeric)
    rowOf[item.key] = rows.length + 1
    rows.push({
      height: LAYOUT.metricRow,
      cells: [
        { v: label, s: STYLE.LABEL_PLAIN, colspan: 2 },
        item.inputType === 'computed'
          ? { v: '', s: STYLE.PERCENT, colspan: 5 }
          : {
              v: isNumber ? numeric : raw,
              s: STYLE.EDIT_CENTER,
              colspan: 5,
              t: isNumber ? 'n' : undefined
            }
      ]
    })
  })

  const rateItem = list.find(item => item.inputType === 'computed')
  const denominatorRow = rowOf[COMPLETE_RATE_KEYS.denominator]
  const numeratorRow = rowOf[COMPLETE_RATE_KEYS.numerator]
  if (rateItem && denominatorRow && numeratorRow) {
    const rate = computeCompleteRate(model)
    const cell = rows[rowOf[rateItem.key] - 1].cells[1]
    cell.f = `IFERROR(C${numeratorRow}/C${denominatorRow},"")`
    // 缓存值：打开就能看到数；用户改数值后 Excel 会自己重算
    cell.v = rate === '' ? '' : Number(rate) / 100
  }
}

/** 文本块：按 schema 的 rows 拉成合并单元格（跨行合并，Excel 不会自动撑开），行高按内容抬一次 */
function buildTextareaRows(block, model, columnCount, columnsWidth) {
  const totalWidth = columnsWidth.reduce((sum, width) => sum + width, 0)
  const span = Math.max(1, Number(block.rows) || 1)
  const base = Math.max(16, Number(block.rowHeight) || LAYOUT.field)
  const lines = wrappedLines(model[block.key], totalWidth - 2)
  const height = Math.max(base, Math.ceil((lines * 15 + 10) / span))
  const rows = [{
    height,
    cells: [{ v: text(model[block.key]), s: STYLE.EDIT_TOP, colspan: columnCount, rowspan: span }]
  }]
  for (let i = 1; i < span; i += 1) rows.push({ height, cells: [] })
  return rows
}

/**
 * 说明文字：按列宽估行数，够长就撑成两行（日检表的说明正是占两行）；
 * 单行时垂直居中、多行时顶部对齐。
 * 行高**恒定**给 noteRow —— 参照表里说明行（不论几行）都是 18 磅；
 * 只在换行时才设的话，单行说明会落回工作簿默认行高，比参照表矮。
 */
function buildNoteRows(block, columnCount, columnsWidth) {
  const totalWidth = columnsWidth.reduce((sum, width) => sum + width, 0)
  const lines = wrappedLines(block.text, totalWidth - 2)
  const rows = [{
    height: LAYOUT.noteRow,
    cells: [{
      v: block.text,
      s: lines > 1 ? STYLE.NOTE_TOP : STYLE.NOTE,
      colspan: columnCount,
      rowspan: lines
    }]
  }]
  for (let i = 1; i < lines; i += 1) rows.push({ height: LAYOUT.noteRow, cells: [] })
  return rows
}

/**
 * 算出一张手写签名在签字格里的落位与"这一行要多高"。
 * 步骤：解 data URL → 读 PNG 宽高 → 按目标格的宽度等比推高度 → 夹在上下限之间。
 * @returns {{dataUrl: string, heightPt: number, colSpan: number}|null} null = 这个格子没签名
 * @throws 值是签名图却解不出来时抛错。签名是归档凭证，宁可导出失败并说清楚，
 *         也不能悄悄少一张签名 —— 那等于交出一份"看起来没签"的表。
 */
function planSignature(value, columns, colIndex, colSpan) {
  const dataUrl = signatureImageOf(value)
  if (!dataUrl) return null

  const decoded = parseImageDataUrl(dataUrl)
  const natural = decoded ? pngSize(decoded.bytes) : null
  if (!natural) {
    throw new Error('签字格里有一张读不出来的签名图（需为 PNG），请重新签名后再导出')
  }

  let boxWidth = 0
  for (let i = colIndex; i < colIndex + colSpan; i += 1) boxWidth += columnWidthToPx(columns[i])

  // 按格宽等比推高度；再夹在 [SIGN_MIN_HEIGHT_PT, SIGN_MAX_HEIGHT_PT] 之间，避免签名糊成一团或撑破版面
  const byWidthPx = (natural.height * Math.max(1, boxWidth - 4)) / natural.width
  const heightPx = Math.min(
    rowHeightToPx(SIGN_MAX_HEIGHT_PT),
    Math.max(rowHeightToPx(SIGN_MIN_HEIGHT_PT), byWidthPx)
  )
  return { dataUrl, heightPt: Math.round((heightPx * 3) / 4), colSpan }
}

/**
 * 签字块 → 行 + 签名图锚点。
 *   layout 'inline'（日检表）：一行里并排两组「标签 + 值」，签名居中贴在自己的值格上
 *   layout 'right' （周巡表）：标签在右半边并成一行，签名左对齐贴在合并区左侧（模板的标签是右对齐的，左边正好空着）
 * @param {number} rowBase 本块第一行在整张表里的 0 基行号（锚点要用绝对行号）
 * @returns {{rows: Array, images: Array}}
 */
function buildSignRows(block, model, columnCount, columns, rowBase) {
  const fields = (block.fields || []).filter(field => EXPORT_HIDDEN_SIGN_KEYS.indexOf(field.key) === -1)
  const images = []
  if (!fields.length) return { rows: [], images }

  if (block.layout === 'right') {
    // 左半边（A~C）在模板里是三格带框空单元格 —— 用"只有边框"的空样式复刻那圈框
    const blank = () => Array.from({ length: 3 }, () => ({ v: '', s: STYLE.EMPTY_BORDER }))
    const main = fields[0] || {}
    const second = fields[1] || {}
    const valueCols = columnCount - 3
    const plan = planSignature(model[main.key], columns, 3, valueCols)
    // 老草稿里可能存的是姓名文本，照旧印在标签后面；手写签名不占文字位置
    const name = signatureTextOf(model[main.key])

    if (plan) {
      images.push({
        dataUrl: plan.dataUrl,
        col: 3,
        row: rowBase,
        colSpan: valueCols,
        rowSpan: 1,
        align: 'left',
        valign: 'center'
      })
    }

    return {
      rows: [
        {
          height: plan ? Math.max(LAYOUT.signLabel, plan.heightPt) : LAYOUT.signLabel,
          cells: blank().concat({
            v: `${main.label || ''}：${name}`,
            s: STYLE.SIGN_RIGHT,
            colspan: valueCols
          })
        },
        {
          height: LAYOUT.signValue,
          cells: blank().concat({
            // 占位文字是模板上的字样，原样输出（不 trim）
            v: text(model[second.key]) || String(second.placeholder || ''),
            s: STYLE.SIGN_RIGHT_PLAIN,
            colspan: valueCols
          })
        }
      ],
      images
    }
  }

  const cells = []
  let used = 0
  let rowHeight = LAYOUT.signInline

  fields.forEach((field, index) => {
    const labelCols = index === 0 ? 2 : 1
    const isLast = index === fields.length - 1
    const remains = columnCount - used - labelCols
    const valueCols = isLast ? remains : Math.min(2, remains)
    const hint = text(field.hint)
    const isSign = field.inputType === 'sign'
    const plan = isSign ? planSignature(model[field.key], columns, used + labelCols, valueCols) : null
    // 签字格里的文字：手写签名不占文字位；老草稿里的姓名文本照旧印出来
    const entered = isSign ? signatureTextOf(model[field.key]) : text(model[field.key])
    // 已经签了就不再印灰字提示语 —— 否则提示语会被压在签名图底下
    const value = entered || (plan ? '' : hint)

    cells.push({ v: field.label, s: STYLE.LABEL, colspan: labelCols })
    cells.push({
      // 没填时把模板印的提示语放进去（灰字 9 号，与模板一致）
      v: value,
      s: !entered && hint ? STYLE.EDIT_NOTE : STYLE.EDIT,
      colspan: valueCols
    })

    if (plan) {
      rowHeight = Math.max(rowHeight, plan.heightPt)
      images.push({
        dataUrl: plan.dataUrl,
        col: used + labelCols,
        row: rowBase,
        colSpan: valueCols,
        rowSpan: 1,
        align: 'center',
        valign: 'center'
      })
    }
    used += labelCols + valueCols
  })

  return { rows: [{ height: rowHeight, cells }], images }
}

/* =====================================================================
 * 排版：模型 → 工作表
 * ===================================================================== */

/**
 * 铺出一张完整的工作表定义（列宽 + 行 + 图片锚点）。
 * 不返回 freeze —— 导出件不冻结窗格。
 * @param {string} formKey daily | weekly | monthly
 * @param {Object} model   createSafetyFormModel() 的结果
 * @param {{ includeSample?: boolean }} [options]
 * @returns {{ name: string, columns: number[], rows: Array, images: Array }|null}
 */
export function buildSafetySheet(formKey, model, options = {}) {
  const form = getSafetyForm(formKey)
  if (!form || !model) return null

  let columns = Array.isArray(form.exportColumns) && form.exportColumns.length
    ? form.exportColumns.slice()
    : DEFAULT_COLUMNS.slice()

  // ★ 2026-11-17：日检表多了一个「来源网格员」条件列（只有汇总出数据时才出现）。
  //   列宽表按**实际要印的列数**裁剪/补齐，否则未汇总的日检表会平白多出一条空列，
  //   版式与附件 1-1 对不上。needed = 最宽表格块的可见列数 + 序号列。
  const needed = (form.blocks || []).reduce((max, block) => {
    if (!block || block.type !== 'table') return max
    return Math.max(max, visibleTableColumns(block, model[block.key]).length + 1)
  }, 0)
  if (needed > 0) {
    if (columns.length < needed) {
      while (columns.length < needed) columns.push(20)
    } else if (columns.length > needed) {
      columns = columns.slice(0, needed)
    }
  }
  const NC = columns.length
  const rows = []
  /** 手写签名作为浮动图片贴在签字格上（单元格里放不下 base64，也不该放） */
  const images = []

  // ① 附件号 → ② 表名 → ③ 功能模块 / 身份角色条（模板最上面三行）
  rows.push({ height: LAYOUT.subtitle, cells: [{ v: form.attachment, s: STYLE.SUBTITLE, colspan: NC }] })
  rows.push({ height: LAYOUT.title, cells: [{ v: `${form.title}（${form.name}）`, s: STYLE.TITLE, colspan: NC }] })
  rows.push({
    height: LAYOUT.roleBar,
    cells: [{
      v: `功能模块：${form.moduleName || form.desc}  ｜  身份角色：${form.roleBar || ''}  ｜  浅黄底单元格为需填写项`,
      s: STYLE.ROLE,
      colspan: NC
    }]
  })

  // ④ 表头字段（日检的检查日期/时间、月检的会议要素）
  if (form.headerFields && form.headerFields.length) {
    buildFieldRows(form.headerFields, model, NC, STYLE.EDIT, STYLE.LABEL)
      .forEach(row => rows.push(row))
  }

  // ⑤ 主体块（顺序即 schema 顺序）
  ;(form.blocks || []).forEach(block => {
    switch (block.type) {
      case 'section':
      case 'caption': {
        const muted = block.tone === 'muted'
        rows.push({
          height: muted ? LAYOUT.subSection : LAYOUT.section,
          cells: [{ v: block.text, s: muted ? STYLE.SUB_HEAD : STYLE.SECTION, colspan: NC }]
        })
        break
      }

      case 'fields':
        buildFieldRows(block.fields, model, NC, STYLE.EDIT, STYLE.LABEL)
          .forEach(row => rows.push(row))
        break

      case 'table': {
        const rawList = model[block.key] || []
        const list = isRecordBlock(block) ? sortDailyCheckRows(rawList) : rawList
        // 条件列（来源网格员）按当前数据决定是否印出来 —— 与屏幕同一判据
        const printed = { ...block, columns: visibleTableColumns(block, list) }
        rows.push({ height: LAYOUT.tableHead, cells: tableHeaderCells(printed) })
        const count = emitRowCount(block, { [block.key]: list })
        for (let i = 0; i < count; i += 1) {
          const built = tableRowCells(printed, list[i], i, columns)
          rows.push({ height: built.height, cells: built.cells })
        }
        break
      }

      case 'metrics':
        buildMetricRows(block, model, rows)
        break

      case 'textarea':
        buildTextareaRows(block, model, NC, columns).forEach(row => rows.push(row))
        break

      case 'check': {
        const box = model[block.key] ? '☑' : '☐'
        const template = block.exportText || `{box} ${block.label}`
        rows.push({
          height: LAYOUT.check,
          cells: [{ v: template.replace('{box}', box), s: STYLE.EDIT_BOLD, colspan: NC }]
        })
        break
      }

      case 'sign': {
        // 锚点要用绝对行号，所以把"本块第一行落在第几行"一并传进去
        const built = buildSignRows(block, model, NC, columns, rows.length)
        built.rows.forEach(row => rows.push(row))
        built.images.forEach(image => images.push(image))
        break
      }

      case 'note':
        buildNoteRows(block, NC, columns).forEach(row => rows.push(row))
        break

      case 'spacer': {
        const count = Math.max(1, Number(block.count) || 1)
        for (let i = 0; i < count; i += 1) rows.push({ cells: [] })
        break
      }

      default:
        break
    }
  })

  // ⑥ 填写示例（附件 1-1 印在表末的那一行样例）
  const sample = form.sample
  if (sample && options.includeSample !== false) {
    const source = (form.blocks || []).find(block => block.key === sample.blockKey)
    if (source) {
      const built = tableRowCells(source, sample.row, 0, columns)
      const centered = sample.centerColumns || []
      rows.push({ cells: [] })
      rows.push({
        height: LAYOUT.section,
        cells: [{ v: sample.title || '填写示例', s: STYLE.SECTION, colspan: NC }]
      })
      rows.push({ height: LAYOUT.tableHead, cells: tableHeaderCells(source) })
      rows.push({
        height: Math.max(LAYOUT.sampleRow, built.height),
        cells: built.cells.map((cell, cellIndex) => {
          if (cellIndex === 0) return cell
          const column = (source.columns || [])[cellIndex - 1]
          // 示例行是"印刷说明"，不着浅黄底 —— 浅黄底的含义是"待填写"
          const style = column && centered.includes(column.key)
            ? STYLE.CENTER
            : cell.s === STYLE.EDIT_CENTER ? STYLE.CENTER
              : cell.s === STYLE.EDIT ? STYLE.PLAIN
                : cell.s
          return { ...cell, s: style }
        })
      })
    }
  }

  return { name: form.name, columns, rows, images }
}
/* =====================================================================
 * 落盘（uni-app x 版）
 *
 * 相对老工程，只替换了这一段，上方约 630 行排版逻辑一行未改：
 *   老工程：plus.io.resolveLocalFileSystemURL('_doc/') + FileWriter.writeAsBinary
 *   新工程：uni.getFileSystemManager().writeFile({ encoding: 'base64' })
 *           写入 uni.env.USER_DATA_PATH/safety-export/
 * bytesToBase64 仍复用 xlsx-lite 的实现，没有另写一份。
 *
 * 三条设计约束：
 *   1. saveExcelFile 永不 reject —— 调用方（页面）按 ok 分支提示，不需要 try/catch
 *   2. 清理旧文件是副作用，任何一步失败都静默，不影响「导出成功」
 *   3. openDocument 做特性探测 —— 官方文件系统文档未列该 API，不能假设它一定存在
 * ===================================================================== */

/** 最多保留的导出文件数量：够用户回溯最近几次，又不让导出目录无限膨胀 */
const EXPORT_KEEP_LIMIT = 5

/** 从文件名尾部提取时间戳（YYYYMMDD-HHmm），用于判断新旧 */
function extractExportStamp(name) {
  const matched = /_(\d{8}-\d{4})(?:_([a-z0-9]+-\d+))?\.xlsx$/i.exec(String(name || ''))
  return matched ? matched[1] + (matched[2] || '') : ''
}

/**
 * 只认本模块产出的文件，避免误删用户通过其它途径放进目录的文件。
 * 命名规则见 buildExportFileName：`安全检查_<表名>_<YYYYMMDD-HHmm>.xlsx`
 */
function isOwnExport(name) {
  return /^安全检查_.*\.xlsx$/i.test(String(name || '')) && !!extractExportStamp(name)
}

/** 时间戳倒序（新 → 旧） */
function sortByStampDesc(list) {
  return list.sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0))
}

/** 导出目录绝对路径（App 端为应用沙盒目录） */
function exportDirPath() {
  return `${uni.env.USER_DATA_PATH}/${EXPORT_DIR}`
}

/** 静默建目录：目录已存在时 mkdir 会失败，属正常情况，一律忽略 */
function ensureExportDir() {
  return new Promise(resolve => {
    try {
      uni.getFileSystemManager().mkdir({
        dirPath: exportDirPath(),
        recursive: true,
        success: () => resolve(),
        fail: () => resolve()
      })
    } catch (e) {
      resolve()
    }
  })
}

/**
 * 清理历史导出文件，只保留最近 EXPORT_KEEP_LIMIT 个。
 *
 * 背景：导出的是隐患明细，属敏感业务数据，不能在设备上长期留档。
 * 全部异步 + 静默：任何一步失败都不影响「导出成功」这个结果。
 */
function pruneOldExports() {
  try {
    const fsApi = uni.getFileSystemManager()
    fsApi.readdir({
      dirPath: exportDirPath(),
      success: res => {
        const targets = sortByStampDesc(
          (res.files || [])
            .filter(isOwnExport)
            .map(name => ({ name, stamp: extractExportStamp(name) }))
        )
        targets.slice(EXPORT_KEEP_LIMIT).forEach(item => {
          try {
            fsApi.unlink({
              filePath: `${exportDirPath()}/${item.name}`,
              fail: () => {}
            })
          } catch (e) {}
        })
      },
      fail: () => {}
    })
  } catch (e) {}
}

/** 把 base64 字节写进导出目录，返回文件绝对路径 */
function writeExportFile(fileName, base64) {
  return new Promise((resolve, reject) => {
    if (typeof uni === 'undefined' || typeof uni.getFileSystemManager !== 'function') {
      reject(new Error('当前运行环境不支持写入文件'))
      return
    }
    const filePath = `${exportDirPath()}/${fileName}`
    try {
      uni.getFileSystemManager().writeFile({
        filePath,
        data: base64,
        encoding: 'base64',
        success: () => resolve(filePath),
        fail: error => reject(new Error(`写入失败：${(error && error.errMsg) || '未知原因'}`))
      })
    } catch (e) {
      reject(new Error('写入异常：' + ((e && e.message) || '未知原因')))
    }
  })
}

/**
 * 调起系统「打开方式」。
 * 返回 boolean 而不是 reject：打不开不代表导出失败，文件已经在沙盒里。
 */
function openExportFile(filePath) {
  return new Promise(resolve => {
    if (typeof uni === 'undefined' || typeof uni.openDocument !== 'function') {
      resolve(false)
      return
    }
    try {
      uni.openDocument({
        filePath,
        fileType: 'xlsx',
        showMenu: true,
        success: () => resolve(true),
        fail: () => resolve(false)
      })
    } catch (e) {
      resolve(false)
    }
  })
}

/**
 * 按平台把字节落成 .xlsx。
 *
 * 交付端只有 App（Android / iOS / 鸿蒙），Web 分支仅为本地调试方便而保留，
 * 用特性探测判断而不是条件编译，避免 H5 宏在 js 文件里的写法差异。
 *
 * @returns {Promise<{ok: boolean, message: string, filePath?: string}>} 永不 reject
 */
export function saveExcelFile(fileName, bytes) {
  return new Promise(resolve => {
    if (typeof uni === 'undefined') {
      resolve({ ok: false, message: '导出失败：当前环境不支持文件导出' })
      return
    }

    // Web 兜底：没有文件系统管理器的环境（H5 调试端）走浏览器下载
    if (typeof uni.getFileSystemManager !== 'function') {
      resolve(saveViaBrowserDownload(fileName, bytes))
      return
    }

    const base64 = bytesToBase64(bytes)
    ensureExportDir()
      .then(() => writeExportFile(fileName, base64))
      .then(filePath => openExportFile(filePath).then(opened => ({ filePath, opened })))
      .then(result => {
        // 导出成功后再清理历史文件，避免敏感明细在设备上长期留档
        pruneOldExports()
        resolve({
          ok: true,
          filePath: result.filePath,
          message: result.opened
            ? `已导出：${fileName}`
            : `已导出到 ${EXPORT_DIR}/：${fileName}（未找到可打开的应用，可用文件管理器查看）`
        })
      })
      .catch(error => {
        resolve({ ok: false, message: `导出失败：${(error && error.message) || '未知原因'}` })
      })
  })
}

/** 浏览器下载兜底（仅 H5 调试端可用） */
function saveViaBrowserDownload(fileName, bytes) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return { ok: false, message: '导出失败：当前环境既不支持文件系统，也不支持浏览器下载' }
  }
  try {
    const blob = new Blob([bytes], { type: MIME })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    setTimeout(() => URL.revokeObjectURL(url), 5000)
    return { ok: true, message: `已开始下载：${fileName}` }
  } catch (error) {
    return { ok: false, message: `导出失败：${(error && error.message) || '浏览器不支持文件下载'}` }
  }
}

/* =====================================================================
 * 主入口
 * ===================================================================== */

/**
 * 生成 .xlsx 字节（不落盘）—— 与"落盘"分开，便于自检脚手架直接拿字节做断言。
 * @returns {{ ok: boolean, fileName: string, bytes?: Uint8Array, message?: string }}
 */
export function buildSafetyWorkbook(formKey, model, options = {}) {
  const form = getSafetyForm(formKey)
  const now = options.exportedAt instanceof Date ? options.exportedAt : new Date()
  const fileName = options.fileName || buildExportFileName(formKey, now)
  if (!form || !model) {
    return { ok: false, fileName, message: '表单不存在，无法导出' }
  }

  try {
    const sheet = buildSafetySheet(formKey, model, options)
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
      `${pad(now.getHours())}:${pad(now.getMinutes())}`
    const bytes = buildXlsx([{
      name: sheet.name,
      columns: sheet.columns,
      rows: sheet.rows,
      // 手写签名：以浮动图片贴进签字格，随文件一起走
      images: sheet.images,
      // 导出人 / 导出时间写进文件属性，不占表格版面（正式模板上本来就没有这两行）
      props: {
        title: `${form.title}（${form.name}）`,
        subject: form.attachment,
        creator: options.roleName || form.moduleName || form.name,
        lastModifiedBy: options.roleName || '',
        description: `导出时间：${stamp}　填写角色：${options.roleName || '未填写'}　表格：${form.name}（${form.attachment}）`,
        created: now
      }
    }])
    return { ok: true, fileName, bytes }
  } catch (error) {
    console.error('[safety-excel-export] 生成 Excel 失败:', error)
    return { ok: false, fileName, message: `生成 Excel 失败：${(error && error.message) || '未知原因'}` }
  }
}

/**
 * 导出当前填写内容为 Excel。
 * @param {string} formKey daily | weekly | monthly
 * @param {Object} model   createSafetyFormModel() 的结果
 * @param {{ roleName?: string, fileName?: string, includeSample?: boolean, exportedAt?: Date }} [options]
 * @returns {Promise<{ok: boolean, message: string, fileName: string, filePath?: string}>}
 */
export async function exportSafetyFormExcel(formKey, model, options = {}) {
  const built = buildSafetyWorkbook(formKey, model, options)
  if (!built.ok) return built
  const result = await saveExcelFile(built.fileName, built.bytes)
  return { ...result, fileName: built.fileName }
}
