// First export iOS resources with HBuilderX, then run:
// node --experimental-vm-modules --no-warnings scripts/test-ios-regressions.cjs
// HBUILDERX_ROOT may override the installed compiler directory.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')
const compiler = path.join(process.env.HBUILDERX_ROOT || 'E:/HBuilderX', 'plugins/uniapp-cli-vite/node_modules/@dcloudio/uni-cli-shared')
const { preprocess } = require(path.join(compiler, 'lib/preprocess'))
const { initScopedPreContext } = require(path.join(compiler, 'dist/preprocess/context'))
const iosContext = initScopedPreContext('app', undefined, 'app-ios', true).preUVueContext
iosContext.VUE3_VAPOR = true
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const sourceManifest = JSON.parse(read('manifest.json'))
const resourceRoot = path.join(root, 'unpackage/resources/app-ios')
const bundleRoot = path.join(resourceRoot, sourceManifest.appid, 'www')
const service = fs.readFileSync(path.join(bundleRoot, 'app-service.js'), 'utf8')
const builtManifest = JSON.parse(fs.readFileSync(path.join(bundleRoot, 'manifest.json'), 'utf8'))
const preIos = file => preprocess(read(file), iosContext, { type: 'js' })

test('iOS resources match the source version and API server', () => {
  assert.equal(builtManifest.version.name, sourceManifest.versionName)
  assert.equal(String(builtManifest.version.code), String(sourceManifest.versionCode))
  const baseUrl = read('config.js').match(/baseUrl:\s*'([^']+)'/)[1]
  assert.ok(service.includes(baseUrl), 'exported API server must match source config')
})

test('exported iOS JavaScript parses and contains every registered page', () => {
  new vm.Script(service)
  new vm.Script(fs.readFileSync(path.join(bundleRoot, 'app-config.js'), 'utf8'))
  for (const page of JSON.parse(read('pages.json')).pages) {
    assert.ok(service.includes(page.path + '.uvue'), page.path)
  }
})

test('iOS export excludes Android native badge bridges and the disabled AI feature', () => {
  for (const term of ['setOppoBadge', 'showBrage', 'isXiaomiDevice', '/app/ai/hazard-detect', 'analyzeImage', 'AI识别']) {
    assert.equal(service.includes(term), false, term)
  }
  assert.ok(service.includes('请输入隐患描述'))
  assert.ok(service.includes('请输入整改措施和建议'))
})

test('iOS export retains camera, canvas, files, QR, document and push modules', () => {
  const modules = builtManifest['app-ios'].distribute.modules
  for (const name of ['uni-media', 'uni-previewImage', 'uni-canvas-dom2', 'uni-fileSystemManager', 'uni-scanCode', 'uni-openDocument', 'uni-push']) {
    assert.ok(Object.hasOwn(modules, name), name)
  }
  const privacy = builtManifest['app-ios'].distribute.privacyDescription
  for (const key of ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription']) {
    assert.ok(typeof privacy[key] === 'string' && privacy[key].trim(), key)
  }
})

test('iOS export includes the current Keychain source and generated UTS Swift bridge', () => {
  const nativeDir = path.join(resourceRoot, 'uni_modules/zxt-login-secret/utssdk/app-ios/src')
  assert.equal(fs.readFileSync(path.join(nativeDir, 'LoginSecretNative.swift'), 'utf8'),
    read('uni_modules/zxt-login-secret/utssdk/app-ios/LoginSecretNative.swift'))
  const bridge = fs.readFileSync(path.join(nativeDir, 'index.swift'), 'utf8')
  for (const name of ['readLoginSecret', 'writeLoginSecret', 'removeLoginSecret']) {
    assert.ok(service.includes(name), name)
    assert.ok(bridge.includes(name + 'ByJs'), name)
  }
})

async function iosModule(file, mocks, globals = {}) {
  const context = vm.createContext({ console, ...globals })
  const module = new vm.SourceTextModule(preIos(file), { context })
  await module.link(specifier => {
    assert.ok(Object.hasOwn(mocks, specifier), 'Unexpected iOS dependency: ' + specifier)
    const values = mocks[specifier]
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [name, value] of Object.entries(values)) this.setExport(name, value)
    }, { context })
  })
  await module.evaluate()
  return module.namespace
}

async function rememberedLoginRuntime() {
  let secret = ''
  let writable = true
  const memory = new Map()
  const config = { baseUrl: 'https://ios-test.invalid' }
  const module = await iosModule('utils/remember-login.js', {
    '@/config': { default: config },
    '@/uni_modules/zxt-login-secret': {
      readLoginSecret: () => secret,
      writeLoginSecret: value => { if (!writable) return false; secret = value; return true },
      removeLoginSecret: () => { secret = ''; return true }
    }
  }, { uni: {
    getStorageSync: key => memory.get(key) || '',
    setStorageSync: (key, value) => memory.set(key, value),
    removeStorageSync: key => memory.delete(key)
  } })
  return { module, config, memory, secret: () => secret, setWritable: value => { writable = value } }
}

test('iOS remembered login uses the native bridge and isolates server changes (mock Keychain)', async () => {
  const runtime = await rememberedLoginRuntime()
  const login = runtime.module
  assert.equal(login.canRememberLogin, true)
  assert.equal(login.saveRememberedLogin('ios-user', 'fixture-password', true, true), true)
  assert.equal(login.readRememberedLogin().username, 'ios-user')
  assert.equal(login.readRememberedLogin().password, 'fixture-password')
  assert.equal([...runtime.memory.values()].some(value => JSON.stringify(value).includes('fixture-password')), false)
  runtime.config.baseUrl = 'https://different-server.invalid'
  assert.equal(login.readRememberedLogin(), null)
  assert.equal(login.clearRememberedLogin(), true)
  assert.equal(runtime.secret(), '')
})

test('iOS native secret write failure never reports credentials as remembered (mock Keychain)', async () => {
  const runtime = await rememberedLoginRuntime()
  runtime.setWritable(false)
  assert.equal(runtime.module.saveRememberedLogin('ios-user', 'fixture-password', true, true), false)
  assert.equal(runtime.module.readRememberedLogin(), null)
  assert.equal(runtime.memory.size, 0)
})

test('iOS badge entry points have no Android dependency or redundant statistics requests', async () => {
  let requests = 0
  const badge = await iosModule('utils/badge.js', {
    '@/api/issue': { getMyTaskList: async () => { requests++; return { total: 1 } } },
    '@/utils/auth': { getToken: () => 'fixture-session' },
    '@/utils/task-list': { extractTotal: res => res.total },
    '@/utils/session': { registerLoginStateCleanup() {} },
    '@/utils/badge-diag': { logBadgeEnvOnce() {}, logBadgeWrite() {}, logBadgeError() {} }
  }, { setInterval: () => 1, clearInterval() {} })
  await badge.updateBadgeCount(true)
  badge.startBadgeAutoRefresh()
  await badge.updateBadgeCount(true)
  assert.equal(badge.reapplyBadge(), false)
  badge.clearBadge()
  badge.stopBadgeAutoRefresh()
  assert.equal(requests, 0)
})

test('iOS selected photos persist and upload without invoking the excluded AI branch', async () => {
  const source = preIos('pages/work/publishtask/publishtask.uvue')
  const code = source.match(/async function addSelectedPhotos\([^]*?\n  \}/)[0]
  const photos = { value: [] }
  const calls = []
  const add = vm.runInNewContext('(' + code + ')', {
    maxPhotoCount: 9, uploadedPhotos: { value: [] }, photos,
    validatePhotos: async items => ({ valid: items, rejected: [] }),
    buildWatermarkPayload: () => ({ location: 'test point' }),
    watermarkData: {}, checkpointLocation: { value: 'test point' },
    draft: { active: () => true },
    keepDraftPhoto: async sourcePath => ({ path: '/ios-sandbox/' + sourcePath, url: '', status: 'pending' }),
    removeDraftPhotoFile: () => assert.fail('active photos must be kept'),
    saveReport: () => calls.push('save'),
    uploadQueuedPhoto: async photo => { calls.push('upload'); photo.url = '/uploaded.jpg' },
    confirmDialog: () => assert.fail('AI confirmation must be excluded on iOS'),
    analyzePhotosWithAI: () => assert.fail('AI must be excluded on iOS'),
    uni: { showToast: options => assert.fail(options.title) }
  })
  await add(['first.jpg', 'second.png'])
  assert.equal(photos.value.length, 2)
  assert.deepEqual(calls, ['save', 'save', 'upload', 'upload'])
  assert.ok(photos.value.every(photo => photo.url === '/uploaded.jpg'))
})
test('iOS photo validation checks real formats and filesystem sizes', async () => {
  const source = preIos('pages/work/publishtask/publishtask.uvue')
  const calls = []
  const helpers = [
    source.match(/function getFileExt\([^]*?\n  \}/)[0],
    source.match(/function resolvePhotoSize\([^]*?\n  \}/)[0],
    source.match(/async function validatePhotos\([^]*?\n  \}/)[0]
  ].join('\n')
  const validate = vm.runInNewContext(helpers + ';validatePhotos', {
    PHOTO_ALLOWED_EXTS: ['jpg', 'jpeg', 'png'], PHOTO_FORMAT_TEXT: 'JPG / PNG',
    MAX_PHOTO_SIZE: 20 * 1024 * 1024, photoMaxSizeText: { value: '20MB' },
    uni: { getFileSystemManager: () => ({ getFileInfo: options => {
      calls.push(options.filePath)
      options.success({ size: options.filePath.includes('large') ? 30 * 1024 * 1024 : 1024 })
    } }) }
  })
  const result = await validate(['/ios.heic', '/camera.jpg', '/large.png'])
  assert.deepEqual([...result.valid], ['/camera.jpg'])
  assert.equal(result.rejected.length, 2)
  assert.match(result.rejected[0].reason, /HEIC/)
  assert.ok(calls.includes('/camera.jpg'))
})
