import { check } from 'k6'
import exec from 'k6/execution'
import http from 'k6/http'

const mode = __ENV.TEST_MODE || 'smoke'
const baseUrl = (__ENV.TEST_BASE_URL || '').trim().replace(/\/+$/, '')
const clientId = (__ENV.TEST_CLIENT_ID || '').trim()
const tokens = (__ENV.TEST_TOKEN || '').split(',').map(token => token.trim()).filter(Boolean)

if (!/^https?:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/.test(baseUrl)) {
  throw new Error('Set TEST_BASE_URL to the staging API base URL, including its gateway prefix.')
}
if (!clientId || !tokens.length) {
  throw new Error('Set TEST_CLIENT_ID and TEST_TOKEN to the staging client ID and access token.')
}
if (!['smoke', 'steady', 'ramp'].includes(mode)) {
  throw new Error('TEST_MODE must be smoke, steady, or ramp.')
}

function count(value) {
  return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== ''))
    && Number.isSafeInteger(Number(value)) && Number(value) >= 0
}

function page(data) {
  return Array.isArray(data.rows) && count(data.total)
}

const endpoints = [
  { name: 'task_list', path: '/issue/my/list?pageNum=1&pageSize=10', upperSlot: 30, accepts: page },
  {
    name: 'task_stats',
    path: '/issue/statistics',
    upperSlot: 45,
    accepts: data => {
      const stats = data.data ?? data
      return ['mine', 'published', 'responsible'].some(group =>
        ['total', group === 'responsible' ? 'unfinished' : 'unprocessed', 'pending', 'completed', 'overdue']
          .every(key => count(stats[group]?.[key] ?? stats[group + '.' + key]))
      )
    }
  },
  { name: 'checkpoint_list', path: '/checkpoint/list?pageNum=1&pageSize=10', upperSlot: 70, accepts: page },
  {
    name: 'notice_count',
    path: '/issue/notifyLog/unreadCount',
    upperSlot: 90,
    accepts: data => count(data.total) && count(data.unread ?? data.unreadCount)
      && Number(data.unread ?? data.unreadCount) <= Number(data.total)
  },
  { name: 'notice_list', path: '/issue/notifyLog?pageNum=1&pageSize=10', upperSlot: 100, accepts: page }
]

function buildOptions() {
  const thresholds = { checks: [mode === 'smoke' ? 'rate==1' : 'rate>0.995'] }
  const settings = {
    thresholds,
    summaryTrendStats: ['avg', 'p(95)', 'p(99)', 'max']
  }

  if (mode === 'smoke') {
    return { ...settings, vus: 1, iterations: 1 }
  }

  const target = Number(__ENV.TEST_RPS || 20)
  if (!Number.isSafeInteger(target) || target < 1) {
    throw new Error('TEST_RPS must be a positive integer.')
  }

  thresholds.dropped_iterations = ['count==0']
  if (mode === 'steady') {
    for (const endpoint of endpoints) {
      thresholds['checks{api:' + endpoint.name + '}'] = ['rate>0.995']
      thresholds['http_req_duration{api:' + endpoint.name + '}'] = ['p(95)<=800', 'p(99)<=1500']
    }
    return {
      ...settings,
      scenarios: {
        read: {
          executor: 'constant-arrival-rate',
          rate: target,
          timeUnit: '1s',
          duration: __ENV.TEST_DURATION || '10m',
          preAllocatedVUs: Math.max(8, target),
          maxVUs: Math.max(16, target * 2)
        }
      }
    }
  }

  const rates = [0.25, 0.5, 1, 1.5, 2].map(multiplier => Math.max(1, Math.round(target * multiplier)))
  const stages = rates.flatMap(rate => [
    { target: rate, duration: __ENV.TEST_RAMP || '2m' },
    { target: rate, duration: __ENV.TEST_HOLD || '10m' }
  ])
  stages.push({ target: 0, duration: __ENV.TEST_RAMP || '2m' })
  return {
    ...settings,
    scenarios: {
      read: {
        executor: 'ramping-arrival-rate',
        startRate: 1,
        timeUnit: '1s',
        stages,
        preAllocatedVUs: Math.max(8, target * 2),
        maxVUs: Math.max(16, target * 4)
      }
    }
  }
}

export const options = buildOptions()

function responseFailure(response, endpoint) {
  if (response.status !== 200) return 'unexpected HTTP status'

  let body
  try {
    body = response.json()
  } catch {
    return 'invalid JSON'
  }

  if (!body || typeof body !== 'object') return 'invalid JSON body'
  if (body.code != null && Number(body.code) !== 200) return 'business code ' + Number(body.code)

  const data = body.data ?? body
  if (!data || typeof data !== 'object' || Array.isArray(data) || !endpoint.accepts(data)) {
    return 'unexpected response fields'
  }
  return ''
}

function runRead(endpoint, token) {
  const response = http.get(baseUrl + endpoint.path, {
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token, clientid: clientId },
    redirects: 0,
    timeout: '10s',
    tags: { api: endpoint.name, name: endpoint.name }
  })

  const failure = responseFailure(response, endpoint)
  check(response, { [endpoint.name]: () => !failure }, { api: endpoint.name })
  if (mode === 'smoke') {
    console.log(endpoint.name + ': HTTP ' + response.status + (failure ? ' FAILED: ' + failure : ' OK'))
  }
}

export default function () {
  if (mode === 'smoke') {
    for (const endpoint of endpoints) runRead(endpoint, tokens[0])
    return
  }

  const slot = (exec.scenario.iterationInTest * 37) % 100
  const endpoint = endpoints.find(item => slot < item.upperSlot)
  const token = tokens[(exec.vu.idInTest - 1) % tokens.length]
  runRead(endpoint, token)
}
