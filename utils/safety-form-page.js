/** 安全检查管理处 —— 三张表在四个角色页上的公共行为 */

import {
  createSafetyFormModel,
  createTableRow,
  validateSafetyForm,
  isSafetyFormBlank,
  formatSafetyFormText,
  getSafetyForm,
  getFormByRoleKey,
  normalizeHazardLevel,
  normalizeIssueStatus,
  syncZeroReportPlaceholderRows
} from '@/utils/safety-forms'
import { serializeSafetyForm, parseSafetyForm, collectIssueReport } from '@/utils/inspection-serialize'
import { FORM_KEY, FORM_STATUS, isFormReadonly, needsUpperConfirm, submitsAsConfirmed } from '@/utils/inspection-constant'
import {
  saveInspectionForm,
  submitInspectionForm,
  aggregateInspectionForm,
  getMyInspectionForm,
  getInspectionFormDetail,
  isFormWriteConflict
} from '@/api/inspectionForm'
import {
  fetchWeeklySummaryFromSubordinates,
  fetchMonthlySummaryFromSubordinates,
  fetchDailySummaryFromSubordinates,
  fetchSubordinateDailySync
} from '@/utils/safety-daily-summary'
import { mergeDailySummaryRows } from '@/utils/safety-daily-records'
import { exportSafetyFormExcel } from '@/utils/safety-excel-export'
import { getSafetyRole, getSupervisorRoleKey } from '@/utils/safety-role'
// 三张表的「周期」边界（日=天 / 周巡表=周 / 月调度表=月，跨周期重建空白表）
// —— 见 utils/safety-form-period.js 文件头
import {
  hasPeriod,
  periodKey,
  periodRange,
  periodLabel,
  readPeriodMarker,
  writePeriodMarker,
  prefillPeriod,
  isFormModelBlank,
  dayKey,
  dayRange
} from '@/utils/safety-form-period'
// 页面 onShow 会广播这个事件（见 pages/work/index.vue 与安全员角色页），
// 本 mixin 借它做"跨天"检查：组件拿不到页面级 onShow，事件是唯一可用的触发点。
import { CHECK_ROWS_REFRESH_EVENT, fetchCheckRows, notifyCheckRowsRefresh } from '@/utils/safety-check-rows'
import { getTodayChecklist, isGridScopeUnsupportedError } from '@/api/gridScope'
import {
  applyScopeChecklistToDailyModel,
  applyScopeSnapshotToDailyModel,
  normalizeScopeRoleKey
} from '@/utils/safety-grid-scope'
import { useUserStore } from '@/store'
import { openDialog } from '@/utils/app-dialog'
import { getSessionVersion, createSessionChangedError } from '@/utils/auth'
import { SAFETY_DRAFT_FLUSH_EVENT } from '@/utils/app-visibility'

/** 草稿存储键前缀：带版本号，将来模型结构变了可以直接换前缀，不必写迁移 */
const DRAFT_PREFIX = 'safety-form-draft:v1:'

/** 轻量结构化快照拷贝：避免 JSON.parse(JSON.stringify(...)) 对长签名/大表单造成主线程阻塞 */
function cloneFormSnapshot(source) {
  if (source === null || source === undefined || typeof source !== 'object') return source
  if (Array.isArray(source)) {
    const copy = new Array(source.length)
    for (let i = 0; i < source.length; i += 1) {
      copy[i] = cloneFormSnapshot(source[i])
    }
    return copy
  }
  const copy = {}
  const keys = Object.keys(source)
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]
    const value = source[key]
    if (value !== undefined) copy[key] = cloneFormSnapshot(value)
  }
  return copy
}

/** 跨周期自查间隔（毫秒）。 */
const FORM_PERIOD_TICK_MS = 60 * 1000

export function createSafetyPageMixin(defaultRoleKey) {
  return {
    data() {
      return {
/** 静态角色页的角色 key（工厂参数写入，生命周期内不变）。 */
        staticRoleKey: defaultRoleKey || '',
        // 起始为空，交由 created() → syncActiveForm() 装载：
        // 这样"首次装载"与"角色切换"走同一条路径，不会出现两套初始化逻辑。
        formKey: '',
        model: createSafetyFormModel(''),
/** 提交在途。 */
        submitting: false,
        /** 服务端草稿保存在途（与提交分开，两个动作可以各自防连点） */
        saving: false,
        exporting: false,
/** 与 submitting / exporting 一样只防连点，不承担幂等 —— 汇总本身是纯读接口。 */
        aggregating: false,
        /** 当前模型是否已有可恢复的本地快照。 */
        draftRestored: false,
        /** 本地快照版本，用于识别回显请求期间新保存的内容。 */
        draftRevision: 0,
/** 本实例当前所处的"周期"（日检=YYYY-MM-DD / 周巡表=该周周一 / 月调度表=YYYY-MM）。 */
        formPeriod: '',
        /** 跨周期自查定时器句柄（见 created；beforeUnmount 里必须清掉，否则页面卸载后仍在跑） */
        periodTimer: null,
/** 服务端主键。有值 = 更新既有记录，无值 = 新建。 */
        remoteFormId: '',
/** 服务端状态（'0'草稿 / '1'已提交 / '2'已确认 / '3'已驳回 / '4'已归档）。 */
        remoteFormStatus: '',
        remoteVersion: '',

        /* ---- 服务端状态回显（hydrate）---- */
        /**
         * 已经向服务端确认过状态的「表 + 角色 + 周期」令牌。
         * 同一周期内不重复取数；跨周期 / 换表后自动失效。
         */
        hydratedFor: '',
        /** hydrate 请求序号：只允许最后一次发起的结果写回（与 pointRequestKey 同一手法） */
        hydrateSeq: 0,
        hydrating: false,
        remoteContentPending: false,
        sessionVersion: getSessionVersion(),
        /** 提交前置检查在途（周期一致性 / 汇总前置的确认框可能连点） */
        preSubmitBusy: false,
        /** 清空确认弹窗在途（防连点） */
        clearing: false,
        /** 上一次一键填充时「未确认的日检表」份数，提交前据此二次确认 */
        pendingDailyCount: 0,

// 提交时随请求体一起下发（契约 §2.1/§2.2 的 taskId 字段）。
        linkTaskId: '',
/** 该任务要求的表（daily | weekly | monthly）。 */
        linkTaskFormKey: ''
      }
    },

    computed: {
/** 当前要填的这张表由哪个角色决定 —— 「角色 → 表」映射的唯一入口。 */
      activeFormRoleKey() {
        return this.staticRoleKey
      },
      /** 当前角色负责的表定义（null 表示角色与表未对齐，界面会给出提示） */
      safetyForm() {
        return getSafetyForm(this.formKey)
      },
      /** 角色中文名，导出时写进表头元信息 */
      safetyRoleName() {
        const role = getSafetyRole(this.activeFormRoleKey)
        return role ? role.name : ''
      },
/** 是否已装载到一张有效表（未装载时界面不应渲染表单）。 */
      formLoaded() {
        return !!this.formKey
      },
/** 表单是否只读。 */
      formReadonly() {
        if (this.hydrating || this.remoteContentPending) return true
        if (!this.remoteFormStatus) return false
        return isFormReadonly(this.remoteFormStatus)
      },
      canNewDailyForm() {
        if (this.formKey !== FORM_KEY.DAILY || this.hydrating || this.remoteContentPending) return false
        if (this.model && this.model.scopeConfigured === true) {
          return [FORM_STATUS.SUBMITTED, FORM_STATUS.CONFIRMED].indexOf(this.remoteFormStatus) !== -1
        }
        return [FORM_STATUS.SUBMITTED, FORM_STATUS.CONFIRMED, FORM_STATUS.ARCHIVED].indexOf(this.remoteFormStatus) !== -1
      }
    },

    created() {
      // 用 created 而不是 onLoad：本 mixin 现在也被 SafetyRoleForm 组件复用，
      // 而组件不是页面、拿不到 onLoad（页面级生命周期钩子）。
      // created 对"页面"和"组件"都会触发，两种宿主行为一致。
      this.syncActiveForm(this.activeFormRoleKey)

      // ★ 跨周期检查 + 刷新：宿主页在 onShow 里广播，本 mixin 借它判断"是不是换周期了"。
      //   组件拿不到页面级 onShow，事件是唯一能同时覆盖"页面一直开着跨过周期边界"
      //   与"从别的页面返回"的触发点。
      this.onSafetyRowsRefresh = () => {
        this.ensurePeriodFresh()
        this.hydrateRemoteForm()
      }
      uni.$on(CHECK_ROWS_REFRESH_EVENT, this.onSafetyRowsRefresh)

      this.periodTimer = setInterval(() => {
        if (!hasPeriod(this.formKey)) return
        // 换表成功 → 顺带广播一次刷新，让「检查记录」按新的一天重取
        if (this.ensurePeriodFresh()) uni.$emit(CHECK_ROWS_REFRESH_EVENT)
      }, FORM_PERIOD_TICK_MS)

      this.onFlushDraftEvent = () => {
        this.flushDraft()
      }
      if (typeof uni !== 'undefined' && typeof uni.$on === 'function') {
        uni.$on(SAFETY_DRAFT_FLUSH_EVENT, this.onFlushDraftEvent)
      }
    },

    // 与 components/AppHeader 同一口径：本项目 vueVersion=3，只有 beforeUnmount 生效
    beforeUnmount() {
      this.flushDraft()
      this.hydrateSeq += 1
      if (this.onFlushDraftEvent && typeof uni !== 'undefined' && typeof uni.$off === 'function') {
        uni.$off(SAFETY_DRAFT_FLUSH_EVENT, this.onFlushDraftEvent)
        this.onFlushDraftEvent = null
      }
      if (this.onSafetyRowsRefresh) {
        uni.$off(CHECK_ROWS_REFRESH_EVENT, this.onSafetyRowsRefresh)
        this.onSafetyRowsRefresh = null
      }
      if (this.periodTimer) {
        clearInterval(this.periodTimer)
        this.periodTimer = null
      }
    },

    watch: {
      /** 角色变了（身份变更 / 登录态后到）→ 换表并重新装载草稿 */
      activeFormRoleKey(value) {
        this.syncActiveForm(value)
      }
    },

    methods: {
/**
 * 装载「当前角色对应的表」：重置模型 + 恢复该角色的草稿。
       * @param {string} roleKey 目标角色 key（空值 / 未知角色 → 装载为空表）
 */
      syncActiveForm(roleKey, options = {}) {
        const form = getFormByRoleKey(roleKey)
        const key = form ? form.key : ''
        if (key === this.formKey && options.force !== true) return
        if (this.formKey && this._draftPending) this.flushDraft()
        this.cancelDraftTimer()

        this.hydrateSeq += 1
        this.hydrating = false
        this.remoteContentPending = false
        this.formKey = key
        this.formPeriod = ''
        // 整表重建：不同角色的表结构不同，复用旧模型会渲染出无对应字段的空行
        this.model = createSafetyFormModel(key)
        // ★ 连同服务端主键/状态一起清空：换了一张表还留着上一张表的 formId，
        //   会把这张表的内容写进上一张表的记录里（跨表串数据）。
        this.remoteFormId = ''
        this.remoteFormStatus = ''
        // ★ 乐观锁版本与 formId 同生命周期：换了一张表还留着上一张表的 version，
        //   会把这张表的内容按上一张表的版本号提交 → 后端一律判冲突。
        this.remoteVersion = ''
        this.draftRestored = false
        this.draftRevision = 0
        // 换表 → 已确认过的「表+角色+周期」令牌失效，必须为这张新表重新向服务端确认状态
        this.hydratedFor = ''
        if (key) this.restoreDraft()
        // ★ 装载完草稿立刻做一次跨周期检查：草稿可能是上一个周期留的（未提交），
        //   日检/周巡表/月调度表都不该把它当成"本周期的表"继续用。
        if (key) this.ensurePeriodFresh()
        // ★ 再向服务端确认「本周期这张表是否已经交过」。
        //   提交成功后草稿会被清掉、formId/状态只活在本实例内存里，若不再问一次服务端，
        //   二次进入就是一张空白可编辑的表，重复提交只能靠后端 duplicated 兜底。
        if (key) this.hydrateRemoteForm()
      },

/**
 * 表的**跨周期重建**：本周期不是本实例/本草稿所属的那一个 → 换一张空白表。
       * @returns {boolean} true = 本次确实发生了跨周期重建
 */
      ensurePeriodFresh() {
        if (!hasPeriod(this.formKey) || !this.activeFormRoleKey) return false

        const formKey = this.formKey
        const roleKey = this.activeFormRoleKey
        const key = periodKey(formKey)
        if (!key) return false
        if (this.formPeriod === key) return false

        const marker = readPeriodMarker(formKey, roleKey)
        const firstLoad = !this.formPeriod
        // 首次装载时以**存储里的周期标记**为准；运行期跨周期则以实例里的旧周期为准
        const rollover = firstLoad ? (!!marker && marker !== key) : true

        this.formPeriod = key
        if (!rollover) {
          writePeriodMarker(formKey, roleKey, key)
          prefillPeriod(formKey, this.model)
          return false
        }

        const hadContent = !isFormModelBlank(this.model)
        // 提示只由**第一个**发现跨周期的实例发出（两个宿主可能同时在监听同一事件）
        const shouldNotify = hadContent && marker !== key

        const submitted = !!String(this.remoteFormStatus || '').trim()
        if (formKey !== 'daily' && hadContent && !submitted) {
          this.formPeriod = key
          // 先落标记：否则每分钟的自查会反复弹同一个窗
          writePeriodMarker(formKey, roleKey, key)
          openDialog(this, {
            title: '周期已切换',
            content: `上一周期的${this.formShortName(formKey)}还没提交，是否切换到${periodLabel(formKey)}的空白表？`,
            mode: 'confirm',
            tone: 'warning',
            confirmText: '新建空白表',
            cancelText: '继续填写原表'
          }).then(res => {
            if (!res.confirm) return
            this.resetPeriodModel(formKey)
            uni.$emit(CHECK_ROWS_REFRESH_EVENT)
          })
          return false
        }

        this.resetPeriodModel(formKey)
        writePeriodMarker(formKey, roleKey, key)
        if (shouldNotify) {
          uni.showToast({
            title: `已切换为${periodLabel(formKey)}的空白${this.formShortName(formKey)}`,
            icon: 'none',
            duration: 2200
          })
        }
        return true
      },

      /** 跨周期重建：清模型 + 清服务端主键/状态/版本 + 清草稿（三者必须同进退）+ 新周期预填 */
      resetPeriodModel(formKey) {
        const target = formKey || this.formKey
        this.cancelDraftTimer()
        this.hydrateSeq += 1
        this.hydrating = false
        this.remoteContentPending = false
        this.model = createSafetyFormModel(target)
        // 与 syncActiveForm 的清理口径一致：留着旧 formId 会把新表写进旧记录，
        // 留着旧 version 会被后端一律判冲突。
        this.remoteFormId = ''
        this.remoteFormStatus = ''
        this.remoteVersion = ''
        this.draftRestored = false
        // 新周期 = 新的一张表：上一个周期的「已确认过」结论作废，需要重新向服务端确认
        this.hydratedFor = ''
        this.clearDraft()
        prefillPeriod(target, this.model)
        // 跨周期后也可能"本周期的表早就交过了"（例如换了台设备、或提交后又返回本页）
        this.hydrateRemoteForm()
      },

/** 表名的短名（toast 用）：日检表 / 周巡表 / 月调度表。 */
      formShortName(formKey) {
        const form = getSafetyForm(formKey)
        return form ? form.name : ''
      },

      /* ---------------- 草稿 ---------------- */

      draftKey() {
        // ★ 用 activeFormRoleKey 而不是 staticRoleKey：动态宿主页下 staticRoleKey 恒为空，
        //   用它做键会让四个角色共用一个草稿槽、互相覆盖。
        // ★ 2026-10-28 升维：再加 formKey / 周期 / 来源任务。
        //   只用角色做键时，同一安全总监先后为任务 A、任务 B 填表，草稿里残留 A 的 formId
        //   会被恢复到 B 的表上，提交便带着 A 的 formId → 覆盖 A 的记录。
        //   键里带上周期后，跨周期也不会把上一周期的 formId 带进新表（resetPeriodModel 会清草稿，
        //   这里再加一道保险：即便清理失败，键也已不同，读不到旧值）。
        const parts = [
          // ★ userId 必须是键的一部分：草稿里带着 formId / formStatus / formVersion，
          //   不清账号就隔离时，同一台设备换账号（同为安全员）会恢复上一个账号的草稿，
          //   提交时带着别人的 formId → 直接覆盖别人的记录。
          `${DRAFT_PREFIX}${this.currentUserId() || 'na'}:${this.activeFormRoleKey}`,
          this.formKey || 'na',
          periodKey(this.formKey) || 'na',
          this.linkTaskId || 'na'
        ]
        return parts.join(':')
      },

      restoreDraft() {
        if (!this.formKey) return
        try {
          const cached = uni.getStorageSync(this.draftKey())
          if (cached && typeof cached === 'object') {
            this.model = Object.assign(createSafetyFormModel(this.formKey), cloneFormSnapshot(cached))
            // 服务端主键随草稿一起恢复（它存在 model 里，见 applyWriteResult）。
            // ★ 升级前存的旧草稿**没有 formId 键** → 这里自然得到 ''，
            //   提交时按"新建"处理，不报错、零迁移成本。
            this.remoteFormId = this.readId(this.model.formId)
            this.remoteFormStatus = this.readStatus(this.model.formStatus)
            // ★ 乐观锁版本随草稿恢复。键名用 model.formVersion（**不是** model.version）——
            //   model.version 是 contentJson 的结构版本号，两个 version 不可混用。
            this.remoteVersion = this.readId(this.model.formVersion)
            if (this.formKey === FORM_KEY.DAILY
              && (!this.remoteFormStatus || !isFormReadonly(this.remoteFormStatus))) {
              syncZeroReportPlaceholderRows(this.model)
            }
            this.draftRestored = true
          }
        } catch (error) {
          console.error('[safety-form-page] 草稿读取失败:', error)
        }
      },

      /** 自由模式下新建下一份空白日检表；固定检查点模式下解锁原 formId 以支持补查后覆盖更新当日快照。 */
      onNewDailyForm() {
        if (!this.canNewDailyForm || this.submitting || this.preSubmitBusy) return
        if (this.model && this.model.scopeConfigured === true) {
          this.cancelDraftTimer()
          this.remoteFormStatus = FORM_STATUS.DRAFT
          this.model.formStatus = FORM_STATUS.DRAFT
          delete this.model.clientSubmissionId
          delete this.model.clientSubmissionContent
          this.persistDraft(true)
          if (typeof uni !== 'undefined' && typeof uni.$emit === 'function') {
            uni.$emit(CHECK_ROWS_REFRESH_EVENT)
          }
          this.notify('已解锁今日日检表，补查后可重新提交更新')
          return
        }
        this.cancelDraftTimer()
        this.hydrateSeq += 1
        this.linkTaskId = ''
        this.linkTaskFormKey = ''
        this.model = createSafetyFormModel(FORM_KEY.DAILY)
        prefillPeriod(FORM_KEY.DAILY, this.model)
        this.remoteFormId = ''
        this.remoteFormStatus = ''
        this.remoteVersion = ''
        this.hydratedFor = ''
        this.persistDraft(true)
      },

      cancelDraftTimer() {
        if (this._draftTimer !== undefined && this._draftTimer !== null) {
          clearTimeout(this._draftTimer)
          this._draftTimer = null
        }
        this._draftPending = false
      },

      flushDraft() {
        if (!this._draftPending) return
        this.cancelDraftTimer()
        this.persistDraft(true, { skipRevisionBump: true })
      },

      persistDraft(silent = true, options = {}) {
        this.cancelDraftTimer()
        if (this.sessionVersion !== getSessionVersion()) return false
        if (!this.formKey) return false
        try {
          this.model.updatedAt = new Date().toISOString()
          const snapshot = cloneFormSnapshot(this.model)
          uni.setStorageSync(this.draftKey(), snapshot)
          this.draftRestored = true
          if (!(options && options.skipRevisionBump)) {
            this.draftRevision += 1
          }
          if (!silent) {
            uni.showToast({ title: '草稿已保存', icon: 'success' })
          }
          return true
        } catch (error) {
          console.error('[safety-form-page] 草稿保存失败:', error)
          if (!silent) uni.showToast({ title: '草稿保存失败', icon: 'none' })
          return false
        }
      },

      clearDraft() {
        this.cancelDraftTimer()
        try {
          uni.removeStorageSync(this.draftKey())
          this.draftRestored = false
        } catch (error) {
          console.error('[safety-form-page] 草稿清理失败:', error)
        }
      },

      onFormChange() {
        // 立即标记本地已改并推高修订号，防止在途 hydrateRemoteForm 覆盖尚未落盘的输入
        this.draftRestored = true
        this.draftRevision += 1
        this._draftPending = true
        if (this._draftTimer !== undefined && this._draftTimer !== null) {
          clearTimeout(this._draftTimer)
        }
        let fired = false
        const id = setTimeout(() => {
          fired = true
          this._draftTimer = null
          if (!this._draftPending) return
          this._draftPending = false
          this.persistDraft(true, { skipRevisionBump: true })
        }, 500)
        if (!fired) this._draftTimer = id
      },

      /* ---------------- 服务端状态回显（hydrate） ---------------- */

      /**
       * 本实例当前所处的**统计窗口**（提交前 hydrate 用它去查"本期是否已交过"）。
       * 计算口径收口在 utils/safety-form-period.js#periodRange，页面/探针共用同一份。
       * @returns {{ startDate: string, endDate: string, beginTime: string, endTime: string }|null}
       */
      currentPeriodRange() {
        return periodRange(this.formKey)
      },

      /**
       * 向服务端确认「本周期这张表是否已经交过」，并把 formId / 状态 / 乐观锁版本落回本实例。
       *
       * 为什么必须有这一步：提交成功后 `clearDraft()`，`remoteFormId/remoteFormStatus/remoteVersion`
       * 只活在本实例内存里。没有 hydrate，二次进入就是一张**空白可编辑**的表，重复提交只能靠
       * 后端 `duplicated` 兜底；周巡表每周必交，这个窗口每周都会出现。
       *
       * @param {Object} [options] { force } force=true 时不看令牌、也不看本机已有状态
       */
      async hydrateRemoteForm(options = {}) {
        this.flushDraft()
        const force = options && options.force === true
        if (!this.formKey || !this.activeFormRoleKey) return
        // 新建/填写的日检草稿不能被当天上一份已提交件锁回去。
        if (!force && this.formKey === FORM_KEY.DAILY && this.draftRestored && !this.remoteFormId) return
        // ★ 月调度表一个月可以开多次调度会 → 可以交多张，不存在「本期已交过」这件事。
        //   按月去回显会把整月锁死成一张（表现就是"填过一次就再也填不了"）。
        //   已交的月表统一去「我的记录 / 详情页」看，编辑态永远是一张新的空白表。
        if (this.formKey === FORM_KEY.MONTHLY) return
        // ★ 由任务带出的表不做 hydrate：任务 A 的日检表已提交，任务 B 的表若按「同角色 + 同周期」
        //   回显，会把 A 的 formId/状态错套到 B 上（表现为"B 还没填就被锁死"）。
        //   任务绑定表的重复提交由 taskId + 后端 duplicated 兜底。
        if (this.linkTaskId) return
        const range = this.currentPeriodRange()
        if (!range) return

        const token = `${this.formKey}:${this.activeFormRoleKey}:${range.startDate}`
        if (!force && this.hydratedFor === token) return
        if (!force && !this.remoteContentPending && this.remoteFormStatus && isFormReadonly(this.remoteFormStatus)) return

        const seq = ++this.hydrateSeq
        this.hydratedFor = token
        this.hydrating = true

        try {
          const res = await getMyInspectionForm({
            formKey: this.formKey,
            submitRoleKey: this.activeFormRoleKey,
            beginTime: range.beginTime,
            endTime: range.endTime,
            pageNum: 1,
            pageSize: 1
          }, { silent: true })
          if (seq !== this.hydrateSeq) return
          const rows = Array.isArray(res && res.rows) ? res.rows : []
          const row = rows[0]
          if (!row) return

          const formId = this.readId(row.formId !== undefined && row.formId !== null ? row.formId : row.id)
          if (!formId) return
          const status = this.readStatus(row.formStatus)
          // 本机已有编辑内容时保留其正文和版本，让服务端乐观锁继续检测冲突。
          const keepLocal = !force && !this.remoteContentPending && this.draftRestored
            && !isFormReadonly(status)
          const localVersion = this.remoteFormId === formId ? this.remoteVersion : ''
          const version = keepLocal && localVersion ? localVersion : this.readId(row.version)
          this.remoteFormId = formId
          this.remoteFormStatus = status
          this.remoteVersion = version
          this.model.formId = formId
          this.model.formStatus = status
          this.model.formVersion = version

          if (!keepLocal) {
            this.remoteContentPending = true
            const loaded = await this.loadSubmittedContent(formId, seq, { force })
            if (seq !== this.hydrateSeq) return
            this.remoteContentPending = !loaded
            if (!loaded) this.hydratedFor = ''
          }
        } catch (error) {
          if (seq === this.hydrateSeq) this.hydratedFor = ''
          console.warn('[safety-form-page] 服务端状态回显失败:', error)
        } finally {
          if (seq === this.hydrateSeq) this.hydrating = false
        }
      },

      /**
       * 把服务端 contentJson 还原成本地模型，返回是否成功加载。
       * @param {string} formId
       * @param {number} seq hydrate 请求序号（过期结果直接丢弃）
       */
      async loadSubmittedContent(formId, seq, options = {}) {
        const revision = this.draftRevision
        try {
          const detail = await getInspectionFormDetail(formId, { silent: true })
          if (seq !== this.hydrateSeq) return false
          let parsed = parseSafetyForm(this.formKey, detail && detail.contentJson)
          if (!parsed && this.formKey === FORM_KEY.DAILY && detail && Array.isArray(detail.scopePoints) && detail.scopePoints.length > 0) {
            parsed = createSafetyFormModel(FORM_KEY.DAILY)
          }
          if (!parsed) throw new Error('表单正文无法解析')
          if (this.formKey === FORM_KEY.DAILY) {
            applyScopeSnapshotToDailyModel(parsed, detail, { roleKey: this.activeFormRoleKey })
          }
          if (!options.force && revision !== this.draftRevision && !isFormReadonly(this.remoteFormStatus)) return true
          const keep = {
            formId: this.model.formId,
            formStatus: this.model.formStatus,
            formVersion: this.model.formVersion
          }
          this.model = Object.assign(parsed, keep)
          if (this.formKey === FORM_KEY.DAILY
            && (!this.remoteFormStatus || !isFormReadonly(this.remoteFormStatus))) {
            syncZeroReportPlaceholderRows(this.model)
          }
          return true
        } catch (error) {
          console.warn('[safety-form-page] 表单内容回显失败:', error)
          if (seq === this.hydrateSeq && !(error && error.sessionChanged)) {
            this.notify('云端表单内容加载失败，请返回后重试')
          }
          return false
        }
      },

      /* ---------------- 手动填写 ---------------- */

      onSaveDraft() {
        return this.persistDraft(false)
      },

      /**
       * 手动清空当前可编辑表单的内容及本地草稿（带二次确认，只读态直接拦截）。
       * - 普通新建态：重置模型并预填本周期默认字段，同时删除本地草稿键。
       * - 已有服务端草稿/驳回件：保留 remoteFormId/Status/Version，并落一份空白本地快照，
       *   防止关闭再打开时 hydrateRemoteForm 把旧服务端草稿重新覆盖回来。
       */
      async onClearForm() {
        if (
          !this.formKey
          || this.formReadonly
          || this.submitting
          || this.saving
          || this.aggregating
          || this.preSubmitBusy
          || this.clearing
        ) {
          return false
        }

        this.clearing = true
        try {
          const formName = this.formShortName(this.formKey) || '表单'
          const res = await openDialog(this, {
            title: `清空${formName}`,
            content: `确定清空当前${formName}已填写的内容和本地草稿吗？清空后将恢复为空白表。`,
            mode: 'confirm',
            tone: 'warning',
            confirmText: '确认清空',
            cancelText: '取消'
          })
          if (!res || !res.confirm) return false
          if (this.sessionVersion !== getSessionVersion()) return false
          if (!this.formKey || this.formReadonly || this.submitting || this.saving || this.aggregating) {
            return false
          }

          const target = this.formKey
          this.cancelDraftTimer()
          this._draftPending = false
          this.hydrateSeq += 1
          this.hydrating = false
          this.remoteContentPending = false
          this.pendingDailyCount = 0

          const fresh = createSafetyFormModel(target)
          prefillPeriod(target, fresh)

          const keepRemoteDraft = Boolean(this.remoteFormId && !isFormReadonly(this.remoteFormStatus))
          if (keepRemoteDraft) {
            fresh.formId = this.remoteFormId
            fresh.formStatus = this.remoteFormStatus
            fresh.formVersion = this.remoteVersion
          } else {
            this.remoteFormId = ''
            this.remoteFormStatus = ''
            this.remoteVersion = ''
          }

          this.model = fresh
          this.draftRevision += 1

          if (keepRemoteDraft) {
            this.persistDraft(true, { skipRevisionBump: true })
          } else {
            this.clearDraft()
          }

          uni.showToast({ title: `已清空${formName}内容`, icon: 'none' })
          return true
        } finally {
          this.clearing = false
        }
      },

      /* ---------------- 提交（真提交） ---------------- */

/** 提交并流转：POST /inspectionForm/submit。 */
      async onSubmit() {
        this.flushDraft()
        if (this.sessionVersion !== getSessionVersion()) return
        if (!this.formKey || this.submitting || this.formReadonly) return
        // 前置检查含**确认弹窗**（周期一致性 / 汇总前置），在途时再点一次会开出第二个弹窗
        if (this.preSubmitBusy) return
        this.preSubmitBusy = true

        try {
          await this.doSubmit()
        } finally {
          this.preSubmitBusy = false
        }
      },

      /** onSubmit 的实体（拆出来只为让 preSubmitBusy 的 try/finally 包住所有提前返回） */
      async doSubmit() {
        const linkError = this.resolveLinkError()
        if (linkError) {
          this.notify(linkError)
          return
        }

        if (this.gateLocked) {
          this.notify(this.gateLockedReason || '当前不满足填写条件，请先完成前置环节')
          return
        }

        // ① 周巡表专属的两道**软闸门**（固定检查点日检表的未处理点位在下方 validateSafetyForm 中做全覆盖强校验）
        if (!(await this.confirmPeriodAlignment())) return
        if (!(await this.confirmAggregateReady())) return
        if (this.sessionVersion !== getSessionVersion()) return

        // ② 客户端校验：报**全部**问题，不让用户逐轮试错
        if (this.formKey === FORM_KEY.DAILY) {
          syncZeroReportPlaceholderRows(this.model)
        }
        const errors = validateSafetyForm(this.formKey, this.model, { roleKey: this.activeFormRoleKey })
        if (errors.length) {
          this.showFormErrors(errors)
          return
        }

        // ③ 空表拦截：一张什么都没填的表提交上去，只会在记录里多一条无内容的空表
        if (isSafetyFormBlank(this.model)) {
          this.notify('请先填写表格内容')
          return
        }

        // ④ 序列化：产出后端要的 contentJson（含派生 issues[]）
        const contentJson = serializeSafetyForm(this.formKey, this.model)
        if (!contentJson) {
          // 序列化失败时**绝不能**把空串提交上去 —— 那会让服务端落一条空记录
          this.notify('表格内容无法提交，请重试或联系管理员')
          return
        }
        this.warnUnrecognizedStatus()

        this.submitting = true
        uni.showLoading({ title: '提交中...', mask: true })

        let result = null
        let sentPayload = null
        try {
          // 不传 silent：后端 code:500 的文案由 utils/request.js 直显，前端不吞不改写
          sentPayload = this.buildWritePayload(contentJson)
          result = await submitInspectionForm(sentPayload)
        } catch (error) {
          uni.hideLoading()
          this.submitting = false
          if (this.sessionVersion !== getSessionVersion() || (error && error.sessionChanged)) return
          console.error('[safety-form-page] 提交失败:', error)
          // 明确的客户端业务拒绝允许修正正文；网络错误和服务端异常保留重试身份。
          const code = Number(error && (error.bizCode || error.statusCode))
          if (this.formKey === FORM_KEY.DAILY && code >= 400 && code < 500 && code !== 408 && code !== 429) {
            delete this.model.clientSubmissionId
            delete this.model.clientSubmissionContent
          }
          this.persistDraft(true)
          if (error && error.localDraftFailed) {
            this.notify(error.message)
            return
          }
          // ★ 409 冲突不是"提交失败"，是"你手上的版本已经过期"。
          //   与详情页 handleWriteConflict 同一处理：重取最新状态 + 明确提示，
          //   否则草稿里留着旧 version，用户重试一次必然再撞一次。
          if (isFormWriteConflict(error)) {
            this.handleSubmitConflict()
            return
          }
          // 业务错误（带 bizCode）的文案 request.js 已 toast 过，这里只兜底网络层，
          // 否则会出现一前一后两条提示
          if (!error || !error.bizCode) this.notify('提交失败，内容仍保存在本机草稿中')
          return
        }

        uni.hideLoading()
        this.submitting = false
        if (this.sessionVersion !== getSessionVersion()) return

        if (this.formKey === FORM_KEY.DAILY && result && (
            (result.clientSubmissionId && result.clientSubmissionId !== sentPayload.clientSubmissionId)
            || (result.duplicated === true && result.clientSubmissionId !== sentPayload.clientSubmissionId))) {
          // 旧后端按天去重会返回另一张表；保住本次草稿，不能当成提交成功清掉。
          this.persistDraft(true)
          this.alert({ title: '未确认本次提交', content: '服务器返回了其他提交的记录或不完整的重复回执。请核对「我的记录」，本次草稿已保留；同日多张需要后端支持。', tone: 'warning' })
          return
        }
        if (!this.readId(result && result.formId)
            || [FORM_STATUS.SUBMITTED, FORM_STATUS.CONFIRMED, FORM_STATUS.ARCHIVED].indexOf(this.readStatus(result && result.formStatus)) === -1) {
          // 多张并存时不能拿「当天最新一张」猜测本次提交结果。
          this.persistDraft(true)
          this.alert({ title: '提交回执不完整', content: '请先到「我的记录」核对本次提交。当前草稿已保留，核对前请勿新建另一份重复提交。', tone: 'warning' })
          return
        }
        if (this.formKey === FORM_KEY.DAILY && this.dailyContentFingerprint(serializeSafetyForm(this.formKey, this.model))
            !== this.dailyContentFingerprint(sentPayload.contentJson)) {
          // 已确认的是先前发送的快照。后续修改作为新草稿保留，不能被旧回执清除。
          this.linkTaskId = ''
          this.linkTaskFormKey = ''
          this.remoteFormId = ''
          this.remoteFormStatus = ''
          this.remoteVersion = ''
          for (const key of ['formId', 'formStatus', 'formVersion', 'clientSubmissionId', 'clientSubmissionContent']) delete this.model[key]
          this.persistDraft(true)
          this.alert({ title: '上次提交已确认', content: '上次发送的表已提交。之后的修改已作为新草稿保留，请核对后再次提交。', tone: 'warning' })
          return
        }
        this.applyWriteResult(result)
        // ⑤ 提交成功才清草稿 —— 本文件头第 2 条约束到这里才真正落地
        this.clearDraft()
        if (typeof notifyCheckRowsRefresh === 'function') notifyCheckRowsRefresh()
        this.showSubmitResult(result)
      },

      /**
       * 提交时的乐观锁冲突：重取服务端最新状态与版本，再让用户核对后重提。
       * ★ 不重新提交、也不自动覆盖 —— 冲突意味着别人已经改过，自动重发会静默吞掉对方的修改。
       */
      async handleSubmitConflict() {
        const formId = this.remoteFormId
        if (!formId) {
          this.alert({ title: '记录发生冲突', content: '请到「我的记录」核对本次提交，当前草稿已保留。', tone: 'warning' })
          return
        }
        const seq = ++this.hydrateSeq
        this.hydrating = true
        try {
          const detail = await getInspectionFormDetail(formId, { silent: true })
          if (seq !== this.hydrateSeq || this.sessionVersion !== getSessionVersion()) return
          let parsed = parseSafetyForm(this.formKey, detail && detail.contentJson)
          if (!parsed && this.formKey === FORM_KEY.DAILY && detail && Array.isArray(detail.scopePoints) && detail.scopePoints.length > 0) {
            parsed = createSafetyFormModel(FORM_KEY.DAILY)
          }
          const version = this.readId(detail && detail.version)
          const status = this.readStatus(detail && detail.formStatus)
          if (!parsed || !version || !status || this.readId(detail.formId || detail.id) !== formId) {
            throw new Error('表单详情不完整')
          }
          if (this.formKey === FORM_KEY.DAILY) {
            applyScopeSnapshotToDailyModel(parsed, detail, { roleKey: this.activeFormRoleKey })
          }
          this.remoteFormId = formId
          this.remoteFormStatus = status
          this.remoteVersion = version
          this.model = Object.assign(parsed, { formId, formStatus: status, formVersion: version })
          delete this.model.clientSubmissionId
          delete this.model.clientSubmissionContent
          this.remoteContentPending = false
          this.persistDraft(true)
          this.alert({ title: '内容已更新', content: '已加载这份记录的最新内容，请核对后再提交。', tone: 'warning' })
        } catch (error) {
          if (seq === this.hydrateSeq && this.sessionVersion === getSessionVersion()) {
            this.alert({ title: '未能加载最新记录', content: '当前草稿和版本已保留，请稍后重试或到「我的记录」核对。', tone: 'warning' })
          }
        } finally {
          if (seq === this.hydrateSeq) this.hydrating = false
        }
      },

      /**
       * 周巡表软闸门①：报告周期是否就是**本周**。
       * 跨周时 ensurePeriodFresh 允许「继续填写原表」，此时直接提交会把上一周的模型
       * 按上一周的 reportStart 入库，与后端判定的周窗口错位。
       * @returns {Promise<boolean>} true = 继续提交
       */
      async confirmPeriodAlignment() {
        if (this.formKey !== 'weekly') return true
        const expected = periodKey(this.formKey)
        const start = String((this.model && this.model.reportStart) || '').trim()
        // 周期没填（校验层会拦）或恰好就是本周 → 无需询问
        if (!expected || !start || start === expected) return true
        return this.confirmAsync({
          title: '报告周期与本周不一致',
          content: `本表报告周期从 ${start} 起，本周应为 ${expected} 起。继续提交将按本表填写的周期入库，是否继续？`,
          tone: 'warning',
          confirmText: '继续提交',
          cancelText: '先去改周期'
        })
      },

      /**
       * 周巡表软闸门②：是否已经汇总过本周日检表、以及是否还有未确认的日检表。
       * @returns {Promise<boolean>} true = 继续提交
       */
      async confirmAggregateReady() {
        if (this.formKey !== 'weekly') return true
        const model = this.model || {}
        const metricKeys = ['foundTotal', 'generalCount', 'majorCount', 'fixedOnSite', 'reportedPending', 'closedCount']
        const hasMetric = metricKeys.some(key => String(model[key] === undefined || model[key] === null ? '' : model[key]).trim() !== '')

        if (!hasMetric) {
          return this.confirmAsync({
            title: '尚未汇总本周日检表',
            content: '统计指标全部为空。可先点「一键填充」汇总本周已确认的日检表，再核对后提交。是否仍要提交？',
            tone: 'warning',
            confirmText: '仍要提交',
            cancelText: '先去一键填充'
          })
        }

        const pending = Number(this.pendingDailyCount) || 0
        if (pending > 0) {
          return this.confirmAsync({
            title: '仍有未确认的日检表',
            content: `本周还有 ${pending} 份日检表尚未确认，未计入本表。继续提交会让上报数字偏小，是否继续？`,
            tone: 'warning',
            confirmText: '仍要提交',
            cancelText: '返回核对'
          })
        }

        return true
      },

/** 保存到服务端（草稿）。 */
      async onSaveRemote() {
        if (!this.formKey || this.saving || this.formReadonly) return

        if (this.formKey === FORM_KEY.DAILY) {
          syncZeroReportPlaceholderRows(this.model)
        }

        if (isSafetyFormBlank(this.model)) {
          this.notify('请先填写表格内容')
          return
        }

        const contentJson = serializeSafetyForm(this.formKey, this.model)
        if (!contentJson) {
          this.notify('表格内容无法保存，请重试或联系管理员')
          return
        }

        this.saving = true
        uni.showLoading({ title: '保存中...', mask: true })

        let result = null
        try {
          result = await saveInspectionForm(this.buildWritePayload(contentJson))
        } catch (error) {
          uni.hideLoading()
          this.saving = false
          console.error('[safety-form-page] 服务端草稿保存失败:', error)
          if (!error || !error.bizCode) this.notify(error && error.localDraftFailed ? error.message : '保存失败，内容仍在本机草稿中')
          return
        }

        uni.hideLoading()
        this.saving = false
        this.applyWriteResult(result)
        this.persistDraft(true)

        this.alert({
          title: '已保存',
          content: '草稿已保存到服务器。',
          tone: 'success'
        })
      },

/**
 * 联动不变式校验：本表由任务带出时，提交的表必须与任务要求的一致。
       * @returns {string} '' = 通过；非空 = 给用户看的错误文案
 */
      resolveLinkError() {
        if (!this.linkTaskId) return ''
        const expected = String(this.linkTaskFormKey || '').trim()
        // 宿主页未提供任务要求的表 → 无以比对，跳过（不阻塞）
        if (!expected || !this.formKey || expected === this.formKey) return ''
        const target = getSafetyForm(expected)
        const targetName = target ? (target.title || target.name) : expected
        return `本任务要求填写「${targetName}」，与当前表格不一致，请返回任务重新进入`
      },

/** 组装写接口的请求体。 */
      dailyContentFingerprint(contentJson) {
        const data = JSON.parse(contentJson)
        for (const key of ['updatedAt', 'formId', 'formVersion', 'clientSubmissionId', 'clientSubmissionContent', 'removedRecordIds']) delete data[key]
        return JSON.stringify(data)
      },

      buildWritePayload(contentJson) {
        // 周/月表也要守住会话边界，不能只依赖日检表保存草稿时的校验。
        if (this.sessionVersion !== getSessionVersion()) throw createSessionChangedError()
        const payload = {
          formKey: this.formKey,
          // 提交身份。后端据此校验"当前账号是否具备该身份"，所以不能猜、不能写死
          submitRoleKey: this.activeFormRoleKey,
          contentJson
        }
        if (this.remoteFormId) payload.formId = this.remoteFormId
        if (this.linkTaskId) payload.taskId = String(this.linkTaskId)
        if (this.remoteVersion) payload.version = String(this.remoteVersion)
        if (this.formKey === FORM_KEY.DAILY) {
          // 同一草稿重试复用令牌；新建下一张时随模型重建。
          if (!this.model.clientSubmissionId) {
            this.model.clientSubmissionId = 'daily-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
          }
          if (!this.model.clientSubmissionContent) this.model.clientSubmissionContent = contentJson
          payload.contentJson = this.model.clientSubmissionContent
          if (!this.persistDraft(true)) {
            const error = new Error('本机草稿保存失败，请检查设备空间后再提交')
            error.localDraftFailed = true
            throw error
          }
          payload.clientSubmissionId = this.model.clientSubmissionId
        }
        return payload
      },

      /** 把写接口的返回落到本地：formId 必须留住，否则下次提交会再建一条 */
      applyWriteResult(result) {
        const data = result && typeof result === 'object' ? result : {}
        const formId = this.readId(data.formId)
        if (formId) {
          this.remoteFormId = formId
          // 同时写进 model：草稿是整个 model 一起落盘的，不写进去就恢复不了
          this.model.formId = formId
        }
        const status = this.readStatus(data.formStatus)
        if (status) {
          this.remoteFormStatus = status
          this.model.formStatus = status
        }
        const version = this.readId(data.version)
        if (version) {
          this.remoteVersion = version
          this.model.formVersion = version
        }
      },

/** 提交结果的三种呈现（与 pages/safety/formDetail 的确认结果同一套口径）。 */
      showSubmitResult(result) {
        const data = result && typeof result === 'object' ? result : {}

        if (data.duplicated === true) {
          if (this.formKey === FORM_KEY.DAILY && data.clientSubmissionId === this.model.clientSubmissionId) {
            this.confirmToRecords('本次日检表已提交，请在「我的记录」中查看。')
            return
          }
          this.alert({
            title: this.formKey === FORM_KEY.DAILY ? '未新增提交记录' : '该周期已提交过',
            content: this.formKey === FORM_KEY.DAILY
              ? '服务器返回了已有记录。请在「我的记录」核对；若是当天新的一张，需后端支持同日多张，本次草稿已保留。'
              : '本次没有重复提交，可在「我的记录」中查看状态。',
            tone: 'warning'
          })
          return
        }

        // 提交即确认的表（日检表 / 周巡表）：别让用户去找一个不存在的"待确认"。
        // ★ 文案必须按**当前表名**生成：原先硬编码「日检表已提交」，周巡表并入同一口径后
        //   会输出"日检表已提交，状态为已确认"，把表名说错。
        if (submitsAsConfirmed(this.formKey)) {
          this.confirmToRecords(`${this.formShortName(this.formKey) || '表单'}已提交，状态为「已确认」，无需上级签字。`)
          return
        }

        if (!needsUpperConfirm(this.formKey)) {
          this.confirmToRecords('表单已提交，可在「我的记录」中查看状态。')
          return
        }

        const target = data.targetRoleName || this.expectedConfirmerName()
        if (target) {
          this.confirmToRecords(`已提交至「${target}」确认，确认后状态变为「已确认」。`)
          return
        }

        this.confirmToRecords(data.nextStepTip || '表单已提交。')
      },

      /** 跳到「我的记录」（提交后的闭环确认：让用户亲眼看到状态从草稿变成已提交） */
      goMyRecords() {
        uni.navigateTo({ url: '/pages/safety/my/index' })
      },

      /** 本表期望的确认人角色名（后端没回 targetRoleName 时用它兜底） */
      expectedConfirmerName() {
        const supervisorKey = getSupervisorRoleKey(this.activeFormRoleKey)
        const role = supervisorKey ? getSafetyRole(supervisorKey) : null
        return role ? role.name : ''
      },

      /**
       * 一键填充的取数窗口。
       * 周巡表用表里已填的报告周期（用户改过周期时不能还按当前自然周取数）；
       * 取不到返回 {}，由 utils/safety-daily-summary.js 回落到默认窗口。
       */
      aggregateRange() {
        if (this.formKey !== 'weekly') return {}
        const range = this.model || {}
        const start = String(range.reportStart || '').trim()
        const end = String(range.reportEnd || '').trim()
        if (!start || !end) return {}
        return { beginTime: `${start} 00:00:00`, endTime: `${end} 23:59:59` }
      },

/** 展示客户端校验结果。 */
      showFormErrors(errors) {
        const list = (Array.isArray(errors) ? errors : []).filter(item => item && item.message)
        if (!list.length) return
        if (list.length === 1) {
          this.notify(list[0].message)
          return
        }
        const head = list.slice(0, 3).map((item, index) => `${index + 1}. ${item.message}`)
        const more = list.length > 3 ? `\n…另有 ${list.length - 3} 处待完善` : ''
        this.alert({
          title: `请先完善 ${list.length} 处内容`,
          content: head.join('\n') + more,
          tone: 'warning'
        })
      },

/** 处置状态列「有文字但认不出」的行数提醒。 */
      warnUnrecognizedStatus() {
        const report = collectIssueReport(this.formKey, this.model)
        if (!report.warnings) return
        console.warn(`[safety-form-page] 有 ${report.warnings} 行的处置状态无法识别，已按「未整改」计入统计`)
      },

      /** formId 归一：非空字符串才算有值（0 / '0' 这类值不当主键） */
      readId(value) {
        if (value === undefined || value === null || value === '') return ''
        return String(value).trim()
      },

      /** formStatus 归一：同上，且**认不出的值原样保留**（不吞、不猜） */
      readStatus(value) {
        if (value === undefined || value === null || value === '') return ''
        return String(value).trim()
      },

      /* ---------------- 一键填充（汇总下级已提交表单） ---------------- */

      /**
       * 一键填充。
       *
       * 两条语义，按表区分：
       *  · 周巡表 / 月调度表 —— **指标汇总**：只取已确认的下级表，重算后覆盖本表；
       *  · 日检表 —— **逐行合并**（2026-11-17 新增）：把当天各网格员提交的检查记录
       *    逐行并入本表，判重后**追加**，不覆盖已填内容（覆盖会丢掉安全员自己的检查行）。
       */
      async onAggregateFromSub() {
        if (!this.formKey || this.aggregating) return
        if (!this.safetyForm) return
        const isDaily = this.formKey === 'daily'

        if (isDaily && this.model && this.model.scopeConfigured === true) {
          this.aggregating = true
          uni.showLoading({ title: '刷新总进度...', mask: true })
          try {
            const today = dayKey()
            const range = dayRange(today)
            const scopeRole = normalizeScopeRoleKey(this.activeFormRoleKey)
            const [scopeData, taskRes] = await Promise.all([
              getTodayChecklist({ date: today, roleKey: scopeRole }, { silent: true }),
              fetchCheckRows({ range, roleKey: this.activeFormRoleKey })
            ])
            const subSync = scopeRole === 'safety_officer' && typeof fetchSubordinateDailySync === 'function'
              ? await fetchSubordinateDailySync({
                  beginTime: range && range.beginTime,
                  endTime: range && range.endTime,
                  knownTaskRows: taskRes && taskRes.rows
                })
              : null
            uni.hideLoading()
            this.aggregating = false
            if (scopeData && scopeData.scopeConfigured === true) {
              const hasSub = Boolean(subSync && subSync.error !== true)
              const applied = applyScopeChecklistToDailyModel(this.model, scopeData, taskRes && taskRes.rows, {
                roleKey: this.activeFormRoleKey,
                subordinateRows: hasSub ? subSync.rows : undefined,
                subordinateZeroCheckpointIds: hasSub ? subSync.zeroReportCheckpointIds : undefined,
                subordinateZeroCheckpointTimes: hasSub ? subSync.zeroReportCheckpointTimes : undefined
              })
              const summary = applied.summary
              this.persistDraft(true)
              this.alert({
                title: '总进度已刷新',
                content: `共 ${summary.totalCount} 个负责检查点：已安全检查 ${summary.scannedCount} 个（有隐患 ${summary.scannedHazardCount} · 无隐患 ${summary.scannedSafeCount}），已选零报告 ${summary.zeroReportCount} 个，待检查 ${summary.pendingCount} 个。`,
                tone: 'success'
              })
              return
            }
          } catch (error) {
            uni.hideLoading()
            this.aggregating = false
            if (!isGridScopeUnsupportedError(error)) {
              console.error('[safety-form-page] 刷新总进度失败:', error)
              this.notify('刷新总进度失败，请稍后重试')
              return
            }
          }
        }

        // ① 已有内容 → 先确认（在请求之前，见上）。日检表是追加，提示语必须换掉"覆盖"
        if (!isSafetyFormBlank(this.model)) {
          const ok = await this.confirmAsync({
            title: isDaily ? '合并确认' : '覆盖确认',
            content: isDaily
              ? '将把各网格员今天提交的检查记录逐行并入本表（重复行自动跳过，已有内容保留），是否继续？'
              : '一键填充将覆盖当前已填写的内容，是否继续？'
          })
          if (!ok) return
        }

        this.aggregating = true
        uni.showLoading({ title: isDaily ? '正在合并...' : '正在填充...', mask: true })

        let data = null
        try {
          const range = this.aggregateRange()
          if (isDaily) {
            // 日检表没有"后端聚合"这条路：aggregate 接口的语义是指标汇总，
            // 一张按日生成的记录表不需要它，硬回退只会拿到空指标、把表清空。
            data = await fetchDailySummaryFromSubordinates({ ...range, enrichLiveTasks: true })
          } else {
            // 周巡表 ← 本周已确认的日检表；月调度表 ← 本月已确认的周巡表。
            // 周巡表优先用表里已填的报告周期（用户可能改了周期），取不到才用当前自然周。
            // 后端 aggregate 作为兜底通道：本地汇总抛出异常时才回退。
            data = this.formKey === 'monthly'
              ? await fetchMonthlySummaryFromSubordinates(range)
              : await fetchWeeklySummaryFromSubordinates(range)
          }
        } catch (error) {
          if (isDaily || this.formKey === FORM_KEY.WEEKLY) {
            uni.hideLoading()
            this.aggregating = false
            console.error('[safety-form-page] 读取日检汇总来源失败:', error)
            this.notify('未能完整读取日检表，当前内容已保留，请稍后重试')
            return
          }
          try {
            data = await aggregateInspectionForm({ formKey: this.formKey })
          } catch (fallbackError) {
            uni.hideLoading()
            this.aggregating = false
            console.error('[safety-form-page] 一键填充失败（本地与后端均失败）:', error, fallbackError)
            if (!fallbackError || !fallbackError.bizCode) this.notify('一键填充失败，请稍后重试')
            return
          }
        }

        uni.hideLoading()
        this.aggregating = false
        if (isDaily) this.applyDailyAggregate(data || {})
        else this.applyAggregate(data || {})
      },

      /**
       * 合并下级日检表：同任务更新为最新提交快照，无任务编号的补录不按文字合并。
       * @param {Object} data fetchDailySummaryFromSubordinates 的结果
       */
      applyDailyAggregate(data) {
        const source = Array.isArray(data && data.rows) ? data.rows : []
        const form = this.safetyForm
        if (!form) return
        const block = (form.blocks || []).find(item => item.type === 'table' && item.key)
        const key = block ? block.key : 'items'
        const existing = Array.isArray(this.model[key]) ? this.model[key] : []

        const merged = mergeDailySummaryRows(existing, source)
        const added = merged.added
        const skipped = merged.skipped
        const changed = merged.added + merged.updated
        if (changed) {
          this.model[key] = merged.rows
          syncZeroReportPlaceholderRows(this.model)
        }

        const formCount = Number(data && data.formCount) || 0
        const warnings = (Array.isArray(data && data.warnings) ? data.warnings : [])
          .filter(item => item !== undefined && item !== null && String(item).trim() !== '')
        if (merged.overflow) warnings.push(`表格已达行数上限，另有 ${merged.overflow} 行未并入。`)
        if (merged.updated) warnings.push(`已同步 ${merged.updated} 条任务的最新提交状态。`)
        if (changed) this.persistDraft(true)

        if (warnings.length) {
          const head = warnings.slice(0, 3).map((text, index) => `${index + 1}. ${text}`)
          const more = warnings.length > 3 ? `\n…另有 ${warnings.length - 3} 条` : ''
          this.alert({
            title: changed ? '合并完成' : '暂无需要合并的记录',
            content: `${added ? `已并入 ${added} 行（来源 ${formCount} 份网格员日检表），请核对后提交。` : ''}\n${head.join('\n')}${more}`.trim(),
            tone: changed ? 'success' : 'warning'
          })
          return
        }

        if (!added) {
          this.alert({
            title: '暂无需要合并的记录',
            content: formCount
              ? `已读取 ${formCount} 份网格员日检表，其中 ${skipped} 行与本表已有内容重复，未重复添加。`
              : '今天暂无网格员提交的日检表（草稿不计入），请手工填写或稍后再试。',
            tone: 'warning'
          })
          return
        }

        this.alert({
          title: '合并完成',
          content: `已并入 ${added} 行（来源 ${formCount} 份网格员日检表）${skipped ? `，跳过重复 ${skipped} 行` : ''}。请核对后提交。`,
          tone: 'success'
        })
      },

/** 把一键填充结果写进模型。只写 schema 里存在的键 */
      applyAggregate(data) {
        const form = this.safetyForm
        if (!form) return

        const metricKeys = []
        const tableBlocks = []
        const textareaKeys = []
        ;(form.blocks || []).forEach(block => {
          if (block.type === 'metrics') {
            (block.items || []).forEach(item => {
              // computed 列（整改完成率）由 computeFieldMap 自动算，写进去只会被覆盖
              if (item.inputType !== 'computed') metricKeys.push(item.key)
            })
          }
          if (block.type === 'table' && block.key) tableBlocks.push(block)
          if (block.type === 'textarea' && block.key) textareaKeys.push(block.key)
        })

        const metrics = (data && data.metrics) || {}
        let filled = 0

        metricKeys.forEach(key => {
          const raw = metrics[key]
          if (raw === undefined || raw === null) return
          const value = String(raw).trim()
          if (!value) return
          this.model[key] = value
          filled += 1
        })

        const fieldKeys = []
        ;(form.blocks || []).forEach(block => {
          if (block.type !== 'fields') return
          ;(block.fields || []).forEach(field => {
            if (field.labelHidden) return
            if (field.inputType === 'sign') return
            fieldKeys.push(field.key)
          })
        })
        const fields = (data && data.fields) || {}
        fieldKeys.forEach(key => {
          const raw = fields[key]
          if (raw === undefined || raw === null) return
          const value = String(raw).trim()
          if (!value) return
          this.model[key] = value
        })

        // 整段文本（月调度表：本月形势分析）——同样只写 schema 里存在的块
        const texts = (data && data.texts) || {}
        textareaKeys.forEach(key => {
          const raw = texts[key]
          if (raw === undefined || raw === null) return
          const value = String(raw).trim()
          if (!value) return
          this.model[key] = value
          filled += 1
        })

        // 明细行：契约里汇总结果放在 issues[]（周巡表的问题清单块 key 正是 'issues'）
        const sourceRows = Array.isArray(data && data.issues) ? data.issues : []
        const targetBlock = tableBlocks.find(block => block.key === 'issues') || tableBlocks[0] || null
        if (targetBlock && sourceRows.length) {
          const mapped = sourceRows
            .map(row => this.mapAggregateRow(targetBlock, row))
            .filter(row => row !== null)
          if (mapped.length) {
            // ★ 整块替换而不是追加：再次点击一键填充时，需要反映"当前已确认表单"的全集，
            //   追加会让上一轮的旧行残留，表格越填越长。
            this.model[targetBlock.key] = mapped
            filled += mapped.length
          }
        }

        const sourceCount = data && data.sourceCount
        const hasCount = typeof sourceCount === 'number' && Number.isFinite(sourceCount)
        // ★ 记下「未确认份数」：提交周巡表前要用它做二次确认（见 confirmAggregateReady）。
        //   填完就不再用别的途径去数，避免两处口径不一致。
        const pendingCount = Number(data && data.pendingCount)
        this.pendingDailyCount = Number.isFinite(pendingCount) && pendingCount > 0 ? pendingCount : 0
        const warnings = (Array.isArray(data && data.warnings) ? data.warnings : [])
          .filter(item => item !== undefined && item !== null && String(item).trim() !== '')

        // ★ 来源 / 未确认双计数：只报"来源 X 份"会让读者以为已经全了
        const sourceText = hasCount ? `来源 ${sourceCount} 份已确认日检表` : '已确认的日检表'
        const pendingText = this.pendingDailyCount > 0
          ? `；另有 ${this.pendingDailyCount} 份未确认，未计入`
          : ''

        // ② warnings 优先：它解释"为什么数字是这样"。与结果提示合成一次弹窗，避免连弹两个。
        if (warnings.length) {
          const head = warnings.slice(0, 3).map((text, index) => `${index + 1}. ${text}`)
          const more = warnings.length > 3 ? `\n…另有 ${warnings.length - 3} 条` : ''
          this.alert({
            title: filled ? '一键填充完成' : '暂无可填充内容',
            content: `${filled ? `已填入本表（${sourceText}${pendingText}），请核对后提交。` : ''}\n${head.join('\n')}${more}`.trim(),
            tone: filled ? 'success' : 'warning'
          })
          return
        }

        if (!filled) {
          const scope = this.formKey === 'monthly' ? '本月' : '本周期'
          this.alert({
            title: '暂无可填充内容',
            content: `${scope}暂无已确认的下级表单${hasCount && sourceCount > 0 ? `（来源 ${sourceCount} 份）` : ''}，请手工填写。`,
            tone: 'warning'
          })
          return
        }

        this.alert({
          title: '一键填充完成',
          content: `已从${sourceText}填入本表${pendingText}，请核对后提交。`,
          tone: 'success'
        })
      },

/** 汇总返回的一行 → 本表的表格行（按**列 key** 映射）。 */
      mapAggregateRow(block, row) {
        if (!row || typeof row !== 'object') return null
        const mapped = createTableRow(block)
        let hasValue = false

        ;(block.columns || []).forEach(col => {
          const raw = row[col.key]
          if (raw === undefined || raw === null) return
          let value = String(raw).trim()
          if (!value) return
          if (col.inputType === 'select') {
            const normalized = col.key === 'level' ? normalizeHazardLevel(value) : normalizeIssueStatus(value)
            if (normalized) value = normalized
          }
          mapped[col.key] = value
          hasValue = true
        })

        return hasValue ? mapped : null
      },

      /* ---------------- 导出 Excel ---------------- */

/** 把当前填写内容导出为 .xlsx。 */
      async onExportExcel() {
        if (!this.formKey || this.exporting) return

        if (isSafetyFormBlank(this.model)) {
          uni.showToast({ title: '请先填写表格内容', icon: 'none' })
          return
        }

        this.exporting = true
        uni.showLoading({ title: '正在生成 Excel...', mask: true })
        try {
          // 导出前把草稿落一次盘，保证"文件内容"与"本机草稿"一致
          this.persistDraft(true)
          const result = await exportSafetyFormExcel(this.formKey, this.model, {
            roleName: this.safetyRoleName
          })
          uni.hideLoading()
          this.alert({
            title: result.ok ? '导出完成' : '导出未完成',
            content: result.message,
            tone: result.ok ? 'success' : 'warning'
          })
        } catch (error) {
          uni.hideLoading()
          console.error('[safety-form-page] 导出 Excel 失败:', error)
          uni.showToast({ title: '导出失败，请稍后重试', icon: 'none' })
        } finally {
          this.exporting = false
        }
      },

      /* ---------------- 导出 / 复制 ---------------- */

      onCopyText() {
        const text = formatSafetyFormText(this.formKey, this.model)
        if (!text) {
          uni.showToast({ title: '暂无内容可复制', icon: 'none' })
          return
        }
        uni.setClipboardData({
          data: text,
          success: () => uni.showToast({ title: '内容已复制', icon: 'success' }),
          fail: () => uni.showToast({ title: '复制失败', icon: 'none' })
        })
      },

      /** 当前登录用户 ID（草稿键的账号隔离段；取不到返回空串，由调用方回落 'na'） */
      currentUserId() {
        try {
          const store = useUserStore()
          return String((store && store.id) || '')
        } catch (e) {
          return ''
        }
      },

      /* ---------------- 工具 ---------------- */

      /** 统一确认框（AppDialog 宿主不在本组件上时由调用层回落到页面宿主） */
      confirmAsync({ title, content, tone = 'warning', confirmText = '确定', cancelText = '取消' }) {
        return openDialog(this, {
          title,
          content,
          mode: 'confirm',
          tone,
          confirmText,
          cancelText
        }).then(res => res.confirm === true)
      },

      /** 统一提示框（单键） */
      alert({ title, content, tone = 'primary', confirmText = '知道了' }) {
        return openDialog(this, {
          title,
          content,
          mode: 'alert',
          showCancel: false,
          tone,
          confirmText
        })
      },

      /** 提交结果：「去我的记录 / 留在此页」 */
      confirmToRecords(content) {
        openDialog(this, {
          title: '已提交',
          content,
          mode: 'confirm',
          tone: 'success',
          confirmText: '去我的记录',
          cancelText: '留在此页'
        }).then(res => {
          if (res.confirm) this.goMyRecords()
        })
      },

      notify(title) {
        uni.showToast({ title, icon: 'none' })
      }
    }
  }
}
