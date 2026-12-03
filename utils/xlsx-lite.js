
/** 预置样式索引（与 styles.xml 的 cellXfs 顺序一一对应，改这里必须同步改 styles.xml） */
export const STYLE = {
  DEFAULT: 0,       // 无边框、无对齐（兜底）
  TITLE: 1,         // 15 号加粗深蓝居中（表名）
  HEAD: 2,          // 深蓝底(2E5D9F)白字加粗居中（表头行）
  SECTION: 3,       // 蓝底(4472C4)白字 10.5 加粗左对齐（一、二、三分节）
  BODY: 4,          // 细边框、左上对齐、自动换行（正文）
  CENTER: 5,        // 细边框、居中（序号 / 短字段）
  LABEL: 6,         // 浅蓝底(EAF0F8)深蓝加粗居中（字段名格）
  NOTE: 7,          // 灰字 9 号、无边框（说明）
  SUBTITLE: 8,      // 红字加粗（附件号）
  ROLE: 9,          // 橙底(FBE4D5)深蓝加粗 9 号（功能模块 / 身份角色条）
  EDIT: 10,         // 浅黄底(FFF6DC)细边框左对齐居中（**需填写**项：表头字段值 / 表格单元格）
  EDIT_CENTER: 11,  // 浅黄底 + 居中（需填写的短字段 / 隐患等级）
  LABEL_PLAIN: 12,  // 浅蓝底 + 普通黑字左对齐（指标名）
  SUB_HEAD: 13,     // 浅蓝底 + 黑字加粗（表内小标题"一、二、三、四"）
  PERCENT: 14,      // 浅黄底 + 居中 + 百分比格式 0.0%（公式格）
  EDIT_BOLD: 15,    // 浅黄底 + 黑字加粗（零报告行）
  NOTE_TOP: 16,     // 灰字 9 号、无边框、左上对齐（长说明）
  PLAIN: 17,        // 细边框 + 普通黑字左对齐、无底色（填写示例行）
  SIGN_RIGHT: 18,   // 细边框、右对齐、黑字加粗（周巡表"安全总监（签字）："）
  SIGN_RIGHT_PLAIN: 19, // 细边框、右对齐、普通黑字（签字日期行）
  EDIT_TOP: 20,     // 浅黄底 + 左上对齐（多行文本块：会议纪要各议题）
  EDIT_NOTE: 21,    // 浅黄底 + 灰字 9 号（格内提示语，如"（有上报隐患时应当及时审阅签字）"）
  EMPTY_BORDER: 22  // 细边框 + 垂直居中 + 宋体 11 号（签字区左半边那几个空格子）
                    // 参照表里它们就是"居中 + 自动换行"，字体是中文 Excel 的默认宋体，
                    // 故单独用 fontId=10 复刻（该样式只被周巡表 layout:'right' 签字区使用）
}

/* =====================================================================
 * 字节工具
 * ===================================================================== */

/** 字符串 → UTF-8 字节（不用 TextEncoder，App 端不一定有） */
function utf8Bytes(text) {
  const str = String(text === undefined || text === null ? '' : text)
  const bytes = []
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      // 代理对 → 4 字节
      const next = str.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        const point = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
        bytes.push(
          0xf0 | (point >> 18),
          0x80 | ((point >> 12) & 0x3f),
          0x80 | ((point >> 6) & 0x3f),
          0x80 | (point & 0x3f)
        )
        i += 1
        continue
      }
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return bytes
}

let CRC_TABLE = null

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE
  const table = new Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  CRC_TABLE = table
  return table
}

/** CRC32（ZIP 每个条目都要写，校验错了 Excel 会直接报"文件已损坏"） */
export function crc32(bytes) {
  const table = crcTable()
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function u16(value) {
  return [value & 0xff, (value >> 8) & 0xff]
}

function u32(value) {
  const v = value >>> 0
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]
}

const DOS_TIME = 0
const DOS_DATE = ((2026 - 1980) << 9) | (10 << 5) | 10

/* =====================================================================
 * ZIP（store 方式，不压缩）
 * ===================================================================== */

/** 条目内容 → 字节数组。字符串按 UTF-8；Uint8Array / 普通数组（图片）原样使用 */
function toDataBytes(data) {
  if (typeof data === 'string') return utf8Bytes(data)
  if (data instanceof Uint8Array) return Array.from(data)
  if (Array.isArray(data)) return data
  return []
}

/**
 * @returns {Uint8Array}
 * @param {Array<{name: string, data: string|Uint8Array|number[]}>} files name 必须是 ASCII 路径
 * @returns {Uint8Array}
 */
function zipStore(files) {
  const chunks = []
  const central = []
  let offset = 0

  files.forEach(file => {
    const nameBytes = utf8Bytes(file.name)
    const dataBytes = toDataBytes(file.data)
    const crc = crc32(dataBytes)

    const local = [].concat(
      u32(0x04034b50),        // 本地文件头签名
      u16(20),                // 解压所需版本
      u16(0x0800),            // 通用标志位：文件名 UTF-8
      u16(0),                 // 压缩方式 0 = store
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(dataBytes.length),  // 压缩后大小
      u32(dataBytes.length),  // 原始大小
      u16(nameBytes.length),
      u16(0),                 // 扩展字段长度
      nameBytes
    )

    chunks.push(local, dataBytes)

    central.push([].concat(
      u32(0x02014b50),        // 中央目录项签名
      u16(20),                // 创建版本
      u16(20),                // 解压所需版本
      u16(0x0800),
      u16(0),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(dataBytes.length),
      u32(dataBytes.length),
      u16(nameBytes.length),
      u16(0),                 // 扩展字段
      u16(0),                 // 备注
      u16(0),                 // 起始磁盘号
      u16(0),                 // 内部属性
      u32(0),                 // 外部属性
      u32(offset),            // 本地头偏移
      nameBytes
    ))

    offset += local.length + dataBytes.length
  })

  const centralBytes = [].concat(...central)
  const end = [].concat(
    u32(0x06054b50),
    u16(0), u16(0),
    u16(files.length), u16(files.length),
    u32(centralBytes.length),
    u32(offset),
    u16(0)
  )

  return new Uint8Array([].concat(...chunks, centralBytes, end))
}

/** Uint8Array → base64（App 端没有 btoa，自己算） */
export function bytesToBase64(bytes) {
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = bytes[i + 1]
    const b2 = bytes[i + 2]
    out += table[b0 >> 2]
    out += table[((b0 & 3) << 4) | ((b1 === undefined ? 0 : b1) >> 4)]
    out += b1 === undefined ? '=' : table[((b1 & 15) << 2) | ((b2 === undefined ? 0 : b2) >> 6)]
    out += b2 === undefined ? '=' : table[b2 & 63]
  }
  return out
}

/* =====================================================================
 * 图片工具
 * ===================================================================== */

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** base64 → 字节数组（App 端没有 atob，自己算） */
export function base64ToBytes(input) {
  const clean = String(input === undefined || input === null ? '' : input).replace(/[^A-Za-z0-9+/]/g, '')
  const bytes = []
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i])
    const c1 = B64_CHARS.indexOf(clean[i + 1])
    const c2 = clean[i + 2] === undefined ? -1 : B64_CHARS.indexOf(clean[i + 2])
    const c3 = clean[i + 3] === undefined ? -1 : B64_CHARS.indexOf(clean[i + 3])
    if (c0 < 0 || c1 < 0) break
    bytes.push(((c0 << 2) | (c1 >> 4)) & 0xff)
    if (c2 >= 0) bytes.push(((c1 << 4) | (c2 >> 2)) & 0xff)
    if (c3 >= 0) bytes.push(((c2 << 6) | c3) & 0xff)
  }
  return bytes
}

/** 支持的图片 MIME → 扩展名（扩展名要写进 [Content_Types].xml 的 Default 项） */
const IMAGE_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/gif': 'gif'
}

export function parseImageDataUrl(value) {
  const str = String(value === undefined || value === null ? '' : value).trim()
  const match = /^data:([a-z0-9.+/-]+);base64,([\s\S]+)$/i.exec(str)
  if (!match) return null
  const mime = match[1].toLowerCase()
  const ext = IMAGE_EXT[mime]
  if (!ext) return null
  const bytes = base64ToBytes(match[2])
  if (!bytes.length) return null
  return { mime, ext, bytes }
}

/** PNG 原始宽高：签名固定按 PNG 出图，读 IHDR 比让调用方传尺寸更不容易错 */
export function pngSize(bytes) {
  const list = toDataBytes(bytes)
  if (list.length < 24) return null
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  for (let i = 0; i < signature.length; i += 1) {
    if (list[i] !== signature[i]) return null
  }
  const be32 = offset =>
    (((list[offset] << 24) | (list[offset + 1] << 16) | (list[offset + 2] << 8) | list[offset + 3]) >>> 0)
  const width = be32(16)
  const height = be32(20)
  if (!width || !height) return null
  return { width, height }
}

/* =====================================================================
 * 版面几何（像素换算）
 * ===================================================================== */

/** 1 像素 = 9525 EMU（96 dpi），OOXML 里所有尺寸都用 EMU */
const EMU_PER_PX = 9525

/** 工作簿默认行高（磅）。 */
const DEFAULT_ROW_HEIGHT_PT = 14.4

/** 列宽（字符数）→ 像素。用 Excel 自身的算法 width*7+5（Calibri 11） */
export function columnWidthToPx(width) {
  const n = Number(width)
  return Math.round((Number.isFinite(n) && n > 0 ? n : 8.43) * 7) + 5
}

/** 行高（磅）→ 像素。1 磅 = 1/72 英寸，96 dpi 下即 4/3 像素 */
export function rowHeightToPx(pt) {
  const n = Number(pt)
  const value = Number.isFinite(n) && n > 0 ? n : DEFAULT_ROW_HEIGHT_PT
  return Math.round((value * 4) / 3)
}

/**
 * 等比缩放到框内（contain）：不放大变形、不裁剪，取宽高两个方向里更紧的那个比例。
 * @returns {{width: number, height: number}|null} 尺寸非法时返回 null（调用方据此跳过或报错）
 */
export function containSize(imgWidth, imgHeight, boxWidth, boxHeight, padding = 2) {
  const w = Number(imgWidth)
  const h = Number(imgHeight)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const availableW = Math.max(1, Number(boxWidth) - padding * 2)
  const availableH = Math.max(1, Number(boxHeight) - padding * 2)
  const scale = Math.min(availableW / w, availableH / h)
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

/* =====================================================================
 * XML 工具
 * ===================================================================== */

function escapeXml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // 控制字符在 XML 1.0 里非法，Excel 会拒绝打开整个文件
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'

/** 0 → A, 25 → Z, 26 → AA */
export function columnLetter(index) {
  let n = Number(index)
  let out = ''
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  }
  return out
}

/* =====================================================================
 * 工作表
 * ===================================================================== */

/**
 * 把行模型渲染成 sheetData + mergeCells。
 * 单元格对象：{ v: 值 | 缓存值, f?: 公式, s?: 样式索引, colspan?: 跨列数, rowspan?: 跨行数, t?: 's'|'n' }
 *   · 给 f 时 v 作为**缓存值**写进 <v>（缺省则只写公式，交给 Excel 打开时重算）
 *   · colspan/rowspan 会生成合并区；跨行时后续行必须仍然出现在 rows 里（哪怕是空行）
 *   · t 缺省时按值猜：数字 → n，其余 → inlineStr
 */
function renderSheet(sheet, hasDrawing) {
  const columns = Array.isArray(sheet.columns) ? sheet.columns : []
  const rows = Array.isArray(sheet.rows) ? sheet.rows : []

  const colsXml = columns.length
    ? `<cols>${columns.map((width, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
      ).join('')}</cols>`
    : ''

  // 冻结窗格：freeze = 冻结的行数（freeze: 4 → 冻结前 4 行，等价 Excel 里点 A5 冻结）
  const freeze = Math.max(0, Number(sheet.freeze) || 0)
  const viewsXml = freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" ` +
      `activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freeze + 1}" ` +
      `sqref="A${freeze + 1}"/></sheetView></sheetViews>`
    : ''

  // 工作簿默认行高：没写 ht 的行（留白行等）按它算，与参照表一致。
  // 元素顺序有讲究 —— CT_Worksheet 要求 sheetFormatPr 排在 sheetViews 之后、cols 之前。
  const formatXml = `<sheetFormatPr defaultRowHeight="${DEFAULT_ROW_HEIGHT_PT}"/>`

  const merges = []
  const rowXml = []
  let maxColumn = 0

  rows.forEach((row, rowIndex) => {
    const cells = Array.isArray(row && row.cells) ? row.cells : []
    const excelRow = rowIndex + 1
    const attrs = row && row.height ? ` ht="${row.height}" customHeight="1"` : ''
    const cellXml = []
    let column = 0

    cells.forEach(cell => {
      if (cell === null || cell === undefined) {
        column += 1
        return
      }
      const span = Math.max(1, Number(cell.colspan) || 1)
      const rowSpan = Math.max(1, Number(cell.rowspan) || 1)
      const ref = `${columnLetter(column)}${excelRow}`
      const style = cell.s === undefined || cell.s === null ? 0 : Number(cell.s)
      const styleAttr = style ? ` s="${style}"` : ''
      const raw = cell.v

      const isFormula = cell.f !== undefined && cell.f !== null && String(cell.f) !== ''
      const numeric = Number(raw)
      const isNumber = cell.t === 'n'
        ? Number.isFinite(numeric)
        : (cell.t === undefined && typeof raw === 'number' && Number.isFinite(raw))

      if (isFormula) {
        // 公式：<f> 在前、<v>（缓存值）在后；缓存值缺失时 Excel 打开即重算
        const cached = Number.isFinite(numeric) ? `<v>${numeric}</v>` : ''
        cellXml.push(`<c r="${ref}"${styleAttr}><f>${escapeXml(cell.f)}</f>${cached}</c>`)
      } else if (isNumber) {
        cellXml.push(`<c r="${ref}"${styleAttr}><v>${Number(raw)}</v></c>`)
      } else {
        const text = raw === undefined || raw === null ? '' : String(raw)
        // 空值不写 <is>（与 Excel 自身写法一致：带样式的空格子就是 <c r=".." s=".."/>）
        cellXml.push(text === ''
          ? `<c r="${ref}"${styleAttr}/>`
          : `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`)
      }

      if (span > 1 || rowSpan > 1) {
        const endRef = `${columnLetter(column + span - 1)}${excelRow + rowSpan - 1}`
        merges.push(`${ref}:${endRef}`)
      }
      column += span
      maxColumn = Math.max(maxColumn, column)
    })

    rowXml.push(`<row r="${excelRow}"${attrs}>${cellXml.join('')}</row>`)
  })

  const dimension = rows.length && maxColumn
    ? `<dimension ref="A1:${columnLetter(maxColumn - 1)}${rows.length}"/>`
    : ''
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : ''
  // <drawing> 必须排在 mergeCells 之后（CT_Worksheet 的元素顺序），且要带上 r 命名空间
  const drawingXml = hasDrawing ? '<drawing r:id="rId1"/>' : ''
  const rootNs = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"' +
    (hasDrawing ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' : '')

  return `${XML_HEAD}<worksheet ${rootNs}>` +
    `${dimension}${viewsXml}${formatXml}${colsXml}<sheetData>${rowXml.join('')}</sheetData>${mergeXml}${drawingXml}</worksheet>`
}

/** 工作表名规则：≤31 字符，且不能含 : \ / ? * [ ] */
export function sanitizeSheetName(name, fallback = 'Sheet') {
  const cleaned = String(name === undefined || name === null ? '' : name)
    .replace(/[:\\/?*[\]]/g, '')
    .trim()
    .slice(0, 31)
  return cleaned || fallback
}

/* =====================================================================
 * 浮动图片（手写签名）
 * ===================================================================== */

/** 图片四周留白（像素）：签名贴边会挨着框线，留一点更像"签在格子里" */
const IMAGE_PADDING_PX = 2

/**
 * 出一张图的最终尺寸与落点。
 * @param {number} ordinal 第几张（只用于报错信息，便于定位是哪一处签名）
 * @returns {{ext, bytes, width, height, col, row, colOff, rowOff}}
 * @throws 解不出图片时抛错。签名是归档凭证，缺图比导出失败更糟 —— 不静默丢图。
 */
function layoutImage(image, columns, rows, ordinal) {
  const source = image || {}
  const parsed = source.bytes
    ? { ext: source.ext || 'png', bytes: toDataBytes(source.bytes) }
    : parseImageDataUrl(source.dataUrl || source.src)

  if (!parsed || !parsed.bytes.length) {
    throw new Error(`第 ${ordinal} 张图片不是可识别的图片（签名须为 PNG 的 data URL）`)
  }

  const natural = Number(source.naturalWidth) > 0 && Number(source.naturalHeight) > 0
    ? { width: Number(source.naturalWidth), height: Number(source.naturalHeight) }
    : pngSize(parsed.bytes)
  if (!natural) {
    throw new Error(`第 ${ordinal} 张图片读不出宽高（请提供 PNG，或显式给出 naturalWidth / naturalHeight）`)
  }

  const col = Math.max(0, Number(source.col) || 0)
  const row = Math.max(0, Number(source.row) || 0)
  const colSpan = Math.max(1, Number(source.colSpan) || 1)
  const rowSpan = Math.max(1, Number(source.rowSpan) || 1)

  let boxWidth = 0
  for (let c = col; c < col + colSpan; c += 1) boxWidth += columnWidthToPx(columns[c])
  let boxHeight = 0
  for (let r = row; r < row + rowSpan; r += 1) boxHeight += rowHeightToPx(rows[r] && rows[r].height)

  const size = containSize(natural.width, natural.height, boxWidth, boxHeight, IMAGE_PADDING_PX)
  if (!size) throw new Error(`第 ${ordinal} 张图片的尺寸非法`)

  const align = source.align === 'left' || source.align === 'right' ? source.align : 'center'
  const valign = source.valign === 'top' || source.valign === 'bottom' ? source.valign : 'center'
  const freeWidth = Math.max(0, boxWidth - size.width)
  const freeHeight = Math.max(0, boxHeight - size.height)
  const colOff = align === 'left' ? IMAGE_PADDING_PX : align === 'right' ? freeWidth - IMAGE_PADDING_PX : freeWidth / 2
  const rowOff = valign === 'top' ? IMAGE_PADDING_PX : valign === 'bottom' ? freeHeight - IMAGE_PADDING_PX : freeHeight / 2

  return {
    ext: parsed.ext,
    bytes: parsed.bytes,
    width: size.width,
    height: size.height,
    col,
    row,
    colOff: Math.max(0, Math.round(colOff)),
    rowOff: Math.max(0, Math.round(rowOff))
  }
}

/** xl/drawings/drawingN.xml：每张图一个 oneCellAnchor（尺寸自己说了算，不被拉伸） */
function drawingXml(anchors) {
  const body = anchors.map(({ image, relId, ordinal }) => {
    const cx = image.width * EMU_PER_PX
    const cy = image.height * EMU_PER_PX
    return '<xdr:oneCellAnchor>' +
      `<xdr:from><xdr:col>${image.col}</xdr:col><xdr:colOff>${image.colOff * EMU_PER_PX}</xdr:colOff>` +
      `<xdr:row>${image.row}</xdr:row><xdr:rowOff>${image.rowOff * EMU_PER_PX}</xdr:rowOff></xdr:from>` +
      `<xdr:ext cx="${cx}" cy="${cy}"/>` +
      '<xdr:pic><xdr:nvPicPr>' +
      `<xdr:cNvPr id="${ordinal}" name="手写签名 ${ordinal}"/>` +
      '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>' +
      '</xdr:nvPicPr>' +
      `<xdr:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
      `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>' +
      '</xdr:pic><xdr:clientData/></xdr:oneCellAnchor>'
  }).join('')
  return XML_HEAD +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `${body}</xdr:wsDr>`
}

/* =====================================================================
 * 固定部件
 * ===================================================================== */

/** 文档属性：导出人 / 导出时间 / 表格名写在文件属性里，不占表格版面 */
function corePropsXml(props = {}) {
  const stamp = props.created instanceof Date && !isNaN(props.created.getTime())
    ? props.created.toISOString().replace(/\.\d{3}Z$/, 'Z')
    : '2026-10-10T00:00:00Z'
  const field = (tag, value) => (value === undefined || value === null || value === '')
    ? ''
    : `<${tag}>${escapeXml(value)}</${tag}>`
  return XML_HEAD +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
    `xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    field('dc:title', props.title) +
    field('dc:subject', props.subject) +
    field('dc:creator', props.creator) +
    field('cp:lastModifiedBy', props.lastModifiedBy) +
    field('dc:description', props.description) +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>` +
    `</cp:coreProperties>`
}

const STYLES_XML = XML_HEAD + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>
<fonts count="11">
<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>
<font><b/><sz val="15"/><color rgb="FF1F3864"/><name val="微软雅黑"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/></font>
<font><b/><sz val="10"/><color rgb="FF1F3864"/><name val="微软雅黑"/></font>
<font><sz val="9"/><color rgb="FF7F7F7F"/><name val="微软雅黑"/></font>
<font><sz val="10"/><color rgb="FF222222"/><name val="微软雅黑"/></font>
<font><b/><sz val="10"/><color rgb="FF222222"/><name val="微软雅黑"/></font>
<font><b/><sz val="10.5"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/></font>
<font><b/><sz val="10"/><color rgb="FFC00000"/><name val="微软雅黑"/></font>
<font><b/><sz val="9"/><color rgb="FF1F3864"/><name val="微软雅黑"/></font>
<font><sz val="11"/><color theme="1"/><name val="宋体"/><family val="2"/><charset val="134"/></font>
</fonts>
<fills count="7">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF2E5D9F"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEAF0F8"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF4472C4"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF6DC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFBE4D5"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFA9BEDD"/></left><right style="thin"><color rgb="FFA9BEDD"/></right><top style="thin"><color rgb="FFA9BEDD"/></top><bottom style="thin"><color rgb="FFA9BEDD"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="23">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="7" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="8" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="9" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="6" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="5" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="6" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="6" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="10" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="常规" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

/**
 * 生成 xlsx 字节。
 * @param {Array<{name: string, columns?: number[], freeze?: number, props?: Object, images?: Array, rows: Array<{height?: number, cells: Array}>}>} sheets
 * @returns {Uint8Array}
 */
export function buildXlsx(sheets) {
  const list = (Array.isArray(sheets) ? sheets : []).filter(sheet => sheet && Array.isArray(sheet.rows))
  if (!list.length) throw new Error('buildXlsx: 至少需要一个工作表')

  // ① 名字去重 + 图片定位。图片要先算好，工作表才知道自己要不要挂 <drawing>。
  const usedNames = []
  let imageOrdinal = 0
  const normalized = list.map((sheet, index) => {
    let name = sanitizeSheetName(sheet.name, `Sheet${index + 1}`)
    // 工作表名不允许重名，Excel 会拒绝打开
    let suffix = 2
    while (usedNames.includes(name)) {
      name = `${sanitizeSheetName(sheet.name, `Sheet${index + 1}`).slice(0, 28)}(${suffix})`
      suffix += 1
    }
    usedNames.push(name)

    const columns = Array.isArray(sheet.columns) ? sheet.columns : []
    const rows = Array.isArray(sheet.rows) ? sheet.rows : []
    const images = (Array.isArray(sheet.images) ? sheet.images : []).map(image => {
      imageOrdinal += 1
      return layoutImage(image, columns, rows, imageOrdinal)
    })
    return { name, images, xml: renderSheet(sheet, images.length > 0) }
  })

  const props = list.find(sheet => sheet.props && typeof sheet.props === 'object')

  // ② 图片 → media / drawing / 工作表关系。没有图片时这四个数组都是空的，
  //    产出与"没有图片功能"的版本逐字节一致 —— 空白表导出因此仍与参考模板完全相同。
  const mediaFiles = []
  const drawingFiles = []
  const sheetRelsFiles = []
  const drawingOverrides = []
  const imageExtensions = []
  let mediaSeq = 0
  let drawingSeq = 0

  normalized.forEach((sheet, index) => {
    if (!sheet.images.length) return
    drawingSeq += 1
    const drawingName = `drawing${drawingSeq}.xml`
    drawingOverrides.push(`/xl/drawings/${drawingName}`)

    const anchors = []
    const relationships = []
    sheet.images.forEach(image => {
      mediaSeq += 1
      const mediaName = `image${mediaSeq}.${image.ext}`
      mediaFiles.push({ name: `xl/media/${mediaName}`, data: image.bytes })
      if (!imageExtensions.includes(image.ext)) imageExtensions.push(image.ext)
      const relId = `rId${relationships.length + 1}`
      relationships.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>`)
      anchors.push({ image, relId, ordinal: mediaSeq })
    })

    drawingFiles.push({ name: `xl/drawings/${drawingName}`, data: drawingXml(anchors) })
    drawingFiles.push({
      name: `xl/drawings/_rels/${drawingName}.rels`,
      data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        relationships.join('') + '</Relationships>'
    })
    sheetRelsFiles.push({
      name: `xl/worksheets/_rels/sheet${index + 1}.xml.rels`,
      data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/${drawingName}"/>` +
        '</Relationships>'
    })
  })

  const files = [
    {
      name: '[Content_Types].xml',
      data: XML_HEAD + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        imageExtensions.map(ext =>
          `<Default Extension="${ext}" ContentType="image/${ext === 'jpg' ? 'jpeg' : ext}"/>`
        ).join('') +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        normalized.map((sheet, index) =>
          `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
        ).join('') +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        drawingOverrides.map(part =>
          `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`
        ).join('') +
        (props ? `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` : '') +
        `</Types>`
    },
    {
      name: '_rels/.rels',
      data: XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        (props ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` : '') +
        `</Relationships>`
    },
    {
      name: 'xl/workbook.xml',
      data: XML_HEAD + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
        `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
        normalized.map((sheet, index) =>
          `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
        ).join('') +
        `</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        normalized.map((sheet, index) =>
          `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
        ).join('') +
        `<Relationship Id="rId${normalized.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`
    },
    { name: 'xl/styles.xml', data: STYLES_XML }
  ]

  if (props) files.push({ name: 'docProps/core.xml', data: corePropsXml(props.props) })

  normalized.forEach((sheet, index) => {
    files.push({ name: `xl/worksheets/sheet${index + 1}.xml`, data: sheet.xml })
  })

  files.push(...sheetRelsFiles, ...drawingFiles, ...mediaFiles)

  return zipStore(files)
}
