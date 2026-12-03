// Run after an Android dev build: node scripts/check-avatar-build.cjs [app-service.js]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const bundlePath = process.argv[2] || path.join(__dirname, '../unpackage/dist/dev/app-android/app-service.js')
const source = fs.readFileSync(bundlePath, 'utf8')
assert.ok(source.includes('__filename: "components/app-user-avatar/app-user-avatar.uvue"'),
  'The name avatar component must be included in the native bundle')

const marker = '__filename: "pages/mine/index.uvue"'
const start = source.indexOf(marker)
assert.ok(start >= 0, 'The native bundle must include the mine page')
const end = source.indexOf('__filename:', start + marker.length)
const mine = source.slice(start, end < 0 ? source.length : end)
assert.doesNotMatch(mine, /resolveComponent\(["']app-user-avatar["']\)/,
  'The mine page must reference the compiled avatar component; runtime name lookup leaves its native view blank')
assert.match(mine, /createSharedDataComponentWithFallback\(/,
  'The mine page must include native component rendering')
console.log('PASS: the mine page references the compiled name avatar component')
