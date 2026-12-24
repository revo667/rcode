import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityOf } from '../src/activity.ts'
import type { State } from '../src/store.ts'

const base = { view: 'ai', ide: { page: 'files', cursor: null }, presence: { on: true, project: false } }
const show = (patch: object) => activityOf({ ...base, ...patch } as unknown as State, '/p/secret')

test('the profile names the mode and nothing about agents', () => {
  assert.deepEqual(show({ view: 'ai' }), { details: 'Workspace' })
  assert.deepEqual(show({ view: 'terminal' }), { details: 'In the terminal' })
  assert.deepEqual(show({ view: 'ide' }), { details: 'In the editor' })
  assert.deepEqual(show({ view: 'ide', ide: { page: 'files', cursor: { language: 'Rust' } } }), { details: 'Editing Rust' })
})

test('the project name stays private until it is allowed', () => {
  for (const view of ['ai', 'terminal', 'ide']) {
    assert.equal(show({ view }).state, undefined)
    assert.equal(show({ view, presence: { on: true, project: true } }).state, 'secret')
  }
})
