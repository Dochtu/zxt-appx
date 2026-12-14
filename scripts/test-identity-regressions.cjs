// Run with node --experimental-vm-modules --no-warnings --test scripts/test-identity-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')

function createIdentityRuntime(options = {}) {
  const storageMap = new Map()
  const requests = []
  const modules = new Map()

  const uni = {
    getStorageSync: key => (storageMap.has(key) ? storageMap.get(key) : ''),
    setStorageSync: (key, val) => { storageMap.set(key, val) },
    removeStorageSync: key => { storageMap.delete(key) },
    getStorageInfoSync: () => ({ keys: Array.from(storageMap.keys()) }),
    request(reqOptions) {
      requests.push(reqOptions)
      if (typeof options.onRequest === 'function') {
        options.onRequest(reqOptions)
      }
      return {}
    },
    showToast() {},
    reLaunch() {},
    redirectTo() {},
    hideLoading() {},
    $emit() {}
  }

  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    uni
  })

  function mockModule(spec, values) {
    modules.set(spec, new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value)
    }, { context }))
  }

  mockModule('vue', {
    reactive: value => value,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } })
  })
  mockModule('pinia', {
    defineStore: (_, setup) => setup
  })
  mockModule('@/utils/push', {
    bindPushClientId: async () => {},
    unbindPushClientId: async () => {}
  })
  mockModule('@/utils/remember-login', {
    clearRememberedLogin() {}
  })
  mockModule('@/utils/app-dialog', {
    resetDialog() {}
  })

  function resolvePath(spec, from) {
    if (spec.startsWith('@/')) {
      return path.join(root, spec.slice(2))
    }
    return path.resolve(path.dirname(from), spec)
  }

  function loadSource(filePath) {
    let target = filePath
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      if (fs.existsSync(target + '.js')) target = target + '.js'
      else if (fs.existsSync(path.join(target, 'index.js'))) target = path.join(target, 'index.js')
    }
    const key = path.resolve(target)
    if (modules.has(key)) return modules.get(key)
    const code = fs.readFileSync(key, 'utf8')
    const mod = new vm.SourceTextModule(code, {
      context,
      identifier: key
    })
    modules.set(key, mod)
    return mod
  }

  async function moduleOf(spec) {
    const startPath = spec.startsWith('@/') ? resolvePath(spec, root) : path.resolve(root, spec)
    const entry = loadSource(startPath)
    if (entry.status === 'unlinked') {
      await entry.link((specifier, referencingModule) => {
        if (modules.has(specifier)) return modules.get(specifier)
        const resolved = resolvePath(specifier, referencingModule.identifier)
        return loadSource(resolved)
      })
    }
    if (entry.status !== 'evaluated') {
      await entry.evaluate()
    }
    return entry.namespace
  }

  return {
    uni,
    storageMap,
    requests,
    mockModule,
    moduleOf
  }
}

test('single-unit login sends clientid header and stores tokens', async () => {
  const runtime = createIdentityRuntime({
    onRequest(req) {
      if (req.url.endsWith('/auth/login')) {
        req.success({
          statusCode: 200,
          data: {
            code: 200,
            data: {
              access_token: 'acc-single',
              refresh_token: 'ref-single'
            }
          }
        })
      }
    }
  })

  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')
  const auth = await runtime.moduleOf('@/utils/auth')
  const store = useUserStore()

  const result = await store.login({ username: 'zhangsan', password: 'secret' })
  assert.equal(result.requireUnitSelection, false)
  assert.equal(result.token, 'acc-single')
  assert.equal(auth.getToken(), 'acc-single')
  assert.equal(auth.getRefreshToken(), 'ref-single')

  const loginReq = runtime.requests.find(r => r.url.endsWith('/auth/login'))
  assert.ok(loginReq)
  assert.equal(loginReq.method, 'POST')
  assert.ok(loginReq.header.clientid)
  assert.equal(loginReq.data.clientId, loginReq.header.clientid)
  assert.equal(loginReq.data.grantType, 'password')
})

test('multi-unit login pauses without writing tokens, caches unitIdentities on selectUnit, and preserves 64-bit deptId', async () => {
  const longDeptA = '900719925474099311'
  const longDeptB = '900719925474099312'
  const runtime = createIdentityRuntime({
    onRequest(req) {
      if (req.url.endsWith('/auth/login')) {
        req.success({
          statusCode: 200,
          data: {
            code: 200,
            data: {
              requireUnitSelection: true,
              preAuthToken: 'pre-token-001',
              unitIdentities: [
                {
                  deptId: longDeptA,
                  deptName: '计算机学院',
                  positions: ['安全总监', '安全员', '安全员'],
                  roleNames: ['普通角色']
                },
                {
                  deptId: longDeptB,
                  deptName: '信息工程学院',
                  positions: ['第一责任人'],
                  roleNames: ['普通角色']
                }
              ]
            }
          }
        })
      } else if (req.url.endsWith('/auth/login/select-unit')) {
        req.success({
          statusCode: 200,
          data: {
            code: 200,
            data: {
              access_token: 'acc-unit-201',
              refresh_token: 'ref-unit-201'
            }
          }
        })
      }
    }
  })

  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')
  const auth = await runtime.moduleOf('@/utils/auth')
  const store = useUserStore()

  const step1 = await store.login({ username: 'zhangsan', password: 'secret' })
  assert.equal(step1.requireUnitSelection, true)
  assert.equal(step1.preAuthToken, 'pre-token-001')
  assert.equal(step1.unitIdentities.length, 2)
  assert.equal(step1.unitIdentities[0].deptId, longDeptA)
  assert.deepEqual(Array.from(step1.unitIdentities[0].positions), ['安全总监', '安全员'])
  assert.equal(auth.getToken(), '')
  assert.equal(store.token.value, '')

  const token = await store.selectUnit({
    preAuthToken: step1.preAuthToken,
    deptId: longDeptA,
    unitIdentities: step1.unitIdentities
  })
  assert.equal(token, 'acc-unit-201')
  assert.equal(auth.getToken(), 'acc-unit-201')
  assert.equal(auth.getRefreshToken(), 'ref-unit-201')
  assert.equal(store.deptId.value, longDeptA)
  assert.equal(store.deptName.value, '计算机学院')
  assert.equal(store.unitIdentities.value.length, 2)
  assert.equal(store.canSwitchUnit.value, true)

  const selectReq = runtime.requests.find(r => r.url.endsWith('/auth/login/select-unit'))
  assert.ok(selectReq)
  assert.equal(selectReq.method, 'POST')
  assert.equal(selectReq.data.preAuthToken, 'pre-token-001')
  assert.equal(selectReq.data.deptId, longDeptA)
  assert.equal(selectReq.header.clientid, selectReq.data.clientId)
})

test('selectUnit failure keeps token empty and surfaces server error message', async () => {
  const runtime = createIdentityRuntime({
    onRequest(req) {
      if (req.url.endsWith('/auth/login/select-unit')) {
        req.success({
          statusCode: 200,
          data: {
            code: 500,
            msg: '单位选择凭证已失效，请重新登录'
          }
        })
      }
    }
  })

  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')
  const auth = await runtime.moduleOf('@/utils/auth')
  const store = useUserStore()

  await assert.rejects(
    () => store.selectUnit({ preAuthToken: 'expired-token', deptId: '201' }),
    err => err && err.message === '单位选择凭证已失效，请重新登录'
  )
  assert.equal(auth.getToken(), '')
  assert.equal(store.token.value, '')
})

test('getInfo persists dept and unitIdentities via storage whitelist and clearLoginState resets them', async () => {
  const runtime = createIdentityRuntime({
    onRequest(req) {
      if (req.url.endsWith('/system/user/getInfo')) {
        req.success({
          statusCode: 200,
          data: {
            code: 200,
            data: {
              user: {
                userId: '1001',
                nickName: '张三',
                deptId: '201',
                deptName: '计算机学院'
              },
              roles: ['safety_director'],
              permissions: ['safety:form:view'],
              unitIdentities: [
                { deptId: '201', deptName: '计算机学院', positions: ['安全总监'], roleNames: ['普通角色'] },
                { deptId: '202', deptName: '信息工程学院', positions: ['第一责任人'], roleNames: ['普通角色'] }
              ]
            }
          }
        })
      }
    }
  })

  const auth = await runtime.moduleOf('@/utils/auth')
  const session = await runtime.moduleOf('@/utils/session')
  const storage = (await runtime.moduleOf('@/utils/storage')).default
  const constant = (await runtime.moduleOf('@/utils/constant')).default
  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')

  auth.setCredentials('acc-1', 'ref-1')
  const store = useUserStore()
  await store.getInfo()

  assert.equal(store.deptId.value, '201')
  assert.equal(store.deptName.value, '计算机学院')
  assert.equal(store.unitIdentities.value.length, 2)
  assert.equal(store.canSwitchUnit.value, true)
  assert.equal(store.currentUnitIdentity.value.deptName, '计算机学院')
  assert.equal(store.accountRoleKey.value, 'safety_director')
  assert.equal(store.activeIdentityLabel.value, '安全总监')
  assert.equal(storage.get(constant.deptId), '201')
  assert.equal(storage.get(constant.deptName), '计算机学院')
  assert.equal(storage.get(constant.unitIdentities).length, 2)

  session.clearLoginState()
  assert.equal(store.deptId.value, '')
  assert.equal(store.deptName.value, '')
  assert.equal(store.unitIdentities.value.length, 0)
  assert.equal(storage.get(constant.deptId), '')
  assert.equal(storage.get(constant.unitIdentities), '')
})

test('switchUnit blocks same-unit switch, supports token rotation and in-place session switch, and preserves state on failure', async () => {
  let currentDeptId = '201'
  let currentDeptName = '计算机学院'
  let currentRole = 'safety_director'
  let switchMode = 'rotate'

  const unitList = [
    { deptId: '201', deptName: '计算机学院', positions: ['安全总监'], roleNames: ['普通角色'] },
    { deptId: '202', deptName: '信息工程学院', positions: ['第一责任人'], roleNames: ['普通角色'] },
    { deptId: '203', deptName: '机械学院', positions: ['安全员'], roleNames: ['普通角色'] }
  ]

  const runtime = createIdentityRuntime({
    onRequest(req) {
      if (req.url.endsWith('/system/user/getInfo')) {
        req.success({
          statusCode: 200,
          data: {
            code: 200,
            data: {
              user: { userId: '1001', nickName: '张三', deptId: currentDeptId, deptName: currentDeptName },
              roles: [currentRole],
              permissions: [],
              unitIdentities: unitList
            }
          }
        })
      } else if (req.url.endsWith('/auth/switch-unit')) {
        const target = req.data && req.data.deptId
        if (target === '999') {
          req.success({ statusCode: 200, data: { code: 403, msg: '无权切换至该单位' } })
          return
        }
        if (target === '202') {
          currentDeptId = '202'
          currentDeptName = '信息工程学院'
          currentRole = 'primary_responsible'
        } else if (target === '203') {
          currentDeptId = '203'
          currentDeptName = '机械学院'
          currentRole = 'safety_officer'
        }
        if (switchMode === 'rotate') {
          req.success({
            statusCode: 200,
            data: {
              code: 200,
              data: {
                access_token: 'acc-switched-' + target,
                refresh_token: 'ref-switched-' + target
              }
            }
          })
        } else {
          req.success({
            statusCode: 200,
            data: { code: 200, msg: '操作成功', data: {} }
          })
        }
      }
    }
  })

  const auth = await runtime.moduleOf('@/utils/auth')
  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')

  auth.setCredentials('acc-initial', 'ref-initial')
  const store = useUserStore()
  await store.getInfo()

  await assert.rejects(
    () => store.switchUnit('201'),
    err => err && err.message === '当前已处于该身份'
  )
  assert.equal(runtime.requests.filter(r => r.url.endsWith('/auth/switch-unit')).length, 0)

  const res1 = await store.switchUnit('202')
  assert.equal(res1.deptId, '202')
  assert.equal(res1.deptName, '信息工程学院')
  assert.equal(auth.getToken(), 'acc-switched-202')
  assert.equal(auth.getRefreshToken(), 'ref-switched-202')
  assert.equal(store.deptId.value, '202')
  assert.equal(store.accountRoleKey.value, 'first_responsible')
  assert.equal(store.activeIdentityLabel.value, '第一责任人')

  switchMode = 'inplace'
  const res2 = await store.switchUnit('203')
  assert.equal(res2.deptId, '203')
  assert.equal(auth.getToken(), 'acc-switched-202')
  assert.equal(store.deptName.value, '机械学院')
  assert.equal(store.accountRoleKey.value, 'safety_officer')

  await assert.rejects(
    () => store.switchUnit('999'),
    err => err && err.message === '无权切换至该单位'
  )
  assert.equal(store.deptId.value, '203')
  assert.equal(auth.getToken(), 'acc-switched-202')
})

test('unit helper builds options with fallback and role helpers accept standard/school aliases', async () => {
  const runtime = createIdentityRuntime()
  const identity = await runtime.moduleOf('@/utils/safety-identity')
  const roles = await runtime.moduleOf('@/utils/safety-role')
  const forms = await runtime.moduleOf('@/utils/safety-forms')

  const fallbackOptions = identity.buildUnitSwitchOptions([], '201', '计算机学院')
  assert.equal(fallbackOptions.length, 1)
  assert.equal(fallbackOptions[0].deptId, '201')
  assert.equal(fallbackOptions[0].isCurrent, true)

  const multiOptions = identity.buildUnitSwitchOptions(
    [
      { deptId: '201', deptName: '计算机学院', positions: ['安全总监'], roleNames: ['普通角色'] },
      { deptId: '202', deptName: '信息工程学院', positions: ['第一责任人'], roleNames: ['普通角色'] }
    ],
    '202'
  )
  assert.equal(multiOptions.length, 2)
  assert.equal(multiOptions[0].isCurrent, false)
  assert.equal(multiOptions[1].isCurrent, true)
  assert.equal(identity.formatUnitPositions(multiOptions[1]), '第一责任人')

  const cases = [
    ['primary_responsible', 'first_responsible', 'monthly'],
    ['grid_member', 'network_inspector', 'daily'],
    ['school_primary_responsible', 'first_responsible', 'monthly'],
    ['school_safety_director', 'safety_director', 'weekly'],
    ['school_safety_officer', 'safety_officer', 'daily'],
    ['school_grid_member', 'network_inspector', 'daily']
  ]

  for (const [inputKey, expectedAppRole, expectedFormKey] of cases) {
    assert.equal(roles.resolveAccountRoleKey([inputKey]), expectedAppRole)
    assert.equal(forms.getFormByRoleKey(inputKey).key, expectedFormKey)
    assert.equal(forms.isFormOwnerRole(inputKey), true)
  }
})
