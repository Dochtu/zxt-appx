// Run with node --experimental-vm-modules --no-warnings --test scripts/test-mine-menu-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')

async function loadMineMenuModule() {
  const filePath = path.join(root, 'utils/mine-menu.js')
  const code = fs.readFileSync(filePath, 'utf8')
  const mod = new vm.SourceTextModule(code, {
    identifier: filePath
  })
  await mod.link(() => {
    throw new Error('utils/mine-menu.js must remain zero-dependency')
  })
  await mod.evaluate()
  return mod.namespace
}

test('未登录态：仅展示水印设置、检查更新、关于我们，隐藏账号与 NFC 项', async () => {
  const { buildMineMenuItems } = await loadMineMenuModule()
  const items = buildMineMenuItems({
    signedIn: false,
    unitCount: 3,
    canSwitchUnit: true,
    watermarkEnabled: true,
    nfcEnabled: true,
    localVersion: '2.0.6',
    updateState: { status: 'idle', checking: false }
  })

  assert.deepEqual(
    items.map(item => item.key),
    ['watermark', 'update', 'about']
  )
  assert.equal(items[0].value, '已开启')
  assert.equal(items[0].valueTone, 'accent')
  assert.equal(items[1].value, 'v2.0.6')
  assert.equal(items[1].valueTone, 'muted')
  assert.equal(items[2].value, '协议与政策')
  assert.equal(items[2].valueTone, 'muted')
})

test('已登录单单位账号：自动隐藏身份切换，展示水印、修改密码、检查更新、关于我们', async () => {
  const { buildMineMenuItems } = await loadMineMenuModule()
  const items = buildMineMenuItems({
    signedIn: true,
    unitCount: 1,
    canSwitchUnit: false,
    watermarkEnabled: false,
    nfcEnabled: false,
    localVersion: 'v2.0.6',
    updateState: { status: 'idle', checking: false }
  })

  assert.deepEqual(
    items.map(item => item.key),
    ['watermark', 'pwd', 'update', 'about']
  )
  assert.equal(items[0].value, '已关闭')
  assert.equal(items[0].valueTone, 'muted')
  assert.equal(items[1].value, '')
  assert.equal(items[2].value, 'v2.0.6')
})

test('已登录多单位账号及开启 NFC：按既定顺序展示全部入口与可切换单位数胶囊', async () => {
  const { buildMineMenuItems } = await loadMineMenuModule()
  const items = buildMineMenuItems({
    signedIn: true,
    unitCount: 3,
    canSwitchUnit: true,
    watermarkEnabled: true,
    nfcEnabled: true,
    localVersion: '2.0.6',
    updateState: { status: 'idle', checking: false }
  })

  assert.deepEqual(
    items.map(item => item.key),
    ['identity', 'watermark', 'nfc', 'pwd', 'update', 'about']
  )
  assert.equal(items[0].value, '可切换 (3)')
  assert.equal(items[0].valueTone, 'badge')

  // canSwitchUnit 兜底：unitCount 未同步到 >1 时仍展示无数字的「可切换」
  const fallbackItems = buildMineMenuItems({
    signedIn: true,
    unitCount: 0,
    canSwitchUnit: true
  })
  assert.equal(fallbackItems[0].key, 'identity')
  assert.equal(fallbackItems[0].value, '可切换')
  assert.equal(fallbackItems[0].valueTone, 'badge')
})

test('检查更新右侧状态按 checking > downloading > ready/installing > 新版本 > 本地版本 优先级收敛', async () => {
  const { resolveMineUpdateSummary, normalizeDisplayVersion } = await loadMineMenuModule()

  assert.equal(normalizeDisplayVersion(' v2.0.6 '), '2.0.6')
  assert.equal(normalizeDisplayVersion('V2.1.0'), '2.1.0')
  assert.equal(normalizeDisplayVersion('-'), '')

  assert.deepEqual(
    resolveMineUpdateSummary('2.0.6', {
      checking: true,
      status: 'downloading',
      progress: 50,
      remoteVersionName: '2.1.0'
    }),
    { text: '检查中...', tone: 'accent' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('2.0.6', {
      checking: false,
      status: 'downloading',
      progress: 64.6
    }),
    { text: '下载中 65%', tone: 'accent' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('2.0.6', {
      status: 'downloading',
      progress: 135
    }),
    { text: '下载中 100%', tone: 'accent' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('2.0.6', {
      status: 'ready',
      platform: 'android'
    }),
    { text: '待安装', tone: 'accent' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('2.0.6', {
      status: 'installing',
      platform: 'ios'
    }),
    { text: '更新中', tone: 'accent' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('v2.0.6', {
      status: 'idle',
      remoteVersionName: 'V2.1.0'
    }),
    { text: '新版本 v2.1.0', tone: 'badge' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('v2.0.6', {
      status: 'idle',
      remoteVersionName: '2.0.6'
    }),
    { text: 'v2.0.6', tone: 'muted' }
  )

  assert.deepEqual(
    resolveMineUpdateSummary('-', {}),
    { text: '', tone: 'muted' }
  )
})

test('pages/mine/index.uvue 模板与生命周期契约保持一致', () => {
  const source = fs.readFileSync(path.join(root, 'pages/mine/index.uvue'), 'utf8')

  // 蒸汽模式原生节点显式导入不能丢失
  assert.match(source, /import\s+AppUserAvatar\s+from\s+['"]@\/components\/app-user-avatar\/app-user-avatar\.uvue['"]/)
  assert.match(source, /import\s+AppIdentitySwitch\s+from\s+['"]@\/components\/app-identity-switch\/app-identity-switch\.uvue['"]/)

  // 列表驱动与自动分割线
  assert.match(source, /v-for="\(item,\s*index\)\s+in\s+menuItems"/)
  assert.match(source, /<view\s+v-if="index\s*>\s*0"\s+class="mine__cell-sep"><\/view>/)

  // 未登录态底部危险操作自动收起
  assert.match(source, /<view\s+v-if="signedIn"\s+class="mine__logout"/)
  assert.match(source, /<view\s+v-if="signedIn"\s+class="mine__cancel"/)
  assert.match(source, /<view\s+v-if="signedIn"\s+class="mine__cancel-tip"/)

  // 从水印页返回时 onShow 刷新水印开关状态
  assert.match(source, /onShow\(\(\)\s*=>\s*\{[\s\S]*?refreshWatermarkState\(\)/)
})
