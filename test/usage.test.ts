import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readUsage, resetsIn } from '../src/usage.ts'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

test('claude', () => {
  const u = readUsage('claude', {
    subscription_type: 'pro',
    rate_limits: { five_hour: { utilization: 21, utilization_precise: 20.1, resets_at: '2026-12-23T17:20:00+00:00' }, seven_day: { utilization: 11, resets_at: null }, seven_day_opus: null },
  })
  assert.equal(u.plan, 'pro')
  assert.deepEqual(u.limits.map(l => l.label), ['5-hour', 'Weekly'])
  near(u.limits[0].used, 0.201)
  assert.equal(u.limits[1].resets, undefined)
})

test('codex', () => {
  const u = readUsage('codex', {
    rateLimits: { planType: 'plus', primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1798046400 }, secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: null } },
    rateLimitsByLimitId: null,
  })
  assert.deepEqual(u.limits.map(l => [l.label, l.used]), [['5-hour', 0.4], ['Weekly', 0.05]])
  assert.equal(u.limits[0].resets, 1798046400000)
})

test('antigravity', () => {
  const u = readUsage('antigravity', {
    command: { data: { groups: [{ name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 0.71 }, { window: '5h', remaining_fraction: 1 }] }] } },
  })
  assert.deepEqual(u.limits.map(l => l.label), ['Claude and GPT, 5-hour', 'Claude and GPT, weekly'])
  near(u.limits[1].used, 0.29)
})

test('copilot', () => {
  const u = readUsage('copilot', {
    quotaSnapshots: { premium_interactions: { isUnlimitedEntitlement: false, entitlementRequests: 200, usedRequests: 98, remainingPercentage: 51.1, resetDate: '2027-01-01T00:00:00.000Z' } },
  })
  near(u.limits[0].used, 0.489)
  assert.equal(u.limits[0].note, '98 / 200')
  assert.deepEqual(readUsage('copilot', null).limits, [])
})

test('yenilenme süresi', () => {
  assert.equal(resetsIn(125 * 60000, 0), 'Resets in 2h 5m')
  assert.equal(resetsIn(40 * 60000, 0), 'Resets in 40 min')
})
