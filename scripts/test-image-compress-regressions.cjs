// Run with node --experimental-vm-modules --no-warnings --test scripts/test-image-compress-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')

async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function createCompressRuntime(options = {}) {
  const memory = new Map()
  const requests = []
  const uploads = []
  const compressCalls = []
  const copiedFiles = []
  const unlinkedFiles = []
  const modules = new Map()
  const account = { id: 'U1', name: 'Tester' }

  const sizes = new Map(Object.entries(options.sizes || {}))
  const infos = new Map(Object.entries(options.infos || {}))

  const fsm = {
    getFileInfo(opts) {
      if (typeof options.onGetFileInfo === 'function') {
        options.onGetFileInfo(opts)
        return
      }
      if (sizes.has(opts.filePath)) {
        opts.success({ size: sizes.get(opts.filePath) })
      } else {
        opts.fail({ errMsg: 'file not found' })
      }
    },
    copyFile(opts) {
      copiedFiles.push({ srcPath: opts.srcPath, destPath: opts.destPath })
      if (sizes.has(opts.srcPath)) sizes.set(opts.destPath, sizes.get(opts.srcPath))
      if (infos.has(opts.srcPath)) infos.set(opts.destPath, infos.get(opts.srcPath))
      opts.success()
    },
    unlink(opts) {
      unlinkedFiles.push(opts.filePath)
      if (typeof opts.success === 'function') opts.success()
    }
  }

  const uni = {
    env: { USER_DATA_PATH: '/saved' },
    getStorageSync: key => memory.get(key) ?? '',
    setStorageSync: (key, value) => memory.set(key, structuredClone(value)),
    removeStorageSync: key => memory.delete(key),
    getStorageInfoSync: () => ({ keys: [...memory.keys()] }),
    getFileSystemManager: () => fsm,
    getImageInfo(opts) {
      if (typeof options.onGetImageInfo === 'function') {
        options.onGetImageInfo(opts)
        return
      }
      if (infos.has(opts.src)) {
        opts.success(infos.get(opts.src))
      } else {
        opts.fail({ errMsg: 'getImageInfo:fail' })
      }
    },
    request(reqOpts) {
      requests.push(reqOpts)
      return {}
    },
    uploadFile(upOpts) {
      uploads.push(upOpts)
      return {}
    },
    showToast() {},
    showLoading() {},
    hideLoading() {},
    reLaunch() {},
    redirectTo() {},
    $emit() {},
    $on() {},
    $off() {}
  }

  if (options.supportCompress !== false) {
    uni.compressImage = (compOpts) => {
      compressCalls.push({ ...compOpts })
      if (typeof options.onCompressImage === 'function') {
        options.onCompressImage(compOpts)
        return
      }
      const outPath = '/tmp/compressed-' + compressCalls.length + '.jpg'
      if (!sizes.has(outPath)) sizes.set(outPath, 260 * 1024)
      compOpts.success({ tempFilePath: outPath })
    }
  }

  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    uni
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

  mockModule('vue', { reactive: value => value })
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
      await mod.link((child, parent) => load(child, parent.identifier))
    }
    if (mod.status === 'linked') await mod.evaluate()
    return mod.namespace
  }

  return {
    memory,
    requests,
    uploads,
    compressCalls,
    copiedFiles,
    unlinkedFiles,
    sizes,
    infos,
    account,
    moduleOf
  }
}

test('compressImageForUpload uses single-edge constraint for landscape, portrait, and within-dimension photos', async () => {
  const runtime = createCompressRuntime({
    sizes: {
      '/tmp/landscape.jpg': 3 * 1024 * 1024,
      '/tmp/portrait.jpg': 3 * 1024 * 1024,
      '/tmp/within.png': 1.2 * 1024 * 1024
    },
    infos: {
      '/tmp/landscape.jpg': { width: 4000, height: 3000 },
      '/tmp/portrait.jpg': { width: 3000, height: 4000 },
      '/tmp/within.png': { width: 1200, height: 900 }
    }
  })
  const { compressImageForUpload } = await runtime.moduleOf('@/utils/image-compress')

  const r1 = await compressImageForUpload('/tmp/landscape.jpg')
  assert.equal(r1.compressed, true)
  assert.equal(r1.cleanup, true)
  assert.equal(runtime.compressCalls[0].compressedWidth, 1600)
  assert.equal('compressedHeight' in runtime.compressCalls[0], false)
  assert.equal(runtime.compressCalls[0].quality, 75)

  const r2 = await compressImageForUpload('/tmp/portrait.jpg')
  assert.equal(r2.compressed, true)
  assert.equal(runtime.compressCalls[1].compressedHeight, 1600)
  assert.equal('compressedWidth' in runtime.compressCalls[1], false)
  assert.equal(runtime.compressCalls[1].quality, 75)

  const r3 = await compressImageForUpload('/tmp/within.png')
  assert.equal(r3.compressed, true)
  assert.equal('compressedWidth' in runtime.compressCalls[2], false)
  assert.equal('compressedHeight' in runtime.compressCalls[2], false)
  assert.equal(runtime.compressCalls[2].quality, 75)
})

test('compressImageForUpload skips small files and remote URLs cleanly', async () => {
  const runtime = createCompressRuntime({
    sizes: { '/tmp/small.jpg': 200 * 1024 },
    infos: { '/tmp/small.jpg': { width: 1200, height: 900 } }
  })
  const { compressImageForUpload, isImageCompressed } = await runtime.moduleOf('@/utils/image-compress')

  const smallRes = await compressImageForUpload('/tmp/small.jpg')
  assert.equal(smallRes.path, '/tmp/small.jpg')
  assert.equal(smallRes.skipped, true)
  assert.equal(smallRes.compressed, false)
  assert.equal(isImageCompressed('/tmp/small.jpg'), true)

  const remoteRes = await compressImageForUpload('https://example.invalid/a.jpg')
  assert.equal(remoteRes.path, 'https://example.invalid/a.jpg')
  assert.equal(remoteRes.skipped, true)
  assert.equal(runtime.compressCalls.length, 0)
})

test('compressImageForUpload runs second pass when pass 1 exceeds maxBytesAfterFirstPass and cleans pass 1 temp file', async () => {
  const runtime = createCompressRuntime({
    sizes: {
      '/tmp/huge.jpg': 6 * 1024 * 1024,
      '/tmp/pass1.jpg': 1.5 * 1024 * 1024,
      '/tmp/pass2.jpg': 520 * 1024
    },
    infos: { '/tmp/huge.jpg': { width: 4000, height: 3000 } },
    onCompressImage(opts) {
      if (opts.src === '/tmp/huge.jpg') {
        opts.success({ tempFilePath: '/tmp/pass1.jpg' })
      } else {
        opts.success({ tempFilePath: '/tmp/pass2.jpg' })
      }
    }
  })
  const { compressImageForUpload } = await runtime.moduleOf('@/utils/image-compress')

  const res = await compressImageForUpload('/tmp/huge.jpg')
  assert.equal(runtime.compressCalls.length, 2)
  assert.equal(runtime.compressCalls[1].src, '/tmp/pass1.jpg')
  assert.equal(runtime.compressCalls[1].compressedWidth, 1280)
  assert.equal(runtime.compressCalls[1].quality, 60)
  assert.equal(res.path, '/tmp/pass2.jpg')
  assert.equal(res.compressed, true)
  assert.equal(res.cleanup, true)
  assert.deepEqual(runtime.unlinkedFiles, ['/tmp/pass1.jpg'])
})

test('compressImageForUpload guards against size regression and falls back gracefully on failure', async () => {
  const runtime = createCompressRuntime({
    sizes: {
      '/tmp/orig.jpg': 500 * 1024,
      '/tmp/bigger.jpg': 620 * 1024,
      '/tmp/broken.jpg': 2 * 1024 * 1024
    },
    infos: {
      '/tmp/orig.jpg': { width: 2000, height: 1500 },
      '/tmp/broken.jpg': { width: 2000, height: 1500 }
    },
    onCompressImage(opts) {
      if (opts.src === '/tmp/orig.jpg') {
        opts.success({ tempFilePath: '/tmp/bigger.jpg' })
      } else {
        opts.fail({ errMsg: 'compressImage:fail decode error' })
      }
    }
  })
  const { compressImageForUpload } = await runtime.moduleOf('@/utils/image-compress')

  const regressed = await compressImageForUpload('/tmp/orig.jpg')
  assert.equal(regressed.path, '/tmp/orig.jpg')
  assert.equal(regressed.compressed, false)
  assert.equal(regressed.cleanup, false)
  assert.deepEqual(runtime.unlinkedFiles, ['/tmp/bigger.jpg'])

  const failed = await compressImageForUpload('/tmp/broken.jpg')
  assert.equal(failed.path, '/tmp/broken.jpg')
  assert.equal(failed.compressed, false)
  assert.equal(failed.cleanup, false)
})

test('keepDraftPhoto compresses PNG to JPG, cleans temp file, and avoids duplicate compression on upload and AI analysis', async () => {
  const runtime = createCompressRuntime({
    sizes: {
      '/tmp/camera-raw.png': 4.2 * 1024 * 1024,
      '/tmp/compressed-1.jpg': 350 * 1024
    },
    infos: {
      '/tmp/camera-raw.png': { width: 4000, height: 3000 }
    }
  })
  const auth = await runtime.moduleOf('@/utils/auth')
  auth.setCredentials('token-1', 'refresh-1')

  const { keepDraftPhoto, removeDraftPhotoFile } = await runtime.moduleOf('@/utils/field-draft')
  const { uploadIssueImage } = await runtime.moduleOf('@/api/issue')
  const { analyzeImage } = await runtime.moduleOf('@/api/imageAnalysis')
  const { isImageCompressed } = await runtime.moduleOf('@/utils/image-compress')

  const photo = await keepDraftPhoto('/tmp/camera-raw.png', '{"location":"实验楼"}')
  assert.match(photo.path, /^\/saved\/zxt-field-photo-.*\.jpg$/)
  assert.equal(runtime.compressCalls.length, 1)
  assert.deepEqual(runtime.copiedFiles, [{ srcPath: '/tmp/compressed-1.jpg', destPath: photo.path }])
  assert.deepEqual(runtime.unlinkedFiles, ['/tmp/compressed-1.jpg'])
  assert.equal(isImageCompressed(photo.path), true)

  const uploadPromise = uploadIssueImage(photo.path, { watermark: photo.watermark })
  assert.equal(runtime.compressCalls.length, 1)
  assert.equal(runtime.uploads.length, 1)
  assert.equal(runtime.uploads[0].filePath, photo.path)
  runtime.uploads.shift().success({
    statusCode: 200,
    data: JSON.stringify({ code: 200, data: 'https://example.invalid/uploaded.jpg', watermarked: true })
  })
  const uploadResult = await uploadPromise
  assert.equal(uploadResult.url, 'https://example.invalid/uploaded.jpg')

  const aiPromise = analyzeImage(photo.path)
  assert.equal(runtime.compressCalls.length, 1)
  assert.equal(runtime.uploads.length, 1)
  assert.equal(runtime.uploads[0].filePath, photo.path)
  runtime.uploads.shift().success({
    statusCode: 200,
    data: JSON.stringify({ code: 200, data: { issueDesc: '测试隐患' } })
  })
  const aiResult = await aiPromise
  assert.equal(aiResult.success, true)

  removeDraftPhotoFile(photo)
  assert.equal(isImageCompressed(photo.path), false)
  assert.equal(runtime.unlinkedFiles.includes(photo.path), true)
})

test('direct uploadIssueImage, analyzeImage, and uploadAvatar compress first, survive 401 replay, and clean up temp files', async () => {
  const runtime = createCompressRuntime({
    sizes: {
      '/tmp/direct-issue.jpg': 3 * 1024 * 1024,
      '/tmp/direct-ai.jpg': 3 * 1024 * 1024,
      '/tmp/direct-avatar.png': 1.5 * 1024 * 1024
    },
    infos: {
      '/tmp/direct-issue.jpg': { width: 3200, height: 2400 },
      '/tmp/direct-ai.jpg': { width: 3200, height: 2400 },
      '/tmp/direct-avatar.png': { width: 1600, height: 1600 }
    }
  })
  const auth = await runtime.moduleOf('@/utils/auth')
  const { uploadIssueImage } = await runtime.moduleOf('@/api/issue')
  const { analyzeImage } = await runtime.moduleOf('@/api/imageAnalysis')
  const { uploadAvatar } = await runtime.moduleOf('@/api/system/user')

  auth.setCredentials('A-token', 'A-refresh')

  // 1. uploadIssueImage compresses, keeps temp file across 401 replay, then cleans up
  const issuePromise = uploadIssueImage('/tmp/direct-issue.jpg')
  await flush()
  assert.equal(runtime.compressCalls.length, 1)
  assert.equal(runtime.uploads.length, 1)
  assert.equal(runtime.uploads[0].filePath, '/tmp/compressed-1.jpg')
  assert.equal(runtime.unlinkedFiles.includes('/tmp/compressed-1.jpg'), false)

  runtime.uploads.shift().success({ statusCode: 401, data: '{"code":401}' })
  await flush()
  runtime.requests.shift().success({
    statusCode: 200,
    data: { code: 200, data: { access_token: 'A-token-2', refresh_token: 'A-refresh-2' } }
  })
  await flush()
  assert.equal(runtime.uploads.length, 1)
  assert.equal(runtime.uploads[0].filePath, '/tmp/compressed-1.jpg')
  assert.equal(runtime.unlinkedFiles.includes('/tmp/compressed-1.jpg'), false)

  runtime.uploads.shift().success({
    statusCode: 200,
    data: JSON.stringify({ code: 200, data: 'https://example.invalid/1.jpg', watermarked: false })
  })
  const issueRes = await issuePromise
  assert.equal(issueRes.url, 'https://example.invalid/1.jpg')
  assert.equal(runtime.unlinkedFiles.includes('/tmp/compressed-1.jpg'), true)

  // 2. analyzeImage compresses and cleans up on settle
  const aiPromise = analyzeImage('/tmp/direct-ai.jpg')
  await flush()
  assert.equal(runtime.compressCalls.length, 2)
  assert.equal(runtime.uploads.length, 1)
  assert.equal(runtime.uploads[0].filePath, '/tmp/compressed-2.jpg')
  runtime.uploads.shift().success({
    statusCode: 200,
    data: JSON.stringify({ code: 200, data: { issueDesc: '走廊杂物' } })
  })
  const aiRes = await aiPromise
  assert.equal(aiRes.success, true)
  assert.equal(runtime.unlinkedFiles.includes('/tmp/compressed-2.jpg'), true)

  // 3. uploadAvatar compresses with AVATAR_COMPRESS_OPTIONS (maxEdge 800, quality 80) and cleans up
  const avatarPromise = uploadAvatar({ name: 'avatarfile', filePath: '/tmp/direct-avatar.png' })
  await flush()
  assert.equal(runtime.compressCalls.length, 3)
  assert.equal(runtime.compressCalls[2].compressedWidth, 800)
  assert.equal(runtime.compressCalls[2].quality, 80)
  assert.equal(runtime.uploads.length, 1)
  assert.equal(runtime.uploads[0].filePath, '/tmp/compressed-3.jpg')
  runtime.uploads.shift().success({
    statusCode: 200,
    data: JSON.stringify({ code: 200, imgUrl: '/profile/avatar/new.jpg' })
  })
  await avatarPromise
  assert.equal(runtime.unlinkedFiles.includes('/tmp/compressed-3.jpg'), true)
})

test('session change during async compression aborts upload and cleans temp file', async () => {
  let resumeCompress = null
  const runtime = createCompressRuntime({
    sizes: { '/tmp/slow-photo.jpg': 3 * 1024 * 1024 },
    infos: { '/tmp/slow-photo.jpg': { width: 3200, height: 2400 } },
    onCompressImage(opts) {
      resumeCompress = () => opts.success({ tempFilePath: '/tmp/slow-compressed.jpg' })
    }
  })
  const auth = await runtime.moduleOf('@/utils/auth')
  const { uploadIssueImage } = await runtime.moduleOf('@/api/issue')
  const { analyzeImage } = await runtime.moduleOf('@/api/imageAnalysis')

  auth.setCredentials('A-token', 'A-refresh')
  const pendingIssue = uploadIssueImage('/tmp/slow-photo.jpg')
  await flush()
  auth.setCredentials('B-token', 'B-refresh')
  resumeCompress()
  await assert.rejects(pendingIssue, { sessionChanged: true })
  assert.equal(runtime.uploads.length, 0)
  assert.equal(runtime.unlinkedFiles.includes('/tmp/slow-compressed.jpg'), true)

  const pendingAi = analyzeImage('/tmp/slow-photo.jpg')
  await flush()
  auth.setCredentials('C-token', 'C-refresh')
  resumeCompress()
  await assert.rejects(pendingAi, { sessionChanged: true })
  assert.equal(runtime.uploads.length, 0)
  assert.equal(runtime.unlinkedFiles.filter(p => p === '/tmp/slow-compressed.jpg').length, 2)
})

test('taskReply chooseImage requests compressed photos', () => {
  const source = fs.readFileSync(path.join(root, 'pages/taskReply/index.uvue'), 'utf8')
  const block = source.match(/uni\.chooseImage\(\{[\s\S]*?\}\)/)
  assert.ok(block, 'taskReply chooseImage call should exist')
  assert.match(block[0], /sizeType\s*:\s*\[\s*['"]compressed['"]\s*\]/)
})
