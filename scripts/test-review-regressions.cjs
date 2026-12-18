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
    logout() {},
    selectLoginUnit() {},
    switchLoginUnit() {}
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

  // Stale empty getInfo response right after first avatar upload must not wipe out uploaded avatar/preview
  const staleCheck = user.getInfo({ force: true })
  requests.shift()({ data: { user: { avatar: '' } } })
  await staleCheck
  assert.equal(user.avatar.value, refreshedUrl)
  assert.equal(user.avatarPreview.value, '/tmp/new-avatar.png')

  clearSession()
  assert.equal(user.avatarPreview.value, '')
  assert.equal(user.avatar.value, '')
})

test('reopening avatar editor after first upload displays modified local preview instead of falling back to default avatar', async () => {
  const avatar = await createRuntime().moduleOf('@/utils/avatar')
  const source = fs.readFileSync(path.join(root, 'pages/mine/avatar/index.uvue'), 'utf8')
  const setup = source.split('<script setup>')[1].split('</script>')[0].replace(/^\s*import .*$/gm, '')

  // 1. resolveAvatarUrl must keep device-local cropped paths intact and only prefix relative backend paths
  for (const localPath of [
    'unifile://usr/avatar-1734482000000.png',
    '/data/user/0/com.campussafety/files/avatar-1734482000000.png',
    '/var/mobile/Containers/Data/Application/ABC/Documents/avatar-1.png',
    'file:///storage/emulated/0/Android/data/com.campussafety/files/avatar-1.png',
    '_doc/avatar-1.png',
    'blob:https://app.zxtong.site/1234-5678',
    '/saved/avatar-1.png'
  ]) {
    assert.equal(avatar.resolveAvatarUrl(localPath), localPath)
    assert.equal(await avatar.ensureLocalImagePath(localPath), localPath)
  }
  assert.match(avatar.resolveAvatarUrl('/profile/avatar/2026/12/18/custom.png'), /^https?:\/\/.+\/profile\/avatar\/2026\/12\/18\/custom\.png$/)
  assert.equal(avatar.resolveAvatarUrl(''), avatar.DEFAULT_AVATAR)
  assert.equal(avatar.resolveAvatarUrl(avatar.DEFAULT_AVATAR), avatar.DEFAULT_AVATAR)

  // 2. Simulate reopening pages/mine/avatar/index.uvue right after first avatar modification
  const mountAvatarEditor = (account) => vm.runInNewContext(setup + '\n;({ previews, isShowImg, statusText })', {
    ...avatar,
    ref: value => ({ value }),
    reactive: value => value,
    computed: getter => ({ get value() { return getter() } }),
    nextTick: () => Promise.resolve(),
    onUnload() {},
    useUserStore: () => account,
    canvasCapability: () => ({ draw: true }),
    uploadAvatar: async () => ({}),
    uni: {
      getWindowInfo: () => ({ windowWidth: 360 }),
      showToast() {},
      showLoading() {},
      hideLoading() {},
      navigateBack() {}
    }
  })

  const localCrop = 'unifile://usr/avatar-1734482000000.png'
  const remoteUrl = 'https://example.invalid/uploaded-first-avatar.png'
  const reopened = mountAvatarEditor({
    name: '张三',
    avatarPreview: localCrop,
    avatar: remoteUrl
  })
  assert.equal(reopened.previews.value.length, 1)
  assert.equal(reopened.previews.value[0].src, localCrop)
  reopened.previews.value[0].onLoad({ detail: { width: 400, height: 400 } })
  assert.equal(reopened.isShowImg.value, true)
  assert.equal(reopened.statusText.value, '')

  // 3. If the local preview file was evicted by OS, editor falls back to remote store.avatar before name avatar
  const evicted = mountAvatarEditor({
    name: '张三',
    avatarPreview: localCrop,
    avatar: remoteUrl
  })
  assert.equal(evicted.previews.value[0].src, localCrop)
  evicted.previews.value[0].onError()
  assert.equal(evicted.previews.value.length, 1)
  assert.equal(evicted.previews.value[0].src, remoteUrl)
  evicted.previews.value[0].onLoad({ detail: { width: 400, height: 400 } })
  assert.equal(evicted.isShowImg.value, true)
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
  const runtime = createRuntime(options.uni || {}, options.context || {})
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
  assert.deepEqual([clean.issueCategory, clean.issueDesc, clean.issueSol, clean.issueLevel, clean.tagId],
    ['none', '无隐患', '无隐患', 'L', null])
  page.setInspectionResult(false)
  const hazard = page.buildIssueReportPayload()
  assert.deepEqual([hazard.issueCategory, hazard.issueDesc, hazard.issueSol, hazard.issueLevel, hazard.tagId],
    ['fire', '通道堆物', '移走堆物', 'H', 'T1'])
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
    login() {}, logout: overrides.logout || (async () => {}), selectLoginUnit() {}, switchLoginUnit() {}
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

test('grid worker and safety officer both have unrestricted zero-report access and unified green submit button', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  for (const roleKey of [
    'network_inspector',
    'grid_member',
    'school_grid_member',
    'ROLE_NETWORK_INSPECTOR',
    'safety_officer',
    'school_safety_officer',
    ''
  ]) {
    assert.equal(forms.isZeroReportHiddenForRole(roleKey), false, roleKey)
  }

  for (const roleKey of ['network_inspector', 'safety_officer']) {
    const uncheckedErrors = forms.validateSafetyForm('daily', { items: [], zeroReport: false }, { roleKey })
    assert.equal(uncheckedErrors.length, 1)
    assert.equal(uncheckedErrors[0].key, 'items')
    assert.equal(uncheckedErrors[0].message, '请至少完成一次安全检查，或勾选零报告')

    const zeroErrors = forms.validateSafetyForm('daily', { items: [], zeroReport: true }, { roleKey })
    assert.equal(zeroErrors.length, 0)
  }

  // hiddenFieldKeys mechanism in app-safety-form-table still works when explicitly configured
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
    dayKey: () => '2026-12-16',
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

  // Grid worker draft restore and submit keep zeroReport=true and serialize placeholder row
  const submittedPayloads = []
  const pageRuntime = await createFormRuntime('0', {
    submit: async payload => {
      submittedPayloads.push(structuredClone(payload))
      return { formId: 'grid-zero-1', formStatus: '2', version: '1', clientSubmissionId: payload.clientSubmissionId }
    }
  })
  pageRuntime.page.staticRoleKey = 'network_inspector'
  pageRuntime.page.confirmToRecords = () => {}
  pageRuntime.page.confirmPeriodAlignment = async () => true
  pageRuntime.page.confirmAggregateReady = async () => true
  pageRuntime.page.model.zeroReport = true
  pageRuntime.page.onSaveDraft()
  pageRuntime.page.model.zeroReport = false
  pageRuntime.page.model.items = []
  pageRuntime.page.restoreDraft()
  assert.equal(pageRuntime.page.model.zeroReport, true)
  assert.equal(pageRuntime.page.model.items.length, 1)
  assert.equal(forms.isZeroReportPlaceholderRow(pageRuntime.page.model.items[0]), true)

  await pageRuntime.page.onSubmit()
  assert.equal(submittedPayloads.length, 1)
  const sentJson = JSON.parse(submittedPayloads[0].contentJson)
  assert.equal(sentJson.zeroReport, true)
  assert.equal(sentJson.items.length, 1)
  assert.equal(sentJson.items[0].point, '未填写')
  assert.equal(sentJson.items[0].problem, '未填写')
  assert.deepEqual(sentJson.issues, [])

  const roleSource = fs.readFileSync(path.join(root, 'components/app-safety-role-form/app-safety-role-form.uvue'), 'utf8')
  assert.equal(roleSource.includes(':collapse-records="isDailyForm"'), true)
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
  for (const roleKey of ['network_inspector', 'safety_officer']) {
    roleProps.roleKey = roleKey
    rolePage.model.zeroReport = true
    assert.deepEqual([...roleForm.hiddenFieldKeys.value], [])
    assert.equal(roleForm.buttonClass(submitButton), 'srf__btn--success')
    assert.equal(roleForm.buttonLabel(submitButton), '提交零报告')
    rolePage.model.zeroReport = false
    assert.equal(roleForm.buttonClass(submitButton), 'srf__btn--primary')
    assert.equal(roleForm.buttonLabel(submitButton), '提交检查表')
  }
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
  const table = vm.runInContext(setup + '\n;({ onAddRow, onRemoveRow, onToggleCheck, loadCheckRows, onOneKeyFill })', ctx)
  await flush()
  const dailyBlock = forms.getSafetyForm('daily').blocks[0]

  // 记录块调用 onAddRow 不允许手动补录
  table.onAddRow(dailyBlock)
  assert.equal(model.items.length, 2)

  // 删除一条自动检查记录 -> 从列表移除并写入 removedRecordIds；因仍存在已完成安全检查行 T-2，外围零报告自动置为 false
  table.onRemoveRow(dailyBlock, 0)
  assert.deepEqual(Array.from(model.items, r => r.recordId), ['T-2'])
  assert.deepEqual(Array.from(model.removedRecordIds), ['T-1'])
  assert.equal(model.zeroReport, false)

  // 后台自动刷新与手动点「同步记录」均不会把已删的 T-1 带回来，但新任务 T-3 可以正常同步进来
  remoteRows.push({ recordId: 'T-3', point: '三教', problem: '无', level: '', noHazard: true, status: '2' })
  await table.loadCheckRows()
  assert.deepEqual(Array.from(model.items, r => r.recordId).sort(), ['T-2', 'T-3'])

  await table.onOneKeyFill()
  assert.deepEqual(Array.from(model.items, r => r.recordId).sort(), ['T-2', 'T-3'])

  // 删光实质安全检查记录后，可重新点击外围零报告生成 1 条本人「未填写」占位行；继续删除占位行则联动取消零报告
  table.onRemoveRow(dailyBlock, 0)
  table.onRemoveRow(dailyBlock, 0)
  assert.equal(model.items.length, 0)
  table.onToggleCheck('zeroReport')
  assert.equal(model.items.length, 1)
  assert.equal(forms.isOwnZeroReportPlaceholderRow(model.items[0]), true)
  assert.equal(model.zeroReport, true)
  assert.equal(forms.isSafetyFormBlank(model), false)
  table.onRemoveRow(dailyBlock, 0)
  assert.equal(model.items.length, 0)
  assert.equal(model.zeroReport, false)
  assert.equal(forms.isSafetyFormBlank(model), true)

  // 序列化不把 removedRecordIds 写入后端 contentJson
  const serialized = JSON.parse(serialize.serializeSafetyForm('daily', model))
  assert.equal(Object.prototype.hasOwnProperty.call(serialized, 'removedRecordIds'), false)
})

test('buildCheckRow normalizes no-hazard problem and handle to 无隐患 and clears fallback level', async () => {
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
    issueSol: '',
    issueStatus: '2'
  })
  assert.equal(noHazardRow.noHazard, true)
  assert.equal(noHazardRow.level, '')
  assert.equal(noHazardRow.problem, '无隐患')
  assert.equal(noHazardRow.handle, '无隐患')

  const hazardRow = buildCheckRow({
    issueId: 'hz-1',
    checkpointName: '实验楼',
    issueCategory: '消防安全',
    issueLevel: 'general',
    issueDesc: '灭火器过期',
    issueSol: '立即更换',
    issueStatus: '0'
  })
  assert.equal(hazardRow.noHazard, undefined)
  assert.equal(hazardRow.level, 'general')
  assert.equal(hazardRow.problem, '灭火器过期')
  assert.equal(hazardRow.handle, '')
})

test('daily outer zeroReport is allowed only when no hazards exist and auto-clears when hazards enter', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const rows = await runtime.moduleOf('@/utils/safety-check-rows')

  // 1. Empty items + zeroReport -> allowed for safety_officer; unchecked empty items still rejected
  const emptyModel = forms.createSafetyFormModel('daily')
  assert.equal(forms.validateSafetyForm('daily', emptyModel, { roleKey: 'safety_officer' }).length, 1)
  emptyModel.zeroReport = true
  assert.equal(forms.validateSafetyForm('daily', emptyModel, { roleKey: 'safety_officer' }).length, 0)

  // 2. Rows with hazard level or non-'无' problem + zeroReport -> rejected by validation; zeroReport=false allowed
  const hazardByLevel = forms.createSafetyFormModel('daily')
  hazardByLevel.items = [{ point: '实验楼', problem: '灭火器过期', level: 'general' }]
  hazardByLevel.zeroReport = true
  const levelErrs = forms.validateSafetyForm('daily', hazardByLevel, { roleKey: 'safety_officer' })
  assert.equal(levelErrs.length, 1)
  assert.equal(levelErrs[0].key, 'zeroReport')
  hazardByLevel.zeroReport = false
  assert.equal(forms.validateSafetyForm('daily', hazardByLevel, { roleKey: 'safety_officer' }).length, 0)

  const hazardByProblem = forms.createSafetyFormModel('daily')
  hazardByProblem.items = [{ point: '实验楼', problem: '插座松动', level: '' }]
  hazardByProblem.zeroReport = true
  const probErrs = forms.validateSafetyForm('daily', hazardByProblem, { roleKey: 'safety_officer' })
  assert.equal(probErrs.length, 1)
  assert.equal(probErrs[0].key, 'zeroReport')
  hazardByProblem.zeroReport = false
  assert.equal(forms.validateSafetyForm('daily', hazardByProblem, { roleKey: 'safety_officer' }).length, 0)

  // 3. No-hazard safety check row + zeroReport=true -> rejected (completed safety check blocks outer zeroReport); zeroReport=false -> allowed
  const noHazard = forms.createSafetyFormModel('daily')
  noHazard.items = [{ recordId: 'nh-1', point: '图书馆', problem: '无', level: '', noHazard: true }]
  noHazard.zeroReport = true
  const nhErrs = forms.validateSafetyForm('daily', noHazard, { roleKey: 'safety_officer' })
  assert.equal(nhErrs.length, 1)
  assert.equal(nhErrs[0].key, 'zeroReport')
  noHazard.zeroReport = false
  assert.equal(forms.validateSafetyForm('daily', noHazard, { roleKey: 'safety_officer' }).length, 0)

  // 4. app-safety-form-table toggles zeroReport when no safety checks exist, and blocks once any safety check (safe or hazard) exists
  const source = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')

  function mountTable(model) {
    const changes = []
    const toasts = []
    const ctx = vm.createContext({
      ...forms, ...rows,
      fetchCheckRows: async () => ({ rows: [], error: false }),
      dayKey: () => '', dayRange: () => ({}),
      ref: value => ({ value }),
      computed: getter => ({ get value() { return getter() } }),
      defineProps: () => ({ formKey: 'daily', model, readonly: false, editableRows: true, preserveRecords: true, hiddenFieldKeys: [] }),
      defineEmits: () => (_name, payload) => changes.push(payload),
      watch() {}, onUnmounted() {}, defineExpose() {},
      uni: { showToast: opts => toasts.push(opts && opts.title) },
      clearTimeout() {}
    })
    vm.runInContext(setup, ctx)
    return { onToggleCheck: ctx.onToggleCheck, onCellInput: ctx.onCellInput, changes, toasts }
  }

  const toggleEmpty = forms.createSafetyFormModel('daily')
  const tEmpty = mountTable(toggleEmpty)
  tEmpty.onToggleCheck('zeroReport')
  assert.equal(toggleEmpty.zeroReport, true)
  assert.match(toggleEmpty.zeroReportTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(toggleEmpty.items.length, 1)
  assert.equal(forms.isOwnZeroReportPlaceholderRow(toggleEmpty.items[0]), true)
  assert.equal(toggleEmpty.items[0].point, '未填写')
  assert.match(toggleEmpty.items[0].checkDate, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(toggleEmpty.items[0].checkTime, /^\d{2}:\d{2}$/)
  assert.match(toggleEmpty.items[0].handleTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(toggleEmpty.items[0].level, '未填写')
  assert.equal(toggleEmpty.items[0].status, '未填写')
  assert.equal(tEmpty.changes.length, 1)
  tEmpty.onToggleCheck('zeroReport')
  assert.equal(toggleEmpty.zeroReport, false)
  assert.equal(toggleEmpty.zeroReportTime, '')
  assert.equal(toggleEmpty.items.length, 0)
  assert.equal(tEmpty.changes.length, 2)

  const toggleSafe = forms.createSafetyFormModel('daily')
  toggleSafe.items = [{ recordId: 'safe-1', point: '图书馆', problem: '无隐患', level: '', noHazard: true }]
  const tSafe = mountTable(toggleSafe)
  tSafe.onToggleCheck('zeroReport')
  assert.equal(toggleSafe.zeroReport, false)
  assert.equal(tSafe.toasts[tSafe.toasts.length - 1], '已有检查点完成安全检查，不可点击外围零报告')

  const toggleHazard = forms.createSafetyFormModel('daily')
  toggleHazard.items = [{ recordId: 'hz-1', point: '实验楼', problem: '灭火器过期', level: 'general' }]
  const tHazard = mountTable(toggleHazard)
  tHazard.onToggleCheck('zeroReport')
  assert.equal(toggleHazard.zeroReport, false)
  assert.equal(tHazard.toasts[tHazard.toasts.length - 1], '当前存在隐患记录，不可点击零报告')

  // 5. applyDailyAggregate preserves zeroReport for subordinate zero-report placeholder rows, and clears zeroReport when merging completed safety checks
  const pageRuntime = await createFormRuntime('0')
  pageRuntime.page.staticRoleKey = 'safety_officer'
  pageRuntime.page.alert = () => {}
  pageRuntime.page.model.zeroReport = true
  forms.syncZeroReportPlaceholderRows(pageRuntime.page.model)
  assert.equal(pageRuntime.page.model.items.length, 1)
  assert.equal(forms.isOwnZeroReportPlaceholderRow(pageRuntime.page.model.items[0]), true)
  pageRuntime.page.applyDailyAggregate({
    formCount: 1,
    rows: [forms.createZeroReportPlaceholderRow({ source: '李网格', sourceRowId: 'sub-zero-1' })]
  })
  assert.equal(pageRuntime.page.model.zeroReport, true)
  pageRuntime.page.applyDailyAggregate({
    formCount: 1,
    rows: [{ sourceRecordId: 'sub-safe-1', point: '图书馆', problem: '无隐患', level: '', noHazard: true, source: '王网格' }]
  })
  assert.equal(pageRuntime.page.model.zeroReport, false)
  pageRuntime.page.applyDailyAggregate({
    formCount: 1,
    rows: [{ sourceRecordId: 'sub-1', point: '实验楼', problem: '插座松动', level: 'general', source: '张网格' }]
  })
  assert.equal(pageRuntime.page.model.items.length, 3)
  assert.equal(pageRuntime.page.model.zeroReport, false)
})

test('three-tier sorting orders hazards by severity and time, scanned no-hazard by time, and zero-report unfilled rows last', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const exporter = await runtime.moduleOf('@/utils/safety-excel-export')

  const placeholderA = forms.createZeroReportPlaceholderRow({ source: '张网格', sourceRowId: '101:0' })
  const placeholderB = forms.createZeroReportPlaceholderRow({ source: '李网格', sourceRowId: '102:0' })
  const noHazardEarly = {
    recordId: 'nh-early', point: '一教', checkDate: '2026-12-16', checkTime: '08:30',
    problem: '无隐患', level: '', handle: '无隐患', noHazard: true, status: '2'
  }
  const noHazardLate = {
    recordId: 'nh-late', point: '二教', checkDate: '2026-12-16', checkTime: '11:20',
    problem: '无隐患', level: '', handle: '无隐患', noHazard: true, status: '2'
  }
  const generalLate = {
    recordId: 'hz-gen-late', point: '三教', checkDate: '2026-12-16', checkTime: '10:30',
    problem: '灯管闪烁', level: 'general', status: '0'
  }
  const generalEarly = {
    recordId: 'hz-gen-early', point: '四教', checkDate: '2026-12-16', checkTime: '08:00',
    problem: '门锁松动', level: 'general', status: '0'
  }
  const ungradedHazard = {
    recordId: 'hz-ungraded', point: '五教', checkDate: '2026-12-16', checkTime: '12:00',
    problem: '墙皮脱落', level: '', status: '0'
  }
  const relativelyMajor = {
    recordId: 'hz-rel', point: '食堂', checkDate: '2026-12-16', checkTime: '07:50',
    problem: '地面湿滑', level: 'relatively_major', status: '1'
  }
  const major = {
    recordId: 'hz-maj', point: '配电室', checkDate: '2026-12-16', checkTime: '09:10',
    problem: '电缆老化', level: 'major', status: '0'
  }
  const especiallyMajor = {
    recordId: 'hz-esp', point: '危化品库', checkDate: '2026-12-16', checkTime: '07:30',
    problem: '消防通道锁闭', level: 'especially_major', status: '3'
  }

  const unsorted = [
    placeholderA,
    noHazardEarly,
    generalEarly,
    ungradedHazard,
    placeholderB,
    major,
    noHazardLate,
    relativelyMajor,
    especiallyMajor,
    generalLate
  ]

  const sorted = checkRows.sortRows(unsorted)
  assert.deepEqual(
    sorted.map(r => r.recordId || r.source),
    [
      'hz-esp',
      'hz-maj',
      'hz-rel',
      'hz-gen-late',
      'hz-gen-early',
      'hz-ungraded',
      'nh-late',
      'nh-early',
      '张网格',
      '李网格'
    ]
  )

  // Excel sheet preserves unchecked boxes for noHazard level='' and prints '未填写' for placeholder rows
  const model = forms.createSafetyFormModel('daily')
  model.items = [placeholderA, noHazardLate, especiallyMajor]
  const sheet = exporter.buildSafetySheet('daily', model)
  const dataRows = sheet.rows.filter(r => r.cells && r.cells[0] && r.cells[0].t === 'n')
  assert.equal(dataRows[0].cells[1].v, '危化品库')
  assert.equal(dataRows[1].cells[1].v, '二教')
  assert.equal(dataRows[1].cells[5].v.includes('☑'), false)
  assert.equal(dataRows[2].cells[1].v, '未填写')
  assert.equal(dataRows[2].cells[5].v, '未填写')
  assert.equal(dataRows[2].cells[9].v, '未填写')
  assert.equal(dataRows[2].cells[10].v, '张网格')
})

test('subordinate summary retains grid zero-report unfilled rows while weekly and derived issue stats stay unpolluted', async () => {
  const details = {
    '101': {
      contentJson: JSON.stringify({
        formKey: 'daily',
        zeroReport: true,
        items: [{
          zeroReportPlaceholder: true,
          point: '未填写', checkDate: '未填写', checkTime: '未填写',
          problem: '未填写', level: '未填写', handle: '未填写',
          handler: '未填写', handleTime: '未填写', status: '未填写'
        }]
      })
    },
    '102': {
      // 历史旧版网格员零报告（zeroReport === true 且 items 为空）
      contentJson: JSON.stringify({
        formKey: 'daily',
        zeroReport: true,
        items: []
      })
    },
    '103': {
      contentJson: JSON.stringify({
        formKey: 'daily',
        zeroReport: false,
        items: [
          {
            recordId: 'T-NH', point: '图书馆一楼', checkDate: '2026-12-16', checkTime: '09:00',
            problem: '无隐患', level: '', handle: '无隐患', noHazard: true, status: '2'
          },
          {
            recordId: 'T-HZ', point: '化学实验楼', checkDate: '2026-12-16', checkTime: '08:30',
            problem: '气瓶未固定', level: 'major', handle: '', handler: '赵老师', status: '0'
          }
        ]
      })
    }
  }
  const rows = [
    { formId: '101', formStatus: '2', submitUserName: '张网格', submitTime: '2026-12-16 09:10:00' },
    { formId: '102', formStatus: '2', submitUserName: '李网格', submitTime: '2026-12-16 09:20:00' },
    { formId: '103', formStatus: '2', submitUserName: '王网格', submitTime: '2026-12-16 09:30:00' }
  ]
  const runtime = await createSummaryRuntime(
    () => ({ rows, total: rows.length }),
    id => details[id]
  )
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const serialize = await runtime.moduleOf('@/utils/inspection-serialize')

  const dailySummary = await runtime.summary.fetchDailySummaryFromSubordinates()
  assert.equal(dailySummary.formCount, 3)
  assert.equal(dailySummary.duplicates, 0)
  assert.equal(dailySummary.rows.length, 4)
  // 三段式排序：隐患置顶 → 扫码无隐患居中 → 未填写零报告置底
  assert.equal(dailySummary.rows[0].point, '化学实验楼')
  assert.equal(dailySummary.rows[0].source, '王网格')
  assert.equal(dailySummary.rows[1].point, '图书馆一楼')
  assert.equal(dailySummary.rows[1].noHazard, true)
  assert.equal(dailySummary.rows[1].source, '王网格')
  assert.equal(forms.isZeroReportPlaceholderRow(dailySummary.rows[2]), true)
  assert.equal(forms.isZeroReportPlaceholderRow(dailySummary.rows[3]), true)
  assert.deepEqual(
    Array.from(dailySummary.rows.slice(2), r => r.source).sort(),
    ['张网格', '李网格'].sort()
  )

  const dailyBlock = forms.getSafetyForm('daily').blocks[0]
  assert.equal(forms.visibleTableColumns(dailyBlock, dailySummary.rows).some(c => c.key === 'source'), true)

  // 安全员提交该汇总表：派生 issues[] 仅包含真实隐患，不含无隐患与未填写行；contentJson.items 保留全部 4 行
  const officerModel = forms.createSafetyFormModel('daily')
  officerModel.items = dailySummary.rows
  officerModel.zeroReport = true
  const derived = serialize.collectIssueReport('daily', officerModel)
  assert.equal(derived.issues.length, 1)
  assert.equal(derived.issues[0].point, '化学实验楼')
  assert.equal(derived.issues[0].recordId, 'T-HZ')
  const content = JSON.parse(serialize.serializeSafetyForm('daily', officerModel))
  assert.equal(content.items.length, 4)
  assert.equal(content.issues.length, 1)

  // 安全总监周巡表汇总：严格排除「无隐患」与「未填写」行，且「未填写」不进入 checkScope
  const weeklySummary = await runtime.summary.fetchWeeklySummaryFromSubordinates({
    beginTime: '2026-12-14 00:00:00',
    endTime: '2026-12-20 23:59:59'
  })
  assert.equal(weeklySummary.metrics.foundTotal, '1')
  assert.equal(weeklySummary.metrics.majorCount, '1')
  assert.equal(weeklySummary.metrics.generalCount, '0')
  assert.equal(weeklySummary.issues.length, 1)
  assert.equal(weeklySummary.issues[0].point, '化学实验楼')
  assert.equal(weeklySummary.fields.checkScope.includes('未填写'), false)
  assert.equal(weeklySummary.fields.checkScope.includes('图书馆一楼'), true)
  assert.equal(weeklySummary.fields.checkScope.includes('化学实验楼'), true)
})

test('collapsed daily record card and detail sheet synchronize stats, no-hazard level display, and row deletion', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')

  const detailSource = fs.readFileSync(path.join(root, 'pages/safety/formDetail/index.uvue'), 'utf8')
  assert.equal(detailSource.includes('collapse-records'), false)

  const tableSource = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  assert.equal(tableSource.includes('class="sf-reccard"'), true)
  assert.equal(tableSource.includes('class="sf-sheet"'), true)
  const setup = tableSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')

  let remoteRows = []
  const model = forms.createSafetyFormModel('daily')
  const props = {
    formKey: 'daily',
    model,
    readonly: false,
    editableRows: true,
    preserveRecords: true,
    hiddenFieldKeys: [],
    collapseRecords: true
  }
  const changes = []
  const table = vm.runInNewContext(
    setup + '\n;({ isRecordCollapsed, recordSheetOpen, openRecordSheet, closeRecordSheet, recordSummary, cellText, cellLocked, rowsOf, onToggleCheck, onRemoveRow, loadCheckRows })',
    {
      ...forms,
      ...checkRows,
      fetchCheckRows: async () => ({ rows: remoteRows.map(r => ({ ...r })), error: false }),
      dayKey: () => '2026-12-16',
      dayRange: () => ({}),
      ref: value => ({ value }),
      computed: getter => ({ get value() { return getter() } }),
      defineProps: () => props,
      defineEmits: () => (_name, payload) => changes.push(payload),
      watch() {},
      onUnmounted() {},
      defineExpose() {},
      uni: { showToast() {} },
      clearTimeout() {}
    }
  )
  await flush()

  const dailyBlock = forms.getSafetyForm('daily').blocks[0]
  const levelCol = dailyBlock.columns.find(col => col.key === 'level')

  // 1. 初始空态且收起表格
  assert.equal(table.isRecordCollapsed.value, true)
  assert.equal(table.recordSheetOpen.value, false)
  assert.equal(table.recordSummary.value.hasSubstantive, false)
  assert.equal(table.recordSummary.value.zeroReportSelected, false)
  assert.equal(table.recordSummary.value.totalCount, 0)

  // 2. 勾选零报告 → 生成 1 条「未填写」只读占位行，摘要卡切换为零报告提示
  table.onToggleCheck('zeroReport')
  assert.equal(table.recordSummary.value.hasSubstantive, false)
  assert.equal(table.recordSummary.value.zeroReportSelected, true)
  assert.equal(table.recordSummary.value.totalCount, 1)
  assert.equal(table.cellLocked(model.items[0], dailyBlock.columns[0]), true)
  assert.equal(table.cellText(levelCol, model.items[0]), '未填写')

  // 3. 打开表格明细弹层，直接删除本人「未填写」占位行 → 自动取消零报告
  table.openRecordSheet()
  assert.equal(table.recordSheetOpen.value, true)
  table.onRemoveRow(dailyBlock, 0)
  assert.equal(model.zeroReport, false)
  assert.equal(table.recordSummary.value.totalCount, 0)

  // 4. 再次勾选零报告后：一旦同步进任何真实安全检查记录（无论无隐患还是有隐患），自动移除本人占位行、取消外围零报告且禁止再次点击
  table.onToggleCheck('zeroReport')
  assert.equal(model.items.length, 1)
  remoteRows = [
    { recordId: 'NH-1', point: '图书馆', checkDate: '2026-12-16', checkTime: '09:00', problem: '无隐患', level: '', handle: '无隐患', noHazard: true, status: '2' }
  ]
  await table.loadCheckRows()
  assert.equal(model.zeroReport, false)
  assert.equal(model.items.length, 1)
  table.onToggleCheck('zeroReport')
  assert.equal(model.zeroReport, false)

  remoteRows = [
    { recordId: 'NH-1', point: '图书馆', checkDate: '2026-12-16', checkTime: '09:00', problem: '无隐患', level: '', handle: '无隐患', noHazard: true, status: '2' },
    { recordId: 'HZ-1', point: '实验楼', checkDate: '2026-12-16', checkTime: '08:00', problem: '插座损坏', level: 'general', handle: '', status: '0' }
  ]
  await table.loadCheckRows()
  assert.equal(model.zeroReport, false)
  table.onToggleCheck('zeroReport')
  assert.equal(model.zeroReport, false)
  assert.equal(model.items.length, 2)
  assert.equal(model.items[0].recordId, 'HZ-1')
  assert.equal(model.items[1].recordId, 'NH-1')
  assert.equal(table.cellText(levelCol, model.items[1]), '无隐患')
  assert.equal(table.recordSummary.value.hasSubstantive, true)
  assert.equal(table.recordSummary.value.hazardCount, 1)
  assert.equal(table.recordSummary.value.noHazardCount, 1)
  assert.equal(table.recordSummary.value.unfilledCount, 0)

  // 5. 并入下级网格员「未填写」汇总行后，摘要卡统计包含未填写胶囊；只读态仍可打开弹层回看
  model.items.push(forms.createZeroReportPlaceholderRow({ source: '李网格', sourceRowId: '202:0' }))
  assert.equal(table.recordSummary.value.unfilledCount, 1)
  assert.equal(table.recordSummary.value.totalCount, 3)
  table.closeRecordSheet()
  assert.equal(table.recordSheetOpen.value, false)
  props.readonly = true
  table.openRecordSheet()
  assert.equal(table.recordSheetOpen.value, true)
})

test('checkpoint normalizer and point-task candidates support multiple checkpoint owners', async () => {
  const runtime = createRuntime()
  const { normalizeCheckpoint } = await runtime.moduleOf('@/utils/checkpoint-normalizer')
  const { buildAssigneeCandidates } = await runtime.moduleOf('@/utils/point-task-form')

  const fromObjects = normalizeCheckpoint({
    checkpointId: 'CP-1',
    checkpointName: 'C204实验室',
    responsibleUsers: [
      { userId: 201, userName: '张三', phonenumber: '139 0000 0001' },
      { userId: '202', nickName: '李四', phone: '13900000002' }
    ]
  })
  assert.deepEqual([...fromObjects.responsibleUserIds], ['201', '202'])
  assert.equal(fromObjects.responsibleUserId, '201')
  assert.equal(fromObjects.responsibleUserName, '张三、李四')

  const fromCsv = normalizeCheckpoint({
    checkpointId: 'CP-2',
    responsibleUserId: '301,302',
    responsibleUserName: '王五,赵六'
  })
  assert.deepEqual([...fromCsv.responsibleUserIds], ['301', '302'])
  assert.equal(fromCsv.responsibleUserId, '301')
  assert.equal(fromCsv.responsibleUserName, '王五、赵六')

  const candidates = buildAssigneeCandidates(fromObjects, { userId: '100', userName: '巡查员' })
  assert.deepEqual(
    Array.from(candidates, item => ({ id: item.userId, name: item.userName, key: item.roleKey })),
    [
      { id: '100', name: '巡查员', key: 'self' },
      { id: '201', name: '张三', key: 'responsible' },
      { id: '202', name: '李四', key: 'responsible' }
    ]
  )
})

test('publishtask routes fire facility hazards to fixed accounts and preserves multi-owner checkpoints when switching back', async () => {
  const runtime = createRuntime()
  const assigneesMod = await runtime.moduleOf('@/utils/task-assignees')
  const source = fs.readFileSync(path.join(root, 'pages/work/publishtask/publishtask.uvue'), 'utf8')

  const context = vm.createContext({
    PERSON_SOURCE: { EMPTY: '', SCAN: 'scan', MANUAL: 'manual' },
    clearTimeout() {},
    fetchPersonCandidates: async kw => (kw === '王五' ? [{ userId: '103', userName: '王五', phonenumber: '13900000003' }] : []),
    P_ASSIGNEE: 0,
    P_SECONDARY: 1,
    toUserIdValue: value => (value == null || value === '' ? null : (/^\d+$/.test(String(value)) ? Number(value) : String(value))),
    isFireHazardMode: { value: false },
    fireAssignees: { value: assigneesMod.createInitialFireAssignees() },
    resolveFireHazardAssignees: async () => {}
  })

  for (const name of [
    'createPerson', 'countBoundAssignees', 'hasBoundAssignees', 'removeAssigneeItem',
    'applyPersonFromCheckpoint', 'searchPersons', 'selectPerson', 'bindPerson',
    'bindPersonIfExactName', 'ensureAssigneeResolved', 'buildPersonPayload'
  ]) {
    const code = source.match(new RegExp('(?:async )?function ' + name + '\\([^]*?\\n  \\}'))[0]
    vm.runInContext(code, context)
  }

  const primary = context.createPerson('assignee', '责任人', true, '')
  const secondary = context.createPerson('secondary', '二级责任人', false, '')
  context.persons = { value: [primary, secondary] }

  // 1. 扫码带入检查点的多名负责人
  const multiOwnerCp = {
    responsibleUsers: [
      { userId: '101', userName: '张三', phonenumber: '13900000001' },
      { userId: '102', userName: '李四', phonenumber: '13900000002' }
    ],
    responsibleLevel2UserId: '109',
    responsibleLevel2UserName: '陈主任'
  }
  context.applyPersonFromCheckpoint(multiOwnerCp, primary, true)
  context.applyPersonFromCheckpoint(multiOwnerCp, secondary, true)
  let payload = context.buildPersonPayload()
  assert.deepEqual([...payload.assigneeUserIds], ['101', '102'])
  assert.equal(payload.chargePersonName, '张三、李四')
  assert.equal(payload.chargeSecondPerson, 109)
  assert.equal(payload.skipCheckpointAssignees, false)

  // 2. 手动追加第 3 位责任人并移除第 1 位责任人
  context.selectPerson(primary, { userId: '103', userName: '王五', phonenumber: '13900000003' })
  context.removeAssigneeItem(primary, 0)
  payload = context.buildPersonPayload()
  assert.deepEqual([...payload.assigneeUserIds], ['102', '103'])
  assert.equal(payload.chargePersonName, '李四、王五')

  // 3. 切换为「消防设施隐患」：即使尚未解析出 userId 也可放行提交，携带两个固定手机号并跳过检查点原负责人
  assert.equal(assigneesMod.isFireFacilityHazard('消防设施隐患', false), true)
  assert.equal(assigneesMod.isFireFacilityHazard('消防设施隐患', true), false)
  context.isFireHazardMode.value = true
  assert.equal(await context.ensureAssigneeResolved(), '')
  let firePayload = context.buildPersonPayload()
  assert.equal(firePayload.chargePersonName, '刘泽宁、王松')
  assert.deepEqual([...firePayload.assigneePhones], ['13832378571', '18032044475'])
  assert.equal(firePayload.chargeSecondPerson, null)
  assert.equal(firePayload.skipCheckpointAssignees, true)

  // 按手机号精确匹配（排除同名但不同手机号的干扰账号）
  context.fireAssignees.value = assigneesMod.matchFixedFireAssignees([
    { userId: '888', userName: '刘泽宁', phonenumber: '13999999999' },
    { userId: '901', userName: '刘泽宁', phonenumber: '138 3237 8571' },
    { userId: '902', nickName: '王松', phonenumber: '18032044475' }
  ])
  firePayload = context.buildPersonPayload()
  assert.deepEqual([...firePayload.assigneeUserIds], ['901', '902'])
  assert.equal(firePayload.assigneeUserId, 901)
  assert.equal(firePayload.chargePerson, 901)
  assert.equal(firePayload.skipCheckpointAssignees, true)

  // 4. 切回常规隐患类型：原先检查点关联的李四、王五及二级责任人无损恢复
  context.isFireHazardMode.value = false
  const restored = context.buildPersonPayload()
  assert.deepEqual([...restored.assigneeUserIds], ['102', '103'])
  assert.equal(restored.chargePersonName, '李四、王五')
  assert.equal(restored.chargeSecondPerson, 109)
  assert.equal(restored.skipCheckpointAssignees, false)
})

test('shared multi-assignee tasks update status and permissions globally once any one assignee completes', async () => {
  const runtime = createRuntime()
  const taskDetail = await runtime.moduleOf('@/utils/task-detail')
  const taskList = await runtime.moduleOf('@/utils/task-list')
  const linkage = await runtime.moduleOf('@/utils/task-form-linkage')
  const verify = await runtime.moduleOf('@/utils/task-verify')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')

  const rawSharedTask = {
    issueId: 'FIRE-100',
    issueStatus: '0',
    issueCategoryDesc: '消防设施隐患',
    issueDesc: '消火栓水带破损',
    issueSol: '更换水带',
    issueLevel: 'H',
    creatorUserId: '100',
    discoverUserName: '张巡查',
    assigneeUserIds: ['901', '902'],
    assignees: [
      { userId: '901', userName: '刘泽宁', phonenumber: '13832378571' },
      { userId: '902', userName: '王松', phonenumber: '18032044475' }
    ]
  }

  // 1. 未处理阶段：两位共同待办人均可去完成，发起人与无关账号不可去完成
  const normalizedListRow = taskList.normalizeTask(rawSharedTask, 0)
  assert.deepEqual([...normalizedListRow.assigneeUserIds], ['901', '902'])
  assert.equal(normalizedListRow.chargePersonName, '刘泽宁、王松')
  assert.equal(taskDetail.canCompleteTask(normalizedListRow, { userId: '901' }), true)
  assert.equal(taskDetail.canCompleteTask(normalizedListRow, { userId: '902' }), true)
  assert.equal(taskDetail.canCompleteTask(normalizedListRow, { userId: '100' }), false)
  assert.equal(taskDetail.canCompleteTask(normalizedListRow, { userId: '999' }), false)
  assert.equal(checkRows.buildCheckRow(normalizedListRow).handler, '刘泽宁、王松')

  // 2. 王松（902）提交整改后：整条任务变为待审核（1），刘泽宁（901）与王松（902）均不可再重复完成
  const handledByWang = {
    ...rawSharedTask,
    issueStatus: '1',
    handleUserId: '902',
    handleUserName: '王松',
    replyText: '已更换合格水带并复测水压',
    replyImages: ['/profile/upload/2026/12/16/fixed.jpg'],
    handleTime: '2026-12-16 10:30:00'
  }
  assert.equal(taskDetail.canCompleteTask(handledByWang, { userId: '901' }), false)
  assert.equal(taskDetail.canCompleteTask(handledByWang, { userId: '902' }), false)

  const detailView = taskDetail.normalizeTaskDetail(handledByWang)
  assert.equal(detailView.statusText, '待审核')
  assert.equal(detailView.assignee, '刘泽宁、王松')
  assert.equal(detailView.reply.assignee, '王松')
  assert.equal(checkRows.buildCheckRow(taskList.normalizeTask(handledByWang, 0)).handler, '王松')
  assert.equal(linkage.resolveCardReviewer(detailView, { userId: '100' }).allowed, true)
  assert.equal(linkage.resolveCardReviewer(detailView, { userId: '901' }).allowed, false)

  // 3. 发起人审核通过 → 全员同步为已完成（2）；若审核驳回 → 回退待处理（0），两人均重新可办
  const approved = verify.applyVerifyResult(detailView, verify.VERIFY_PASS, '验收合格')
  assert.equal(approved.issueStatus, '2')
  assert.equal(taskDetail.canCompleteTask(approved, { userId: '901' }), false)
  assert.equal(taskDetail.canCompleteTask(approved, { userId: '902' }), false)

  const rejected = verify.applyVerifyResult(detailView, verify.VERIFY_REJECT, '照片不清晰，请补拍')
  assert.equal(rejected.issueStatus, '0')
  assert.equal(taskDetail.canCompleteTask(rejected, { userId: '901' }), true)
  assert.equal(taskDetail.canCompleteTask(rejected, { userId: '902' }), true)

  // 4. 多人检查点中发起人（101）恰好是共同负责人之一（[101, 102]）：本人办免审，另一位办走发起人审核
  const coOwnedByCreator = {
    issueId: 'CP-MULTI-1',
    issueStatus: '0',
    creatorUserId: '101',
    assigneeUserIds: ['101', '102']
  }
  assert.equal(linkage.resolveVerifyMode(coOwnedByCreator, { actorUserId: '101' }), 'none')
  assert.equal(linkage.resolveVerifyMode(coOwnedByCreator, { actorUserId: '102' }), 'creator')
  assert.equal(linkage.resolveVerifyMode(coOwnedByCreator), 'creator')
  const handledByOther = { ...coOwnedByCreator, issueStatus: '1', handleUserId: '102' }
  assert.equal(linkage.resolveCardReviewer(handledByOther, { userId: '101' }).allowed, true)
})

test('taskReply intercepts tasks already completed by a co-assignee and syncs local cache', async () => {
  const source = fs.readFileSync(path.join(root, 'pages/taskReply/index.uvue'), 'utf8')
  const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1].replace(/^\s*import .*$/gm, '')
  const runtime = createRuntime({
    env: { USER_DATA_PATH: '/saved' },
    getFileSystemManager: () => ({ copyFile: opts => opts.success(), unlink: () => {} })
  })
  const helper = await runtime.moduleOf('@/utils/field-draft')
  const taskDetail = await runtime.moduleOf('@/utils/task-detail')

  let initPage
  let navigatedBack = 0
  let badgeRefreshed = 0
  const dialogs = []
  const cachedSnapshots = []
  let remoteDetail = {
    issueId: 'FIRE-200',
    issueStatus: '0',
    issueCategoryDesc: '消防设施隐患',
    assigneeUserIds: ['901', '902']
  }

  const page = vm.runInNewContext(setup + '\n;({ replyText, photos, submitReply, loadTask })', {
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    ...helper,
    getIssueDetail: async () => remoteDetail,
    getCachedTaskDetail: () => null,
    cacheTaskDetail: item => { cachedSnapshots.push(item); return 'FIRE-200' },
    normalizeTaskDetail: taskDetail.normalizeTaskDetail,
    handleIssue: async () => {
      remoteDetail = {
        ...remoteDetail,
        issueStatus: '1',
        handleUserId: '901',
        handleUserName: '刘泽宁',
        replyText: '已修复消火栓'
      }
      throw Object.assign(new Error('该任务已由刘泽宁提交处理'), { statusCode: 409 })
    },
    alertDialog: opts => { dialogs.push(opts); return Promise.resolve(true) },
    updateBadgeCount: () => { badgeRefreshed += 1 },
    notifyCheckRowsRefresh: () => {},
    onLoad(cb) { initPage = cb }, onShow() {}, onHide() {}, onUnload() {},
    setTimeout: cb => cb(), clearTimeout() {},
    getSessionVersion: () => 1,
    createSessionChangedError: () => new Error('session'),
    buildWatermarkPayload: () => '',
    uni: {
      showToast() {},
      pageScrollTo() {},
      showLoading() {},
      hideLoading() {},
      navigateBack: () => { navigatedBack += 1 }
    }
  })

  initPage({ issueId: 'FIRE-200' })
  await flush()
  page.replyText.value = '王松准备提交的整改说明'
  page.photos.value = [{ id: 'p1', path: '/saved/a.jpg', url: 'https://example.com/a.jpg', status: 'uploaded' }]
  page.submitReply()
  await flush()
  await flush()

  assert.equal(dialogs.length, 1)
  assert.ok(dialogs[0].content.includes('刘泽宁'))
  assert.ok(dialogs[0].content.includes('待审核'))
  assert.equal(badgeRefreshed, 1)
  assert.equal(navigatedBack, 1)
  assert.equal(cachedSnapshots[cachedSnapshots.length - 1].issueStatus, '1')
})

test('selectable checkpoint pagination accepts RuoYi TableDataInfo without pageNum and pageSize', async () => {
  const runtime = createRuntime()
  const auth = await runtime.moduleOf('@/utils/auth')
  auth.setCredentials('access-token', 'refresh-token')
  const { getSelectableCheckpointPage } = await runtime.moduleOf('@/api/checkpoint')

  const p1 = getSelectableCheckpointPage('理科', 1, 30)
  await flush()
  runtime.requests.shift().success({
    statusCode: 200,
    data: {
      code: 200,
      msg: '查询成功',
      rows: Array.from({ length: 30 }, (_, idx) => ({ checkpointId: 'cp-' + (idx + 1), pointName: 'C' + (idx + 1) })),
      total: 45
    }
  })
  const res1 = await p1
  assert.equal(res1.list.length, 30)
  assert.equal(res1.hasMore, true)

  const p2 = getSelectableCheckpointPage('理科', 2, 30)
  await flush()
  runtime.requests.shift().success({
    statusCode: 200,
    data: {
      code: 200,
      msg: '查询成功',
      rows: Array.from({ length: 15 }, (_, idx) => ({ checkpointId: 'cp-' + (idx + 31), pointName: 'C' + (idx + 31) })),
      total: 45
    }
  })
  const res2 = await p2
  assert.equal(res2.list.length, 15)
  assert.equal(res2.hasMore, false)

  // 服务端显式返回了不匹配的 pageNum（防旧服务忽略分页参数）时仍准确拦截
  const pMismatch = getSelectableCheckpointPage('理科', 2, 30)
  await flush()
  runtime.requests.shift().success({
    statusCode: 200,
    data: {
      code: 200,
      pageNum: 1,
      pageSize: 30,
      rows: [{ checkpointId: 'cp-1' }],
      total: 45
    }
  })
  await assert.rejects(pMismatch, /检查点分页响应异常/)
})

test('grid-scope tri-state checklist maps 9/10-column rows in backend order, expands multi-hazard points, appends extra tasks, and isolates weekly stats', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const serialize = await runtime.moduleOf('@/utils/inspection-serialize')
  const gridScope = await runtime.moduleOf('@/utils/safety-grid-scope')
  const summaryMod = await runtime.moduleOf('@/utils/safety-daily-summary')

  const sampleScopeItems = [
    {
      assignedUserId: '2120469836208488448',
      assignedUserName: '刘冠军',
      checkpointId: 'cp-1001',
      pointName: 'C204实验室',
      unitName: '软件学院',
      buildingName: '理科群1号楼',
      roomNum: 'C204',
      roomPurpose: '实验室',
      responsibleName: '张三、李四',
      responsibleUsers: [
        { userId: '201', userName: '张三', phonenumber: '13900000001' },
        { userId: '202', userName: '李四', phonenumber: '13900000002' }
      ],
      checkMode: 'SCANNED_HAZARD',
      scanned: true,
      hasHazard: true,
      scanTime: '2026-12-16 10:15:20',
      issueId: '1865000000000000001',
      resultText: '消火栓箱门损坏',
      issues: [
        {
          issueId: '1865000000000000001',
          issueDesc: '消火栓箱门损坏',
          issueCategory: 'M',
          issueLevel: 'H',
          issueLevelDesc: '重大隐患',
          issueStatus: '1',
          handleRemark: '已更换箱门并复检',
          handleTime: '2026-12-16 11:20:00',
          discoverTime: '2026-12-16 10:15:20',
          assigneeNames: '刘泽宁、王松',
          handleUserName: '刘泽宁'
        },
        {
          issueId: '1865000000000000002',
          issueDesc: '插排私拉乱接',
          issueCategory: 'E',
          issueLevel: 'L',
          issueLevelDesc: '一般隐患',
          issueStatus: '0',
          handleRemark: '要求立即拆除',
          handleTime: '',
          discoverTime: '2026-12-16 10:18:00',
          assigneeNames: '张三、李四',
          handleUserName: ''
        }
      ]
    },
    {
      assignedUserId: '2120469836527255552',
      assignedUserName: '贾海涛',
      checkpointId: 'cp-1002',
      pointName: '508',
      unitName: '软件学院',
      buildingName: '诚朴园3号楼',
      roomNum: '508',
      roomPurpose: '宿舍',
      responsibleName: '吕昕岩',
      checkMode: 'UNSCANNED',
      scanned: false,
      hasHazard: false,
      scanTime: null,
      issueId: null,
      resultText: '零报告'
    },
    {
      assignedUserId: '2120469836208488448',
      assignedUserName: '刘冠军',
      checkpointId: 'cp-1003',
      pointName: '201',
      unitName: '软件学院',
      buildingName: '崇实园9号楼',
      roomNum: '201',
      roomPurpose: '宿舍',
      responsibleName: '吕昕岩',
      checkMode: 'SCANNED_SAFE',
      scanned: true,
      hasHazard: false,
      scanTime: '2026-12-16T08:30:12',
      issueId: '1865000000000000003',
      resultText: '无隐患'
    }
  ]

  // 1. 角色参数归一
  assert.equal(gridScope.normalizeScopeRoleKey('network_inspector'), 'grid_member')
  assert.equal(gridScope.normalizeScopeRoleKey('school_grid_member'), 'grid_member')
  assert.equal(gridScope.normalizeScopeRoleKey('safety_officer'), 'safety_officer')

  // 2. 初始未勾选零报告时：未检查点位处于「待检查（UNSCANNED_PENDING）」态，而非默认自动变成零报告
  const initialCards = sampleScopeItems.map(pt => gridScope.normalizeScopePointCard(pt))
  const initialSummary = gridScope.computeScopeSummary(initialCards)
  assert.equal(initialSummary.totalCount, 3)
  assert.equal(initialSummary.scannedHazardCount, 1)
  assert.equal(initialSummary.scannedSafeCount, 1)
  assert.equal(initialSummary.scannedCount, 2)
  assert.equal(initialSummary.zeroReportCount, 0)
  assert.equal(initialSummary.pendingCount, 1)
  assert.equal(initialSummary.handledCount, 2)

  const initialRows = gridScope.buildRowsFromScopePoints(initialCards, { roleKey: 'network_inspector' })
  assert.equal(initialRows.length, 4)
  assert.equal(initialRows[2].point, '软件学院·诚朴园3号楼·508')
  assert.equal(initialRows[2].unscannedPending, true)
  assert.equal(initialRows[2].unscannedZero, undefined)
  assert.equal(initialRows[2].problem, '')

  // 存在未处理（待检查）点位时，强校验拦截提交并指出未处理的检查点
  const pendingModel = forms.createSafetyFormModel('daily')
  pendingModel.scopeConfigured = true
  pendingModel.scopePoints = initialCards
  pendingModel.scopeSummary = initialSummary
  pendingModel.items = initialRows
  const pendingErrors = forms.validateSafetyForm('daily', pendingModel, { roleKey: 'network_inspector' })
  assert.equal(pendingErrors.length, 1)
  assert.ok(pendingErrors[0].message.includes('还有 1 个检查点未处理'))
  assert.ok(pendingErrors[0].message.includes('诚朴园3号楼·508'))

  // 3. 用户主动通过「零报告」选择 cp-1002 后：该点位转为「零报告（UNSCANNED_ZERO）」，全覆盖校验通过
  //    同时已现场检查过的 cp-1001 / cp-1003 即使误传入也会被 sanitizeZeroReportCheckpointIds 自动剔除
  const cleanZeroIds = gridScope.sanitizeZeroReportCheckpointIds(['cp-1001', 'cp-1002', 'cp-1003', 'cp-not-exist'], sampleScopeItems)
  assert.deepEqual([...cleanZeroIds], ['cp-1002'])

  const cards = sampleScopeItems.map(pt => gridScope.normalizeScopePointCard(pt, { zeroReportCheckpointIds: cleanZeroIds }))
  const summary = gridScope.computeScopeSummary(cards)
  assert.equal(summary.totalCount, 3)
  assert.equal(summary.scannedHazardCount, 1)
  assert.equal(summary.scannedSafeCount, 1)
  assert.equal(summary.zeroReportCount, 1)
  assert.equal(summary.pendingCount, 0)
  assert.equal(summary.handledCount, 3)
  assert.equal(summary.progressPercent, 100)

  const gridRows = gridScope.buildRowsFromScopePoints(cards, { roleKey: 'network_inspector' })
  assert.equal(gridRows.length, 4)
  // 第 1、2 行来自点位 1 的 2 条隐患
  assert.equal(gridRows[0].point, '软件学院·理科群1号楼·C204')
  assert.equal(gridRows[0].recordId, '1865000000000000001')
  assert.equal(gridRows[0].level, 'major')
  assert.equal(gridRows[0].status, '1')
  assert.equal(gridRows[0].handler, '刘泽宁')
  assert.equal(gridRows[0].handle, '已更换箱门并复检')
  assert.equal(gridRows[1].recordId, '1865000000000000002')
  assert.equal(gridRows[1].level, 'general')
  assert.equal(gridRows[1].status, '0')
  assert.equal(gridRows[1].handler, '张三、李四')
  assert.equal(gridRows[1].handle, '')
  // 第 3 行是点位 2（用户已勾选零报告），位置保持在点位 3 之前，不被重排置底
  assert.equal(gridRows[2].point, '软件学院·诚朴园3号楼·508')
  assert.equal(gridRows[2].problem, '零报告')
  assert.equal(gridRows[2].handle, '零报告')
  assert.equal(gridRows[2].handler, '吕昕岩')
  assert.equal(gridRows[2].unscannedZero, true)
  // 第 4 行是点位 3（无隐患）
  assert.equal(gridRows[3].point, '软件学院·崇实园9号楼·201')
  assert.equal(gridRows[3].problem, '无隐患')
  assert.equal(gridRows[3].noHazard, true)
  assert.equal(gridRows[3].source, '')

  const dailyBlock = forms.getSafetyForm('daily').blocks[0]
  assert.equal(forms.visibleTableColumns(dailyBlock, gridRows).length, 9)

  // 4. 安全员视角自动点亮第 10 列「来源网格员」，且合并范围外通过「＋ 安全检查」新增的额外任务
  const officerRows = gridScope.buildRowsFromScopePoints(cards, { roleKey: 'safety_officer' })
  assert.equal(forms.visibleTableColumns(dailyBlock, officerRows).length, 10)
  assert.equal(officerRows[0].source, '刘冠军')
  assert.equal(officerRows[2].source, '贾海涛')

  const mergedWithExtra = gridScope.mergeScopeAndExtraTaskRows(officerRows, [
    // 同属固定点位的任务自动去重
    { recordId: '1865000000000000001', checkpointId: 'cp-1001', point: 'C204', problem: '消火栓箱门损坏', level: 'major', status: '1' },
    // 范围外额外点击「＋ 安全检查」新增的任务保留在固定点位之后
    { recordId: 'EXTRA-9001', checkpointId: 'cp-extra-99', point: '软件学院·公共走廊·一楼', problem: '应急照明灯故障', level: 'relatively_major', status: '0' }
  ])
  assert.equal(mergedWithExtra.length, 5)
  assert.equal(mergedWithExtra[2].checkpointId, 'cp-1002')
  assert.equal(mergedWithExtra[3].checkpointId, 'cp-1003')
  assert.equal(mergedWithExtra[4].recordId, 'EXTRA-9001')

  // 5. 序列化与周巡表统计隔离：存在隐患时整表 zeroReport 保持 false，zeroReportCheckpointIds 随 contentJson 落盘，待检查/零报告/无隐患均不计入隐患数
  const model = forms.createSafetyFormModel('daily')
  model.scopeConfigured = true
  model.zeroReportCheckpointIds = cleanZeroIds
  model.zeroReport = false
  model.scopePoints = cards
  model.scopeSummary = summary
  model.items = gridRows
  assert.equal(forms.validateSafetyForm('daily', model, { roleKey: 'network_inspector' }).length, 0)
  assert.equal(forms.isSafetyFormBlank(model), false)

  const contentJson = serialize.serializeSafetyForm('daily', model)
  const parsedPayload = JSON.parse(contentJson)
  assert.equal(parsedPayload.scopePoints, undefined)
  assert.equal(parsedPayload.scopeSummary, undefined)
  assert.equal(parsedPayload.zeroReport, false)
  assert.deepEqual(parsedPayload.zeroReportCheckpointIds, ['cp-1002'])
  assert.equal(parsedPayload.items.length, 4)
  assert.equal(parsedPayload.items[2].problem, '零报告')
  assert.equal(parsedPayload.issues.length, 2)

  // 6. 历史详情快照注入（存在隐患时整表 zeroReport 自动置为 false）及周巡指标隔离
  const snapModel = forms.createSafetyFormModel('daily')
  gridScope.applyScopeSnapshotToDailyModel(snapModel, {
    submitRoleKey: 'safety_officer',
    scopePoints: sampleScopeItems,
    scopeSummary: { totalCount: 3, scannedHazardCount: 1, scannedSafeCount: 1, zeroReportCount: 1 }
  })
  assert.equal(snapModel.scopeConfigured, true)
  assert.equal(snapModel.zeroReport, false)
  assert.equal(snapModel.items.length, 4)
  assert.equal(snapModel.items[2].unscannedZero, true)

  const draftSnap = serialize.parseSafetyForm('daily', JSON.stringify({ formKey: 'daily', zeroReportCheckpointIds: [] }))
  gridScope.applyScopeSnapshotToDailyModel(draftSnap, {
    formStatus: '0',
    submitRoleKey: 'network_inspector',
    scopePoints: sampleScopeItems
  })
  assert.equal(draftSnap.items[2].unscannedPending, true)

  const weekly = summaryMod.buildWeeklyMetrics(
    [{ row: { formId: 'F-SCOPE-1', submitTime: '2026-12-16 18:00:00' }, model: snapModel }],
    { startDate: '2026-12-14', endDate: '2026-12-20' }
  )
  assert.equal(weekly.metrics.foundTotal, '2')
  assert.equal(weekly.metrics.majorCount, '1')
  assert.equal(weekly.metrics.generalCount, '1')
})

test('daily form UI supports front-positioned safety check column, selectable zero-report checkpoints modal, full-coverage validation, and same-day overwrite', async () => {
  const runtime = createRuntime()
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const gridScope = await runtime.moduleOf('@/utils/safety-grid-scope')
  const roles = await runtime.moduleOf('@/utils/safety-role')
  const linkage = await runtime.moduleOf('@/utils/task-form-linkage')
  const constants = await runtime.moduleOf('@/utils/inspection-constant')

  // 1. 首屏进度卡保留查看检查表格入口；表格弹层内操作列紧跟检查地点之后，且提供选择零报告检查点弹层
  const tableSource = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const collapsedCardTpl = tableSource.split('class="sf-reccard">')[1].split('<view v-else-if="block.type === \'table\'"')[0]
  assert.equal(collapsedCardTpl.includes('查看检查表格'), true)
  assert.equal(collapsedCardTpl.includes('待检查'), true)
  assert.equal(collapsedCardTpl.includes('goSafetyCheck'), false)
  assert.equal(tableSource.includes('class="sf-sheet__back"'), true)
  assert.equal(tableSource.includes('选择零报告检查点'), true)
  assert.equal(tableSource.includes('class="sf-tbl-zerobar"'), true)
  assert.equal(tableSource.includes('sf-table__cell--op-record'), true)
  assert.equal(tableSource.includes('sheetViewMode'), false)

  const tableSetup = tableSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  const model = forms.createSafetyFormModel('daily')
  const props = {
    formKey: 'daily',
    roleKey: 'safety_officer',
    model,
    readonly: false,
    editableRows: true,
    preserveRecords: true,
    hiddenFieldKeys: [],
    collapseRecords: true
  }
  const stored = new Map()
  const navigated = []
  const toasts = []
  const emitted = []
  let remoteChecklistItems = [
    { checkpointId: 'cp-1', pointName: '101', buildingName: '一教', roomNum: '101', responsibleName: '王老师', checkMode: 'SCANNED_SAFE', scanned: true, hasHazard: false, scanTime: '2026-12-16 09:00:00', assignedUserName: '网格员甲' },
    { checkpointId: 'cp-2', pointName: '102', buildingName: '一教', roomNum: '102', responsibleName: '李老师', checkMode: 'UNSCANNED_ZERO', scanned: false, hasHazard: false, assignedUserName: '网格员乙' },
    { checkpointId: 'cp-3', pointName: '205', buildingName: '二教', roomNum: '205', responsibleName: '赵老师', checkMode: 'UNSCANNED_ZERO', scanned: false, hasHazard: false, assignedUserName: '网格员甲' }
  ]
  const table = vm.runInNewContext(
    tableSetup + '\n;({ isScopeMode, hasDailyHazards, hasCompletedSafetyCheck, isScopeOuterZeroSelected, isScopeOuterZeroDisabled, scopeOuterZeroCardClass, scopeZeroCardTitle, scopeZeroCardHint, scopeTableZeroBarHint, zeroReportDisplayTime, onZeroReportCardTap, scopeSummary, scopePoints, filteredRecordRows, tableFilterCounts, scopeTabItems, scopeTabsWidth, scopeTabScrollId, setScopeFilter, leadColumns, trailColumns, hasFrontOpColumn, onInspectFixedRow, onRemoveRow, onRemoveTargetRow, cellText, statusBadgeTone, openZeroPicker, zeroPickerOpen, zeroOwnerOptions, zeroOwnerChipItems, zeroOwnersWidth, zeroOwnerScrollId, setZeroOwnerFilter, onZeroKeywordInput, filteredZeroPoints, onZeroPointToggle, selectAllFilteredZeroPoints, clearFilteredZeroPoints, confirmZeroPicker, draftZeroCount, draftPendingCount, loadCheckRows })',
    {
      ...forms,
      ...checkRows,
      ...gridScope,
      getTodayChecklist: async () => ({
        scopeConfigured: true,
        totalCount: remoteChecklistItems.length,
        items: remoteChecklistItems
      }),
      isGridScopeUnsupportedError: () => false,
      fetchCheckRows: async () => ({
        rows: [{ recordId: 'EXTRA-1', checkpointId: 'cp-extra', point: '操场看台', problem: '栏杆松动', level: 'general', status: '0' }],
        error: false
      }),
      dayKey: () => '2026-12-16',
      dayRange: () => ({}),
      ref: value => ({ value }),
      computed: getter => ({ get value() { return getter() } }),
      defineProps: () => props,
      defineEmits: () => (_e, payload) => emitted.push(payload),
      watch() {},
      onUnmounted() {},
      defineExpose() {},
      uni: {
        showToast: opts => toasts.push(opts && opts.title),
        setStorageSync: (k, v) => stored.set(k, v),
        removeStorageSync: k => stored.delete(k),
        navigateTo: opts => navigated.push(opts && opts.url)
      },
      clearTimeout() {}
    }
  )
  await flush()
  await flush()

  // 初始态：1 个已检查（无隐患），2 个未检查均显示为「待检查」，0 个零报告
  assert.equal(table.isScopeMode.value, true)
  assert.equal(table.scopeTabItems.value.length, 5)
  assert.ok(parseInt(table.scopeTabsWidth.value, 10) > 750)
  assert.equal(table.scopeSummary.value.totalCount, 3)
  assert.equal(table.scopeSummary.value.scannedCount, 1)
  assert.equal(table.scopeSummary.value.zeroReportCount, 0)
  assert.equal(table.scopeSummary.value.pendingCount, 2)
  assert.equal(model.items.length, 4)

  const dailyBlock = forms.getSafetyForm('daily').blocks[0]
  const levelCol = dailyBlock.columns.find(c => c.key === 'level')
  const statusCol = dailyBlock.columns.find(c => c.key === 'status')

  // 操作列前置校验：leadColumns 固定为 [status, point]，紧接前置操作列，再到 trailColumns
  assert.deepEqual([...table.leadColumns(dailyBlock).map(c => c.key)], ['status', 'point'])
  assert.equal(table.hasFrontOpColumn(dailyBlock), true)
  assert.equal(table.trailColumns(dailyBlock)[0].key, 'checkDate')

  // 未处理点位状态列显示「待检查」（warn 色调），等级列留空
  assert.equal(table.cellText(statusCol, model.items[1]), '待检查')
  assert.equal(table.cellText(levelCol, model.items[1]), '')
  assert.equal(table.statusBadgeTone(model.items[1]), 'warn')

  // 点击表格行上的「安全检查」（无论是待检查点位还是已检查点位）均自动填充该检查点信息并跳转发布页
  table.onInspectFixedRow(model.items[1])
  assert.equal(stored.get(gridScope.PUBLISH_TASK_CHECKPOINT_PREFILL_KEY).checkpointId, 'cp-2')
  assert.equal(stored.get(gridScope.PUBLISH_TASK_CHECKPOINT_PREFILL_KEY).buildingName, '一教')
  assert.equal(stored.get(gridScope.PUBLISH_TASK_CHECKPOINT_PREFILL_KEY).roomNum, '102')
  assert.equal(navigated[navigated.length - 1], '/pages/work/publishtask/publishtask')

  table.onInspectFixedRow(model.items[0])
  assert.equal(stored.get(gridScope.PUBLISH_TASK_CHECKPOINT_PREFILL_KEY).checkpointId, 'cp-1')

  // 初始态存在范围外隐患 EXTRA-1：外围「零报告」处于禁用态，点击外围零报告被拦截且不会弹出手选面板
  assert.equal(table.hasDailyHazards.value, true)
  assert.equal(table.isScopeOuterZeroDisabled.value, true)
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  assert.equal(table.scopeOuterZeroCardClass.value, 'sf-check--disabled')
  table.onZeroReportCardTap()
  assert.equal(table.zeroPickerOpen.value, false)
  assert.equal(model.zeroReport, false)
  assert.deepEqual([...model.zeroReportCheckpointIds], [])
  assert.equal(toasts[toasts.length - 1], '当前存在隐患记录，不可点击零报告')

  // 打开表格内「选择零报告检查点」弹层：已安全检查点位锁定不可勾选，支持按网格员筛选与单独/全选勾选
  table.openZeroPicker()
  assert.equal(table.zeroPickerOpen.value, true)
  assert.deepEqual([...table.zeroOwnerOptions.value], ['网格员甲', '网格员乙'])
  assert.equal(table.zeroOwnerChipItems.value.length, 3)
  assert.ok(parseInt(table.zeroOwnersWidth.value, 10) > 400)
  assert.equal(table.draftZeroCount.value, 0)
  assert.equal(table.draftPendingCount.value, 2)

  // 点击已检查点位 cp-1 → 拒绝并提示，不加入草稿勾选
  table.onZeroPointToggle(table.filteredZeroPoints.value[0])
  assert.equal(table.draftZeroCount.value, 0)
  assert.equal(toasts[toasts.length - 1], '该检查点今日已完成安全检查，不可设为零报告')

  // 按「网格员乙」筛选并点「全选未检」→ 仅勾选 cp-2，cp-3 仍保持待检查；因仍存在隐患 EXTRA-1 且有待检查点位，外围整表 zeroReport 保持 false
  table.setZeroOwnerFilter('网格员乙')
  assert.equal(table.filteredZeroPoints.value.length, 1)
  table.selectAllFilteredZeroPoints()
  assert.equal(table.draftZeroCount.value, 1)
  assert.equal(table.draftPendingCount.value, 1)
  table.confirmZeroPicker()

  assert.equal(table.zeroPickerOpen.value, false)
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-2'])
  assert.equal(model.zeroReport, false)
  assert.match(model.zeroReportTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.match(model.items[1].checkDate, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(model.items[1].checkTime, /^\d{2}:\d{2}$/)
  assert.match(model.items[1].handleTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(model.items[2].checkDate, '')
  assert.equal(model.items[2].checkTime, '')
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  assert.equal(table.scopeSummary.value.zeroReportCount, 1)
  assert.equal(table.scopeSummary.value.pendingCount, 1)
  assert.equal(table.cellText(statusCol, model.items[1]), '零报告')
  assert.equal(table.cellText(levelCol, model.items[1]), '零报告')
  assert.equal(table.cellText(statusCol, model.items[2]), '待检查')
  // 范围外额外任务行 EXTRA-1 在本地确认零报告后不丢失
  assert.equal(model.items.length, 4)
  assert.equal(model.items[3].recordId, 'EXTRA-1')

  // 表格筛选：按状态筛选行，且在筛选视图下删除范围外额外隐患行 EXTRA-1
  table.setScopeFilter('zero')
  assert.equal(table.filteredRecordRows.value.length, 1)
  assert.equal(table.filteredRecordRows.value[0].checkpointId, 'cp-2')
  table.setScopeFilter('pending')
  assert.equal(table.filteredRecordRows.value.length, 1)
  assert.equal(table.filteredRecordRows.value[0].checkpointId, 'cp-3')
  table.setScopeFilter('hazard')
  assert.equal(table.filteredRecordRows.value.length, 1)
  assert.equal(table.filteredRecordRows.value[0].recordId, 'EXTRA-1')
  table.onRemoveTargetRow(dailyBlock, table.filteredRecordRows.value[0], 0)
  assert.equal(model.items.length, 3)
  table.setScopeFilter('all')

  // 删除范围外隐患 EXTRA-1 后：虽然无隐患，但因 cp-1 已完成现场「安全检查」（无隐患），外围「零报告」仍然禁止点击，剩余未检点位须在检查表格内处理
  assert.equal(table.hasDailyHazards.value, false)
  assert.equal(table.hasCompletedSafetyCheck.value, true)
  assert.equal(table.isScopeOuterZeroDisabled.value, true)
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  table.onZeroReportCardTap()
  assert.equal(table.zeroPickerOpen.value, false)
  assert.equal(model.zeroReport, false)
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-2'])
  assert.equal(toasts[toasts.length - 1], '已有检查点完成安全检查，不可点击外围零报告')

  // 全部检查点均尚未执行安全检查（全待检查且无额外任务行）时：外围「零报告」可点击，且一键将全部检查点自动设为零报告（无需手选）
  model.removedRecordIds = ['EXTRA-1']
  model.zeroReportCheckpointIds = []
  remoteChecklistItems = [
    { checkpointId: 'cp-1', pointName: '101', buildingName: '一教', roomNum: '101', responsibleName: '王老师', checkMode: 'UNSCANNED_PENDING', scanned: false, hasHazard: false, assignedUserName: '网格员甲' },
    { checkpointId: 'cp-2', pointName: '102', buildingName: '一教', roomNum: '102', responsibleName: '李老师', checkMode: 'UNSCANNED_PENDING', scanned: false, hasHazard: false, assignedUserName: '网格员乙' },
    { checkpointId: 'cp-3', pointName: '205', buildingName: '二教', roomNum: '205', responsibleName: '赵老师', checkMode: 'UNSCANNED_PENDING', scanned: false, hasHazard: false, assignedUserName: '网格员甲' }
  ]
  await table.loadCheckRows()
  assert.equal(table.hasDailyHazards.value, false)
  assert.equal(table.hasCompletedSafetyCheck.value, false)
  assert.equal(table.isScopeOuterZeroDisabled.value, false)
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  assert.equal(table.scopeSummary.value.pendingCount, 3)

  // 点击外围「零报告」：无需弹出手选面板，自动将全部 3 个检查点（cp-1、cp-2、cp-3）设为零报告，并在外围卡片与表格行内同步显示零报告时间
  table.onZeroReportCardTap()
  assert.equal(table.zeroPickerOpen.value, false)
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-1', 'cp-2', 'cp-3'])
  assert.equal(model.zeroReport, true)
  assert.match(model.zeroReportTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.match(table.zeroReportDisplayTime.value, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.ok(table.scopeZeroCardHint.value.includes('零报告时间：' + table.zeroReportDisplayTime.value))
  assert.ok(table.scopeTableZeroBarHint.value.includes(table.zeroReportDisplayTime.value))
  assert.equal(table.isScopeOuterZeroSelected.value, true)
  assert.equal(table.scopeSummary.value.zeroReportCount, 3)
  assert.equal(table.scopeSummary.value.pendingCount, 0)
  for (const idx of [0, 1, 2]) {
    assert.equal(table.cellText(statusCol, model.items[idx]), '零报告')
    assert.match(model.items[idx].checkDate, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(model.items[idx].checkTime, /^\d{2}:\d{2}$/)
    assert.equal(model.items[idx].handleTime, table.zeroReportDisplayTime.value)
  }

  // 再次点击外围「零报告」：一键取消，全部检查点恢复为「待检查」且清空零报告时间
  table.onZeroReportCardTap()
  assert.equal(table.zeroPickerOpen.value, false)
  assert.deepEqual([...model.zeroReportCheckpointIds], [])
  assert.equal(model.zeroReport, false)
  assert.equal(model.zeroReportTime, '')
  assert.equal(model.items[0].checkDate, '')
  assert.equal(model.items[0].checkTime, '')
  assert.equal(model.items[0].handleTime, '')
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  assert.equal(table.scopeSummary.value.zeroReportCount, 0)
  assert.equal(table.scopeSummary.value.pendingCount, 3)

  // 固定检查点不可手动删除
  table.onRemoveRow(dailyBlock, 0)
  assert.equal(model.items.length, 3)
  assert.equal(toasts[toasts.length - 1], '固定检查点由后台分配，不可移除')

  // 2. 角色表单：未执行任何安全检查且启用外围零报告时主按钮变为绿底「提交零报告」；一旦存在已完成安全检查则恢复「提交检查表」
  const roleSource = fs.readFileSync(path.join(root, 'components/app-safety-role-form/app-safety-role-form.uvue'), 'utf8')
  const roleSetup = roleSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  const roleProps = { roleKey: 'safety_officer', taskId: '', taskFormKey: '', gateLocked: false, gateLockedReason: '', identityShown: true }
  const rolePage = {
    formKey: 'daily',
    formReadonly: false,
    canNewDailyForm: false,
    draftRestored: false,
    linkTaskId: '',
    linkTaskFormKey: '',
    model: {
      items: model.items.map(r => ({ ...r, unscannedPending: undefined, unscannedZero: true, problem: '零报告' })),
      scopeConfigured: true,
      zeroReport: true,
      zeroReportCheckpointIds: ['cp-1', 'cp-2', 'cp-3']
    },
    syncActiveForm() {}
  }
  const roleForm = vm.runInNewContext(roleSetup + '\n;({ hiddenFieldKeys, actionRows, buttonClass, buttonLabel })', {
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
  assert.deepEqual([...roleForm.hiddenFieldKeys.value], [])
  assert.equal(roleForm.buttonLabel({ action: 'aggregateFromSub', label: '汇总网格员日检表' }), '刷新总进度')
  assert.equal(roleForm.buttonClass({ action: 'submit', label: '提交检查表', style: 'primary' }), 'srf__btn--success')
  assert.equal(roleForm.buttonLabel({ action: 'submit', label: '提交检查表', style: 'primary' }), '提交零报告')
  rolePage.formReadonly = true
  rolePage.canNewDailyForm = true
  const flatLabels = roleForm.actionRows.value.flat().map(btn => btn.label)
  assert.equal(flatLabels.includes('更新今日日检表'), true)

  // 3. 提交全覆盖强校验 + 外围一键自动零报告放行提交 + 后续在表格完成安全检查后自动禁用外围零报告
  const writes = []
  const notified = []
  const pageRuntime = await createFormRuntime('2', {
    submit: async payload => {
      writes.push(structuredClone(payload))
      return {
        formId: payload.formId || 'scoped-daily-1',
        formStatus: '2',
        version: String(writes.length),
        clientSubmissionId: payload.clientSubmissionId
      }
    }
  })
  const { page } = pageRuntime
  page.model.scopeConfigured = true
  page.model.zeroReportCheckpointIds = model.zeroReportCheckpointIds.slice()
  page.model.zeroReport = model.zeroReport
  page.model.scopePoints = model.scopePoints.slice()
  page.model.scopeSummary = table.scopeSummary.value
  page.model.items = model.items.slice()
  page.model.inspectorSign = 'data:image/png;base64,iVBORw0KGgo='
  page.confirmToRecords = () => {}
  page.notify = msg => notified.push(msg)

  // 3 个检查点均处于「待检查」→ 强校验拦截，不允许提交
  await page.onSubmit()
  assert.equal(writes.length, 0)
  assert.equal(notified.length, 1)
  assert.ok(notified[0].includes('还有 3 个检查点未处理'))

  // 直接点击外围「零报告」（无需手选）→ 自动将全部 3 个检查点设为零报告，提交放行
  table.onZeroReportCardTap()
  assert.equal(table.zeroPickerOpen.value, false)
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-1', 'cp-2', 'cp-3'])
  assert.equal(model.zeroReport, true)
  assert.equal(table.scopeSummary.value.pendingCount, 0)

  page.model.zeroReport = model.zeroReport
  page.model.zeroReportCheckpointIds = model.zeroReportCheckpointIds.slice()
  page.model.scopePoints = model.scopePoints.slice()
  page.model.scopeSummary = table.scopeSummary.value
  page.model.items = model.items.slice()
  await page.onSubmit()
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(writes[0].contentJson).zeroReport, true)
  assert.deepEqual(JSON.parse(writes[0].contentJson).zeroReportCheckpointIds, ['cp-1', 'cp-2', 'cp-3'])
  assert.equal(page.remoteFormId, 'scoped-daily-1')
  assert.equal(page.formReadonly, true)

  // 当日补查：原先零报告的 cp-2 在表格内点击「安全检查」并提交了「无隐患」，刷新后自动从 zeroReportCheckpointIds 剔除，
  // 且因为已有检查点完成了安全检查，整表外围 zeroReport 自动变为 false 并禁用外围零报告点击
  remoteChecklistItems = [
    remoteChecklistItems[0],
    { ...remoteChecklistItems[1], checkMode: 'SCANNED_SAFE', scanned: true, scanTime: '2026-12-16 15:20:00' },
    remoteChecklistItems[2]
  ]
  await table.loadCheckRows()
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-1', 'cp-3'])
  assert.equal(model.zeroReport, false)
  assert.equal(table.hasCompletedSafetyCheck.value, true)
  assert.equal(table.isScopeOuterZeroDisabled.value, true)
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  table.onZeroReportCardTap()
  assert.equal(model.zeroReport, false)
  assert.equal(toasts[toasts.length - 1], '已有检查点完成安全检查，不可点击外围零报告')
  assert.equal(table.scopeSummary.value.scannedCount, 1)
  assert.equal(table.scopeSummary.value.zeroReportCount, 2)
  assert.equal(table.scopeSummary.value.pendingCount, 0)

  page.onNewDailyForm()
  assert.equal(page.formReadonly, false)
  assert.equal(page.remoteFormId, 'scoped-daily-1')
  assert.equal(page.remoteVersion, '1')
  page.model.zeroReport = model.zeroReport
  page.model.zeroReportCheckpointIds = model.zeroReportCheckpointIds.slice()
  page.model.scopePoints = model.scopePoints.slice()
  page.model.scopeSummary = table.scopeSummary.value
  page.model.items = model.items.slice()
  await page.onSubmit()
  assert.equal(writes.length, 2)
  assert.equal(writes[1].formId, 'scoped-daily-1')
  assert.equal(writes[1].version, '1')
  assert.equal(JSON.parse(writes[1].contentJson).zeroReport, false)
  assert.deepEqual(JSON.parse(writes[1].contentJson).zeroReportCheckpointIds, ['cp-1', 'cp-3'])
  assert.notEqual(writes[1].clientSubmissionId, writes[0].clientSubmissionId)

  // 若固定检查点后续查出隐患（cp-1 变为 SCANNED_HAZARD），提示文案切换为存在隐患拦截
  remoteChecklistItems = [
    { ...remoteChecklistItems[0], checkMode: 'SCANNED_HAZARD', scanned: true, hasHazard: true, issueDesc: '配电箱门未锁', issueLevel: 'general' },
    remoteChecklistItems[1],
    remoteChecklistItems[2]
  ]
  await table.loadCheckRows()
  assert.equal(table.hasDailyHazards.value, true)
  assert.equal(model.zeroReport, false)
  assert.equal(table.isScopeOuterZeroDisabled.value, true)
  assert.equal(table.isScopeOuterZeroSelected.value, false)
  table.onZeroReportCardTap()
  assert.equal(model.zeroReport, false)
  assert.equal(toasts[toasts.length - 1], '当前存在隐患记录，不可点击零报告')
})

test('grid-scope local preview selects representative department checkpoints on 404 and overlays live today tasks without duplicate rows', async () => {
  const runtime = createRuntime()
  const gridScopeApi = await runtime.moduleOf('@/api/gridScope')
  const gridScope = await runtime.moduleOf('@/utils/safety-grid-scope')
  const forms = await runtime.moduleOf('@/utils/safety-forms')

  const rawPool = [
    { checkpointId: 'cp-dorm-1', deptId: 201, deptName: '软件学院', buildingName: '诚朴园6号楼', roomNum: '422', pointPurpose: '学生宿舍', chargePerson: '193', effectiveChargePersonName: '董安忆', effectiveChargePersonPhone: '15531279850' },
    { checkpointId: 'cp-own-lab', deptId: 201, deptName: '软件学院', buildingName: '理科群楼B座', roomNum: 'C204', pointPurpose: '实训室', chargePerson: '20', effectiveChargePersonName: '胡国欣', effectiveChargePersonPhone: '17732173006' },
    { checkpointId: 'cp-room-pc', deptId: 201, deptName: '软件学院', buildingName: '理科群楼B座', roomNum: 'C304', pointPurpose: '机房', chargePerson: '192', effectiveChargePersonName: '刘兴梅', effectiveChargePersonPhone: '15032726633' },
    { checkpointId: 'cp-office', deptId: 201, deptName: '软件学院', buildingName: '理科群楼B座', roomNum: 'B103', pointPurpose: '办公室', chargePerson: '194', effectiveChargePersonName: '胡晗萌', effectiveChargePersonPhone: '13932144778' },
    { checkpointId: 'cp-invalid', deptId: 201, deptName: '软件学院', buildingName: '111', roomNum: '999', pointPurpose: '学生宿舍', chargePerson: '99' }
  ]

  const selected = gridScopeApi.selectPreviewScopeCheckpoints(rawPool, {
    maxPoints: 4,
    userId: '20',
    userName: '胡国欣',
    deptId: '201',
    deptName: '软件学院',
    roleKey: 'safety_officer'
  })
  assert.equal(selected.length, 4)
  assert.equal(selected[0].checkpointId, 'cp-own-lab')
  assert.equal(selected[0].roomNum, 'C204')
  assert.equal(selected[0].assignedUserName, '胡国欣')
  assert.equal(selected.some(pt => pt.checkpointId === 'cp-invalid'), false)

  const model = forms.createSafetyFormModel('daily')
  model.zeroReportCheckpointIds = ['cp-own-lab', 'cp-dorm-1']
  const applied = gridScope.applyScopeChecklistToDailyModel(
    model,
    { scopeConfigured: true, localPreview: true, totalCount: selected.length, items: selected },
    [
      // 模拟旧版 /issue/published/list 返回无 checkpointId、仅带房间号 C204 的当日无隐患检查
      { recordId: 'TASK-SAFE-1', point: 'C204', noHazard: true, checkDate: '2026-12-16', checkTime: '17:05', problem: '无隐患', handle: '无隐患', handler: '胡国欣', status: '2' },
      // 模拟点击表格「安全检查」后提交的隐患任务（仅带楼宇+房间号）
      { recordId: 'TASK-HAZ-1', point: '理科群楼B座 C304', checkDate: '2026-12-16', checkTime: '17:08', problem: '插线板串联过载', level: 'general', handle: '', handler: '刘兴梅', status: '0' },
      // 模拟范围外新增检查任务
      { recordId: 'TASK-EXTRA-9', point: '南门车棚', checkDate: '2026-12-16', checkTime: '17:10', problem: '通道堆物', level: 'general', handle: '', handler: '值班员', status: '0' }
    ],
    { roleKey: 'safety_officer' }
  )

  assert.equal(applied.summary.totalCount, 4)
  assert.equal(applied.summary.scannedSafeCount, 1)
  assert.equal(applied.summary.scannedHazardCount, 1)
  assert.equal(applied.summary.zeroReportCount, 1)
  assert.equal(applied.summary.pendingCount, 1)
  // C204 完成现场检查后自动从零报告勾选集合移除，且不产生重复额外行（4 个固定点位 + 1 条南门车棚额外任务 = 5 行）
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-dorm-1'])
  assert.equal(model.items.length, 5)
  assert.equal(model.items[4].recordId, 'TASK-EXTRA-9')
})

test('all horizontal scroll-view tab bars across the app bind explicit inner row widths for Vapor native scrolling', () => {
  const checks = [
    { file: 'components/app-safety-form-table/app-safety-form-table.uvue', patterns: ['class="sf-tbl-tabs__inner" :style="\'width:\' + scopeTabsWidth"', 'class="sf-zp-owners__inner" :style="\'width:\' + zeroOwnersWidth"', 'height: 82%;'] },
    { file: 'pages/safety/dailyReview/index.uvue', patterns: ['class="dr__chips" :style="\'width:\' + submitterChipsWidth"'] },
    { file: 'pages/ledger/index.uvue', patterns: ['class="lg__status-list" :style="\'width:\' + statusListWidth"'] },
    { file: 'pages/index.uvue', patterns: ['class="wc__secondary-row" :style="\'width:\' + secondaryRowWidth"'] },
    { file: 'pages/work/index.uvue', patterns: ['height: 82%;'] }
  ]
  for (const entry of checks) {
    const src = fs.readFileSync(path.join(root, entry.file), 'utf8')
    for (const pat of entry.patterns) {
      assert.equal(src.includes(pat), true, `${entry.file} must include ${pat}`)
    }
  }
})

test('weekly and monthly forms support confirmed clearing of content and drafts alongside back navigation', async () => {
  const modalAnswers = []
  const modalCalls = []
  const toasts = []
  const runtime = await createFormRuntime('0', {
    context: {
      setTimeout: fn => { fn(); return 1 }
    },
    uni: {
      showModal: opts => {
        modalCalls.push(opts)
        const confirm = modalAnswers.shift() === true
        opts.success && opts.success({ confirm, cancel: !confirm })
      },
      showToast: opts => {
        toasts.push(opts.title)
      }
    }
  })
  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const { page, memory } = runtime

  // 1. 周巡表：取消时不清空，确认后重置内容与本地草稿并保留本周预填周期
  page.staticRoleKey = 'safety_director'
  page.formKey = 'weekly'
  page.model = forms.createSafetyFormModel('weekly')
  page.model.organizer = '张总监'
  page.model.analysis = '本周已发现两处隐患'
  page.model.directorSign = 'data:image/png;base64,c2lnbg=='
  page.model.issues = [{ point: '教学楼', problem: '灭火器欠压', level: 'general', rectify: '更换', owner: '李某', closed: '0' }]
  page.pendingDailyCount = 2
  assert.equal(page.onSaveDraft(), true)
  const weeklyDraftKey = page.draftKey()
  assert.equal(memory.has(weeklyDraftKey), true)

  modalAnswers.push(false)
  assert.equal(await page.onClearForm(), false)
  assert.equal(page.model.organizer, '张总监')
  assert.equal(memory.has(weeklyDraftKey), true)

  modalAnswers.push(true)
  assert.equal(await page.onClearForm(), true)
  assert.equal(page.model.organizer, '')
  assert.equal(page.model.analysis, '')
  assert.equal(page.model.directorSign, '')
  assert.equal(page.model.issues.every(row => !row.point && !row.problem), true)
  assert.ok(page.model.reportStart)
  assert.ok(page.model.reportEnd)
  assert.equal(page.pendingDailyCount, 0)
  assert.equal(page.draftRestored, false)
  assert.equal(memory.has(weeklyDraftKey), false)
  assert.equal(toasts[toasts.length - 1], '已清空周巡表内容')

  // 2. 周巡表存在服务端可编辑草稿时：清空正文但保留 formId/Status/Version 并写入空白快照防止回显复活
  page.remoteFormId = 'wf-draft-1'
  page.remoteFormStatus = '0'
  page.remoteVersion = '5'
  page.model.organizer = '服务端旧草稿'
  modalAnswers.push(true)
  assert.equal(await page.onClearForm(), true)
  assert.equal(page.model.organizer, '')
  assert.equal(page.model.formId, 'wf-draft-1')
  assert.equal(page.model.formStatus, '0')
  assert.equal(page.model.formVersion, '5')
  assert.equal(page.draftRestored, true)
  assert.equal(memory.has(weeklyDraftKey), true)

  // 3. 只读态禁止清空且不弹窗
  const beforeCalls = modalCalls.length
  page.remoteFormStatus = '2'
  assert.equal(await page.onClearForm(), false)
  assert.equal(modalCalls.length, beforeCalls)

  // 4. 月调度表：清空正文与本地草稿并保留当月默认会议名称
  page.remoteFormId = ''
  page.remoteFormStatus = ''
  page.remoteVersion = ''
  page.staticRoleKey = 'first_responsible'
  page.formKey = 'monthly'
  page.model = forms.createSafetyFormModel('monthly')
  page.model.meetingPlace = '综合楼 301'
  page.model.host = '王校长'
  page.model.secSituation = '整体平稳'
  assert.equal(page.onSaveDraft(), true)
  const monthlyDraftKey = page.draftKey()
  assert.equal(memory.has(monthlyDraftKey), true)

  modalAnswers.push(true)
  assert.equal(await page.onClearForm(), true)
  assert.equal(page.model.meetingPlace, '')
  assert.equal(page.model.host, '')
  assert.equal(page.model.secSituation, '')
  assert.match(page.model.meetingName, /学校安全专题调度会议$/)
  assert.equal(memory.has(monthlyDraftKey), false)
  assert.equal(toasts[toasts.length - 1], '已清空月调度表内容')

  // 5. 页面模板与组件契约：周巡表 / 月调度表弹层和独立角色页同时提供返回键与清空按钮
  const workSrc = fs.readFileSync(path.join(root, 'pages/work/index.uvue'), 'utf8')
  assert.equal(workSrc.includes('class="sheet__back" @click="closeFormCard"'), true)
  assert.equal(workSrc.includes('v-if="canClearSheetForm" class="sheet__clear" @click="onClearSheetForm"'), true)
  assert.equal(workSrc.includes('ref="sheetFormRef"'), true)

  const rolePageSrc = fs.readFileSync(path.join(root, 'pages/safetyInspection/roleForm/index.uvue'), 'utf8')
  assert.equal(rolePageSrc.includes('class="role-page__back" @click="goBack"'), true)
  assert.equal(rolePageSrc.includes('v-if="canClearForm" class="role-page__clear" @click="onClearForm"'), true)
  assert.equal(rolePageSrc.includes('ref="roleFormRef"'), true)

  const roleFormSrc = fs.readFileSync(path.join(root, 'components/app-safety-role-form/app-safety-role-form.uvue'), 'utf8')
  assert.equal(roleFormSrc.includes('defineExpose({ page, clearForm })'), true)
})

test('safety inspection unread status only clears when an assignee views the task, persists for creator view, and resets on rejection', async () => {
  const emittedEvents = []
  const runtime = createRuntime({
    $emit: (event, payload) => emittedEvents.push({ event, payload })
  })
  const auth = await runtime.moduleOf('@/utils/auth')
  const storage = (await runtime.moduleOf('@/utils/storage')).default
  const constant = (await runtime.moduleOf('@/utils/constant')).default
  const session = await runtime.moduleOf('@/utils/session')
  const taskRead = await runtime.moduleOf('@/utils/task-read')
  const taskList = await runtime.moduleOf('@/utils/task-list')
  const taskDetail = await runtime.moduleOf('@/utils/task-detail')
  const noticeRead = await runtime.moduleOf('@/utils/notice-read')
  const linkage = await runtime.moduleOf('@/utils/task-form-linkage')
  const verify = await runtime.moduleOf('@/utils/task-verify')

  auth.setCredentials('token-creator', 'refresh-creator')
  storage.set(constant.id, '1001')
  storage.set(constant.name, '张安全员')

  const rawPublishedTask = {
    issueId: 'ISS-9001',
    issueStatus: '0',
    issueCategoryDesc: '用电安全隐患',
    issueDesc: '实验台插线板悬空',
    issueSol: '固定插线板并理顺电源线',
    issueLevel: 'M',
    creatorUserId: '1001',
    assigneeUserIds: ['2002'],
    assignees: [{ userId: '2002', userName: '李责任人', phonenumber: '13900000002' }]
  }

  // 1. 发布后尚未被待办人查看前，列表与详情原始归一均为「未读」
  assert.equal(taskList.normalizeTask(rawPublishedTask, 0).isRead, false)
  assert.equal(taskDetail.normalizeTaskDetail(rawPublishedTask).isRead, false)

  const taskViewSrc = fs.readFileSync(path.join(root, 'pages/taskView/index.uvue'), 'utf8')
  const taskViewSetup = taskViewSrc
    .match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')

  let initDetailPage
  let showDetailPage
  let activeStoreUser = { id: '1001', name: '张安全员', accountRoleKey: 'safety_officer', roles: ['safety_officer'] }
  let remoteDetailPayload = { ...rawPublishedTask, isRead: '0' }

  const detailPage = vm.runInNewContext(taskViewSetup + '\n;({ task, loading, refreshOnReturn, updateVerifiedTask })', {
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    getIssueDetail: async () => ({ code: 200, data: remoteDetailPayload }),
    updateBadgeCount: () => {},
    cacheTaskDetail: taskDetail.cacheTaskDetail,
    getCachedTaskDetail: taskDetail.getCachedTaskDetail,
    normalizeTaskDetail: taskDetail.normalizeTaskDetail,
    canCompleteTask: taskDetail.canCompleteTask,
    isTaskRead: taskRead.isTaskRead,
    markTaskRead: taskRead.markTaskRead,
    resetTaskRead: taskRead.resetTaskRead,
    syncNoticeReadByIssueId: noticeRead.syncNoticeReadByIssueId,
    useUserStore: () => activeStoreUser,
    confirmDialog: async () => false,
    resolveLinkageGate: linkage.resolveLinkageGate,
    resolveCardReviewer: linkage.resolveCardReviewer,
    VERIFY_MODE: linkage.VERIFY_MODE,
    resolveVerifyMode: linkage.resolveVerifyMode,
    VERIFY_LABEL: verify.VERIFY_LABEL,
    VERIFY_PASS: verify.VERIFY_PASS,
    VERIFY_REJECT: verify.VERIFY_REJECT,
    applyVerifyResult: verify.applyVerifyResult,
    isReviewTask: verify.isReviewTask,
    requestVerify: verify.submitVerify,
    onLoad(cb) { initDetailPage = cb },
    onShow(cb) { showDetailPage = cb },
    uni: {
      showToast() {},
      navigateTo() {}
    }
  })

  // 2. 发起人（1001，非待办人）点击进入详情页查看：绝不消除「未读」标识
  assert.equal(taskRead.markTaskRead(rawPublishedTask), false)
  initDetailPage({ issueId: 'ISS-9001' })
  await flush()
  assert.equal(runtime.requests.length, 1)
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200, rows: [], total: 0 } })
  await flush()

  assert.equal(detailPage.task.value.isRead, false)
  assert.equal(taskDetail.getCachedTaskDetail('ISS-9001').isRead, false)
  assert.equal(taskList.normalizeTask(rawPublishedTask, 0).isRead, false)
  assert.equal(emittedEvents.some(ev => ev.event === taskRead.TASK_READ_STATUS_EVENT), false)

  // 3. 学院领导 / 其他非待办人（3003）点击通知或打开详情：仅消除个人通知红点，任务仍保持「未读」
  session.clearLoginState()
  auth.setCredentials('token-leader', 'refresh-leader')
  storage.set(constant.id, '3003')
  storage.set(constant.name, '王院长')
  activeStoreUser = { id: '3003', name: '王院长', accountRoleKey: 'first_responsible', roles: ['first_responsible'] }
  noticeRead.markNoticeRead({ notifyId: 'N-LEADER-1', issueId: 'ISS-9001' })
  if (runtime.requests.length) {
    runtime.requests.shift().success({ statusCode: 200, data: { code: 200, data: true } })
  }
  initDetailPage({ issueId: 'ISS-9001' })
  await flush()
  if (runtime.requests.length) {
    runtime.requests.shift().success({ statusCode: 200, data: { code: 200, rows: [], total: 0 } })
  }
  await flush()
  assert.equal(detailPage.task.value.isRead, false)
  assert.equal(taskList.normalizeTask(rawPublishedTask, 0).isRead, false)

  // 4. 待办人（2002 李责任人）点击进入详情页查看：「未读」标识立即消除为「已读」，并同步其关联通知
  session.clearLoginState()
  auth.setCredentials('token-assignee', 'refresh-assignee')
  storage.set(constant.id, '2002')
  storage.set(constant.name, '李责任人')
  activeStoreUser = { id: '2002', name: '李责任人', accountRoleKey: 'grid_member', roles: ['grid_member'] }

  initDetailPage({ issueId: 'ISS-9001' })
  await flush()
  assert.equal(runtime.requests.length, 1)
  assert.match(runtime.requests[0].url, /\/issue\/notifyLog\?/)
  runtime.requests.shift().success({
    statusCode: 200,
    data: {
      code: 200,
      rows: [
        { notifyId: 'N-501', issueId: 'ISS-9001', isRead: '1' },
        { notifyId: 'N-502', issueId: 'ISS-OTHER', isRead: '1' }
      ],
      total: 2
    }
  })
  await flush()
  assert.equal(runtime.requests.length, 1)
  assert.match(runtime.requests[0].url, /\/issue\/editNotifyIsRead\?notifyId=N-501$/)
  runtime.requests.shift().success({ statusCode: 200, data: { code: 200, data: true } })
  await flush()

  assert.equal(detailPage.task.value.isRead, true)
  assert.equal(taskDetail.getCachedTaskDetail('ISS-9001').isRead, true)
  assert.equal(taskList.normalizeTask({ ...rawPublishedTask, isRead: '0' }, 0).isRead, true)
  assert.ok(emittedEvents.some(ev => ev.event === taskRead.TASK_READ_STATUS_EVENT && ev.payload && ev.payload.taskId === 'ISS-9001' && ev.payload.isRead === true))
  assert.ok(emittedEvents.some(ev => ev.event === noticeRead.NOTICE_READ_STATUS_EVENT))

  // 返回再进或自然超时（'0' -> '3'）不回退为未读
  showDetailPage()
  showDetailPage()
  await flush()
  assert.equal(detailPage.task.value.isRead, true)
  assert.equal(taskList.normalizeTask({ ...rawPublishedTask, issueStatus: '3' }, 0).isRead, true)

  // 5. 待办人已查看后，切回发起人（1001）查看该任务：同样显示「已读」
  session.clearLoginState()
  auth.setCredentials('token-creator-2', 'refresh-creator-2')
  storage.set(constant.id, '1001')
  storage.set(constant.name, '张安全员')
  activeStoreUser = { id: '1001', name: '张安全员', accountRoleKey: 'safety_officer', roles: ['safety_officer'] }
  await flush()
  assert.equal(taskList.normalizeTask(rawPublishedTask, 0).isRead, true)
  initDetailPage({ issueId: 'ISS-9001' })
  await flush()
  if (runtime.requests.length) {
    runtime.requests.shift().success({ statusCode: 200, data: { code: 200, rows: [], total: 0 } })
  }
  await flush()
  assert.equal(detailPage.task.value.isRead, true)

  // 6. 待办人提交整改进入待审核（1）后已读；发起人审核驳回（VERIFY_REJECT）退回 '0' 后恢复为「未读」，须待办人再次查看才消掉
  remoteDetailPayload = {
    ...rawPublishedTask,
    issueStatus: '1',
    handleUserId: '2002',
    handleUserName: '李责任人',
    replyText: '已初步固定'
  }
  initDetailPage({ issueId: 'ISS-9001', mode: 'verify' })
  await flush()
  assert.equal(detailPage.task.value.isRead, true)

  detailPage.updateVerifiedTask(verify.VERIFY_REJECT, '固定不牢，请重新加固')
  assert.equal(detailPage.task.value.isRead, false)
  const rejectedTask = {
    ...rawPublishedTask,
    issueStatus: '0',
    verifyResult: '0',
    verifyRemark: '固定不牢，请重新加固',
    verifyTime: '2026-12-18 10:40:00'
  }
  assert.equal(taskList.normalizeTask(rejectedTask, 0).isRead, false)
  // 发起人再次点开详情仍不消除未读
  assert.equal(taskRead.markTaskRead(rejectedTask), false)
  assert.equal(taskList.normalizeTask(rejectedTask, 0).isRead, false)

  // 待办人再次查看驳回后的任务 → 未读消除
  storage.set(constant.id, '2002')
  storage.set(constant.name, '李责任人')
  await flush()
  assert.equal(taskRead.markTaskRead(rejectedTask, { fromDetail: true }), true)
  assert.equal(taskDetail.normalizeTaskDetail(rejectedTask).isRead, true)
  assert.equal(taskList.normalizeTask({ ...rawPublishedTask, issueStatus: '0' }, 0).isRead, true)

  // 7. 自派自办任务（发起人 1001 同时是唯一待办人 1001）：无关上级 3003 查看不消未读，1001 本人查看才消除
  const selfDispatchedTask = {
    issueId: 'ISS-SELF-1',
    issueStatus: '0',
    issueCategoryDesc: '消防通道隐患',
    creatorUserId: '1001',
    assigneeUserIds: ['1001']
  }
  storage.set(constant.id, '3003')
  storage.set(constant.name, '王院长')
  await flush()
  assert.equal(taskRead.markTaskRead(selfDispatchedTask, { fromDetail: true }), false)
  assert.equal(taskList.normalizeTask(selfDispatchedTask, 0).isRead, false)

  storage.set(constant.id, '1001')
  storage.set(constant.name, '张安全员')
  await flush()
  assert.equal(taskRead.markTaskRead(selfDispatchedTask, { fromDetail: true }), true)
  assert.equal(taskList.normalizeTask(selfDispatchedTask, 0).isRead, true)
})

test('pending tab count syncs with list totals after remote review and task center supports pull-to-refresh', async () => {
  const rt = createRuntime()
  const statsMod = await rt.moduleOf('@/utils/task-stats')
  const pendingCard = statsMod.OVERVIEW_CARD_MAP.find(item => item.key === 'pending')
  assert.equal(pendingCard && pendingCard.countFrom, 'list')

  const makeRef = value => ({ value })
  const makeComputed = getter => ({ get value() { return getter() } })

  // 1. HomeDashboard: 切栏刷新统计 + 列表 total 纠正陈旧 pending + force 刷新绕过 30s 缓存
  const homeSource = fs.readFileSync(path.join(root, 'components/app-home-dashboard/app-home-dashboard.uvue'), 'utf8')
  const homeSetup = homeSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  let homeStatsPayload = {
    listAligned: true,
    mine: { unprocessed: 0, pending: 1, completed: 0, overdue: 0, total: 1 }
  }
  const homeListTotals = { unprocessed: 0, pending: 1, completed: 0, overdue: 0 }
  let homeStatsCalls = 0
  const home = vm.runInNewContext(homeSetup + '\n;({ taskTabs, activeStatus, switchStatus, refresh })', {
    ref: makeRef,
    computed: makeComputed,
    watch() {},
    onMounted() {},
    onUnmounted() {},
    defineExpose() {},
    markLaunchTiming() {},
    getSessionVersion: () => 1,
    campusDay: () => '2026-12-18',
    campusDeadline: () => '',
    PAGE_SIZE: 10,
    appendUniqueTasks: (a, b) => ({ list: a.concat(b), added: b.length }),
    resolveHasMore: () => false,
    fetchTaskPage: async args => ({ list: [], total: homeListTotals[args.status] }),
    buildOverviewCards: statsMod.buildOverviewCards,
    buildTimeFilterParams: statsMod.buildTimeFilterParams,
    createUnknownTaskStats: statsMod.createUnknownTaskStats,
    formatCountText: statsMod.formatCountText,
    getHiddenTaskTabKeys: () => [],
    getTaskFilterUIState: () => ({ startDate: '', endDate: '', isAllTime: true }),
    getTaskStatsFilter: () => ({}),
    setTaskStatsFilter() {},
    normalizeDateOnly: statsMod.normalizeDateOnly,
    getTaskStats: async () => {
      homeStatsCalls += 1
      return structuredClone(homeStatsPayload)
    },
    UNAVAILABLE: '--',
    canReviewTaskCard: () => false,
    isFormGateCandidate: () => false,
    resolveLinkageGate: () => ({}),
    roleCanViewLedger: () => false,
    VERIFY_PASS: '1',
    applyVerifyResult: t => t,
    getVerifyRemark: () => '',
    submitVerify: async () => {},
    cacheTaskDetail() {},
    TASK_READ_STATUS_EVENT: 'task:read',
    isTaskRead: () => true,
    resetTaskRead() {},
    confirmDialog: async () => false,
    promptDialog: async () => ({ confirm: false }),
    useUserStore: () => ({ id: 'B', roles: [], accountRoles: [], accountRoleKey: '' }),
    uni: { $on() {}, $off() {}, navigateTo() {}, showToast() {} },
    console: { log() {}, warn() {}, error() {} }
  })

  await home.refresh()
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 1)

  // A 审核完成：列表接口返回 0，即便统计接口仍滞后返回 1，切到待审核栏也必须显示 0 且同步触发 loadStats
  homeListTotals.pending = 0
  const callsBeforeSwitch = homeStatsCalls
  await home.switchStatus('pending')
  await flush()
  assert.equal(homeStatsCalls, callsBeforeSwitch + 1)
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 0)

  // 非 listAligned 旧后端：切回未处理后，A 审核完成且在 30s 内触发下拉 force 刷新，必须重查待审核总数
  homeStatsPayload = {
    listAligned: false,
    mine: { unprocessed: 9, pending: 9, completed: null, overdue: 0, total: null }
  }
  homeListTotals.pending = 1
  await home.switchStatus('unprocessed')
  await home.refresh({ force: true })
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 1)

  homeListTotals.pending = 0
  // 非强制刷新 30s 内复用缓存；下拉强制刷新立即更新为 0
  await home.refresh()
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 1)
  await home.refresh({ force: true })
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 0)

  // listAligned 场景：旧一轮的 pending=1 列表缓存不得覆盖新一轮 refresh 拿到的 pending=0
  homeStatsPayload = {
    listAligned: true,
    mine: { unprocessed: 0, pending: 1, completed: 0, overdue: 0, total: 1 }
  }
  homeListTotals.pending = 1
  await home.switchStatus('pending')
  await flush()
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 1)
  home.activeStatus.value = 'unprocessed'
  homeStatsPayload = {
    listAligned: true,
    mine: { unprocessed: 0, pending: 0, completed: 1, overdue: 0, total: 1 }
  }
  await home.refresh({ force: true })
  assert.equal(home.taskTabs.value.find(t => t.key === 'pending').value, 0)

  // 2. pages/home/index.uvue 下拉刷新传递 force: true
  const homePageSource = fs.readFileSync(path.join(root, 'pages/home/index.uvue'), 'utf8')
  assert.ok(homePageSource.includes('dashboard.refresh({ force: true })'))

  // 3. pages/index.uvue 模板启用 scroll-view 下拉刷新，脚本同步待审核总数与总计数
  const indexSource = fs.readFileSync(path.join(root, 'pages/index.uvue'), 'utf8')
  assert.ok(indexSource.includes(':refreshing="isRefreshing"'))
  assert.ok(indexSource.includes(':refresher-enabled="true"'))
  assert.ok(indexSource.includes(':refresher-triggered="isRefreshing"'))
  assert.ok(indexSource.includes('@refresherrefresh="onRefresh"'))

  const indexSetup = indexSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  let indexStatsPayload = {
    listAligned: false,
    mine: { unprocessed: 5, pending: 1, completed: 2, overdue: 0, total: 8 }
  }
  const indexTotals = { unprocessed: 1, pending: 1, completed: 2, overdue: 0 }
  let noticeInvalidated = 0
  const idx = vm.runInNewContext(indexSetup + '\n;({ currentStatus, isRefreshing, getStatusTasks, taskTotalCount, onRefresh, switchStatus })', {
    ref: makeRef,
    computed: makeComputed,
    onMounted() {},
    onUnmounted() {},
    onShow() {},
    onHide() {},
    defineProps: () => ({ hideHeader: false }),
    defineExpose() {},
    getInfo: async () => ({}),
    getSessionVersion: () => 1,
    getNoticeStats: async () => ({ unread: 0 }),
    invalidateNoticeStats: () => { noticeInvalidated += 1 },
    NOTICE_READ_STATUS_EVENT: 'n:read',
    NOTICE_DIRTY_EVENT: 'n:dirty',
    readNoticeDirtySeq: () => 0,
    PAGE_SIZE: 10,
    TASK_STATUS_TABS: [
      { key: 'unprocessed', label: '待处理' },
      { key: 'pending', label: '待审核' },
      { key: 'completed', label: '已完成' },
      { key: 'overdue', label: '超时' }
    ],
    appendUniqueTasks: (a, b) => ({ list: a.concat(b), added: b.length }),
    resolveHasMore: () => false,
    fetchTaskPage: async args => ({ list: [], total: indexTotals[args.status] }),
    OVERVIEW_CARD_MAP: statsMod.OVERVIEW_CARD_MAP,
    WORK_TASK_TAB: 'task',
    buildTimeFilterParams: statsMod.buildTimeFilterParams,
    createEmptyTaskStats: statsMod.createEmptyTaskStats,
    createUnknownTaskStats: statsMod.createUnknownTaskStats,
    formatCountText: statsMod.formatCountText,
    getTaskFilterUIState: () => ({ startDate: '', endDate: '', isAllTime: true }),
    getTaskStats: async () => structuredClone(indexStatsPayload),
    normalizeDateOnly: statsMod.normalizeDateOnly,
    setTaskStatsFilter() {},
    createEmptyPointStats: () => ({}),
    getPointStats: async () => ({}),
    openCycleInspection() {},
    cacheTaskDetail() {},
    canCompleteTask: () => false,
    TASK_READ_STATUS_EVENT: 't:read',
    isTaskRead: () => true,
    resetTaskRead() {},
    canReviewTaskCard: () => false,
    VERIFY_PASS: '1',
    applyVerifyResult: t => t,
    getVerifyRemark: () => '',
    submitVerify: async () => {},
    canViewLedger: () => false,
    useUserStore: () => ({ id: 'B', name: 'B', roles: [], accountRoles: [], accountRoleKey: '' }),
    confirmDialog: async () => false,
    promptDialog: async () => ({ confirm: false }),
    setTimeout: fn => { fn(); return 1 },
    uni: { $on() {}, $off() {}, getStorageSync: () => '', removeStorageSync() {}, navigateTo() {}, showToast() {} },
    console: { log() {}, warn() {}, error() {} }
  })

  await idx.onRefresh()
  assert.equal(idx.isRefreshing.value, false)
  assert.equal(noticeInvalidated, 1)
  assert.equal(idx.getStatusTasks('unprocessed'), 1)
  assert.equal(idx.getStatusTasks('pending'), 1)
  assert.equal(idx.taskTotalCount.value, 4)

  // A 审核完成，即便 /issue/statistics 仍返回 pending: 1，下拉刷新后待审核数立刻变为 0
  indexTotals.pending = 0
  indexStatsPayload = {
    listAligned: false,
    mine: { unprocessed: 5, pending: 1, completed: 3, overdue: 0, total: 9 }
  }
  await idx.onRefresh()
  assert.equal(idx.isRefreshing.value, false)
  assert.equal(idx.getStatusTasks('pending'), 0)
  assert.equal(idx.taskTotalCount.value, 4)

  // listAligned 模式下切到待审核栏，列表 total=0 仍优先于滞后的 pending=1
  indexStatsPayload = {
    listAligned: true,
    mine: { unprocessed: 1, pending: 1, completed: 3, overdue: 0, total: 5 }
  }
  await idx.switchStatus('pending')
  assert.equal(idx.getStatusTasks('pending'), 0)
  assert.equal(idx.taskTotalCount.value, 4)
})

test('safety officer check rows sync subordinate grid worker tasks, rectification feedback, and exclude upper-leader dispatches', async () => {
  const runtime = createRuntime()
  const routes = new Map()
  runtime.mockModule('@/utils/request', {
    default: async opts => {
      const method = String((opts && opts.method) || 'get').toUpperCase()
      const rawUrl = String((opts && opts.url) || '')
      const [pathname, search = ''] = rawUrl.split('?')
      const query = Object.fromEntries(new URLSearchParams(search))
      const params = Object.assign({}, query, (opts && opts.params) || {})
      const handler = routes.get(method + ' ' + pathname)
      if (!handler) throw new Error('Unhandled mock route: ' + method + ' ' + pathname)
      return handler(params, opts)
    }
  })
  runtime.account.id = 'officer-1'
  runtime.account.name = '李安全员'

  routes.set('GET /issue/published/list', params => {
    if (Number(params.pageNum) > 1) return { code: 200, rows: [], total: 1 }
    return {
      code: 200,
      total: 1,
      rows: [
        {
          issueId: 'TASK-SHARED',
          pointName: '一教101',
          issueDesc: '插座松动',
          issueSol: '请立即紧固插座面板',
          issueStatus: '1',
          issueLevel: 'general',
          createTime: '2026-12-18 09:00:00',
          createUserId: 'officer-1',
          createUserName: '李安全员',
          handleUserId: 'grid-1',
          handleUserName: '网格员甲',
          handleRemark: '已紧固插座面板并测试通电正常',
          replyTime: '2026-12-18 10:15:00'
        }
      ]
    }
  })

  routes.set('GET /issue/my/list', params => {
    if (Number(params.pageNum) > 1) return { code: 200, rows: [], total: 3 }
    return {
      code: 200,
      total: 3,
      rows: [
        {
          issueId: 'TASK-SHARED',
          pointName: '一教101',
          issueDesc: '插座松动',
          issueSol: '请立即紧固插座面板',
          issueStatus: '1',
          issueLevel: 'general',
          createTime: '2026-12-18 09:00:00',
          createUserId: 'officer-1',
          createUserName: '李安全员',
          handleUserId: 'grid-1',
          handleUserName: '网格员甲',
          handleRemark: '已紧固插座面板并测试通电正常',
          replyTime: '2026-12-18 10:15:00'
        },
        {
          issueId: 'TASK-GRID-REPORT',
          pointName: '二教203',
          issueDesc: '消防栓箱门玻璃破损',
          issueSol: '限今日更换玻璃',
          issueStatus: '2',
          issueLevel: 'major',
          createTime: '2026-12-18 09:20:00',
          createUserId: 'grid-2',
          createUserName: '网格员乙',
          createRoleKey: 'network_inspector',
          handleUserId: 'grid-2',
          handleUserName: '网格员乙',
          replyText: '已更换消防栓钢化玻璃并清理碎渣',
          completeTime: '2026-12-18 11:00:00'
        },
        {
          issueId: 'TASK-DIRECTOR-DISPATCH',
          pointName: '实验楼301',
          issueDesc: '危化品台账抽查',
          issueStatus: '0',
          issueLevel: 'general',
          createTime: '2026-12-18 08:30:00',
          createUserId: 'director-1',
          createUserName: '张主管',
          createRoleKey: 'safety_director',
          handleUserId: 'officer-1',
          handleUserName: '李安全员'
        }
      ]
    }
  })

  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const res = await checkRows.fetchCheckRows({
    range: { beginTime: '2026-12-18 00:00:00', endTime: '2026-12-18 23:59:59' },
    roleKey: 'safety_officer'
  })

  assert.equal(res.error, false)
  assert.equal(res.rows.length, 2)

  const gridRow = res.rows.find(r => r.recordId === 'TASK-GRID-REPORT')
  assert.ok(gridRow)
  assert.equal(gridRow.status, '2')
  assert.equal(gridRow.handle, '已更换消防栓钢化玻璃并清理碎渣')
  assert.equal(gridRow.handleTime, '2026-12-18 11:00')
  assert.equal(gridRow.handler, '网格员乙')
  assert.equal(gridRow.source, '网格员乙')

  const sharedRow = res.rows.find(r => r.recordId === 'TASK-SHARED')
  assert.ok(sharedRow)
  assert.equal(sharedRow.status, '1')
  assert.equal(sharedRow.handle, '已紧固插座面板并测试通电正常')
  assert.equal(sharedRow.handleTime, '2026-12-18 10:15')
  assert.equal(sharedRow.handler, '网格员甲')
  assert.equal(sharedRow.source, undefined)
})

test('safety officer daily form automatically syncs grid worker tasks, live completions, and zero-report checkpoints across scope, preview, and free modes', async () => {
  const navigated = []
  const toasts = []
  const runtime = createRuntime({
    navigateTo: opts => navigated.push(opts.url),
    showToast: opts => toasts.push(opts.title)
  })
  const routes = new Map()
  runtime.mockModule('@/utils/request', {
    default: async opts => {
      const method = String((opts && opts.method) || 'get').toUpperCase()
      const rawUrl = String((opts && opts.url) || '')
      const [pathname, search = ''] = rawUrl.split('?')
      const query = Object.fromEntries(new URLSearchParams(search))
      const params = Object.assign({}, query, (opts && opts.params) || {})
      const handler = routes.get(method + ' ' + pathname)
      if (!handler) throw new Error('Unhandled mock route: ' + method + ' ' + pathname)
      return handler(params, opts)
    }
  })
  runtime.account.id = 'officer-1'
  runtime.account.name = '李安全员'
  runtime.account.deptId = 10
  runtime.account.dept = { deptId: 10, deptName: '机电学院' }

  const forms = await runtime.moduleOf('@/utils/safety-forms')
  const checkRows = await runtime.moduleOf('@/utils/safety-check-rows')
  const dailySummary = await runtime.moduleOf('@/utils/safety-daily-summary')
  const gridScope = await runtime.moduleOf('@/utils/safety-grid-scope')
  const gridScopeApi = await runtime.moduleOf('@/api/gridScope')
  const period = await runtime.moduleOf('@/utils/safety-form-period')
  const serialize = await runtime.moduleOf('@/utils/inspection-serialize')
  const today = period.dayKey()

  // 1. 验证安全员 /safety/grid-scope/today-checklist 主接口未配置时自动聚合名下网格员检查点清单
  routes.set('GET /safety/grid-scope/today-checklist', params => {
    if (!params.gridUserId) {
      return { code: 200, data: { scopeConfigured: false, items: [] } }
    }
    if (String(params.gridUserId) === 'grid-1') {
      return {
        code: 200,
        data: {
          scopeConfigured: true,
          items: [
            { checkpointId: 'cp-1', pointName: '101', buildingName: '一教', roomNum: '101', responsibleName: '王老师', checkMode: 'UNSCANNED_PENDING', scanned: false, hasHazard: false }
          ]
        }
      }
    }
    return {
      code: 200,
      data: {
        scopeConfigured: true,
        items: [
          { checkpointId: 'cp-2', pointName: '102', buildingName: '一教', roomNum: '102', responsibleName: '李老师', checkMode: 'UNSCANNED_PENDING', scanned: false, hasHazard: false },
          { checkpointId: 'cp-3', pointName: '205', buildingName: '二教', roomNum: '205', responsibleName: '赵老师', checkMode: 'UNSCANNED_PENDING', scanned: false, hasHazard: false }
        ]
      }
    }
  })

  routes.set('GET /inspectionForm/subordinate/users', () => ({
    code: 200,
    data: [
      { userId: 'grid-1', nickName: '网格员甲' },
      { userId: 'grid-2', nickName: '网格员乙' }
    ]
  }))

  const aggregatedScope = await gridScopeApi.getTodayChecklist({ date: today, roleKey: 'safety_officer' }, { silent: true })
  assert.equal(aggregatedScope.scopeConfigured, true)
  assert.equal(aggregatedScope.items.length, 3)
  assert.equal(aggregatedScope.items[0].assignedUserName, '网格员甲')
  assert.equal(aggregatedScope.items[1].assignedUserName, '网格员乙')

  // 2. 网格员提交了日检表（含 cp-1 隐患任务 GW-101、范围外额外任务 GW-EXTRA-1，以及网格员乙对 cp-2 的零报告），
  //    且网格员甲在提交日检表后又完成了 GW-101 的整改提交（服务端实时状态已升为待审核 '1' 并带整改反馈）
  let liveIssueStatus = '1'
  const liveHandleRemark = '已清理配电箱周边易燃物并复位箱门'
  routes.set('GET /issue/published/list', () => ({ code: 200, total: 0, rows: [] }))
  routes.set('GET /issue/my/list', () => ({ code: 200, total: 0, rows: [] }))
  routes.set('GET /issue/detail/GW-101', () => ({
    code: 200,
    data: {
      issueId: 'GW-101',
      checkpointId: 'cp-1',
      pointName: '一教101',
      issueDesc: '配电箱旁堆放纸箱',
      issueSol: '立即清理纸箱',
      issueStatus: liveIssueStatus,
      issueLevel: 'general',
      createTime: today + ' 09:10:00',
      createUserId: 'grid-1',
      createUserName: '网格员甲',
      handleUserId: 'grid-1',
      handleUserName: '网格员甲',
      handleRemark: liveHandleRemark,
      replyTime: today + ' 10:40:00'
    }
  }))
  routes.set('GET /issue/detail/GW-EXTRA-1', () => ({
    code: 200,
    data: {
      issueId: 'GW-EXTRA-1',
      pointName: '操场看台东侧',
      issueDesc: '护栏螺丝松动',
      issueSol: '立即紧固螺丝',
      issueStatus: '2',
      issueLevel: 'general',
      createTime: today + ' 09:25:00',
      createUserId: 'grid-1',
      createUserName: '网格员甲',
      handleUserId: 'grid-1',
      handleUserName: '网格员甲',
      handleRemark: '已紧固护栏全部松动螺丝',
      completeTime: today + ' 10:50:00'
    }
  }))

  routes.set('GET /inspectionForm/subordinate', () => ({
    code: 200,
    total: 2,
    rows: [
      { formId: 'sub-form-1', formKey: 'daily', formStatus: '2', createUserId: 'grid-1', createUserName: '网格员甲', submitTime: today + ' 09:30:00' },
      { formId: 'sub-form-2', formKey: 'daily', formStatus: '2', createUserId: 'grid-2', createUserName: '网格员乙', submitTime: today + ' 09:35:00' }
    ]
  }))

  routes.set('GET /inspectionForm/detail/sub-form-1', () => ({
    code: 200,
    data: {
      formId: 'sub-form-1',
      formKey: 'daily',
      formStatus: '2',
      createUserId: 'grid-1',
      createUserName: '网格员甲',
      submitTime: today + ' 09:30:00',
      contentJson: JSON.stringify({
        scopeConfigured: true,
        zeroReport: false,
        zeroReportCheckpointIds: [],
        items: [
          {
            recordId: 'GW-101',
            checkpointId: 'cp-1',
            fixedScopePoint: true,
            point: '一教101',
            checkDate: today,
            checkTime: '09:10',
            problem: '配电箱旁堆放纸箱',
            level: 'general',
            handle: '立即清理纸箱',
            status: '0',
            handler: '网格员甲',
            handleTime: ''
          },
          {
            recordId: 'GW-EXTRA-1',
            point: '操场看台东侧',
            checkDate: today,
            checkTime: '09:25',
            problem: '护栏螺丝松动',
            level: 'general',
            handle: '立即紧固螺丝',
            status: '0',
            handler: '网格员甲',
            handleTime: ''
          }
        ]
      })
    }
  }))

  routes.set('GET /inspectionForm/detail/sub-form-2', () => ({
    code: 200,
    data: {
      formId: 'sub-form-2',
      formKey: 'daily',
      formStatus: '2',
      createUserId: 'grid-2',
      createUserName: '网格员乙',
      submitTime: today + ' 09:35:00',
      contentJson: JSON.stringify({
        scopeConfigured: true,
        zeroReport: false,
        zeroReportCheckpointIds: ['cp-2'],
        zeroReportTime: today + ' 09:35:00',
        items: [
          {
            checkpointId: 'cp-2',
            fixedScopePoint: true,
            unscannedZero: true,
            point: '一教102',
            checkDate: today,
            checkTime: '09:35',
            problem: '零报告',
            handle: '零报告',
            handleTime: today + ' 09:35'
          },
          {
            checkpointId: 'cp-3',
            fixedScopePoint: true,
            unscannedPending: true,
            point: '二教205'
          }
        ]
      })
    }
  }))

  const tableSource = fs.readFileSync(path.join(root, 'components/app-safety-form-table/app-safety-form-table.uvue'), 'utf8')
  const tableSetup = tableSource.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  const model = forms.createSafetyFormModel('daily')
  const props = {
    formKey: 'daily',
    roleKey: 'safety_officer',
    readonly: false,
    editableRows: true,
    preserveRecords: false,
    collapseRecords: true,
    hiddenFieldKeys: [],
    model
  }
  const table = vm.runInNewContext(
    tableSetup + '\n;({ loadCheckRows, onOneKeyFill, scopeSummary, hasSourceTask, openSourceTask, onRemoveTargetRow, confirmZeroPicker, openZeroPicker, clearFilteredZeroPoints })',
    {
      ...forms,
      ...checkRows,
      ...dailySummary,
      ...gridScope,
      ...gridScopeApi,
      ...period,
      ref: value => ({ value }),
      computed: getter => ({ get value() { return getter() } }),
      defineProps: () => props,
      defineEmits: () => () => {},
      watch() {},
      onUnmounted() {},
      defineExpose() {},
      setTimeout: fn => { fn(); return 1 },
      clearTimeout() {},
      uni: {
        $on() {},
        $off() {},
        navigateTo: opts => navigated.push(opts.url),
        showToast: opts => toasts.push(opts.title),
        setStorageSync() {},
        removeStorageSync() {}
      },
      console: { log() {}, warn() {}, error() {} }
    }
  )

  await table.loadCheckRows()
  assert.equal(model.scopeConfigured, true)
  assert.equal(table.scopeSummary.value.totalCount, 3)
  assert.equal(table.scopeSummary.value.scannedCount, 1)
  assert.equal(table.scopeSummary.value.scannedHazardCount, 1)
  assert.equal(table.scopeSummary.value.zeroReportCount, 1)
  assert.equal(table.scopeSummary.value.pendingCount, 1)
  assert.deepEqual([...model.zeroReportCheckpointIds], ['cp-2'])

  // cp-1 已自动同步网格员甲提交并完成整改后的最新状态（status='1' 待审核 + 整改说明）
  const cp1Row = model.items.find(r => r.checkpointId === 'cp-1')
  assert.ok(cp1Row)
  assert.equal(cp1Row.status, '1')
  assert.equal(cp1Row.handle, '已清理配电箱周边易燃物并复位箱门')
  assert.equal(cp1Row.handleTime, today + ' 10:40')
  assert.equal(cp1Row.handler, '网格员甲')
  assert.equal(table.hasSourceTask(cp1Row), true)

  // 范围外额外任务 GW-EXTRA-1 也自动同步到安全员日检表，且不产生重复行，支持「查看」跳转与删除排除
  const extraRows = model.items.filter(r => (r.recordId || r.sourceRecordId) === 'GW-EXTRA-1')
  assert.equal(extraRows.length, 1)
  assert.equal(extraRows[0].status, '2')
  assert.equal(extraRows[0].handle, '已紧固护栏全部松动螺丝')
  assert.equal(table.hasSourceTask(extraRows[0]), true)
  table.openSourceTask(extraRows[0])
  assert.equal(navigated[navigated.length - 1], '/pages/taskView/index?taskId=GW-EXTRA-1')

  // 序列化时内部同步标记 _syncedSubordinateZeroIds 被剥离，不污染服务端载荷
  const serializedJson = JSON.parse(serialize.serializeSafetyForm('daily', model))
  assert.equal('_syncedSubordinateZeroIds' in serializedJson, false)

  // 安全员若主动取消 cp-2 零报告，后续自动刷新尊重安全员本地决策，不再强行把 cp-2 勾回
  table.openZeroPicker()
  table.clearFilteredZeroPoints()
  table.confirmZeroPicker()
  assert.deepEqual([...model.zeroReportCheckpointIds], [])
  await table.loadCheckRows()
  assert.deepEqual([...model.zeroReportCheckpointIds], [])

  // 删除范围外额外任务行后，再次刷新不复活
  const dailyBlock = forms.getSafetyForm('daily').blocks[0]
  const currentExtraRow = model.items.find(r => (r.recordId || r.sourceRecordId) === 'GW-EXTRA-1')
  assert.ok(currentExtraRow)
  table.onRemoveTargetRow(dailyBlock, currentExtraRow, model.items.indexOf(currentExtraRow))
  assert.deepEqual([...model.removedRecordIds], ['GW-EXTRA-1'])
  await table.loadCheckRows()
  assert.equal(model.items.some(r => (r.recordId || r.sourceRecordId) === 'GW-EXTRA-1'), false)

  // 3. 降级自由模式（scopeConfigured === false）下，安全员检查表自动同步网格员任务并在审核通过后实时更新状态
  routes.set('GET /safety/grid-scope/today-checklist', () => ({
    code: 200,
    data: { scopeConfigured: false, items: [] }
  }))
  routes.set('GET /inspectionForm/subordinate/users', () => ({
    code: 200,
    data: []
  }))
  model.removedRecordIds = []
  await table.loadCheckRows()
  assert.equal(model.scopeConfigured, false)
  assert.equal(model.items.length, 3)
  assert.equal(model.items.some(r => r.point === '一教102' && r.source === '网格员乙'), true)
  assert.equal(model.items.some(r => r.point === '二教205'), false)
  const freeRow101 = model.items.find(r => (r.recordId || r.sourceRecordId) === 'GW-101')
  assert.ok(freeRow101)
  assert.equal(freeRow101.status, '1')
  assert.equal(table.hasSourceTask(freeRow101), true)

  // 安全员审核通过 GW-101（服务端状态由 '1' 升为 '2'）后再次同步，即使网格员未重交日检表，安全员表格行状态也同步升为 '2'
  liveIssueStatus = '2'
  await table.onOneKeyFill()
  const updatedFreeRow101 = model.items.find(r => (r.recordId || r.sourceRecordId) === 'GW-101')
  assert.equal(updatedFreeRow101.status, '2')
})
