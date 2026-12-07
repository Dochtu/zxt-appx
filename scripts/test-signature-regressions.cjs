// Run with node --test scripts/test-signature-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const source = fs.readFileSync(path.join(__dirname, '../components/app-signature-pad/app-signature-pad.uvue'), 'utf8')
const setup = source.match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
  .replace(/^\s*import .*$/gm, '')

async function signaturePad(dpr, clearUsesTransform) {
  const scale = Math.min(Math.max(dpr, 1), 2)
  const canvas = { width: 300 * scale, height: 200 * scale }
  const points = []
  const changes = []
  const toasts = []
  let transform = 1
  let currentPoint
  const ctx = {
    reset() { points.length = 0; transform = 1 },
    scale(x) { transform *= x },
    beginPath() {},
    arc(x, y) { currentPoint = { x: x * transform, y: y * transform } },
    fill() { points.push(currentPoint) },
    moveTo() {},
    lineTo(x, y) { currentPoint = { x: x * transform, y: y * transform } },
    stroke() { points.push(currentPoint) },
    clearRect(x, y, width, height) {
      // Android Vapor repro: clearRect clears surface pixels without the drawing scale.
      const factor = clearUsesTransform ? transform : 1
      for (let i = points.length - 1; i >= 0; i--) {
        const p = points[i]
        if (p.x >= x * factor && p.x < (x + width) * factor &&
            p.y >= y * factor && p.y < (y + height) * factor) points.splice(i, 1)
      }
    }
  }
  const exportData = () => 'data:image/png;base64,' + Buffer.from(JSON.stringify(points)).toString('base64')
  const canvasContext = { toDataURL: exportData }
  const pad = vm.runInNewContext(setup + '\n;({ openPopup, clearPopupInk, onPointerStart, onPointerMove, onPointerEnd, onConfirm, onCancel, popupStatus, popupHasInk, popupDrawing, popupBusy })', {
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    defineProps: () => ({ value: '', canvasId: 'signature', readonly: false }),
    defineEmits: () => (...args) => changes.push(args),
    getCurrentInstance: () => ({ proxy: {} }),
    onUnmounted() {},
    setTimeout: callback => callback(),
    clearTimeout() {},
    rpx2px: () => 300,
    isImageDataUrl: value => String(value).startsWith('data:image/'),
    getCanvasRendering: async () => ({ ctx, canvas, canvasContext }),
    canvasContextToPngDataUrl: async context => context.toDataURL(),
    canvasToPngDataUrl: async () => exportData(),
    uni: {
      getWindowInfo: () => ({ pixelRatio: dpr }),
      getDeviceInfo: () => ({ platform: 'android' }),
      getElementById: () => ({ getBoundingClientRect: () => ({ left: 20, top: 100, width: 300, height: 200 }) }),
      showToast: options => toasts.push(options.title)
    }
  })
  pad.openPopup()
  await flush()
  assert.equal(pad.popupStatus.value, 'ready')
  const touch = (x, y) => ({ touches: [{ clientX: x + 20, clientY: y + 100 }] })
  function stroke(x, y) {
    pad.onPointerStart(touch(x, y))
    pad.onPointerMove(touch(x + 5, y + 5))
    pad.onPointerEnd()
  }
  return { pad, points, changes, toasts, stroke, scale }
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

for (const clearUsesTransform of [false, true]) {
  for (const dpr of [1, 1.25, 2, 3]) {
    test(`signature clear and rewrite remove all old ink (DPR ${dpr}, transformed clear ${clearUsesTransform})`, async () => {
      const { pad, points, changes, toasts, stroke, scale } = await signaturePad(dpr, clearUsesTransform)
      for (let i = 0; i < 3; i++) {
        // Bottom/right strokes exposed the partial clear on the connected Android device.
        stroke(270, 175)
        stroke(30, 175)
        stroke(270, 20)
        assert.equal(points.length, 6)
        pad.clearPopupInk()
        assert.equal(points.length, 0, 'old ink survives clear at the bottom/right of the canvas')
        assert.equal(pad.popupHasInk.value, false)
        assert.equal(pad.popupDrawing.value, false)
        pad.onConfirm()
        assert.equal(changes.length, 0, 'cleared canvas must not emit a signature')
        assert.equal(toasts.at(-1), '还没有签名笔迹')
      }
      stroke(40, 150)
      pad.onConfirm()
      await flush()
      assert.equal(changes.length, 1)
      assert.equal(changes[0][0], 'change')
      const exported = JSON.parse(Buffer.from(changes[0][1].split(',')[1], 'base64').toString())
      assert.deepEqual(exported, [{ x: 40 * scale, y: 150 * scale }, { x: 45 * scale, y: 155 * scale }])
      assert.equal(pad.popupBusy.value, false)
    })
  }
}
