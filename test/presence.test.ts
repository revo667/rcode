import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityOf } from '../src/activity.ts'
import type { State } from '../src/store.ts'

const base = { view: 'ai', threads: {}, runtime: {}, active: null, draft: { agent: 'claude', models: {} }, ide: { page: 'files', cursor: null }, presence: { on: true, project: false } }
const model = { id: 'opus', name: 'Opus 5.6', efforts: [] }
const thread = (id: string) => ({ id, agent: 'claude', cwd: '/p/secret', models: { claude: 'opus' } })
const state = (patch: object) => ({ ...base, catalog: { claude: { models: [model] } }, ...patch }) as unknown as State
const show = (patch: object) => activityOf(state(patch), '/p/secret')
const running = { running: true, queue: [], startedAt: 0, unread: false, phase: 'think' }

test('the profile shows what is being done', () => {
  const threads = { a: thread('a'), b: thread('b') }
  assert.deepEqual(show({ threads, active: 'a' }), { details: 'Chatting with Claude Code', state: 'Opus 5.6' })
  assert.deepEqual(show({ threads, runtime: { a: running } }), { details: 'Working with Claude Code', state: 'Opus 5.6' })
  assert.deepEqual(show({ threads, runtime: { a: running, b: running } }), { details: '2 agents working' })
  assert.deepEqual(show({ view: 'terminal' }), { details: 'In the terminal' })
  assert.deepEqual(show({ view: 'ide', ide: { ...base.ide, cursor: { language: 'Rust' } } }), { details: 'Editing Rust' })
})

test('the project name stays private until it is allowed', () => {
  const patch = { threads: { a: thread('a') }, active: 'a', runtime: { a: running } }
  for (const view of ['ai', 'terminal', 'ide']) {
    assert.ok(!JSON.stringify(show({ ...patch, view })).includes('secret'))
    assert.ok(show({ ...patch, view, presence: { on: true, project: true } }).state?.includes('secret'))
  }
})
