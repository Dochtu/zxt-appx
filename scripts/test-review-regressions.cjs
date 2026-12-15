// Run with node --experimental-vm-modules --no-warnings scripts/test-review-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

require('./test-signature-regressions.cjs')
require('./test-splash-regressions.cjs')
require('./test-update-regressions.cjs')

const root = path.resolve(__dirname, '..')

test('inspection tables retain all columns, stable row IDs and editable and read-only values', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const source = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  const props = {
    formKey: 'daily', readonly: true, editableRows: true, hiddenFieldKeys: [],
    model: { items: [{ recordId: 'task-A', point: '教学楼' }, { recordId: 'task-B', point: '实训楼' }, { point: '手动补录' }] }
  }
  const changes = []
  const table = vm.runInNewContext(setup + '\n;({ rowKeyOf, displayColumns, showTable, tableWidthRpx, cellLocked, onCellInput, onCellSelect })', {
    ...forms,
    isAutoRow: checkRows.isAutoRow,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    defineProps: () => props,
    defineEmits: () => value => changes.push(value),
    watch() {},
    onUnmounted() {}, defineExpose() {}, uni: {},
    clearTimeout() {}
  })
  const original = JSON.stringify(props.model)
  const block = forms.getSafetyForm('daily').blocks[0]
  assert.equal(table.displayColumns(block).length, 9)
  assert.equal(table.displayColumns(block)[0].key, 'status')
  assert.equal(block.columns[0].key, 'point')
  assert.ok(table.tableWidthRpx(block) > 750)
  assert.equal(table.cellLocked(props.model.items[0], block.columns[0]), true)
  const key = table.rowKeyOf(props.model.items[0], 0, 0)
  assert.equal(JSON.stringify(props.model), original)
  props.model.items.reverse()
  assert.equal(table.rowKeyOf(props.model.items[2], 0, 2), key)
  table.onCellInput('items', 0, 'point', { detail: { value: '只读时不应修改' } })
  assert.equal(props.model.items[0].point, '手动补录')
  assert.equal(changes.length, 0)
  props.readonly = false
  table.onCellInput('items', 0, 'point', { detail: { value: '修改后的点位' } })
  const statusColumn = forms.getSafetyForm('daily').blocks[0].columns.find(column => column.key === 'status')
  table.onCellSelect('items', 0, 'status', statusColumn, { detail: { value: 2 } })
  assert.equal(props.model.items[0].point, '修改后的点位')
  assert.equal(props.model.items[0].status, '2')
  assert.equal(changes.length, 2)
  props.model.items = []
  assert.equal(table.showTable(block), true)
})

test('task reply keeps entered text and blocks submission while photos are uploading', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/taskReply/index.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1].replace(/^\s*import .*$/gm, '')
  const runtime = createRuntime({
    env: { USER_DATA_PATH: '/saved' },
    getFileSystemManager: () => ({ copyFile: opts => opts.success(), unlink: () => {} })
  })
  const helper = await runtime.moduleOf('@/utils/field-draft')
  let initPage
  const messages = []
  const scrolls = []
  let photoRequests = 0
  let completeUpload
  const page = vm.runInNewContext(setup + '\n;({ replyText, photos, uploading, submitting, replyFocused, useQuickReply, takePhoto, submitReply })', {
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    ...helper,
    getIssueDetail: async () => ({ issueId: 'T' }),
    getCachedTaskDetail: () => null,
    cacheTaskDetail: () => 'T',
    normalizeTaskDetail: task => task,
    onLoad(callback) { initPage = callback }, onShow() {}, onHide() {}, onUnload() {},
    setTimeout: callback => callback(), clearTimeout() {},
    getSessionVersion: () => 1,
    buildWatermarkPayload: () => null,
    isRemoteImageUrl: () => false,
    uploadIssueImageApi: () => new Promise(resolve => { completeUpload = resolve }),
    uni: {
      showToast: options => messages.push(options.title),
      pageScrollTo: options => scrolls.push(options.selector),
      showLoading() {}, hideLoading() {},
      chooseImage: options => {
        photoRequests += 1
        options.success({ tempFilePaths: ['/tmp/rectified.jpg'] })
      }
    }
  })

  initPage({ issueId: 'T' })
  page.useQuickReply('已完成')
  assert.equal(page.replyText.value, '已完成')
  page.replyText.value = '已清理通道内的堆放物品'
  page.useQuickReply('收到')
  assert.equal(page.replyText.value, '已清理通道内的堆放物品')
  page.submitting.value = true
  page.replyText.value = ''
  page.useQuickReply('收到')
  assert.equal(page.replyText.value, '')
  page.submitting.value = false

  page.submitReply()
  assert.equal(page.replyFocused.value, true)
  page.replyText.value = '已清理通道内的堆放物品'
  page.submitReply()
  assert.deepEqual(scrolls, ['#reply-photos'])

  page.takePhoto()
  assert.equal(page.uploading.value, true)
  const messageCount = messages.length
  page.takePhoto()
  page.submitReply()
  assert.equal(photoRequests, 1)
  assert.equal(messages.length, messageCount)
  await flush()
  completeUpload({ url: '/uploads/rectified.jpg' })
  await flush()
  assert.equal(page.uploading.value, false)
  assert.equal(page.photos.value.length, 1)
  assert.equal(page.photos.value[0].url, '/uploads/rectified.jpg')
  assert.match(page.photos.value[0].path, /^\/saved\/zxt-field-photo-/)
  assert.equal(page.replyText.value, '已清理通道内的堆放物品')
})

function createRuntime(uniOverrides = {}, contextOverrides = {}) {
  const memory = new Map()
  const requests = []
  const uploads = []
  const modules = new Map()
  const account = { id: 'A', name: 'Account A' }
  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    ...contextOverrides,
    uni: {
      getStorageSync: key => memory.get(key) ?? '',
      setStorageSync: (key, value) => memory.set(key, structuredClone(value)),
      removeStorageSync: key => memory.delete(key),
      getStorageInfoSync: () => ({ keys: [...memory.keys()] }),
      request: options => { requests.push(options); return {} },
      uploadFile: options => { uploads.push(options); return {} },
      showToast() {}, showLoading() {}, hideLoading() {},
      reLaunch() {}, redirectTo() {}, $emit() {}, $on() {}, $off() {},
      ...uniOverrides
    }
  })

  function mockModule(spec, values) {
    modules.set(spec, new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value)
    }, { context }))
  }
  mockModule('vue', { reactive: value => value })
  mockModule('@/store', { useUserStore: () => account })

  function load(spec, from = path.join(root, 'entry.js')) {
    if (modules.has(spec)) return modules.get(spec)
    let file = spec.startsWith('@/')
      ? path.join(root, spec.slice(2))
      : path.resolve(path.dirname(from), spec)
    if (!path.extname(file)) file += '.js'
    if (!modules.has(file)) {
      modules.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
        context, identifier: file
      }))
    }
    return modules.get(file)
  }

  async function moduleOf(spec) {
    const module = load(spec)
    if (module.status === 'unlinked') {
      await module.link((child, parent) => load(child, parent.identifier))
    }
    if (module.status === 'linked') await module.evaluate()
    return module.namespace
  }

  return { memory, requests, uploads, account, moduleOf, mockModule }
}

async function flush() {
  for (let index = 0; index < 12; index++) await Promise.resolve()
}

function refreshSuccess(request, account = 'A') {
  request.success({ statusCode: 200, data: {
    code: 200, data: { access_token: account + '-new', refresh_token: account + '-refresh-new' }
  } })
}

test('field draft resumes only the missing photo and keeps account and task ownership', async () => {
  const removed = []
  const runtime = createRuntime({
    env: { USER_DATA_PATH: '/saved' },
    getFileSystemManager: () => ({
      copyFile: opts => opts.success(),
      unlink: opts => removed.push(opts.filePath)
    })
  })
  const { openFieldDraft, keepDraftPhoto, sendDraftPhoto } = await runtime.moduleOf('@/utils/field-draft')
  const draft = openFieldDraft('reply', 'task-1')
  const photos = []
  for (let index = 0; index < 3; index++) photos.push(await keepDraftPhoto('/tmp/photo.jpg', 'capture time'))
  const save = () => draft.write({ photos, text: '已整改' })
  const results = []
  async function upload(path, watermark) {
    assert.equal(watermark, 'capture time')
    results.push(path)
    if (results.length === 3) throw new Error('offline')
    return { url: 'https://server/image/' + results.length, watermarked: true }
  }
  save()
  await sendDraftPhoto(photos[0], upload, save, draft.active)
  await sendDraftPhoto(photos[1], upload, save, draft.active)
  await assert.rejects(sendDraftPhoto(photos[2], upload, save, draft.active), /offline/)
  draft.dispose()
  assert.equal(openFieldDraft('reply', 'task-2').read(), null)
  runtime.account.id = 'B'
  assert.equal(openFieldDraft('reply', 'task-1').read(), null)
  runtime.account.id = 'A'
  const reopened = openFieldDraft('reply', 'task-1')
  const recovered = reopened.read()
  assert.equal(recovered.text, '已整改')
  assert.deepEqual(Array.from(recovered.photos, photo => photo.status), ['uploaded', 'uploaded', 'failed'])
  for (const photo of recovered.photos) {
    await sendDraftPhoto(photo, upload, () => reopened.write(recovered), reopened.active)
  }
  assert.deepEqual(results, [photos[0].path, photos[1].path, photos[2].path, photos[2].path])
  reopened.clear(recovered.photos)
  assert.equal(reopened.read(), null)
  assert.deepEqual(removed, photos.map(photo => photo.path))
})

test('an upload returning after a session switch cannot write to either account', async () => {
  const runtime = createRuntime()
  const { openFieldDraft, sendDraftPhoto } = await runtime.moduleOf('@/utils/field-draft')
  const draft = openFieldDraft('reply', 'task-1')
  const photo = { path: '/saved/photo.jpg', status: 'pending', url: '' }
  draft.write({ photo })
  let finish
  const uploading = sendDraftPhoto(photo, () => new Promise(resolve => { finish = resolve }), () => draft.write({ photo }), draft.active)
  runtime.account.id = 'B'
  finish({ url: 'https://server/image/1' })
  await assert.rejects(uploading, /登录状态/)
  assert.equal(openFieldDraft('reply', 'task-1').read(), null)
  runtime.account.id = 'A'
  assert.equal(openFieldDraft('reply', 'task-1').read().photo.url, '')
})

test('checkpoint search matches Chinese building abbreviations with a complete number', async () => {
  const { matchCheckpoints } = await createRuntime().moduleOf('@/utils/checkpoint-matcher')
  const building = { id: '9', bcName: '崇实园9号楼', roomNum: 'C204' }
  const candidates = [
    { id: '19', bcName: '崇实园19号楼' },
    { id: '90', bcName: '崇实园90号楼' },
    { id: 'mixed', unitName: '崇实学院', bcName: '教学楼', roomNum: '9' },
    building
  ]

  for (const keyword of ['崇9', '崇实9', '实9', '崇９']) {
    const results = matchCheckpoints(candidates, keyword)
    assert.equal(results.length, 1, keyword)
    assert.equal(results[0].checkpoint, building, keyword)
    assert.equal(results[0].field, 'buildingName', keyword)
  }

  const combined = matchCheckpoints(candidates, '崇9 Ｃ２０４')
  assert.equal(combined.length, 1)
  assert.equal(combined[0].checkpoint, building)
  assert.equal(matchCheckpoints(candidates, '崇9 Ｃ２０５').length, 0)

  const directMatch = { id: 'direct', bcName: '教学区崇9号楼' }
  assert.equal(matchCheckpoints([building, directMatch], '崇9', { limit: 1 })[0].checkpoint, directMatch)

  const science = { bcName: '理科群3号楼' }
  const dorm = { sourceBuildingName: '桂苑12号楼' }
  const lab = { pointName: '实验中心306室' }
  const location = { checkLocation: '工程训练中心2号库' }
  const otherCandidates = [science, dorm, lab, location, { bcName: '理30号楼' }]
  for (const [keyword, expected] of [
    ['理3', science], ['理科3', science], ['桂12', dorm], ['实306', lab], ['工2', location]
  ]) {
    const results = matchCheckpoints(otherCandidates, keyword)
    assert.equal(results.length, 1, keyword)
    assert.equal(results[0].checkpoint, expected, keyword)
  }
})

test('avatar crop waits for decoded pixels and never writes a transparent export', async () => {
  const image = {}
  const draws = []
  const writes = []
  let pixels = [255, 255, 255, 255]
  const ctx = {
    canvas: { width: 320, height: 320 },
    clearRect() {},
    drawImage: (...args) => draws.push(args),
    getImageData: () => ({ data: pixels })
  }
  const runtime = createRuntime({
    createCanvasContextAsync: options => options.success({
      getContext: () => ctx,
      createImage: () => image,
      toDataURL: () => 'data:image/png;base64,fixture'
    }),
    env: { USER_DATA_PATH: '/tmp' },
    getFileSystemManager: () => ({ writeFile: options => { writes.push(options.data); options.success() } })
  })
  const { cropAvatarImage } = await runtime.moduleOf('@/utils/avatar')
  const crop = { left: 20, top: 0, width: 160, height: 160, imageWidth: 200, imageHeight: 160 }
  const exported = cropAvatarImage('myCanvas', '/tmp/photo.png', crop)
  await flush()
  assert.equal(image.src, '/tmp/photo.png')
  assert.equal(draws.length, 0)
  image.onload()
  assert.match(await exported, /^\/tmp\/avatar-\d+\.png$/)
  assert.deepEqual(draws[0], [image, -40, -0, 400, 320])
  assert.deepEqual(writes, ['fixture'])

  pixels = [0, 0, 0, 0]
  const blank = assert.rejects(cropAvatarImage('myCanvas', '/tmp/photo.png', crop), /裁剪结果为空/)
  await flush()
  image.onload()
  await blank
  assert.equal(writes.length, 1)
})

test('avatar editor defers canvas work and sends the visible crop on submit', async () => {
  const { isDefaultAvatar } = await createRuntime().moduleOf('@/utils/avatar')
  const source = fs.readFileSync(path.join(root, 'pages/mine/avatar/index.uvue'), 'utf8')
  const setup = source.split('<script setup>')[1].split('</script>')[0].replace(/^\s*import .*$/gm, '')
  const localizations = []
  const crops = []
  const uploads = []
  const masks = []
  const saved = []
  const navigation = []
  const original = 'https://example.invalid/original-avatar.png'
  const response = { data: 'https://example.invalid/new-avatar.png' }
  let completeUpload
  const page = vm.runInNewContext(setup + '\n;({ previews, isShowImg, statusText, getImage, getImageInfo, crop, beginGesture, moveGesture, endGesture, resetCrop, toggleFullImage })', {
    ref: value => ({ value }),
    reactive: value => value,
    computed: getter => ({ get value() { return getter() } }),
    nextTick: () => Promise.resolve(),
    onUnload() {},
    useUserStore: () => ({ avatar: original, setUploadedAvatar: (...args) => saved.push(args) }),
    isDefaultAvatar,
    resolveAvatarUrl: value => value,
    canvasCapability: () => ({ draw: true }),
    ensureLocalImagePath: async src => { localizations.push(src); return src },
    cropAvatarImage: async (_, src, region) => { crops.push({ src, region }); return '/tmp/crop.png' },
    uploadAvatar: ({ filePath }) => {
      uploads.push(filePath)
      return new Promise(resolve => { completeUpload = resolve })
    },
    uni: {
      getWindowInfo: () => ({ screenWidth: 360 }),
      createSelectorQuery: () => ({
        select: () => ({ boundingClientRect: callback => ({ exec: () => callback({ left: 16, top: 16 }) }) })
      }),
      showLoading: options => masks.push(options),
      hideLoading() {},
      showToast() {},
      navigateBack: options => { navigation.push('back'); options.complete() },
      chooseImage: options => options.success({ tempFilePaths: ['/tmp/new-avatar.png'] })
    }
  })
  const originalPreview = page.previews.value[0]
  assert.equal(originalPreview.src, original)
  assert.deepEqual(localizations, [])
  assert.deepEqual(crops, [])
  assert.deepEqual(masks, [])

  page.getImage()
  originalPreview.onLoad({ detail: { width: 300, height: 300 } })
  assert.equal(page.isShowImg.value, false)
  page.previews.value[0].onLoad({ detail: { width: 320, height: 240 } })
  assert.equal(page.isShowImg.value, true)
  assert.equal(page.statusText.value, '')
  assert.deepEqual(localizations, [])

  const touch = (...points) => ({ touches: points.map(([clientX, clientY]) => ({ clientX, clientY })) })
  const initialCrop = page.crop.value
  page.beginGesture(touch([100, 180]))
  page.moveGesture(touch([500, 180]))
  assert.equal(Math.abs(page.crop.value.left), 0)
  page.resetCrop()
  assert.deepEqual(page.crop.value, initialCrop)
  page.beginGesture(touch([100, 180]))
  page.moveGesture(touch([500, 180]))
  page.beginGesture(touch([160, 180], [200, 180]))
  page.moveGesture(touch([140, 180], [220, 180]))
  assert.equal(page.crop.value.imageWidth, 2 * initialCrop.imageWidth)
  assert.equal(page.crop.value.left, 164)
  assert.equal(page.crop.value.top, 164)
  page.endGesture(touch([220, 180]))
  page.moveGesture(touch([200, 180]))
  assert.equal(page.crop.value.left, 184)
  page.toggleFullImage()
  assert.equal(page.crop.value.width, 328)
  assert.equal(page.crop.value.height, 246)
  page.toggleFullImage()
  assert.equal(page.crop.value.left, 184)

  const expectedCrop = page.crop.value
  const submitting = page.getImageInfo()
  await new Promise(setImmediate)
  assert.deepEqual(localizations, ['/tmp/new-avatar.png'])
  assert.deepEqual(crops, [{ src: '/tmp/new-avatar.png', region: expectedCrop }])
  assert.deepEqual(uploads, ['/tmp/crop.png'])
  assert.deepEqual(masks.map(options => options.title), ['正在保存头像…'])
  assert.deepEqual(saved, [])
  completeUpload(response)
  await submitting
  assert.deepEqual(saved, [['/tmp/crop.png', response]])
  assert.deepEqual(navigation, ['back'])
})

test('name avatars retain full names and react to name, custom image and load failure changes', async () => {
  const avatar = await createRuntime().moduleOf('@/utils/avatar')
  const source = fs.readFileSync(path.join(root, 'components/app-user-avatar/app-user-avatar.uvue'), 'utf8')
  const setup = source.split('<script setup>')[1].split('</script>')[0].replace(/^\s*import .*$/gm, '')
  const props = { src: '', name: ' 张三 ', size: 88, unit: 'rpx', radius: -1 }
  const component = vm.runInNewContext(setup + '\n;({ layout, showImage, handleImageError })', {
    ...avatar,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    defineProps: () => props
  })
  assert.equal(component.showImage.value, false)
  assert.equal(component.layout.value.text, '张三')
  props.name = '李小明'
  assert.equal(component.layout.value.text, '李小明')
  props.name = '阿卜杜拉·买买提'
  assert.equal(component.layout.value.text.replace(/\n/g, ''), props.name)
  assert.ok(component.layout.value.text.includes('\n'))
  props.name = ''
  assert.equal(component.layout.value.text, '用户')
  props.src = avatar.DEFAULT_AVATAR
  assert.equal(component.showImage.value, false)
  props.src = 'https://example.invalid/avatar.png'
  assert.equal(component.showImage.value, true)
  props.name = '王五'
  assert.equal(component.showImage.value, true)
  component.handleImageError()
  assert.equal(component.showImage.value, false)
  assert.equal(component.layout.value.text, '王五')
  props.src = 'https://example.invalid/new-avatar.png'
  assert.equal(component.showImage.value, true)
})

test('default avatar editor shows the account name and never uploads the default as a custom picture', async () => {
  const avatar = await createRuntime().moduleOf('@/utils/avatar')
  const source = fs.readFileSync(path.join(root, 'pages/mine/avatar/index.uvue'), 'utf8')
  const setup = source.split('<script setup>')[1].split('</script>')[0].replace(/^\s*import .*$/gm, '')
  const messages = []
  const uploads = []
  const account = { name: '张三', avatar: avatar.DEFAULT_AVATAR, avatarPreview: '' }
  const page = vm.runInNewContext(setup + '\n;({ previews, isShowImg, statusText, getImageInfo, setPreview })', {
    ...avatar,
    ref: value => ({ value }),
    reactive: value => value,
    computed: getter => ({ get value() { return getter() } }),
    nextTick: () => Promise.resolve(),
    onUnload() {},
    useUserStore: () => account,
    uploadAvatar: value => uploads.push(value),
    uni: {
      getWindowInfo: () => ({ windowWidth: 360 }),
      showToast: options => messages.push(options.title)
    }
  })
  assert.equal(page.previews.value.length, 0)
  assert.equal(page.isShowImg.value, false)
  assert.equal(page.statusText.value, '')
  await page.getImageInfo()
  assert.deepEqual(messages, ['请先选择头像图片'])
  assert.deepEqual(uploads, [])
  page.setPreview('https://example.invalid/broken.png', true)
  page.previews.value[0].onError()
  assert.equal(page.previews.value.length, 0)
  assert.equal(page.isShowImg.value, false)
  assert.equal(page.statusText.value, '')
  page.setPreview('/tmp/invalid-selected.png')
  page.previews.value[0].onError()
  assert.equal(page.previews.value.length, 1)
  assert.equal(page.statusText.value, '头像加载失败，可直接选择新头像')
})

test('uploaded avatar keeps its local preview while the server URL is stored or refreshed', async () => {
  const runtime = createRuntime()
  const requests = []
  let clearSession
  runtime.mockModule('vue', {
    reactive: value => value,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } })
  })
  runtime.mockModule('pinia', { defineStore: (_, setup) => setup })
  runtime.mockModule('@/api/login', {
    getInfo: () => new Promise(resolve => requests.push(resolve)),
    login() {},
    logout() {}
  })
  runtime.mockModule('@/api/system/user', { cancelAccount() {} })
  runtime.mockModule('@/utils/push', { bindPushClientId: async () => {}, unbindPushClientId: async () => {} })
  runtime.mockModule('@/utils/session', {
    clearLoginState: () => clearSession(),
    registerLoginStateCleanup: callback => { clearSession = callback }
  })
  runtime.mockModule('@/utils/remember-login', { clearRememberedLogin() {} })

  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')
  const user = useUserStore()
  const oldRequest = user.getInfo()
  const serverUrl = 'https://example.invalid/updated-avatar.png'
  user.setUploadedAvatar('/tmp/avatar.png', { data: serverUrl })
  assert.equal(user.avatarPreview.value, '/tmp/avatar.png')
  assert.equal(user.avatar.value, serverUrl)
  assert.equal(requests.length, 1)
  requests.shift()({ data: { user: { avatar: 'https://example.invalid/old-avatar.png' } } })
  await oldRequest
  assert.equal(user.avatar.value, serverUrl)
  assert.equal(user.avatarPreview.value, '/tmp/avatar.png')

  user.setUploadedAvatar('/tmp/new-avatar.png', {})
  assert.equal(user.avatarPreview.value, '/tmp/new-avatar.png')
  assert.equal(requests.length, 1)
  const refreshedUrl = 'https://example.invalid/another-avatar.png'
  requests.shift()({ data: { user: { avatar: refreshedUrl } } })
  await flush()
  assert.equal(user.avatar.value, refreshedUrl)
  assert.equal(user.avatarPreview.value, '/tmp/new-avatar.png')

  clearSession()
  assert.equal(user.avatarPreview.value, '')
  assert.equal(user.avatar.value, '')
})

test('remembered login supports independent preferences and legacy records', async () => {
  const runtime = createRuntime()
  let secret = ''
  runtime.mockModule('@/uni_modules/zxt-login-secret', {
    readLoginSecret: () => secret,
    writeLoginSecret: value => { secret = value; return true },
    removeLoginSecret: () => { secret = ''; return true }
  })
  const { readRememberedLogin, saveRememberedLogin } = await runtime.moduleOf('@/utils/remember-login')

  assert.equal(saveRememberedLogin('account', 'test-password', true, false), true)
  assert.deepEqual(JSON.parse(secret), { username: 'account', password: '', rememberUsername: true })
  assert.equal(readRememberedLogin().password, '')

  assert.equal(saveRememberedLogin('account', 'test-password', false, true), true)
  assert.equal(readRememberedLogin().rememberUsername, false)
  assert.equal(readRememberedLogin().password, 'test-password')

  secret = JSON.stringify({ username: 'account', password: 'test-password' })
  assert.equal(readRememberedLogin().rememberUsername, true)
  assert.equal(readRememberedLogin().password, 'test-password')

  assert.equal(saveRememberedLogin('account', 'test-password', false, false), true)
  assert.equal(secret, '')
  assert.equal(readRememberedLogin(), null)
})

test('notification stats are cached within a session and refreshed after switching accounts', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const session = await runtime.moduleOf('@/utils/session')
  const { getNoticeStats } = await runtime.moduleOf('@/utils/notice-stats')

  auth.setCredentials('A-token', 'A-refresh')
  const first = getNoticeStats()
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200, data: { unread: 7, total: 10 } } })
  assert.equal((await first).unread, 7)
  assert.equal((await getNoticeStats()).unread, 7)
  assert.equal(runtime.requests.length, 0)

  session.clearLoginState()
  auth.setCredentials('B-token', 'B-refresh')
  const second = getNoticeStats()
  const request = runtime.requests.shift()
  assert.equal(request.header.Authorization, 'Bearer B-token')
  request.success({ statusCode: 200, data: { code: 200, data: { unread: 2, total: 3 } } })
  assert.equal((await second).unread, 2)
})

test('a transient notification count failure retains the last count and does not fan out', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { getNoticeStats, invalidateNoticeStats } = await runtime.moduleOf('@/utils/notice-stats')
  auth.setCredentials('A-token', 'A-refresh')

  const first = getNoticeStats()
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200, data: { unread: 7, total: 10 } } })
  assert.equal((await first).unread, 7)
  invalidateNoticeStats()
  const pending = Array.from({ length: 20 }, () => getNoticeStats())
  assert.equal(runtime.requests.length, 1)
  runtime.requests.shift().success({ statusCode: 503, data: {} })
  assert.ok((await Promise.all(pending)).every(result => result.unread === 7))
  assert.equal((await getNoticeStats({}, { force: true })).unread, 7)
  assert.equal(runtime.requests.length, 0)

  auth.setCredentials('B-token', 'B-refresh')
  const next = assert.rejects(getNoticeStats(), { statusCode: 503 })
  runtime.requests.shift().success({ statusCode: 503, data: {} })
  await next
  assert.equal(runtime.requests.length, 0)
})

test('legacy notification counts stop after two pages and reject incomplete totals', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { getNoticeStats } = await runtime.moduleOf('@/utils/notice-stats')
  auth.setCredentials('A-token', 'A-refresh')

  const pending = assert.rejects(getNoticeStats(), /无法获取完整未读数/)
  runtime.requests.shift().success({ statusCode: 404, data: {} })
  for (let page = 1; page <= 2; page++) {
    await flush()
    assert.equal(runtime.requests.length, 1)
    const request = runtime.requests.shift()
    assert.equal(new URL(request.url).searchParams.get('pageNum'), String(page))
    const rows = Array.from({ length: 100 }, (_, index) => ({ notifyId: (page - 1) * 100 + index + 1, isRead: '1' }))
    request.success({ statusCode: 200, data: { code: 200, rows, total: 12000 } })
  }
  await pending
  assert.equal(runtime.requests.length, 0)
})

test('a valid zero notification count needs no list probe', async () => {
  const runtime = createRuntime()
  const { getNoticeStats } = await runtime.moduleOf('@/utils/notice-stats')
  const pending = getNoticeStats()
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200, data: { total: 10, unread: 0 } } })
  await flush()
  assert.equal(runtime.requests.length, 0)
  assert.equal((await pending).unread, 0)
})

test('an in-flight notification count cannot fall back under the next account', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { getNoticeStats } = await runtime.moduleOf('@/utils/notice-stats')

  auth.setCredentials('A-token', 'A-refresh')
  const oldResult = assert.rejects(getNoticeStats(), { sessionChanged: true })
  const oldRequest = runtime.requests.shift()
  auth.setCredentials('B-token', 'B-refresh')
  const newResult = getNoticeStats()
  const newRequest = runtime.requests.shift()
  oldRequest.success({ statusCode: 404, data: {} })
  await oldResult
  assert.equal(runtime.requests.length, 0)
  newRequest.success({ statusCode: 200, data: { code: 200, data: { unread: 2, total: 3 } } })
  assert.equal((await newResult).unread, 2)
})

test('batch read keeps failed notifications retryable when read status is local', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { markAllNoticesRead } = await runtime.moduleOf('@/utils/notice-batch')
  const { isNoticeRead } = await runtime.moduleOf('@/utils/notice-read')
  const rows = [{ notifyId: '1' }, { notifyId: '2' }]
  const sendRows = request => request.success({ statusCode: 200, data: { code: 200, total: 2, rows } })
  auth.setCredentials('A-token', 'A-refresh')

  const first = markAllNoticesRead()
  runtime.requests.shift().success({ statusCode: 404, data: {} })
  await flush()
  sendRows(runtime.requests.shift())
  await flush()
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200 } })
  runtime.requests.shift().success({ statusCode: 503, data: {} })
  const result = await first
  assert.equal(result.failed, 1)
  assert.deepEqual(Array.from(result.readKeys), ['1'])
  assert.equal(isNoticeRead(rows[0]), true)
  assert.equal(isNoticeRead(rows[1]), false)

  const retry = markAllNoticesRead()
  await flush()
  sendRows(runtime.requests.shift())
  await flush()
  const request = runtime.requests.shift()
  assert.match(request.url, /notifyId=2$/)
  assert.equal(runtime.requests.length, 0)
  request.success({ statusCode: 200, data: { code: 200 } })
  assert.equal((await retry).done, 1)
  assert.equal(isNoticeRead(rows[1]), true)
})

test('mixed batch results include reads confirmed by the server and individual fallback', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { markAllNoticesRead } = await runtime.moduleOf('@/utils/notice-batch')
  auth.setCredentials('A-token', 'A-refresh')

  const pending = markAllNoticesRead()
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200, data: { updated: 1 } } })
  await flush()
  runtime.requests.shift().success({
    statusCode: 200,
    data: { code: 200, rows: [
      { notifyId: '1', isRead: true },
      { notifyId: '2', isRead: false },
      { notifyId: '3', isRead: false }
    ] }
  })
  await flush()
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200 } })
  runtime.requests.shift().success({ statusCode: 503, data: {} })

  const result = await pending
  assert.equal(result.mode, 'server+client')
  assert.equal(result.failed, 1)
  assert.deepEqual(Array.from(result.readKeys), ['1', '2'])
})

test('logout invalidates refresh responses and preserves the cleared credentials', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const refresh = await runtime.moduleOf('@/utils/token-refresh')
  const session = await runtime.moduleOf('@/utils/session')
  auth.setCredentials('A-token', 'A-refresh')
  const result = assert.rejects(refresh.refreshAccessToken(), { sessionChanged: true })
  session.clearLoginState()
  refreshSuccess(runtime.requests.shift())
  await result
  assert.equal(auth.getToken(), '')
  assert.equal(auth.getRefreshToken(), '')
})

test('refresh single-flight belongs to one session and stale cleanup preserves the new flight', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const refresh = await runtime.moduleOf('@/utils/token-refresh')
  auth.setCredentials('A-token', 'A-refresh')
  const stale = assert.rejects(refresh.refreshAccessToken(), { sessionChanged: true })
  const oldRequest = runtime.requests.shift()
  auth.setCredentials('B-token', 'B-refresh')
  const current = refresh.refreshAccessToken()
  const currentRequest = runtime.requests.shift()
  refreshSuccess(oldRequest)
  await stale
  assert.equal(refresh.refreshAccessToken(), current)
  assert.equal(runtime.requests.length, 0)
  refreshSuccess(currentRequest, 'B')
  await current
  assert.equal(auth.getToken(), 'B-new')
})

test('old successful responses and 401s cannot affect the next account', async () => {
  for (const statusCode of [200, 401]) {
    const runtime = createRuntime()
    const auth = await runtime.moduleOf('@/utils/auth')
    const request = (await runtime.moduleOf('@/utils/request')).default
    auth.setCredentials('A-token', 'A-refresh')
    const result = assert.rejects(request({ url: '/issue/report', method: 'post', data: { private: 'A' } }), {
      sessionChanged: true
    })
    const pending = runtime.requests.shift()
    auth.setCredentials('B-token', 'B-refresh')
    pending.success({ statusCode, data: { code: statusCode } })
    await result
    assert.equal(runtime.requests.length, 0)
    assert.equal(auth.getToken(), 'B-token')
  }
})

test('same-session concurrent 401s share a refresh and replay with the rotated token', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')
  const version = auth.getSessionVersion()
  const first = request({ url: '/one', params: { page: 2 } })
  const second = request({ url: '/two', method: 'post', data: { value: 3 } })
  const originals = runtime.requests.splice(0)
  for (const pending of originals) pending.success({ statusCode: 401, data: { code: 401 } })
  await flush()
  assert.equal(runtime.requests.length, 1)
  refreshSuccess(runtime.requests.shift())
  await flush()
  assert.equal(auth.getSessionVersion(), version)
  assert.equal(runtime.requests.length, 2)
  for (const replay of runtime.requests.splice(0)) {
    assert.equal(replay.header.Authorization, 'Bearer A-new')
    assert.equal(replay.url.includes('?page=2?page=2'), false)
    replay.success({ statusCode: 200, data: { code: 200 } })
  }
  await Promise.all([first, second])
})

test('a burst of 200 requests shares refresh and replays in bounded batches (client simulation)', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')

  const pending = Array.from({ length: 200 }, (_, index) => request({ url: '/bounded', params: { index } }))
  for (const original of runtime.requests.splice(0)) {
    original.success({ statusCode: 401, data: { code: 401 } })
  }
  await flush()
  assert.equal(runtime.requests.length, 1)
  refreshSuccess(runtime.requests.shift())
  let completed = 0
  let peak = 0
  while (completed < pending.length) {
    await flush()
    const batch = runtime.requests.splice(0)
    assert.ok(batch.length > 0)
    peak = Math.max(peak, batch.length)
    for (const replay of batch) {
      assert.equal(replay.header.Authorization, 'Bearer A-new')
      replay.success({ statusCode: 200, data: { code: 200 } })
      completed++
    }
  }
  assert.equal(peak, 6)
  assert.equal(completed, 200)
  await Promise.all(pending)
  assert.equal(runtime.requests.length, 0)
})

test('queued auth replays never use the next account credentials', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')

  const pending = Array.from({ length: 12 }, () => assert.rejects(request({ url: '/queued' }), { sessionChanged: true }))
  for (const original of runtime.requests.splice(0)) {
    original.success({ statusCode: 401, data: { code: 401 } })
  }
  await flush()
  refreshSuccess(runtime.requests.shift())
  await flush()
  const replays = runtime.requests.splice(0)
  assert.equal(replays.length, 6)
  auth.setCredentials('B-token', 'B-refresh')
  for (const replay of replays) {
    replay.success({ statusCode: 200, data: { code: 200 } })
  }
  await Promise.all(pending)
  assert.equal(runtime.requests.length, 0)
  assert.equal(auth.getToken(), 'B-token')
})

test('a delayed 401 reuses the current token without starting another refresh', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')
  const first = request({ url: '/one' })
  const second = request({ url: '/two' })
  const [originalFirst, originalSecond] = runtime.requests.splice(0)
  originalFirst.success({ statusCode: 401, data: null })
  await flush()
  refreshSuccess(runtime.requests.shift())
  await flush()
  const firstReplay = runtime.requests.shift()

  originalSecond.success({ statusCode: 200, data: { code: 401 } })
  await flush()
  assert.equal(runtime.requests.length, 1)
  const secondReplay = runtime.requests.shift()
  assert.equal(new URL(secondReplay.url).pathname, '/two')
  assert.equal(secondReplay.header.Authorization, 'Bearer A-new')
  for (const replay of [firstReplay, secondReplay]) {
    replay.success({ statusCode: 200, data: { code: 200 } })
  }
  await Promise.all([first, second])
})

test('request, upload and image recognition preserve newer credentials after a stale replay 401', async () => {
  for (const spec of ['@/utils/request', '@/utils/upload', '@/api/imageAnalysis']) {
    const runtime = createRuntime()
    const auth = await runtime.moduleOf('@/utils/auth')
    const module = await runtime.moduleOf(spec)
    const { refreshAccessToken } = await runtime.moduleOf('@/utils/token-refresh')
    const isRequest = spec === '@/utils/request'
    const queue = isRequest ? runtime.requests : runtime.uploads
    const response = (code, data) => ({
      statusCode: 200, data: isRequest ? { code, data } : JSON.stringify({ code, data })
    })
    auth.setCredentials('A-token', 'A-refresh')
    const result = spec === '@/api/imageAnalysis'
      ? module.analyzeImage('/tmp/photo.jpg')
      : module.default({ url: '/business', filePath: '/tmp/photo.jpg' })
    result.catch(() => {})
    queue.shift().success(response(401))
    await flush()
    refreshSuccess(runtime.requests.shift(), 'first')
    await flush()
    const replay = queue.shift()
    assert.equal(replay.header.Authorization, 'Bearer first-new')

    const renewal = refreshAccessToken()
    refreshSuccess(runtime.requests.shift(), 'latest')
    await renewal
    replay.success(response(401))
    await flush()
    assert.equal(auth.getToken(), 'latest-new')
    assert.equal(auth.getRefreshToken(), 'latest-refresh-new')
    const retry = queue.shift()
    assert.equal(retry.header.Authorization, 'Bearer latest-new')
    retry.success(response(200, {}))
    await result
    assert.equal(runtime.requests.length, 0)
    assert.equal(runtime.uploads.length, 0)
  }
})

test('repeated token rotation cannot cause unbounded retries or clear the session', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')
  const version = auth.getSessionVersion()
  const result = assert.rejects(request({ url: '/business' }), { sessionChanged: true })
  for (const token of ['B', 'C']) {
    const pending = runtime.requests.shift()
    assert.equal(new URL(pending.url).pathname, '/business')
    auth.setCredentials(token, token + '-refresh', version)
    pending.success({ statusCode: 401, data: null })
    await flush()
  }
  await result
  assert.equal(runtime.requests.length, 0)
  assert.equal(auth.getToken(), 'C')
})

test('a 401 after refreshing the current token still clears an invalid session', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')
  const result = assert.rejects(request({ url: '/business' }), { authFailReason: 'KICKED_OUT' })
  runtime.requests.shift().success({ statusCode: 401, data: null })
  await flush()
  refreshSuccess(runtime.requests.shift())
  await flush()
  runtime.requests.shift().success({
    statusCode: 200, data: { code: 401, data: { authFailReason: 'KICKED_OUT' } }
  })
  await result
  assert.equal(auth.getToken(), '')
  assert.equal(auth.getRefreshToken(), '')
  assert.equal(runtime.requests.length, 0)
})

test('proactive refresh keeps the session when the refresh token itself has expired', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { refreshOnResume } = await runtime.moduleOf('@/utils/token-refresh')
  auth.setCredentials('A-token', 'A-refresh')
  const result = refreshOnResume()
  runtime.requests.shift().success({
    statusCode: 401, data: { code: 401, data: { authFailReason: 'EXPIRED' } }
  })
  assert.equal(await result, '')
  assert.equal(auth.getToken(), 'A-token')
  assert.equal(auth.getRefreshToken(), 'A-refresh')
})

test('proactive refresh still surfaces KICKED_OUT so the session can be cleared', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const { refreshOnResume } = await runtime.moduleOf('@/utils/token-refresh')
  auth.setCredentials('A-token', 'A-refresh')
  const result = assert.rejects(refreshOnResume(), { authFailReason: 'KICKED_OUT' })
  runtime.requests.shift().success({
    statusCode: 401, data: { code: 401, data: { authFailReason: 'KICKED_OUT' } }
  })
  await result
})

test('a business 401 whose refresh returns EXPIRED still clears the session', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const request = (await runtime.moduleOf('@/utils/request')).default
  auth.setCredentials('A-token', 'A-refresh')
  const result = assert.rejects(request({ url: '/business' }), { authFailReason: 'EXPIRED' })
  runtime.requests.shift().success({ statusCode: 401, data: null })
  await flush()
  runtime.requests.shift().success({
    statusCode: 401, data: { code: 401, data: { authFailReason: 'EXPIRED' } }
  })
  await result
  assert.equal(auth.getToken(), '')
  assert.equal(auth.getRefreshToken(), '')
  assert.equal(runtime.requests.length, 0)
})

test('switching accounts during refresh cannot replay or clear the current account', async () => {
  for (const statusCode of [200, 401]) {
    const runtime = createRuntime()
    const auth = await runtime.moduleOf('@/utils/auth')
    const request = (await runtime.moduleOf('@/utils/request')).default
    auth.setCredentials('A-token', 'A-refresh')
    const result = assert.rejects(request({ url: '/issue/report', method: 'post' }), { sessionChanged: true })
    runtime.requests.shift().success({ statusCode: 401, data: { code: 401 } })
    await flush()
    const refreshing = runtime.requests.shift()
    auth.setCredentials('B-token', 'B-refresh')
    refreshing.success({ statusCode, data: { code: statusCode, data: { access_token: 'A-new' } } })
    await result
    assert.equal(auth.getToken(), 'B-token')
    assert.equal(runtime.requests.length, 0)
  }
})

test('uploads and AI recognition reject stale account responses', async () => {
  for (const spec of ['@/utils/upload', '@/api/imageAnalysis']) {
    const runtime = createRuntime()
    const auth = await runtime.moduleOf('@/utils/auth')
    const module = await runtime.moduleOf(spec)
    auth.setCredentials('A-token', 'A-refresh')
    const pending = spec === '@/utils/upload'
      ? module.default({ url: '/common/upload', filePath: '/tmp/photo.jpg' })
      : module.analyzeImage('/tmp/photo.jpg')
    const result = assert.rejects(pending, { sessionChanged: true })
    auth.setCredentials('B-token', 'B-refresh')
    runtime.uploads.shift().success({ statusCode: 401, data: '{"code":401}' })
    await result
    assert.equal(runtime.requests.length, 0)
    assert.equal(auth.getToken(), 'B-token')
  }
})

test('archives are account-scoped, survive same-account login and isolate ownerless history', async () => {
  const runtime = createRuntime()
  const archive = await runtime.moduleOf('@/utils/safety-archive')
  const session = await runtime.moduleOf('@/utils/session')
  runtime.memory.set('safety-archive:v1:daily:safety_officer', { records: [{ recordId: 'legacy' }] })
  runtime.memory.set('storage_data', { user_id: 'A' })
  assert.equal(archive.saveArchive({ formKey: 'daily', formId: 'A-form', roleKey: 'safety_officer' }).ok, true)
  session.clearLoginState()
  assert.equal(archive.saveArchive({ formKey: 'daily', formId: 'anonymous', roleKey: 'safety_officer' }).ok, false)
  runtime.memory.set('storage_data', { user_id: 'B' })
  assert.equal(archive.listVisibleArchives('daily', 'safety_officer').length, 0)
  assert.equal(archive.removeArchive('daily', 'A-form', 'safety_officer'), false)
  runtime.memory.set('storage_data', { user_id: 'A' })
  assert.equal(archive.listVisibleArchives('daily', 'safety_officer').length, 1)
  assert.equal(runtime.memory.has('safety-archive:v1:daily:safety_officer'), true)
})

test('WebView host parsing rejects userinfo, parser normalization and invalid ports', () => {
  const source = fs.readFileSync(path.join(root, 'pages/common/webview/index.uvue'), 'utf8')
  const code = source.match(/function resolveHost\(raw\) \{[\s\S]*?\n  \}/)[0]
  const resolveHost = vm.runInNewContext('(' + code + ')')
  for (const url of [
    'https://user.zxtong.site:443@attacker.example/login',
    'https://user.zxtong.site@attacker.example/',
    'https://user.zxtong.site\\@attacker.example/',
    'https://user.zxtong.site\n.attacker.example/',
    'https://user.zxtong.site:65536/',
    'https://user.zxtong.site:0/', 'http://user.zxtong.site/'
  ]) assert.equal(resolveHost(url), '', url)
  assert.equal(resolveHost('https://USER.ZXTONG.SITE:443/privacy.html?x=1'), 'user.zxtong.site')
  assert.equal(resolveHost('https://user.zxtong.site/隐私.html'), 'user.zxtong.site')
  assert.equal(resolveHost('https://attacker.example/'), 'attacker.example')
})

test('AI copy-only preserves the form and confirmation applies the recognized data', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const code = source.match(/async function analyzePhotosWithAI\(photoPaths, singleIndex\) \{[\s\S]*?\n  \}/)[0]
  for (const confirmed of [false, true]) {
    let changed = false
    let copied = false
    const context = vm.createContext({
      uni: { showLoading() {}, hideLoading() {}, showToast() {}, setClipboardData() { copied = true } },
      analyzeImage: async () => ({ success: true, data: { issueDesc: 'Recognized hazard' } }),
      smartFillForm: () => { changed = true },
      getSessionVersion: () => 0,
      createSessionChangedError: () => Object.assign(new Error('session changed'), { sessionChanged: true }),
      getSeverityLabel: () => 'General', confirmDialog: async () => confirmed
    })
    await vm.runInContext('(' + code + ')', context)(['/tmp/photo.jpg'], null)
    assert.equal(changed, confirmed)
    assert.equal(copied, !confirmed)
  }
})

async function createFormRuntime(status = '0', options = {}) {
  const runtime = createRuntime(options.uni || {})
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  let failDetail = false
  let detailCalls = 0
  runtime.mockModule('@/api/inspectionForm', {
    saveInspectionForm() {}, submitInspectionForm: options.submit || (() => {}), aggregateInspectionForm() {}, isFormWriteConflict: () => false,
    getSubordinateInspectionForms: async () => ({ rows: [] }),
    getMyInspectionForm: async () => ({ rows: [{ formId: 'server-form', formStatus: status, version: '3' }] }),
    getInspectionFormDetail: async () => {
      detailCalls++
      if (failDetail) throw new Error('offline')
      if (options.getDetail) return options.getDetail()
      return { contentJson: JSON.stringify({ items: [{ point: 'Server checkpoint' }] }) }
    }
  })
  const { createSafetyPageMixin } = await runtime.moduleOf('@/utils/safety-form-page')
  const mixin = createSafetyPageMixin('safety_officer')
  const page = mixin.data()
  for (const [key, getter] of Object.entries(mixin.computed)) {
    Object.defineProperty(page, key, { get: getter.bind(page) })
  }
  for (const [key, method] of Object.entries(mixin.methods)) page[key] = method.bind(page)
  page.formKey = 'daily'
  page.model = forms.createSafetyFormModel('daily')
  return { ...runtime, page, getDetailCalls: () => detailCalls, setDetailFailure: value => { failDetail = value } }
}

test('saved safety drafts restore fields and signatures after starting a fresh process', async () => {
  for (const [role, formKey] of [['safety_officer', 'daily'], ['safety_director', 'weekly'], ['first_responsible', 'monthly']]) {
    const first = await createFormRuntime()
    const forms = await first.moduleOf('@/utils/safety-forms')
    first.page.staticRoleKey = role
    first.page.formKey = formKey
    first.page.linkTaskId = 'saved-task'
    first.page.model = forms.createSafetyFormModel(formKey)
    const rowsKey = formKey === 'daily' ? 'items' : (formKey === 'weekly' ? 'issues' : '')
    const contentKey = formKey === 'daily' ? 'inspectorSign' : (formKey === 'weekly' ? 'analysis' : 'secResolutions')
    if (rowsKey) first.page.model[rowsKey] = [{ point: 'Saved checkpoint', problem: 'Saved problem', status: '0' }]
    first.page.model[contentKey] = formKey === 'daily' ? 'data:image/png;base64,c2lnbmF0dXJl' : 'Unfinished notes'
    if (formKey === 'weekly') first.page.model.directorSign = 'data:image/png;base64,c2lnbmF0dXJl'
    if (formKey === 'monthly') first.page.model.meetingName = 'Unfinished meeting'
    const expected = JSON.parse(JSON.stringify(first.page.model))
    assert.equal(first.page.onSaveDraft(), true)
    const saved = JSON.stringify([...first.memory])
    first.page.model[contentKey] = 'Unsaved mutation after snapshot'

    const next = await createFormRuntime()
    for (const [key, value] of JSON.parse(saved)) next.memory.set(key, value)
    next.page.staticRoleKey = role
    next.page.formKey = ''
    next.page.linkTaskId = 'saved-task'
    next.page.syncActiveForm(role)
    await flush()
    if (rowsKey) assert.equal(next.page.model[rowsKey][0].point, 'Saved checkpoint')
    assert.equal(next.page.model[contentKey], expected[contentKey])
    if (formKey === 'daily') assert.equal(next.page.model.zeroReport, expected.zeroReport)
    if (formKey === 'weekly') assert.equal(next.page.model.directorSign, expected.directorSign)
    if (formKey === 'monthly') assert.equal(next.page.model.meetingName, expected.meetingName)

    next.page.linkTaskId = 'other-task'
    next.page.syncActiveForm(role, { force: true })
    assert.notEqual(next.page.model[contentKey], expected[contentKey])
    next.page.linkTaskId = 'saved-task'
    next.page.syncActiveForm(role, { force: true })
    assert.equal(next.page.model[contentKey], expected[contentKey])
  }
})

test('saving the current safety form prevents hydration from replacing local and intentionally empty drafts', async () => {
  for (const rows of [[], [{ point: 'Local current screen' }]]) {
    const { page, getDetailCalls } = await createFormRuntime()
    page.model.items = rows
    page.onSaveDraft()
    await page.hydrateRemoteForm()
    assert.equal(JSON.stringify(page.model.items), JSON.stringify(rows))
    assert.equal(getDetailCalls(), 0)
  }
  let completeDetail
  const { page } = await createFormRuntime('0', {
    getDetail: () => new Promise(resolve => { completeDetail = resolve })
  })
  const loading = page.hydrateRemoteForm()
  await flush()
  page.model.items = [{ point: 'Saved while server detail was pending' }]
  page.onSaveDraft()
  completeDetail({ contentJson: JSON.stringify({ items: [{ point: 'Older server content' }] }) })
  await loading
  assert.equal(page.model.items[0].point, 'Saved while server detail was pending')
})

test('restored draft records survive a background refresh that returns fewer records', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const rows = await runtime.moduleOf('@/utils/safety-check-rows')
  const source = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  for (const preserveRecords of [false, true]) {
    const model = forms.createSafetyFormModel('daily')
    model.items = [{ recordId: 'saved-auto', point: 'Saved automatic record' }, { point: 'Manual record' }]
    vm.runInNewContext(setup, {
      ...forms, ...rows,
      fetchCheckRows: async () => ({ rows: [], error: false }),
      dayKey: () => '', dayRange: () => ({}),
      ref: value => ({ value }),
      computed: getter => ({ get value() { return getter() } }),
      defineProps: () => ({ formKey: 'daily', model, readonly: false, editableRows: true, preserveRecords }),
      defineEmits: () => () => {}, watch() {}, onUnmounted() {}, defineExpose() {}, uni: {}
    })
    await flush()
    assert.equal(model.items.length, preserveRecords ? 2 : 1)
    assert.equal(model.items[model.items.length - 1].point, 'Manual record')
  }
})

test('failed draft storage preserves the previous snapshot and reports failure', async () => {
  const runtime = await createFormRuntime('0', {
    uni: { setStorageSync() { throw new Error('storage full') } }
  })
  const key = runtime.page.draftKey()
  runtime.memory.set(key, { items: [{ point: 'Previously saved' }] })
  runtime.page.model.items = [{ point: 'Current unsaved edit' }]
  assert.equal(runtime.page.onSaveDraft(), false)
  assert.equal(runtime.memory.get(key).items[0].point, 'Previously saved')
  assert.equal(runtime.page.draftRestored, false)
})

test('draft and rejected form hydration restores content with its ID and version', async () => {
  for (const status of ['0', '3', '2']) {
    const { page, getDetailCalls } = await createFormRuntime(status)
    const loading = page.hydrateRemoteForm()
    assert.equal(page.formReadonly, true)
    await loading
    assert.equal(page.model.items[0].point, 'Server checkpoint')
    assert.equal(page.model.formId, 'server-form')
    assert.equal(page.model.formVersion, '3')
    assert.equal(getDetailCalls(), 1)
    assert.equal(page.formReadonly, status === '2')
  }
})

test('hydration preserves local edits and their optimistic-lock version', async () => {
  const { page, getDetailCalls } = await createFormRuntime()
  page.model.items = [{ point: 'Local edit' }]
  page.draftRestored = true
  page.remoteFormId = 'server-form'
  page.remoteVersion = '1'
  await page.hydrateRemoteForm()
  assert.equal(page.model.items[0].point, 'Local edit')
  assert.equal(page.remoteVersion, '1')
  assert.equal(getDetailCalls(), 0)
  await page.hydrateRemoteForm({ force: true })
  assert.equal(page.model.items[0].point, 'Server checkpoint')
  assert.equal(page.remoteVersion, '3')
})

test('failed content hydration stays write-locked and retries successfully', async () => {
  for (const status of ['0', '2']) {
    const { page, setDetailFailure } = await createFormRuntime(status)
    setDetailFailure(true)
    await page.hydrateRemoteForm()
    assert.equal(page.remoteContentPending, true)
    assert.equal(page.formReadonly, true)
    assert.equal(page.hydratedFor, '')
    setDetailFailure(false)
    await page.hydrateRemoteForm()
    assert.equal(page.model.items[0].point, 'Server checkpoint')
    assert.equal(page.remoteContentPending, false)
    assert.equal(page.formReadonly, status === '2')
  }
})

test('new prefilled weekly forms restore cloud content and stale hydrations are discarded', async () => {
  const { page, moduleOf } = await createFormRuntime()
  const forms = await moduleOf('@/utils/safety-forms')
  const periods = await moduleOf('@/utils/safety-form-period')
  page.staticRoleKey = 'safety_director'
  page.formKey = 'weekly'
  page.model = forms.createSafetyFormModel('weekly')
  periods.prefillPeriod('weekly', page.model)
  await page.hydrateRemoteForm()
  assert.equal(page.model.items[0].point, 'Server checkpoint')

  page.hydratedFor = ''
  const pending = page.hydrateRemoteForm({ force: true })
  page.hydrateSeq += 1
  page.model = { formKey: 'daily', marker: 'new period' }
  await pending
  assert.equal(page.model.marker, 'new period')
})

test('AI batches stop before uploading another account photo after session change', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const code = source.match(/async function analyzePhotosWithAI\(photoPaths, singleIndex\) \{[\s\S]*?\n  \}/)[0]
  let sessionVersion = 0
  let calls = 0
  let changed = false
  const context = vm.createContext({
    uni: { showLoading() {}, hideLoading() {}, showToast() {} },
    getSessionVersion: () => sessionVersion,
    createSessionChangedError: () => Object.assign(new Error('session changed'), { sessionChanged: true }),
    analyzeImage: async () => {
      calls++
      sessionVersion++
      return { success: true, data: { issueDesc: 'Private A photo' } }
    },
    smartFillForm: () => { changed = true }
  })
  await vm.runInContext('(' + code + ')', context)(['one.jpg', 'two.jpg'], null)
  assert.equal(calls, 1)
  assert.equal(changed, false)
})

test('old form instances cannot persist drafts into the next account', async () => {
  const runtime = await createFormRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  auth.setCredentials('B-token', 'B-refresh')
  runtime.account.id = 'B'
  assert.equal(runtime.page.persistDraft(), false)
  assert.equal(runtime.memory.has(runtime.page.draftKey()), false)
})

test('photo upload retries propagate session cancellation immediately', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const code = source.match(/async function uploadOnePhoto\(path, index, total, watermark\) \{[\s\S]*?\n  \}/)[0]
  let calls = 0
  const context = vm.createContext({
    getSessionVersion: () => 0,
    PHOTO_UPLOAD_RETRY: 1,
    uploadIssueImage: async () => {
      calls++
      throw Object.assign(new Error('session changed'), { sessionChanged: true })
    }
  })
  const upload = vm.runInContext('(' + code + ')', context)
  await assert.rejects(upload('/tmp/photo.jpg', 0, 1, ''), { sessionChanged: true })
  assert.equal(calls, 1)
})

function createCheckpointRuntime(fetchCandidates = async () => []) {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const context = vm.createContext({
    PERSON_SOURCE: { EMPTY: '', SCAN: 'scan', MANUAL: 'manual' },
    clearTimeout() {}, fetchPersonCandidates: fetchCandidates,
    P_ASSIGNEE: 0, P_SECONDARY: 1,
    toUserIdValue: value => value == null ? null : String(value)
  })
  for (const name of ['createPerson', 'applyPersonFromCheckpoint', 'searchPersons', 'bindPerson',
    'bindPersonIfExactName', 'ensureAssigneeResolved', 'buildPersonPayload']) {
    const code = source.match(new RegExp('(?:async )?function ' + name + '\\([^]*?\\n  \\}'))[0]
    vm.runInContext(code, context)
  }
  const person = context.createPerson('assignee', '网格员', true, '')
  context.persons = { value: [person, context.createPerson('secondary', '', false, '')] }
  return { context, person }
}

test('checkpoint changes replace or clear the grid owner and dispatch to the new account', () => {
  const { context, person } = createCheckpointRuntime()
  context.applyPersonFromCheckpoint({ responsibleUserName: 'Owner A', responsibleUserId: '101' }, person, true)
  context.applyPersonFromCheckpoint({ responsibleUserName: 'Owner B', responsibleUserId: '202' }, person, true)
  assert.equal(context.buildPersonPayload().assigneeUserId, '202')
  context.applyPersonFromCheckpoint({ responsibleUserName: 'Owner C' }, person, true)
  assert.equal(person.name, 'Owner C')
  assert.equal(person.userId, null)
  assert.equal(context.buildPersonPayload().assigneeUserId, null)
  context.applyPersonFromCheckpoint({}, person, true)
  assert.equal(person.name, '')
  assert.equal(person.userId, null)
  context.applyPersonFromCheckpoint({ responsibleUserId: '303' }, person, true)
  assert.equal(person.name, '')
  assert.equal(person.userId, '303')
})

test('manual reassignment survives refresh of the same checkpoint but not a checkpoint change', () => {
  const { context, person } = createCheckpointRuntime()
  Object.assign(person, { name: 'Manual owner', userId: '404', source: 'manual' })
  const checkpoint = { responsibleUserName: 'Configured owner', responsibleUserId: '505' }
  context.applyPersonFromCheckpoint(checkpoint, person, false)
  assert.equal(context.buildPersonPayload().assigneeUserId, '404')
  context.applyPersonFromCheckpoint(checkpoint, person, true)
  assert.equal(person.name, 'Configured owner')
  assert.equal(context.buildPersonPayload().assigneeUserId, '505')
})

test('old grid owner lookup cannot rebind an account after the checkpoint changes', async () => {
  let finishLookup
  const { context, person } = createCheckpointRuntime(() => new Promise(resolve => { finishLookup = resolve }))
  Object.assign(person, { name: 'Old owner', source: 'manual' })
  const binding = context.bindPersonIfExactName(person)
  context.applyPersonFromCheckpoint({ responsibleUserName: 'New owner' }, person, true)
  finishLookup([{ userId: '101', userName: 'Old owner' }])
  await binding
  assert.equal(person.name, 'New owner')
  assert.equal(person.userId, null)
  assert.equal(person.searching, false)
  assert.equal(person.candidates.length, 0)
})

test('submit stops when the grid owner changes during account resolution', async () => {
  let finishLookup
  const { context, person } = createCheckpointRuntime(() => new Promise(resolve => { finishLookup = resolve }))
  Object.assign(person, { name: 'Old owner', source: 'manual' })
  const validation = context.ensureAssigneeResolved()
  context.applyPersonFromCheckpoint({ responsibleUserName: 'New owner', responsibleUserId: '202' }, person, true)
  finishLookup([{ userId: '101', userName: 'Old owner' }])
  assert.notEqual(await validation, '')
  assert.equal(context.buildPersonPayload().assigneeUserId, '202')
})

test('officer and grid duties share one account; both identities own the daily form', async () => {
  const runtime = createRuntime()
  const roles = await runtime.moduleOf('@/utils/safety-role')
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const tasks = await runtime.moduleOf('@/utils/task-detail')
  const linkage = await runtime.moduleOf('@/utils/task-form-linkage')
  const accountRoleKey = roles.resolveAccountRoleKey(['network_inspector', 'safety_officer'])
  assert.equal(accountRoleKey, 'safety_officer')
  assert.equal(roles.getSafetyRole('network_inspector').name, '网格员')
  assert.equal(forms.getFormByRoleKey(accountRoleKey).key, 'daily')
  // ★ 2026-11-17：后端已上线 FORM_DAILY + ROLE_NETWORK_INSPECTOR → safety_officer 的提交路由，
  //   网格员改为日检表负责人。原断言为 null，对应 11-13「网格员只交整改反馈、日检表归安全员」的旧口径。
  assert.equal(forms.getFormByRoleKey('network_inspector').key, 'daily')
  assert.equal(linkage.requiresSupervisorGate(accountRoleKey), false)
  const assigned = { issueId: 'hazard', issueStatus: '0', assigneeUserId: '202', creatorUserId: '101' }
  assert.equal(tasks.canCompleteTask(assigned, { userId: '202', accountRoleKey }), true)
  assert.equal(tasks.canCompleteTask(assigned, { userId: '101', accountRoleKey }), false)
  const pending = { ...assigned, issueStatus: '1', reviewerUserId: '101', verifyMode: 'creator' }
  assert.equal(linkage.resolveCardReviewer(pending, { userId: '101', accountRoleKey }).allowed, true)
  assert.equal(linkage.resolveCardReviewer(pending, { userId: '202', accountRoleKey }).allowed, false)
  const selfTask = { ...assigned, creatorUserId: '202' }
  assert.equal(linkage.resolveVerifyMode(selfTask), 'none')
  assert.equal(linkage.resolveCardReviewer(selfTask, { userId: '202', accountRoleKey }).allowed, false)
})


test('daily snapshots count each task once using latest submission and keep every manual row', async () => {
  const runtime = createRuntime()
  const { buildWeeklyMetrics, buildWeeklyIssues } = await runtime.moduleOf('@/utils/safety-daily-summary')
  const old = { recordId: 'A', point: '同一地点', problem: '通道堆物', level: 'general', status: '0' }
  const manual = { point: '同一地点', problem: '人工补录', level: 'general', status: '0' }
  const items = [
    { row: { formId: 'morning', submitTime: '2026-12-02 09:00:00' }, model: { items: [old, manual] } },
    { row: { formId: 'afternoon', submitTime: '2026-12-02 15:00:00' }, model: { items: [
      { ...old, status: '2', handleTime: '2026-12-02 14:00:00' },
      { ...old, recordId: 'B' }, manual
    ] } }
  ]
  const before = JSON.stringify(items)
  const window = { startDate: '2026-11-30', endDate: '2026-12-06' }
  for (const entries of [items, items.slice().reverse()]) {
    const { metrics } = buildWeeklyMetrics(entries, window)
    assert.equal(metrics.foundTotal, '4')
    assert.equal(metrics.closedCount, '1')
    assert.equal(metrics.reportedPending, '3')
    const issues = buildWeeklyIssues(entries)
    assert.equal(issues.length, 4)
  }
  assert.equal(JSON.stringify(items), before)
  // 最新快照可以回退状态；后一张遗漏 A 也不能把早先的 A 漏掉。
  const latest = { row: { formId: 'evening', submitTime: '2026-12-02 18:00:00' }, model: { items: [{ ...old, recordId: 'B', status: '2' }] } }
  assert.equal(buildWeeklyMetrics(items.concat(latest), window).metrics.closedCount, '2')
  latest.model.items.push({ ...old, sourceRecordId: 'A', recordId: '', status: '0' })
  assert.equal(buildWeeklyMetrics(items.concat(latest), window).metrics.closedCount, '1')
})

test('merging grid snapshots updates task provenance, preserves distinct tasks and retains manual rows', async () => {
  const { latestDailyRecords, mergeDailySummaryRows } = await createRuntime().moduleOf('@/utils/safety-daily-records')
  const old = { point: '教学楼', problem: '相同文字', sourceRecordId: 'A', sourceSubmitTime: '2026-12-02 09:00:00', status: '0' }
  const fresh = { ...old, sourceSubmitTime: '2026-12-02 15:00:00', status: '2' }
  const manual = { point: '教学楼', problem: '相同文字' }
  const result = mergeDailySummaryRows([old, manual], [fresh, { ...fresh, sourceRecordId: 'B' }, manual], 40)
  assert.equal(result.rows.length, 4)
  assert.equal(result.updated, 1)
  assert.equal(result.rows[0].status, '2')
  assert.equal(old.status, '0')
  assert.equal(mergeDailySummaryRows(result.rows, [fresh, old], 40).rows[0].status, '2')
  const snapshot = latestDailyRecords([{ row: { formId: 'f' }, model: { items: [manual, { recordId: 'A' }, manual] } }])[0]
  assert.equal(snapshot.model.items[2].sourceRowId, 'f:2')
  const capped = mergeDailySummaryRows([old], [{ ...fresh, sourceRecordId: 'B' }], 1)
  assert.equal(capped.overflow, 1)
})

async function createSummaryRuntime(list, getDetail) {
  const runtime = createRuntime()
  const pages = []
  runtime.mockModule('@/api/inspectionForm', {
    getSubordinateInspectionForms: async params => { pages.push(params); return list(params) },
    getInspectionFormDetail: async id => getDetail(id)
  })
  return { ...runtime, pages, summary: await runtime.moduleOf('@/utils/safety-daily-summary') }
}

test('daily and weekly summaries read every page and preserve task IDs through grid aggregation', async () => {
  const all = Array.from({ length: 52 }, (_, i) => ({ formId: String(i), formStatus: '2', submitTime: `2026-12-02 ${i === 51 ? '15' : '09'}:00:00` }))
  const runtime = await createSummaryRuntime(
    p => ({ rows: all.slice((p.pageNum - 1) * 50, p.pageNum * 50), total: all.length }),
    id => ({ contentJson: JSON.stringify({ items: [{ recordId: id === '51' ? '0' : id, point: '楼', problem: '隐患', level: 'general', status: id === '51' ? '2' : '0' }] }) })
  )
  const result = await runtime.summary.fetchWeeklySummaryFromSubordinates()
  assert.equal(result.metrics.foundTotal, '51')
  assert.equal(result.metrics.closedCount, '1')
  assert.ok(runtime.pages.some(p => p.pageNum === 2))
  const daily = await runtime.summary.fetchDailySummaryFromSubordinates()
  const task = daily.rows.find(row => row.sourceRecordId === '0')
  assert.equal(task.status, '2')
  assert.equal(task.recordId, undefined)
  const { collectIssueReport } = await runtime.moduleOf('@/utils/inspection-serialize')
  assert.equal(collectIssueReport('daily', { items: [task] }).issues[0].recordId, '0')
})

test('incomplete daily summary sources fail without returning stale or partial statistics', async () => {
  for (const failure of ['page', 'detail', 'repeated']) {
    const runtime = await createSummaryRuntime(p => {
      if (failure === 'page' && p.pageNum === 2) throw new Error('offline')
      return { rows: p.pageNum === 1 || failure === 'repeated' ? [{ formId: 'one', formStatus: '2' }] : [], total: failure === 'detail' ? 1 : 2 }
    }, () => {
      if (failure === 'detail') throw new Error('offline')
      return { contentJson: JSON.stringify({ items: [{ recordId: 'A', problem: '隐患' }] }) }
    })
    await assert.rejects(runtime.summary.fetchWeeklySummaryFromSubordinates())
  }
})

test('starting another daily form clears submitted identity, restores the new draft and keeps weekly rules', async () => {
  const runtime = await createFormRuntime('2')
  const { page } = runtime
  await page.hydrateRemoteForm()
  page.model.inspectorSign = 'old signature'
  const submitted = JSON.stringify(page.model)
  assert.equal(page.canNewDailyForm, true)
  page.onNewDailyForm()
  assert.equal(page.formReadonly, false)
  assert.equal(page.remoteFormId, '')
  assert.equal(page.remoteVersion, '')
  assert.notEqual(page.model.inspectorSign, 'old signature')
  assert.equal(page.model.formId, undefined)
  await page.hydrateRemoteForm()
  assert.equal(page.remoteFormId, '')
  const next = await createFormRuntime('2')
  for (const [key, value] of runtime.memory) next.memory.set(key, value)
  next.page.restoreDraft()
  await next.page.hydrateRemoteForm()
  assert.equal(next.page.formReadonly, false)
  assert.equal(next.page.remoteFormId, '')
  assert.ok(submitted.includes('server-form'))
  next.page.formKey = 'weekly'
  next.page.remoteFormStatus = '2'
  assert.equal(next.page.canNewDailyForm, false)
  next.page.onNewDailyForm()
  assert.equal(next.page.formKey, 'weekly')
})

test('daily submission tokens survive retry and process restore, and change for a new sheet', async () => {
  const runtime = await createFormRuntime()
  const first = runtime.page.buildWritePayload('{}')
  assert.ok(first.clientSubmissionId)
  assert.equal(runtime.page.buildWritePayload('{}').clientSubmissionId, first.clientSubmissionId)
  const next = await createFormRuntime()
  for (const [key, value] of runtime.memory) next.memory.set(key, value)
  next.page.restoreDraft()
  assert.equal(next.page.buildWritePayload('{}').clientSubmissionId, first.clientSubmissionId)
  next.page.remoteFormStatus = '2'
  next.page.onNewDailyForm()
  const second = next.page.buildWritePayload('{}')
  assert.notEqual(second.clientSubmissionId, first.clientSubmissionId)
  assert.equal(second.formId, undefined)
  assert.equal(second.version, undefined)
})

test('old backend day-level duplicates preserve the new daily draft instead of reporting success', async () => {
  const runtime = await createFormRuntime('2', {
    submit: async () => ({ formId: 'morning-form', formStatus: '2', duplicated: true })
  })
  const { page } = runtime
  page.model.zeroReport = true
  page.model.inspectorSign = 'signed'
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  page.showFormErrors = errors => assert.fail(JSON.stringify(errors))
  page.alert = () => {}
  await page.onSubmit()
  assert.equal(page.remoteFormId, '')
  assert.equal(page.formReadonly, false)
  assert.equal(page.model.inspectorSign, 'signed')
  assert.equal(runtime.memory.get(page.draftKey()).inspectorSign, 'signed')
})


test('two successful daily submissions use independent form IDs and snapshots', async () => {
  const writes = []
  const runtime = await createFormRuntime('2', {
    submit: async payload => {
      writes.push(structuredClone(payload))
      return { formId: 'form-' + writes.length, formStatus: '2', version: '1', clientSubmissionId: payload.clientSubmissionId }
    }
  })
  const { page } = runtime
  page.confirmToRecords = () => {}
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  page.model.items = [{ recordId: 'A', point: '楼', problem: '隐患', level: 'general', status: '0' }]
  page.model.inspectorSign = 'morning-signature'
  await page.onSubmit()
  assert.equal(page.remoteFormId, 'form-1')
  assert.equal(page.canNewDailyForm, true)
  const first = JSON.stringify(writes[0])
  page.onNewDailyForm()
  page.model.items = [{ recordId: 'A', point: '楼', problem: '隐患', level: 'general', status: '2' }]
  page.model.inspectorSign = 'afternoon-signature'
  await page.onSubmit()
  assert.equal(page.remoteFormId, 'form-2')
  assert.equal(writes[1].formId, undefined)
  assert.notEqual(writes[1].clientSubmissionId, writes[0].clientSubmissionId)
  assert.equal(JSON.stringify(writes[0]), first)
  assert.equal(JSON.parse(writes[0].contentJson).items[0].status, '0')
  assert.equal(JSON.parse(writes[1].contentJson).items[0].status, '2')
  assert.equal(runtime.memory.has(page.draftKey()), false)
})

test('blank daily template rows are not turned into manual records by provenance metadata', async () => {
  const { latestDailyRecords } = await createRuntime().moduleOf('@/utils/safety-daily-records')
  const entry = { row: { formId: 'f' }, model: { items: [{ point: '', problem: '' }, { point: '楼', problem: '隐患' }] } }
  const result = latestDailyRecords([entry])
  assert.equal(result[0].model.items.length, 1)
  assert.equal(result[0].model.items[0].sourceRowId, 'f:1')
})

test('checkpoint picker pages respect server page size and do not fall back on failures', async () => {
  const rt = createRuntime()
  const calls = []
  let problem = null
  rt.mockModule('@/utils/request', { default: async options => {
    calls.push(options)
    if (problem) throw problem
    return { data: { rows: [{ checkpointId: String(options.params.pageNum) }], total: 3, pageNum: options.params.pageNum, pageSize: 1 } }
  } })
  const picker = await rt.moduleOf('@/utils/checkpoint-pool')
  assert.equal((await picker.loadPickerPage('崇9', 1)).hasMore, true)
  const last = await picker.loadPickerPage('崇9', 3)
  assert.equal(last.options[0].checkpointId, '3')
  assert.equal(last.hasMore, false)
  for (const code of [403, 503]) {
    problem = Object.assign(new Error('failed'), { statusCode: code })
    await assert.rejects(picker.loadPickerPage('A112', 1), error => error === problem)
  }
  assert.equal(calls.length, 4)
  assert.ok(calls.every(call => call.url === '/checkpoint/selectable/page'))
  assert.equal(calls[1].params.pageNum, 3)
  assert.equal(calls[1].params.pageSize, 30)
})

test('checkpoint paging interprets Spring business errors and gateway errors through the request layer', async () => {
  for (const [statusCode, code, fallback] of [
    [200, 404, true], [200, 405, true], [404, null, true], [405, null, true],
    [200, 403, false], [200, 500, false], [503, null, false]
  ]) {
    let legacyCalls = 0
    const rt = createRuntime({
      request(options) {
        const path = new URL(options.url).pathname
        if (path.endsWith('/checkpoint/selectable/page')) {
          options.success({ statusCode, data: code === null ? '' : { code, msg: 'fixture' } })
        } else if (path.endsWith('/checkpoint/list/by-scan')) {
          legacyCalls++
          options.success({ statusCode: 200, data: { code: 200, data: [{ checkpointId: '11' }] } })
        } else {
          assert.ok(path.includes('/system/dict/'), path)
          options.success({ statusCode: 200, data: { code: 200, data: [] } })
        }
      }
    })
    const picker = await rt.moduleOf('@/utils/checkpoint-pool')
    const page = picker.loadPickerPage('', 1)
    if (fallback) {
      assert.equal((await page).options[0].checkpointId, '11')
      assert.equal(legacyCalls, 1)
    } else {
      await assert.rejects(page, error => (error.bizCode || error.statusCode) === (code || statusCode))
      assert.equal(legacyCalls, 0)
    }
  }
})

test('legacy checkpoint results reach the next page and recent rows are scoped to the session', async () => {
  const rt = createRuntime()
  const rows = Array.from({ length: 33 }, (_, i) => ({ checkpointId: String(i + 1), roomNum: 'A' + i, responsibleUserName: 'Private' }))
  const calls = []
  rt.mockModule('@/utils/request', { default: async ({ url }) => {
    calls.push(url)
    if (url === '/checkpoint/selectable/page') throw Object.assign(new Error('missing'), { statusCode: 404 })
    if (url === '/checkpoint/list/by-scan') return { data: rows }
    return { data: [] }
  } })
  const auth = await rt.moduleOf('@/utils/auth')
  auth.setToken('first')
  const picker = await rt.moduleOf('@/utils/checkpoint-pool')
  const first = await picker.loadPickerPage('', 1)
  const second = await picker.loadPickerPage('', 2, first.legacyMatches)
  assert.equal(first.options.length, 30)
  assert.equal(second.options.length, 3)
  assert.equal(second.hasMore, false)
  assert.equal(calls.filter(url => url === '/checkpoint/list/by-scan').length, 1)
  for (const row of rows) picker.rememberCheckpoint(row)
  picker.rememberCheckpoint(rows[30])
  const recent = picker.recentCheckpoints()
  assert.equal(recent.length, 5)
  assert.equal(recent[0].checkpointId, '31')
  assert.equal(recent[0].responsibleUserName, undefined)
  auth.setToken('second')
  assert.equal(picker.recentCheckpoints().length, 0)
})


test('incomplete daily receipts cannot hydrate an older sheet or clear the new draft', async () => {
  for (const result of [null, { formId: 'new-form' }, { formStatus: '2' }]) {
    const runtime = await createFormRuntime('2', { submit: async () => result })
    const { page } = runtime
    page.model.zeroReport = true
    page.model.inspectorSign = 'new signature'
    page.confirmPeriodAlignment = async () => true
    page.confirmAggregateReady = async () => true
    page.hydrateRemoteForm = () => assert.fail('must not guess using latest sheet')
    page.alert = () => {}
    await page.onSubmit()
    assert.equal(page.remoteFormId, '')
    assert.equal(page.remoteFormStatus, '')
    assert.equal(runtime.memory.get(page.draftKey()).inspectorSign, 'new signature')
  }
})

test('daily writes stop if their retry token cannot be saved locally', async () => {
  let writes = 0
  const runtime = await createFormRuntime('2', {
    submit: async () => { writes++ },
    uni: { setStorageSync() { throw new Error('storage full') } }
  })
  const { page } = runtime
  page.model.zeroReport = true
  page.model.inspectorSign = 'signature'
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  await page.onSubmit()
  assert.equal(writes, 0)
  assert.equal(page.model.inspectorSign, 'signature')
})

test('repeated grid merges break equal submission times by source form ID', async () => {
  const { mergeDailySummaryRows } = await createRuntime().moduleOf('@/utils/safety-daily-records')
  const old = { sourceRecordId: 'A', sourceSubmitTime: '2026-12-02 09:00:00', sourceFormId: '100', status: '0' }
  const fresh = { ...old, sourceFormId: '101', status: '2' }
  const result = mergeDailySummaryRows([old], [fresh], 40)
  assert.equal(result.updated, 1)
  assert.equal(result.rows[0].status, '2')
  assert.equal(mergeDailySummaryRows(result.rows, [old], 40).rows[0].status, '2')
})


test('campus deadline filtering follows Shanghai midnight for wall times and offsets', async () => {
  const { campusDay, campusDeadline } = await createRuntime().moduleOf('@/utils/task-list')
  assert.equal(campusDay(Date.parse('2026-12-02T16:00:00Z')), '2026-12-03')
  assert.equal(campusDeadline('2026-12-02T16:05:00Z'), '2026-12-03 00:05')
  assert.equal(campusDeadline('2026-12-02 23:55:00'), '2026-12-02 23:55')
  assert.equal(campusDeadline(null), '')
})

test('overview counts use authoritative zero and leave legacy list counts for lazy loading', async () => {
  const rt = createRuntime()
  let basis = 'myList'
  let probes = 0
  rt.mockModule('@/api/issue', {
    getIssueStatistics: async () => ({ data: { countBasis: basis, mine: {
      total: 8, unprocessed: 3, pending: 3, overdue: 2, completed: 0
    } } }),
    getMyTaskList: async () => { probes++; return { total: 4 } }
  })
  const stats = await rt.moduleOf('@/utils/task-stats')
  assert.equal((await stats.getTaskStats({}, true)).listAligned, true)
  assert.equal((await stats.getTaskStats({})).mine.completed, 0)
  basis = ''
  assert.equal((await stats.getTaskStats({}, true)).mine.completed, null)
  assert.equal(probes, 0)
  assert.equal((await stats.getTaskStats({})).mine.completed, 4)
  assert.equal(probes, 1)
})

test('task center distinguishes first-page and append failures and retries the same filtered page', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/index.uvue'), 'utf8')
  const methods = source.slice(source.indexOf('  function updatePaginationState('), source.indexOf('  function refreshTabAndStats('))
  const pagination = await createRuntime().moduleOf('@/utils/task-list')
  const ref = value => ({ value })
  const calls = []
  const state = {
    currentStatus: ref('pending'), currentTab: ref('task'), currentPage: ref(1), pageSize: 1,
    tasks: ref([]), currentLoadParams: ref({}), isListLoading: ref(false), hasMore: ref(true),
    firstPageError: ref(false), appendError: ref(false), listRequestKey: 0,
    appendUniqueTasks: pagination.appendUniqueTasks, resolveHasMore: pagination.resolveHasMore,
    fetchTaskPage: async args => {
      calls.push(args)
      if (calls.length % 2) throw new Error('timeout')
      return { total: 2, list: [{ issueId: String(args.pageNum) }] }
    }
  }
  const page = vm.runInNewContext(methods + '\n;({reloadCurrentTabTasks, retryFirstPage, loadMoreCurrentTasks})', state)
  await page.reloadCurrentTabTasks({ beginTime: '2026-12-01' })
  assert.equal(state.firstPageError.value, true)
  page.retryFirstPage()
  await flush()
  page.loadMoreCurrentTasks()
  await flush()
  assert.equal(state.appendError.value, true)
  assert.equal(state.tasks.value.length, 1)
  page.loadMoreCurrentTasks()
  await flush()
  assert.deepEqual(calls.map(call => call.pageNum), [1, 1, 2, 2])
  assert.ok(calls.every(call => call.params.beginTime === '2026-12-01' && call.status === 'pending'))
  assert.equal(state.hasMore.value, false)
  assert.equal(state.tasks.value.length, 2)
})

test('inspection result switches preserve hazard details and send the selected branch', () => {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const result = source.slice(source.indexOf('  const noHazardSelected ='), source.indexOf('  const photoFormatText'))
  const payload = source.slice(source.indexOf('  function buildIssueReportPayload'), source.indexOf('  function scrollToField'))
  const fields = {
    issueType: '消防设施隐患', issueTypeCode: 'fire', issueTypeOptions: [{ desc: '无隐患', code: 'none' }],
    taskDescription: '通道堆物', rectificationMeasures: '移走堆物', selectedTagId: 'T1',
    selectedTagName: '通道', severityLevel: 'H', severityOptions: [{ key: 'L' }, { key: 'H' }],
    checkpointId: 'C1', photos: [], deadline: '2026-12-03 18:00:00', specialCheckId: '', isReported: 1, publishRoleKey: 'officer'
  }
  const ref = value => ({ value })
  const env = { ref, computed: fn => ({ get value() { return fn() } }),
    refreshDefaultDeadline() {}, buildPersonPayload: () => ({ assigneeUserId: 'U1' }),
    PRIMARY_RESPONSIBLE_PUSH_PAGE: '/reply', DETAIL_PUSH_PAGE: '/detail'
  }
  for (const [key, value] of Object.entries(fields)) env[key] = ref(value)
  const page = vm.runInNewContext(result + payload + '\n;({setInspectionResult, buildIssueReportPayload})', env)
  page.setInspectionResult(true)
  const clean = page.buildIssueReportPayload()
  assert.deepEqual([clean.issueCategory, clean.issueDesc, clean.issueSol, clean.issueLevel, clean.tagId, clean.isReported],
    ['none', '无', '无', 'L', null, '0'])
  page.setInspectionResult(false)
  const hazard = page.buildIssueReportPayload()
  assert.deepEqual([hazard.issueCategory, hazard.issueDesc, hazard.issueSol, hazard.issueLevel, hazard.tagId, hazard.isReported],
    ['fire', '通道堆物', '移走堆物', 'H', 'T1', '1'])
})


test('lost daily receipt retries the original payload and preserves later corrections', async () => {
  const writes = []
  const runtime = await createFormRuntime('2', { submit: async payload => {
    writes.push(structuredClone(payload))
    if (writes.length === 1) throw new Error('lost receipt')
    return { formId: 'committed', formStatus: '2', duplicated: true, clientSubmissionId: payload.clientSubmissionId }
  } })
  const { page } = runtime
  page.model.items = [{ recordId: 'A', problem: '隐患', status: '0' }]
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  page.alert = () => {}
  page.confirmToRecords = () => assert.fail('must preserve edited draft')
  await page.onSubmit()
  page.model.items[0].status = '2'
  await page.onSubmit()
  assert.equal(writes[0].contentJson, writes[1].contentJson)
  assert.equal(writes[0].clientSubmissionId, writes[1].clientSubmissionId)
  assert.equal(page.model.items[0].status, '2')
  assert.equal(page.remoteFormId, '')
  assert.equal(page.formReadonly, false)
  assert.equal(runtime.memory.get(page.draftKey()).items[0].status, '2')
  assert.notEqual(page.buildWritePayload('{}').clientSubmissionId, writes[0].clientSubmissionId)
})

test('an explicitly mismatched daily token is rejected even without duplicated=true', async () => {
  const runtime = await createFormRuntime('2', { submit: async () => ({ formId: 'other', formStatus: '2', clientSubmissionId: 'other-token' }) })
  const { page } = runtime
  page.model.zeroReport = true
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  page.alert = () => {}
  page.confirmToRecords = () => assert.fail('not our receipt')
  await page.onSubmit()
  assert.equal(page.remoteFormId, '')
  assert.ok(runtime.memory.has(page.draftKey()))
})

test('daily aggregation rejects malformed pages and compares zoned snapshots as instants', async () => {
  const runtime = await createSummaryRuntime(p => p.pageNum === 1
    ? { rows: [{ formId: 'old', formStatus: '2' }], total: null } : {},
    () => ({ contentJson: JSON.stringify({ items: [] }) }))
  await assert.rejects(runtime.summary.fetchWeeklySummaryFromSubordinates())
  const { latestDailyRecords, mergeDailySummaryRows } = await runtime.moduleOf('@/utils/safety-daily-records')
  const item = { recordId: 'A', problem: '隐患', status: '0' }
  const result = latestDailyRecords([
    { row: { formId: 'old', submitTime: '2026-12-02 09:00:00' }, model: { items: [item] } },
    { row: { formId: 'new', submitTime: '2026-12-02T02:00:00Z' }, model: { items: [{ ...item, status: '2' }] } }
  ])
  assert.equal(result[0].model.items[0].status, '2')
  const merged = mergeDailySummaryRows([{ sourceRecordId: 'A', sourceSubmitTime: '2026-12-02 09:00:00', status: '0' }],
    [{ sourceRecordId: 'A', sourceSubmitTime: '2026-12-02T02:00:00Z', status: '2' }], 40)
  assert.equal(merged.rows[0].status, '2')
  const manual = { point: '楼', problem: '补录', sourceRowId: 'original:1' }
  const forms = [{ row: { formId: '1' }, model: { items: [manual] } }, { row: { formId: '2' }, model: { items: [manual] } }]
  assert.equal(latestDailyRecords(forms).reduce((n, e) => n + e.model.items.length, 0), 1)
})

async function createDialogRuntime(native = false) {
  const timers = []
  const modals = []
  const runtime = createRuntime({ showModal: options => modals.push(options) }, {
    setTimeout: callback => { timers.push(callback); return timers.length }
  })
  const dialog = await runtime.moduleOf('@/utils/app-dialog')
  if (!native) dialog.registerDialogHost()
  return { runtime, dialog, modals, runTimers: () => { while (timers.length) timers.shift()() } }
}

test('same-frame dialogs cancel the replaced waiter and keep the latest result', async () => {
  const { dialog, runTimers } = await createDialogRuntime()
  let first = 'pending'
  let second = 'pending'
  dialog.confirmDialog({ title: 'first' }).then(value => { first = value })
  dialog.confirmDialog({ title: 'second' }).then(value => { second = value })
  runTimers()
  await flush()
  assert.equal(first, false)
  assert.equal(second, 'pending')
  assert.equal(dialog.dialogState.title, 'second')
  dialog.closeDialog({ confirm: true })
  await flush()
  assert.equal(second, true)
})

test('reset cancels a dialog before its deferred mount and cannot reopen it', async () => {
  const { dialog, runTimers } = await createDialogRuntime()
  let result = 'pending'
  dialog.confirmDialog({ title: 'old page' }).then(value => { result = value })
  dialog.resetDialog()
  runTimers()
  await flush()
  assert.equal(result, false)
  assert.equal(dialog.isDialogVisible(), false)
})

test('a late native modal result cannot confirm a replaced dialog', async () => {
  const { dialog, modals, runTimers } = await createDialogRuntime(true)
  let first = 'pending'
  let second = 'pending'
  dialog.confirmDialog({ title: 'first' }).then(value => { first = value })
  runTimers()
  dialog.confirmDialog({ title: 'second' }).then(value => { second = value })
  runTimers()
  modals[0].success({ confirm: true })
  await flush()
  assert.equal(first, false)
  assert.equal(second, 'pending')
  modals[1].success({ confirm: true })
  await flush()
  assert.equal(second, true)
})

async function createUserRuntime(overrides = {}) {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const cleanup = []
  let clears = 0
  runtime.mockModule('vue', {
    reactive: value => value, ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } })
  })
  runtime.mockModule('pinia', { defineStore: (_, setup) => setup })
  runtime.mockModule('@/api/login', {
    getInfo: overrides.getInfo || (async () => ({ data: { user: { userId: 'A' }, roles: [] } })),
    login() {}, logout: overrides.logout || (async () => {})
  })
  runtime.mockModule('@/api/system/user', { cancelAccount() {} })
  runtime.mockModule('@/utils/push', {
    bindPushClientId: async () => {}, unbindPushClientId: overrides.unbind || (async () => {})
  })
  runtime.mockModule('@/utils/session', {
    clearLoginState: () => { clears++; auth.removeToken(); cleanup.forEach(fn => fn()) },
    registerLoginStateCleanup: fn => cleanup.push(fn)
  })
  runtime.mockModule('@/utils/remember-login', { clearRememberedLogin() {} })
  auth.setCredentials('A', 'A-refresh')
  const { useUserStore } = await runtime.moduleOf('@/store/modules/user')
  return { ...runtime, auth, user: useUserStore(), getClears: () => clears }
}

test('logout cannot send a later logout request under the next account', async () => {
  let finishUnbind
  let logouts = 0
  const runtime = await createUserRuntime({
    unbind: () => new Promise(resolve => { finishUnbind = resolve }),
    logout: async () => { logouts++ }
  })
  const pending = runtime.user.logOut()
  await flush()
  runtime.auth.setCredentials('B', 'B-refresh')
  finishUnbind()
  await pending
  assert.equal(logouts, 0)
  assert.equal(runtime.auth.getToken(), 'B')
  assert.equal(runtime.getClears(), 0)
})

test('a delayed logout response preserves a newly signed-in account', async () => {
  let finishLogout
  const runtime = await createUserRuntime({ logout: () => new Promise(resolve => { finishLogout = resolve }) })
  const pending = runtime.user.logOut()
  await flush()
  runtime.auth.setCredentials('B', 'B-refresh')
  finishLogout()
  await pending
  assert.equal(runtime.auth.getToken(), 'B')
  assert.equal(runtime.getClears(), 0)
})

test('profile refresh removes permissions omitted by a lower-privilege profile', async () => {
  const runtime = await createUserRuntime()
  runtime.user.permissions.value = ['*:*:*']
  await runtime.user.getInfo()
  assert.deepEqual(Array.from(runtime.user.permissions.value), [])
  assert.deepEqual(Array.from(runtime.user.roles.value), ['ROLE_DEFAULT'])
})

test('HTTP 409 form writes reach the optimistic-lock conflict handler', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/api/inspectionForm')
  const pending = forms.confirmInspectionForm({ formId: 'shared', version: '1' })
    .catch(error => error)
  runtime.requests[0].success({ statusCode: 409, data: { message: 'Conflict' } })
  const error = await pending
  assert.equal(error.statusCode, 409)
  assert.equal(forms.isFormWriteConflict(error), true)
})

test('malformed inspection pages fail instead of hiding records as an empty result', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/api/inspectionForm')
  for (const body of [{ code: 200, data: {} }, { code: 200, rows: null }, { code: 200, data: { rows: 'invalid' } }]) {
    const pending = forms.getMyInspectionForm().then(() => false, () => true)
    runtime.requests[runtime.requests.length - 1].success({ statusCode: 200, data: body })
    assert.equal(await pending, true, JSON.stringify(body))
  }
  const empty = forms.getMyInspectionForm()
  runtime.requests[runtime.requests.length - 1].success({ statusCode: 200, data: { code: 200, data: null } })
  assert.equal((await empty).rows.length, 0)
})

async function prepareWeeklySubmission(options = {}) {
  const runtime = await createFormRuntime('0', options)
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const page = runtime.page
  page.formKey = 'weekly'
  page.staticRoleKey = 'safety_director'
  page.model = forms.createSafetyFormModel('weekly')
  Object.assign(page.model, { reportStart: '2026-11-30', reportEnd: '2026-12-06', foundTotal: '0', analysis: '本周检查情况' })
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  page.showFormErrors = errors => assert.fail(JSON.stringify(errors))
  page.alert = () => {}
  page.confirmToRecords = () => assert.fail('an incomplete receipt is not confirmed success')
  return runtime
}

test('a weekly submission cannot use a new account after awaiting confirmation', async () => {
  const writes = []
  const runtime = await prepareWeeklySubmission({ submit: async payload => { writes.push(payload); return null } })
  const auth = await runtime.moduleOf('@/utils/auth')
  let finishConfirmation
  runtime.page.confirmPeriodAlignment = () => new Promise(resolve => { finishConfirmation = resolve })
  const pending = runtime.page.onSubmit()
  auth.setCredentials('B', 'B-refresh')
  finishConfirmation(true)
  await pending
  assert.equal(writes.length, 0)
})

test('an incomplete weekly receipt preserves the draft and does not report success', async () => {
  const runtime = await prepareWeeklySubmission({ submit: async () => null })
  runtime.page.remoteFormId = 'existing-draft'
  runtime.page.remoteFormStatus = '0'
  runtime.page.onSaveDraft()
  await runtime.page.onSubmit()
  assert.equal(runtime.memory.get(runtime.page.draftKey()).analysis, '本周检查情况')
  assert.equal(runtime.page.formReadonly, false)
})

test('dialogs queued during splash remain sequential and reset invalidates old queued work', async () => {
  const { runtime, dialog, runTimers } = await createDialogRuntime()
  const splash = await runtime.moduleOf('@/utils/splash-session')
  splash.beginSplash()
  let first = 'pending'
  let second = 'pending'
  dialog.confirmDialog({ title: 'first queued' }).then(value => { first = value })
  dialog.confirmDialog({ title: 'second queued' }).then(value => { second = value })
  splash.finishSplash()
  runTimers()
  await flush()
  assert.equal(first, 'pending')
  assert.equal(dialog.dialogState.title, 'first queued')
  dialog.closeDialog({ confirm: true })
  await flush()
  runTimers()
  assert.equal(first, true)
  assert.equal(second, 'pending')
  dialog.closeDialog({ confirm: true })
  await flush()
  assert.equal(second, true)
  splash.beginSplash()
  dialog.confirmDialog({ title: 'abandoned page' }).then(value => { first = value })
  dialog.resetDialog()
  splash.finishSplash()
  runTimers()
  await flush()
  assert.equal(first, false)
  assert.equal(dialog.isDialogVisible(), false)
})

test('an old task-statistics failure cannot trigger fallback requests with the new account', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const stats = await runtime.moduleOf('@/utils/task-stats')
  auth.setCredentials('A', 'A-refresh')
  const pending = stats.getTaskStats()
  const original = runtime.requests.shift()
  auth.setCredentials('B', 'B-refresh')
  original.success({ statusCode: 200, data: { code: 200, data: {} } })
  await flush()
  const followups = runtime.requests.splice(0)
  for (const request of followups) request.success({ statusCode: 200, data: { code: 200, total: 9, rows: [] } })
  const result = await pending
  assert.equal(followups.length, 0)
  assert.equal(result.mine.completed, null)
})

test('HTTP upload failures cannot be accepted as successful image receipts', async () => {
  const runtime = createRuntime()
  const upload = (await runtime.moduleOf('@/utils/upload')).default
  for (const statusCode of [429, 500, 503]) {
    const pending = upload({ url: '/common/upload', filePath: '/photo.jpg' }).catch(error => error)
    runtime.uploads.shift().success({ statusCode, data: JSON.stringify({ code: 200, data: { url: '/unconfirmed.jpg' } }) })
    const error = await pending
    assert.equal(error.statusCode, statusCode)
  }
})

test('200 repeated submit actions on one daily form send one write with one retry token', async () => {
  const writes = []
  let finishWrite
  const runtime = await createFormRuntime('0', { submit: payload => {
    writes.push(structuredClone(payload))
    return new Promise(resolve => { finishWrite = resolve })
  } })
  const page = runtime.page
  page.model.zeroReport = true
  page.confirmPeriodAlignment = async () => true
  page.confirmAggregateReady = async () => true
  page.confirmToRecords = () => {}
  const actions = Array.from({ length: 200 }, () => page.onSubmit())
  await flush()
  assert.equal(writes.length, 1)
  assert.ok(writes[0].clientSubmissionId)
  finishWrite({ formId: 'confirmed-once', formStatus: '2', clientSubmissionId: writes[0].clientSubmissionId })
  await Promise.all(actions)
  await page.onSubmit()
  assert.equal(writes.length, 1)
  assert.equal(page.formReadonly, true)
})
test('release fixes isolate credentials, reject legacy origins and settle storage failures', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  const config = (await runtime.moduleOf('@/config')).default
  auth.setCredentials('old-access', 'old-refresh')
  config.baseUrl = 'https://changed.invalid'
  assert.equal(auth.getToken(), '')
  assert.equal(auth.getRefreshToken(), '')
  runtime.memory.set('App-Token', 'legacy-access')
  assert.equal(auth.getToken(), '')

  let failWrite = false
  const failing = createRuntime({ setStorageSync(key, value) {
    if (failWrite) throw new Error('storage full')
    failing.memory.set(key, value)
  } })
  const credentials = await failing.moduleOf('@/utils/auth')
  credentials.setCredentials('access', 'refresh')
  const renewal = await failing.moduleOf('@/utils/token-refresh')
  failWrite = true
  const first = renewal.refreshAccessToken()
  const firstError = assert.rejects(first, /保存失败/)
  failing.requests.shift().success({ statusCode: 200, data: { code: 200, data: { access_token: 'new', refresh_token: 'new-refresh' } } })
  await firstError
  failWrite = false
  const second = renewal.refreshAccessToken()
  assert.equal(failing.requests.length, 1)
  refreshSuccess(failing.requests.shift())
  await second
})

test('resume recognizes a standalone kicked-out code', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  auth.setCredentials('access', 'refresh')
  const renewal = await runtime.moduleOf('@/utils/token-refresh')
  const failure = assert.rejects(renewal.refreshOnResume(), { authFailReason: 'KICKED_OUT' })
  runtime.requests.shift().success({ statusCode: 200, data: { code: 4011 } })
  await failure
})

test('explicit daily validation rejection allows corrected content, network uncertainty retains its snapshot', async () => {
  for (const error of [Object.assign(new Error('invalid'), { bizCode: 422 }), new Error('offline')]) {
    const writes = []
    const runtime = await createFormRuntime('0', { submit: async payload => { writes.push(structuredClone(payload)); throw error } })
    const page = runtime.page
    page.model.zeroReport = true
    page.model.inspector = 'Old'
    await page.onSubmit()
    page.model.inspector = 'Corrected'
    await page.onSubmit()
    assert.equal(JSON.parse(writes[1].contentJson).inspector, error.bizCode ? 'Corrected' : 'Old')
    assert.equal(writes[0].clientSubmissionId === writes[1].clientSubmissionId, !error.bizCode)
  }
})

test('conflict reloads the original ID for every form and retains versions on read failure', async () => {
  for (const formKey of ['daily', 'weekly', 'monthly']) {
    const runtime = await createFormRuntime('0', { getDetail: () => ({
      formId: 'original', formStatus: '0', version: '8', contentJson: JSON.stringify({ inspector: 'latest' })
    }) })
    const page = runtime.page
    page.formKey = formKey
    page.remoteFormId = 'original'
    page.remoteVersion = '1'
    page.linkTaskId = 'task-1'
    page.alert = () => {}
    await page.handleSubmitConflict()
    assert.equal(page.remoteFormId, 'original')
    assert.equal(page.remoteVersion, '8')
    runtime.setDetailFailure(true)
    await page.handleSubmitConflict()
    assert.equal(page.remoteFormId, 'original')
    assert.equal(page.remoteVersion, '8')
  }
})

test('zero flat statistics and repeated exports preserve actual values and separate files', async () => {
  const runtime = createRuntime()
  const stats = await runtime.moduleOf('@/utils/task-stats')
  const data = Object.fromEntries(['total', 'pending', 'completed', 'unprocessed', 'overdue'].map(key => ['mine.' + key, 0]))
  for (const value of Object.values(stats.normalizeTaskStats({ data }).mine)) assert.equal(value, 0)
  const exporter = await runtime.moduleOf('@/utils/safety-excel-export')
  const date = new Date('2026-12-06T10:00:00')
  assert.notEqual(exporter.buildExportFileName('daily', date), exporter.buildExportFileName('daily', date))
  const cycle = await runtime.moduleOf('@/utils/point-task-form')
  assert.match(cycle.getCycleWindow(1).startDate, /^\d{4}-\d{2}-\d{2}$/)
})

test('a draft can acquire a late profile only within its original session and before disposal', async () => {
  const runtime = createRuntime()
  runtime.account.id = ''
  const { openFieldDraft } = await runtime.moduleOf('@/utils/field-draft')
  const draft = openFieldDraft('publish', 'current')
  assert.equal(draft.active(), false)
  runtime.account.id = 'A'
  assert.equal(draft.active(), true)
  draft.dispose()
  assert.equal(draft.active(), false)
})

test('checkpoint change clears missing location and room fields', async () => {
  const runtime = createRuntime()
  const { normalizeCheckpoint } = await runtime.moduleOf('@/utils/checkpoint-normalizer')
  const src = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const context = { normalizeCheckpoint, persons: { value: [{}, {}, {}] }, applyPersonFromCheckpoint() {}, loadCheckpointTagItems() {}, P_ASSIGNEE: 0, P_SECONDARY: 1, P_SECRETARY: 2 }
  for (const key of 'checkpointId unitName checkpointName buildingName buildingId buildingFloor roomNum checkpointLocation pointPurpose pointPurposeId pointLevelId checkInspection statue maintainer tagLoadedCheckpointId'.split(' ')) context[key] = { value: '' }
  const apply = vm.runInNewContext('(' + src.match(/function applyCheckpointInfo\([^]*?\n  \}/)[0] + ')', context)
  apply({ checkpointId: 'A', checkpointLocation: 'A location', roomNum: 'A101' })
  apply({ checkpointId: 'B' })
  assert.equal(context.checkpointId.value, 'B')
  assert.equal(context.checkpointLocation.value, '')
  assert.equal(context.roomNum.value, '')
})

test('ledger date cancellation and failed append preserve the active query and retry page', async () => {
  const runtime = createRuntime()
  const { buildTimeFilterParams } = await runtime.moduleOf('@/utils/task-stats')
  const source = fs.readFileSync(path.join(root, 'pages/ledger/index.uvue'), 'utf8')
  const setup = source.match(/^<script setup>([^]*?)<\/script>/m)[1].replace(/^\s*import .*$/gm, '')
  const calls = []
  let fail = true
  const ledger = vm.runInNewContext(setup + ';({ refresh, loadMore, openDatePicker, pickPreset, showDatePicker, hasMore, appendError })', {
    ref: value => ({ value }), reactive: value => value, computed: fn => ({ get value() { return fn() } }), onShow() {}, PAGE_SIZE: 10,
    console: { error() {} }, buildTimeFilterParams, resolveHasMore: () => true,
    appendUniqueTasks: (old, next) => ({ list: [...old, ...next], added: next.length }),
    fetchTaskPage: async options => {
      calls.push(options)
      if (options.pageNum === 2 && fail) throw new Error('offline')
      return { list: [{ issueId: String(options.pageNum) }], total: 3 }
    }
  })
  await ledger.refresh()
  ledger.openDatePicker()
  ledger.pickPreset('week')
  ledger.showDatePicker.value = false
  await ledger.loadMore()
  assert.deepEqual(Object.keys(calls[1].params), [])
  assert.equal(ledger.hasMore.value, true)
  assert.equal(ledger.appendError.value, true)
  fail = false
  await ledger.loadMore()
  assert.equal(calls[2].pageNum, 2)
  assert.equal(ledger.appendError.value, false)
})
test('load tests reject missing task counts and accept zero counts', () => {
  const source = fs.readFileSync(path.join(root, 'scripts/load-test-read.js'), 'utf8')
  const definitions = source.slice(source.indexOf('function count'), source.indexOf('function buildOptions'))
  const accepts = vm.runInNewContext(definitions + ';endpoints[1].accepts')
  assert.equal(accepts({ mine: {} }), false)
  const mine = Object.fromEntries(['total', 'unprocessed', 'pending', 'completed', 'overdue'].map(key => [key, 0]))
  assert.equal(accepts({ mine }), true)
  assert.equal(accepts(Object.fromEntries(Object.entries(mine).map(([key, value]) => ['mine.' + key, value]))), true)
})

test('legacy special-check validation clears ended checks and preserves valid existing associations', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const code = source.match(/async function loadSpecialCheckList\([^]*?\n  \}/)[0]
  const context = {
    specialCheckLoading: { value: false }, specialCheckList: { value: [] },
    specialCheckId: { value: 'ended' }, specialCheckName: { value: 'old' }, specialCheckIndex: { value: -1 },
    getUnfinishedSpecialChecks: async () => ({ data: [{ specialCheckId: 'active', specialCheckName: 'Current' }] }),
    normalizeSpecialCheckList: value => value, uni: { showToast() {} }
  }
  const load = vm.runInNewContext('(' + code + ')', context)
  await load(true)
  assert.equal(context.specialCheckId.value, null)
  context.specialCheckId.value = 'active'
  await load(true)
  assert.equal(context.specialCheckId.value, 'active')
  assert.equal(context.specialCheckName.value, 'Current')
})

test('type loading exposes missing severity data as retryable failure', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')
  const code = source.match(/async function loadIssueEnums\([^]*?\n  \}/)[0]
  let levels = []
  const context = {
    issueEnumsState: { value: '' }, issueTypeOptions: { value: [] }, issueTypes: { value: [] },
    severityOptions: { value: [] }, severityLevel: { value: '' },
    getHazardCategories: async () => [{ dictValue: 'A', dictLabel: 'Type' }],
    getIssueLevels: async () => levels, getListFromResponse: value => value, unwrapDictPayload: value => value,
    normalizeIssueEnums: value => value, sortIssueLevels: value => value, hazardLevelDisplay: (code, text) => text
  }
  const load = vm.runInNewContext('(' + code + ')', context)
  await load()
  assert.equal(context.issueEnumsState.value, 'failed')
  levels = [{ dictValue: 'A', dictLabel: 'General' }]
  await load()
  assert.equal(context.issueEnumsState.value, 'ok')
  assert.equal(context.severityOptions.value.length, 1)
})

test('grid worker hides zero-report toggle while keeping safety officer zero-report and historical readonly display', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  assert.equal(forms.isZeroReportHiddenForRole('network_inspector'), true)
  assert.equal(forms.isZeroReportHiddenForRole('grid_member'), true)
  assert.equal(forms.isZeroReportHiddenForRole('school_grid_member'), true)
  assert.equal(forms.isZeroReportHiddenForRole('ROLE_NETWORK_INSPECTOR'), true)
  assert.equal(forms.isZeroReportHiddenForRole('safety_officer'), false)
  assert.equal(forms.isZeroReportHiddenForRole(''), false)

  const emptyWithZero = { items: [], zeroReport: true }
  const gridErrors = forms.validateSafetyForm('daily', emptyWithZero, { roleKey: 'network_inspector' })
  assert.equal(gridErrors.length, 1)
  assert.equal(gridErrors[0].key, 'items')
  assert.equal(gridErrors[0].message, '请至少完成一次安全检查')
  assert.equal(gridErrors[0].message.includes('零报告'), false)

  const officerErrors = forms.validateSafetyForm('daily', emptyWithZero, { roleKey: 'safety_officer' })
  assert.equal(officerErrors.length, 0)

  const tableSource = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const tableSetup = tableSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const tableProps = {
    formKey: 'daily', readonly: false, editableRows: true, hiddenFieldKeys: ['zeroReport'],
    model: { items: [], zeroReport: false }
  }
  const tableChanges = []
  const table = vm.runInNewContext(tableSetup + '\n;({ isFieldHidden, onToggleCheck })', {
    ...forms,
    ...checkRows,
    dayKey: () => '2026-12-14',
    dayRange: () => ({}),
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    defineProps: () => tableProps,
    defineEmits: () => value => tableChanges.push(value),
    watch() {},
    onUnmounted() {},
    defineExpose() {},
    uni: {},
    clearTimeout() {}
  })
  assert.equal(table.isFieldHidden('zeroReport'), true)
  assert.equal(table.isFieldHidden('inspectorSign'), false)
  table.onToggleCheck('zeroReport')
  assert.equal(tableProps.model.zeroReport, false)
  assert.equal(tableChanges.length, 0)

  let submitCalls = 0
  const notices = []
  const pageRuntime = await createFormRuntime('0', {
    submit: async () => { submitCalls += 1; return {} }
  })
  pageRuntime.page.staticRoleKey = 'network_inspector'
  pageRuntime.page.notify = message => notices.push(message)
  pageRuntime.page.confirmPeriodAlignment = async () => true
  pageRuntime.page.confirmAggregateReady = async () => true
  pageRuntime.page.model.zeroReport = true
  pageRuntime.page.onSaveDraft()
  pageRuntime.page.model.zeroReport = false
  pageRuntime.page.restoreDraft()
  assert.equal(pageRuntime.page.model.zeroReport, false)

  pageRuntime.page.model.zeroReport = true
  await pageRuntime.page.onSubmit()
  assert.equal(pageRuntime.page.model.zeroReport, false)
  assert.equal(submitCalls, 0)
  assert.deepEqual(notices, ['请至少完成一次安全检查'])

  const roleSource = fs.readFileSync(path.join(root, 'components/app-safety-role-form/app-safety-role-form.uvue'), 'utf8')
  const roleSetup = roleSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  const roles = await runtime.moduleOf('@/utils/safety-role')
  const linkage = await runtime.moduleOf('@/utils/task-form-linkage')
  const constants = await runtime.moduleOf('@/utils/inspection-constant')
  const roleProps = { roleKey: 'network_inspector', taskId: '', taskFormKey: '', gateLocked: false, gateLockedReason: '', identityShown: true }
  const rolePage = {
    formKey: 'daily',
    formReadonly: false,
    draftRestored: false,
    linkTaskId: '',
    linkTaskFormKey: '',
    model: { items: [], zeroReport: true },
    syncActiveForm() {}
  }
  const roleForm = vm.runInNewContext(roleSetup + '\n;({ hiddenFieldKeys, buttonClass, buttonLabel })', {
    ...roles,
    ...forms,
    ...linkage,
    ...constants,
    useSafetyFormPage: () => rolePage,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    watch() {},
    defineProps: () => roleProps,
    defineExpose() {}
  })
  const submitButton = { action: 'submit', label: '提交检查表', style: 'primary' }
  assert.deepEqual([...roleForm.hiddenFieldKeys.value], ['zeroReport'])
  assert.equal(roleForm.buttonClass(submitButton), 'srf__btn--primary')
  assert.equal(roleForm.buttonLabel(submitButton), '提交检查表')

  rolePage.formReadonly = true
  assert.deepEqual([...roleForm.hiddenFieldKeys.value], [])
  rolePage.model.zeroReport = false
  assert.deepEqual([...roleForm.hiddenFieldKeys.value], ['zeroReport'])

  roleProps.roleKey = 'safety_officer'
  rolePage.formReadonly = false
  rolePage.model.zeroReport = true
  assert.deepEqual([...roleForm.hiddenFieldKeys.value], [])
  assert.equal(roleForm.buttonClass(submitButton), 'srf__btn--success')
  assert.equal(roleForm.buttonLabel(submitButton), '提交零报告')
})

test('aggregating inspection records into tables has no row or pagination cap', async () => {
  const runtime = createRuntime()
  const { mergeDailySummaryRows } = await runtime.moduleOf('@/utils/safety-daily-records')
  const { buildWeeklyIssues } = await runtime.moduleOf('@/utils/safety-daily-summary')

  // 1. mergeDailySummaryRows 不传 limit 时不截断（超过原 40 行上限）
  const manyIncoming = Array.from({ length: 75 }, (_, i) => ({
    sourceRecordId: `T-${i + 1}`,
    sourceSubmitTime: '2026-12-14 09:00:00',
    point: `${i + 1}号楼`,
    problem: `问题${i + 1}`,
    status: '0'
  }))
  const merged = mergeDailySummaryRows([], manyIncoming)
  assert.equal(merged.rows.length, 75)
  assert.equal(merged.added, 75)
  assert.equal(merged.overflow, 0)

  // 2. buildWeeklyIssues 默认不截断（超过原 50 行上限）
  const entries = [{
    row: { formId: 'F-1', submitTime: '2026-12-14 10:00:00' },
    model: {
      items: Array.from({ length: 65 }, (_, i) => ({
        recordId: `H-${i + 1}`,
        point: `${i + 1}号楼`,
        problem: `隐患${i + 1}`,
        level: 'general',
        status: '0'
      }))
    }
  }]
  const issues = buildWeeklyIssues(entries)
  assert.equal(issues.length, 65)

  // 3. safety-form-page 汇总写表时不再用 MAX_TABLE_ROWS 截断
  const formPageSource = fs.readFileSync(path.join(root, 'utils/safety-form-page.js'), 'utf8')
  assert.equal(formPageSource.includes('MAX_TABLE_ROWS'), false)
  assert.equal(formPageSource.includes('mergeDailySummaryRows(existing, source)'), true)

  // 4. addTableRow 不再受原 40 行上限阻断
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const weeklyModel = forms.createSafetyFormModel('weekly')
  const weeklyIssuesBlock = forms.getSafetyForm('weekly').blocks.find(b => b.type === 'table' && b.key === 'issues')
  for (let i = 0; i < 55; i += 1) {
    const added = forms.addTableRow(weeklyModel, 'issues', weeklyIssuesBlock)
    assert.equal(added.added, true)
  }
  assert.equal(weeklyModel.issues.length, 56)

  // 5. fetchCheckRows 会翻完所有分页，且后端限制单页条数小于 pageSize 时不会提前在 40 条截断
  const checkRuntime = createRuntime()
  const totalItems = 65
  const clampedServerPageSize = 10
  checkRuntime.mockModule('@/utils/task-list', {
    fetchTaskPage: async ({ status, pageNum }) => {
      if (status !== 'unprocessed') return { list: [], total: 0 }
      const start = (pageNum - 1) * clampedServerPageSize
      if (start >= totalItems) return { list: [], total: totalItems }
      const count = Math.min(clampedServerPageSize, totalItems - start)
      const list = Array.from({ length: count }, (_, i) => ({
        issueId: `C-${start + i + 1}`,
        issueStatus: '0',
        issueDesc: '隐患',
        createTime: '2026-12-14 09:00:00'
      }))
      return { list, total: totalItems }
    },
    formatDateTime: v => String(v || ''),
    pickValue: (...vals) => vals.find(v => v !== undefined && v !== null && v !== '') || ''
  })
  const { fetchCheckRows } = await checkRuntime.moduleOf('@/utils/safety-check-rows')
  const fetched = await fetchCheckRows({ pageSize: 50 })
  assert.equal(fetched.error, false)
  assert.equal(fetched.rows.length, 65)

  // 6. total 缺失且后端限制单页 10 条时也能翻完全部分页并在空页/重复页安全收敛
  const noTotalRuntime = createRuntime()
  noTotalRuntime.mockModule('@/utils/task-list', {
    fetchTaskPage: async ({ status, pageNum }) => {
      if (status !== 'completed') return { list: [], total: null }
      const start = (pageNum - 1) * 10
      if (start >= 48) return { list: [], total: null }
      const count = Math.min(10, 48 - start)
      const list = Array.from({ length: count }, (_, i) => ({
        issueId: `NT-${start + i + 1}`,
        issueStatus: '2',
        issueDesc: '无',
        issueCategory: '无隐患',
        createTime: '2026-12-14 10:00:00'
      }))
      return { list, total: null }
    },
    formatDateTime: v => String(v || ''),
    pickValue: (...vals) => vals.find(v => v !== undefined && v !== null && v !== '') || ''
  })
  const { fetchCheckRows: fetchNoTotal } = await noTotalRuntime.moduleOf('@/utils/safety-check-rows')
  const fetchedNoTotal = await fetchNoTotal({ pageSize: 50 })
  assert.equal(fetchedNoTotal.error, false)
  assert.equal(fetchedNoTotal.rows.length, 48)
  assert.equal(fetchedNoTotal.rows.every(r => r.noHazard === true && r.level === ''), true)
})

test('daily table removes manual-add button, supports deleting auto check rows without resurrecting on sync, and strips removedRecordIds on serialize', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const serialize = await runtime.moduleOf('@/utils/inspection-serialize')

  const source = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const template = source.match(/^<template>\r?\n([\s\S]*?)<\/template>/m)[1]
  assert.equal(template.includes('手动补录'), false)
  assert.equal(template.includes('!isRecordBlock(block)'), true)
  // 操作列对自动行同时展示「查看」与「删除」
  assert.equal(template.includes('@click="openSourceTask(row)"'), true)
  assert.equal(template.includes('@click="onRemoveRow(block, rowIndex)"'), true)
  assert.equal(template.includes('v-else class="sf-rowbtn sf-rowbtn--danger"'), false)

  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')

  const remoteRows = [
    { recordId: 'T-1', point: '一教', problem: '无', level: '', noHazard: true, status: '2' },
    { recordId: 'T-2', point: '二教', problem: '无', level: '', noHazard: true, status: '2' }
  ]
  const model = forms.createSafetyFormModel('daily')
  model.items = remoteRows.map(r => ({ ...r }))
  model.zeroReport = true

  const props = { formKey: 'daily', model, readonly: false, editableRows: true, preserveRecords: true, hiddenFieldKeys: [] }
  const changes = []
  const toasts = []
  const ctx = vm.createContext({
    ...forms,
    ...checkRows,
    fetchCheckRows: async () => ({ rows: remoteRows.map(r => ({ ...r })), error: false }),
    confirmDialog: async () => true,
    alertDialog: async () => {},
    dayKey: () => '2026-12-14',
    dayRange: () => ({}),
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    defineProps: () => props,
    defineEmits: () => (_name, payload) => changes.push(payload),
    watch() {},
    onUnmounted() {},
    defineExpose() {},
    uni: { showToast: opts => toasts.push(opts && opts.title) },
    setTimeout: () => 1,
    clearTimeout() {}
  })
  const table = vm.runInContext(setup + '\n;({ onAddRow, onRemoveRow, loadCheckRows, onOneKeyFill })', ctx)
  await flush()
  const dailyBlock = forms.getSafetyForm('daily').blocks[0]

  // 记录块调用 onAddRow 不允许手动补录
  table.onAddRow(dailyBlock)
  assert.equal(model.items.length, 2)

  // 删除一条自动检查记录 -> 从列表移除并写入 removedRecordIds
  table.onRemoveRow(dailyBlock, 0)
  assert.deepEqual(Array.from(model.items, r => r.recordId), ['T-2'])
  assert.deepEqual(Array.from(model.removedRecordIds), ['T-1'])
  assert.equal(model.zeroReport, true)

  // 后台自动刷新与手动点「同步记录」均不会把已删的 T-1 带回来，但新任务 T-3 可以正常同步进来
  remoteRows.push({ recordId: 'T-3', point: '三教', problem: '无', level: '', noHazard: true, status: '2' })
  await table.loadCheckRows()
  assert.deepEqual(Array.from(model.items, r => r.recordId).sort(), ['T-2', 'T-3'])

  await table.onOneKeyFill()
  assert.deepEqual(Array.from(model.items, r => r.recordId).sort(), ['T-2', 'T-3'])

  // 删光记录后不自动取消零报告；取消零报告后表单判空不被 removedRecordIds 干扰
  table.onRemoveRow(dailyBlock, 0)
  table.onRemoveRow(dailyBlock, 0)
  assert.equal(model.items.length, 0)
  assert.equal(model.zeroReport, true)
  assert.equal(forms.isSafetyFormBlank(model), false)
  model.zeroReport = false
  assert.equal(forms.isSafetyFormBlank(model), true)

  // 序列化不把 removedRecordIds 写入后端 contentJson
  const serialized = JSON.parse(serialize.serializeSafetyForm('daily', model))
  assert.equal(Object.prototype.hasOwnProperty.call(serialized, 'removedRecordIds'), false)
})

test('buildCheckRow preserves no-hazard flag and clears fallback level for 无隐患 tasks', async () => {
  const runtime = createRuntime()
  const { buildCheckRow } = await runtime.moduleOf('@/utils/safety-check-rows')
  const noHazardRow = buildCheckRow({
    issueId: 'nh-1',
    checkpointName: '图书馆一楼',
    issueCategory: '无隐患',
    issueCategoryDesc: '无隐患',
    issueLevel: 'general',
    issueLevelDesc: '一般',
    issueDesc: '无',
    issueStatus: '2'
  })
  assert.equal(noHazardRow.noHazard, true)
  assert.equal(noHazardRow.level, '')

  const hazardRow = buildCheckRow({
    issueId: 'hz-1',
    checkpointName: '实验楼',
    issueCategory: '消防安全',
    issueLevel: 'general',
    issueDesc: '灭火器过期',
    issueStatus: '0'
  })
  assert.equal(hazardRow.noHazard, undefined)
  assert.equal(hazardRow.level, 'general')
})

test('safety officer zeroReport has no record or hazard restrictions in validation, toggle, or aggregation', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const rows = await runtime.moduleOf('@/utils/safety-check-rows')

  // 1. Empty items + zeroReport -> allowed for safety_officer; unchecked empty items still rejected
  const emptyModel = forms.createSafetyFormModel('daily')
  assert.equal(forms.validateSafetyForm('daily', emptyModel, { roleKey: 'safety_officer' }).length, 1)
  emptyModel.zeroReport = true
  assert.equal(forms.validateSafetyForm('daily', emptyModel, { roleKey: 'safety_officer' }).length, 0)

  // 2. Rows with hazard level or non-'无' problem + zeroReport -> allowed without restrictions
  const hazardByLevel = forms.createSafetyFormModel('daily')
  hazardByLevel.items = [{ point: '实验楼', problem: '灭火器过期', level: 'general' }]
  hazardByLevel.zeroReport = true
  assert.equal(forms.validateSafetyForm('daily', hazardByLevel, { roleKey: 'safety_officer' }).length, 0)

  const hazardByProblem = forms.createSafetyFormModel('daily')
  hazardByProblem.items = [{ point: '实验楼', problem: '插座松动', level: '' }]
  hazardByProblem.zeroReport = true
  assert.equal(forms.validateSafetyForm('daily', hazardByProblem, { roleKey: 'safety_officer' }).length, 0)

  // 3. No-hazard row + zeroReport -> allowed
  const noHazard = forms.createSafetyFormModel('daily')
  noHazard.items = [{ recordId: 'nh-1', point: '图书馆', problem: '无', level: '', noHazard: true }]
  noHazard.zeroReport = true
  assert.equal(forms.validateSafetyForm('daily', noHazard, { roleKey: 'safety_officer' }).length, 0)

  // 4. app-safety-form-table toggles zeroReport directly without dialogs or restrictions
  const source = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')

  function mountTable(model) {
    const changes = []
    const ctx = vm.createContext({
      ...forms, ...rows,
      fetchCheckRows: async () => ({ rows: [], error: false }),
      dayKey: () => '', dayRange: () => ({}),
      ref: value => ({ value }),
      computed: getter => ({ get value() { return getter() } }),
      defineProps: () => ({ formKey: 'daily', model, readonly: false, editableRows: true, preserveRecords: true, hiddenFieldKeys: [] }),
      defineEmits: () => (_name, payload) => changes.push(payload),
      watch() {}, onUnmounted() {}, defineExpose() {},
      uni: {},
      clearTimeout() {}
    })
    vm.runInContext(setup, ctx)
    return { onToggleCheck: ctx.onToggleCheck, onCellInput: ctx.onCellInput, changes }
  }

  const toggleEmpty = forms.createSafetyFormModel('daily')
  const tEmpty = mountTable(toggleEmpty)
  tEmpty.onToggleCheck('zeroReport')
  assert.equal(toggleEmpty.zeroReport, true)
  assert.equal(tEmpty.changes.length, 1)
  tEmpty.onToggleCheck('zeroReport')
  assert.equal(toggleEmpty.zeroReport, false)
  assert.equal(tEmpty.changes.length, 2)

  const toggleHazard = forms.createSafetyFormModel('daily')
  toggleHazard.items = [{ recordId: 'hz-1', point: '实验楼', problem: '灭火器过期', level: 'general' }]
  const tHazard = mountTable(toggleHazard)
  tHazard.onToggleCheck('zeroReport')
  assert.equal(toggleHazard.zeroReport, true)
  tHazard.onCellInput('items', 0, 'problem', { detail: { value: '新增隐患描述' } })
  assert.equal(toggleHazard.zeroReport, true)

  // 5. applyDailyAggregate preserves zeroReport when merging subordinate rows
  const pageRuntime = await createFormRuntime('0')
  pageRuntime.page.staticRoleKey = 'safety_officer'
  pageRuntime.page.alert = () => {}
  pageRuntime.page.model.zeroReport = true
  pageRuntime.page.applyDailyAggregate({
    formCount: 1,
    rows: [{ sourceRecordId: 'sub-1', point: '实验楼', problem: '插座松动', level: 'general', source: '张网格' }]
  })
  assert.equal(pageRuntime.page.model.items.length, 1)
  assert.equal(pageRuntime.page.model.zeroReport, true)
})
