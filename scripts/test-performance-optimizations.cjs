// Run with E:\Node\node.exe --experimental-vm-modules --no-warnings --test scripts/test-performance-optimizations.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')

function createPerfRuntime(options = {}) {
  const memory = new Map()
  const requests = []
  const modules = new Map()
  const eventBus = new Map()
  const timers = new Map()
  let nextTimerId = 1
  const stats = {
    getStorageSync: 0,
    setStorageSync: 0,
    removeStorageSync: 0
  }
  const account = { id: 'U1', name: 'Test User' }

  const uniApi = {
    getStorageSync(key) {
      stats.getStorageSync += 1
      if (options.onGetStorageSync) return options.onGetStorageSync(key, memory)
      return memory.get(key) ?? ''
    },
    setStorageSync(key, value) {
      stats.setStorageSync += 1
      if (options.onSetStorageSync) return options.onSetStorageSync(key, value, memory)
      memory.set(key, structuredClone(value))
    },
    removeStorageSync(key) {
      stats.removeStorageSync += 1
      memory.delete(key)
    },
    getStorageInfoSync() {
      return { keys: [...memory.keys()] }
    },
    request(req) {
      requests.push(req)
      return {}
    },
    showToast() {},
    showLoading() {},
    hideLoading() {},
    reLaunch() {},
    redirectTo() {},
    $on(event, fn) {
      if (!eventBus.has(event)) eventBus.set(event, new Set())
      eventBus.get(event).add(fn)
    },
    $off(event, fn) {
      if (eventBus.has(event)) eventBus.get(event).delete(fn)
    },
    $emit(event, payload) {
      const listeners = eventBus.get(event)
      if (!listeners) return
      for (const fn of [...listeners]) fn(payload)
    }
  }

  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    setTimeout(fn, delay) {
      const id = nextTimerId++
      timers.set(id, { fn, delay })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    setInterval() {
      return 1
    },
    clearInterval() {},
    uni: uniApi
  })

  function mockModule(spec, values) {
    modules.set(
      spec,
      new vm.SyntheticModule(
        Object.keys(values),
        function () {
          for (const [k, v] of Object.entries(values)) this.setExport(k, v)
        },
        { context }
      )
    )
  }

  mockModule('vue', {
    reactive: value => value,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } })
  })
  mockModule('pinia', { defineStore: (_, setup) => setup })
  mockModule('@/store', { useUserStore: () => account })

  function load(spec, from = path.join(root, 'entry.js')) {
    if (modules.has(spec)) return modules.get(spec)
    let file = spec.startsWith('@/')
      ? path.join(root, spec.slice(2))
      : path.resolve(path.dirname(from), spec)
    if (!path.extname(file)) file += '.js'
    if (!modules.has(file)) {
      modules.set(
        file,
        new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
          context,
          identifier: file
        })
      )
    }
    return modules.get(file)
  }

  async function moduleOf(spec) {
    const mod = load(spec)
    if (mod.status === 'unlinked') {
      await mod.link(async (child, parent) => load(child, parent.identifier))
      await mod.evaluate()
    }
    return mod.namespace
  }

  function flushTimers() {
    const entries = [...timers.entries()]
    timers.clear()
    for (const [, entry] of entries) entry.fn()
  }

  return {
    memory,
    requests,
    stats,
    timers,
    account,
    uniApi,
    mockModule,
    moduleOf,
    flushTimers,
    resetStats() {
      stats.getStorageSync = 0
      stats.setStorageSync = 0
      stats.removeStorageSync = 0
    }
  }
}

const flushMicrotasks = () => new Promise(resolve => setImmediate(resolve))

test('auth credential cache serves 50 getToken calls with zero storage reads, invalidates on baseUrl change, and rolls back cleanly', async () => {
  let failNextSet = false
  const rt = createPerfRuntime({
    onSetStorageSync(key, value, memory) {
      if (failNextSet && key === 'App-Token') throw new Error('storage full')
      memory.set(key, structuredClone(value))
    }
  })
  const auth = await rt.moduleOf('@/utils/auth')
  const config = (await rt.moduleOf('@/config')).default

  auth.setCredentials('acc-token-1', 'ref-token-1')
  assert.equal(auth.getToken(), 'acc-token-1')

  rt.resetStats()
  for (let i = 0; i < 50; i += 1) {
    assert.equal(auth.getToken(), 'acc-token-1')
  }
  assert.equal(rt.stats.getStorageSync, 0)

  const originalBase = config.baseUrl
  config.baseUrl = 'https://other.invalid'
  assert.equal(auth.getToken(), '')
  assert.equal(auth.getRefreshToken(), '')

  config.baseUrl = originalBase
  auth.setCredentials('acc-token-2', 'ref-token-2')
  failNextSet = true
  assert.throws(() => auth.setCredentials('acc-token-3', 'ref-token-3'), /storage full/)
  failNextSet = false
  assert.equal(auth.getToken(), 'acc-token-2')
  assert.equal(auth.getRefreshToken(), 'ref-token-2')
})

test('notice-read caches dirty seq, emits NOTICE_DIRTY_EVENT, and reads storage once for 100 notices', async () => {
  const rt = createPerfRuntime()
  const auth = await rt.moduleOf('@/utils/auth')
  auth.setCredentials('A', 'A-ref')
  const noticeRead = await rt.moduleOf('@/utils/notice-read')

  let dirtyEvents = 0
  rt.uniApi.$on(noticeRead.NOTICE_DIRTY_EVENT, () => {
    dirtyEvents += 1
  })

  // Initial read hits storage, subsequent 50 reads hit memory cache
  assert.equal(noticeRead.readNoticeDirtySeq(), 0)
  rt.resetStats()
  for (let i = 0; i < 50; i += 1) {
    assert.equal(noticeRead.readNoticeDirtySeq(), 0)
  }
  assert.equal(rt.stats.getStorageSync, 0)

  noticeRead.bumpNoticeDirty()
  assert.equal(dirtyEvents, 1)
  rt.resetStats()
  const seq = noticeRead.readNoticeDirtySeq()
  assert.ok(seq > 0)
  assert.equal(rt.stats.getStorageSync, 0)

  rt.memory.set('storage_data', { user_id: 'U1' })
  rt.memory.set('notice_read_keys:U1', ['notice:1', 'notice:2', 'notice:3'])
  const notices = Array.from({ length: 100 }, (_, i) => ({ notifyId: String(i + 1) }))
  rt.resetStats()
  const unread = noticeRead.getUnreadNoticeCount(notices)
  assert.equal(unread, 97)
  // 1 read for storage_data (userId) + 1 read for notice_read_keys:U1 (plus 1 legacy check if empty, here non-empty so 0)
  assert.ok(rt.stats.getStorageSync <= 2, 'expected <=2 storage reads for 100 notices, got ' + rt.stats.getStorageSync)
})

test('userStore.getInfo deduplicates concurrent calls, batches storage writes, and keeps identical array refs', async () => {
  let apiCalls = 0
  let resolveApi
  const rt = createPerfRuntime()
  const auth = await rt.moduleOf('@/utils/auth')
  auth.setCredentials('T1', 'R1')
  rt.mockModule('@/api/login', {
    getInfo() {
      apiCalls += 1
      return new Promise(resolve => {
        resolveApi = resolve
      })
    },
    login() {},
    logout: async () => {},
    selectLoginUnit: async () => ({}),
    switchLoginUnit: async () => ({})
  })
  rt.mockModule('@/api/system/user', { cancelAccount: async () => {} })
  rt.mockModule('@/utils/push', { bindPushClientId: async () => {}, unbindPushClientId: async () => {} })
  rt.mockModule('@/utils/remember-login', { clearRememberedLogin() {} })

  const { useUserStore } = await rt.moduleOf('@/store/modules/user')
  const store = useUserStore()

  rt.resetStats()
  const p1 = store.getInfo()
  const p2 = store.getInfo()
  const p3 = store.getInfo()
  const p4 = store.getInfo()
  const p5 = store.getInfo()
  assert.equal(apiCalls, 1)

  const payload = {
    code: 200,
    data: {
      user: { userId: '100', nickName: 'Alice', deptId: '10', deptName: 'Dept A' },
      roles: ['safety_officer'],
      permissions: ['a:b'],
      unitIdentities: []
    }
  }
  resolveApi(payload)
  await Promise.all([p1, p2, p3, p4, p5])
  assert.equal(rt.stats.setStorageSync, 1)

  const rolesRefAfterFirst = store.roles.value
  const permsRefAfterFirst = store.permissions.value

  // maxAgeMs reuses recent response without network call
  const cachedRes = await store.getInfo({ maxAgeMs: 15000 })
  assert.equal(cachedRes, payload)
  assert.equal(apiCalls, 1)

  // Forced call with identical data keeps array references and does 0 storage writes
  rt.resetStats()
  const secondCall = store.getInfo({ force: true })
  assert.equal(apiCalls, 2)
  resolveApi(structuredClone(payload))
  await secondCall
  assert.equal(store.roles.value, rolesRefAfterFirst)
  assert.equal(store.permissions.value, permsRefAfterFirst)
  assert.equal(rt.stats.setStorageSync, 0)
})

test('safety-form-page debounces onFormChange writes, bumps draftRevision immediately, and flushes on visibility event', async () => {
  const rt = createPerfRuntime()
  const auth = await rt.moduleOf('@/utils/auth')
  auth.setCredentials('T1', 'R1')
  const forms = await rt.moduleOf('@/utils/safety-forms')
  const { flushPendingFormDrafts } = await rt.moduleOf('@/utils/app-visibility')
  rt.mockModule('@/api/inspectionForm', {
    saveInspectionForm() {},
    submitInspectionForm() {},
    aggregateInspectionForm() {},
    isFormWriteConflict: () => false,
    getSubordinateInspectionForms: async () => ({ rows: [] }),
    getMyInspectionForm: async () => ({ rows: [] }),
    getInspectionFormDetail: async () => ({ contentJson: '{}' })
  })
  const { createSafetyPageMixin } = await rt.moduleOf('@/utils/safety-form-page')
  const mixin = createSafetyPageMixin('safety_officer')
  const page = mixin.data()
  for (const [k, getter] of Object.entries(mixin.computed)) {
    Object.defineProperty(page, k, { get: getter.bind(page) })
  }
  for (const [k, method] of Object.entries(mixin.methods)) {
    page[k] = method.bind(page)
  }
  mixin.created.call(page)
  page.formKey = 'daily'
  page.model = forms.createSafetyFormModel('daily')

  const initialRev = page.draftRevision
  rt.resetStats()
  for (let i = 0; i < 20; i += 1) {
    page.model.items = [{ point: 'Point ' + i, problem: 'Hazard ' + i, status: '0' }]
    page.onFormChange()
  }
  page.model.inspectorSign = 'data:image/png;base64,ZmFrZS1zaWdu'
  page.onFormChange()

  assert.equal(rt.stats.setStorageSync, 0)
  assert.ok(page.draftRevision > initialRev)

  flushPendingFormDrafts()
  assert.equal(rt.stats.setStorageSync, 1)
  const saved = rt.memory.get(page.draftKey())
  assert.equal(saved.inspectorSign, 'data:image/png;base64,ZmFrZS1zaWdu')
  assert.equal(saved.items[0].point, 'Point 19')

  // Verify timer expiry also writes once when pending
  rt.resetStats()
  page.model.items = [{ point: 'Timer Point', problem: 'Timer Hazard', status: '0' }]
  page.onFormChange()
  assert.equal(rt.stats.setStorageSync, 0)
  rt.flushTimers()
  assert.equal(rt.stats.setStorageSync, 1)
  assert.equal(rt.memory.get(page.draftKey()).items[0].point, 'Timer Point')
  await flushMicrotasks()
  mixin.beforeUnmount.call(page)
})

test('checkpoint-matcher searches 1,500 checkpoints across 10 keywords under 50ms and reflects in-place mutations', async () => {
  const rt = createPerfRuntime()
  const { matchCheckpoints } = await rt.moduleOf('@/utils/checkpoint-matcher')

  const pool = Array.from({ length: 1500 }, (_, i) => ({
    checkpointId: String(i + 1),
    unitName: i % 2 === 0 ? '计算机学院' : '化学学院',
    buildingName: `理科群${(i % 15) + 1}号楼`,
    roomNum: `C${100 + (i % 400)}`,
    checkpointName: `实验室-${i + 1}`
  }))

  const keywords = ['理3', '计算机学院 C204', '理科群12号楼', '实验室-999', 'C350', '化学', '理10', 'C120', '计算机', '实验室-1499']

  // Warmup once, then measure 10 searches
  matchCheckpoints(pool, '理1', { limit: 30 })
  const start = performance.now()
  for (const kw of keywords) {
    const res = matchCheckpoints(pool, kw, { limit: 30 })
    assert.ok(res.length > 0, 'expected matches for ' + kw)
  }
  const elapsed = performance.now() - start
  assert.ok(elapsed < 50, `expected 10 searches over 1,500 checkpoints < 50ms, took ${elapsed.toFixed(2)}ms`)

  // Verify in-place mutation invalidates WeakMap cache via signature
  const target = pool[0]
  target.roomNum = 'Z9988'
  const mutatedMatches = matchCheckpoints(pool, 'Z9988', { limit: 10 })
  assert.equal(mutatedMatches.length, 1)
  assert.equal(mutatedMatches[0].checkpoint, target)
})
