const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const ROOT = path.resolve(__dirname, '..')

async function loadEsm(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath)
  const source = fs.readFileSync(fullPath, 'utf8')
  const context = vm.createContext({
    console,
    Promise,
    Set,
    Map,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    uni: mocks.uni
  })

  const cache = new Map()
  async function linker(specifier) {
    if (cache.has(specifier)) return cache.get(specifier)
    if (mocks[specifier]) {
      const m = new vm.SyntheticModule(
        Object.keys(mocks[specifier]),
        function () {
          for (const [k, v] of Object.entries(mocks[specifier])) {
            this.setExport(k, v)
          }
        },
        { context }
      )
      cache.set(specifier, m)
      return m
    }
    const mapped = specifier.startsWith('@/') ? specifier.slice(2) + (specifier.endsWith('.js') ? '' : '.js') : specifier
    const depPath = path.join(ROOT, mapped)
    const depSrc = fs.readFileSync(depPath, 'utf8')
    const depMod = new vm.SourceTextModule(depSrc, { context, identifier: mapped })
    cache.set(specifier, depMod)
    await depMod.link(linker)
    await depMod.evaluate()
    return depMod
  }

  const mod = new vm.SourceTextModule(source, { context, identifier: relPath })
  await mod.link(linker)
  await mod.evaluate()
  return mod.namespace
}

test('normalizePhoneNumber：支持手机号、座机、混排文本，过滤脱敏星号', async () => {
  const { normalizePhoneNumber, isDialablePhone } = await loadEsm('utils/phone-call.js')
  assert.equal(normalizePhoneNumber('13800138000'), '13800138000')
  assert.equal(normalizePhoneNumber(' 0311-80781234 '), '0311-80781234')
  assert.equal(normalizePhoneNumber('张三 139 1234 5678 / 13700001111'), '13912345678')
  assert.equal(normalizePhoneNumber('138****8000'), '')
  assert.equal(normalizePhoneNumber(''), '')
  assert.equal(normalizePhoneNumber(null), '')
  assert.equal(isDialablePhone('13800138000'), true)
  assert.equal(isDialablePhone('138****8000'), false)
})

test('dialPhoneNumber：正常拉起系统拨号盘，失败时降级复制剪贴板', async () => {
  const dialed = []
  const toasts = []
  const copied = []

  const uniOk = {
    makePhoneCall({ phoneNumber, success }) {
      dialed.push(phoneNumber)
      success && success()
    },
    showToast(opt) { toasts.push(opt.title) },
    setClipboardData({ data, success }) { copied.push(data); success && success() }
  }
  const okMod = await loadEsm('utils/phone-call.js', { uni: uniOk })
  const r1 = await okMod.dialPhoneNumber('138 0013 8000')
  assert.equal(r1.ok, true)
  assert.deepEqual(dialed, ['13800138000'])

  const rMasked = await okMod.dialPhoneNumber('138****8000')
  assert.equal(rMasked.ok, false)
  assert.equal(toasts[toasts.length - 1], '该号码已脱敏，无法直接拨打')

  const uniFail = {
    makePhoneCall({ fail }) { fail && fail({ errMsg: 'makePhoneCall:fail not supported' }) },
    showToast(opt) { toasts.push(opt.title) },
    setClipboardData({ data, success }) { copied.push(data); success && success() }
  }
  const failMod = await loadEsm('utils/phone-call.js', { uni: uniFail })
  const r2 = await failMod.dialPhoneNumber('0311-80781234')
  assert.equal(r2.ok, false)
  assert.equal(r2.fallback, 'clipboard')
  assert.deepEqual(copied, ['0311-80781234'])
})

test('checkpoint-normalizer：正确归一化责任人、二级责任人与学院领导电话', async () => {
  const { normalizeCheckpoint } = await loadEsm('utils/checkpoint-normalizer.js')
  const cp = normalizeCheckpoint({
    checkpointId: '100',
    checkpointName: 'C204',
    chargePersonName: '张老师',
    effectiveChargePersonPhone: '13800138001',
    chargeSecondPersonName: '李老师',
    chargeSecondPersonPhone: '13800138002',
    collegeLeadersName: '王院长',
    collegeLeadersPhone: '0311-80789999'
  })
  assert.equal(cp.responsibleUserPhone, '13800138001')
  assert.equal(cp.responsibleLevel2UserPhone, '13800138002')
  assert.equal(cp.secretaryUserPhone, '0311-80789999')
})

test('subordinate-form-groups：透传下级名单与表单记录中的提交人电话', async () => {
  const { groupFormsBySubmitter } = await loadEsm('utils/subordinate-form-groups.js', {
    '@/utils/safety-role': {
      getSafetyRole: () => ({ name: '网格员' }),
      normalizeRole: (v) => v || ''
    },
    '@/utils/safety-daily-summary': {
      readFormId: (row) => String(row.formId || '')
    }
  })

  const groups = groupFormsBySubmitter(
    [{ formId: '1', submitUserId: '10', submitUserName: '赵网格', submitUserPhone: '13900139000', submitTime: '2026-12-16 09:00:00' }],
    [{ userId: '20', userName: '钱网格', phone: '13700137000', roleKey: 'grid_member' }]
  )
  const g1 = groups.find(g => g.userId === '10')
  const g2 = groups.find(g => g.userId === '20')
  assert.equal(g1.phone, '13900139000')
  assert.equal(g2.phone, '13700137000')
})
