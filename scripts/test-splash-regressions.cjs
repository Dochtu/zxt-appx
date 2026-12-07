// Run with node --test scripts/test-splash-regressions.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

function readSetup(file) {
  return fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
    .match(/^<script setup>\r?\n([\s\S]*?)<\/script>/m)[1]
    .replace(/^\s*import .*$/gm, '')
}

function coldStart(hasToken, needsAgreement) {
  let now = 1000
  let timerId = 0
  let ready
  const timers = new Map()
  const navigations = []
  const splashSession = { startedAt: 0 }
  const ref = value => ({ value })
  const uni = { reLaunch: options => { navigations.push(options.url); options.success() } }
  const page = vm.runInNewContext(readSetup('pages/splash/index.uvue') + '\n;({ holdMs, phase, handleAnimationFinished })', {
    ref, onUnmounted() {}, onReady: callback => { ready = callback },
    getToken: () => hasToken ? 'test-token' : '', needAgreementGuide: () => needsAgreement,
    beginSplash: () => { splashSession.startedAt = now }, cancelSplash() {},
    resetDialog() {}, HOME_PAGE: '/home', LOGIN_PAGE: '/login', uni
  })
  const component = vm.runInNewContext(readSetup('components/zxt-splash/zxt-splash.uvue') + '\n;({ visible, leaving, shown, progress })', {
    ref, computed: getter => ({ get value() { return getter() } }),
    defineProps: definitions => Object.fromEntries(Object.entries(definitions).map(([key, value]) =>
      [key, key === 'hold' ? page.holdMs : value.default])),
    defineEmits: () => event => { if (event === 'finish') page.handleAnimationFinished() },
    defineExpose() {}, onUnmounted() {}, splashSession, uni,
    Date: { now: () => now },
    setTimeout: (run, delay) => {
      const id = ++timerId
      timers.set(id, { at: now + delay, run })
      return id
    },
    clearTimeout: id => timers.delete(id)
  })
  ready()
  return {
    page, component, navigations,
    advance(milliseconds) {
      const target = now + milliseconds
      while (timers.size) {
        const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (timer.at > target) break
        now = timer.at
        timers.delete(id)
        timer.run()
      }
      now = target
    }
  }
}

for (const [scenario, hasToken, needsAgreement] of [
  ['signed in with confirmed agreement', true, false],
  ['signed out', false, true],
  ['signed in requiring agreement', true, true]
]) {
  test(`cold-start Splash remains visible and reveals loading before exit: ${scenario}`, () => {
    const startup = coldStart(hasToken, needsAgreement)
    const { component } = startup
    assert.equal(component.visible.value, true)
    assert.equal(component.leaving.value, false, 'Splash must not fade out during setup')
    startup.advance(50)
    assert.equal(component.shown.value, true, 'logo, name and loading track must be revealed')
    startup.advance(550)
    assert.ok(component.progress.value > 0.06 && component.progress.value < 1)
    startup.advance(599)
    assert.equal(component.leaving.value, false)
    assert.equal(startup.navigations.length, 0)
    startup.advance(1)
    assert.equal(component.leaving.value, true)
    startup.advance(380)
    assert.equal(component.visible.value, false)
    if (hasToken && needsAgreement) {
      assert.equal(startup.page.phase.value, 'agreement')
      assert.equal(startup.navigations.length, 0)
    } else {
      assert.deepEqual(startup.navigations, [hasToken ? '/home' : '/login'])
    }
  })
}
