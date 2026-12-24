import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeModels } from '../src/agents/claude.ts'
import { endingOf, EXTENSIONS, formatterFor, serverFor } from '../src/catalog.ts'
import { outgoing, pathOf, replyTo, uriOf } from '../src/editor/protocol.ts'
import { patch, rank } from '../src/fuzzy.ts'
import { findModel } from '../src/model.ts'

test('file finder ranks names first', () => {
  const files = ['src/ui/score/index.ts', 'src/score.ts', 'test/score.test.ts', 'docs/readme.md']
  assert.equal(rank(files, 'score')[0], 'src/score.ts')
  assert.equal(rank(files, 'tst')[0], 'test/score.test.ts')
  assert.deepEqual(rank(files, 'zzz'), [])
  assert.equal(rank(files, '').length, 4)
  assert.equal(rank(files, 'ui index')[0], 'src/ui/score/index.ts')
})

test('only the changed part of a file is replaced', () => {
  assert.equal(patch('abc', 'abc'), null)
  assert.deepEqual(patch('a b c', 'a X c'), { from: 2, to: 3, insert: 'X' })
  assert.deepEqual(patch('aa', 'aaa'), { from: 2, to: 2, insert: 'a' })
  assert.deepEqual(patch('', 'x'), { from: 0, to: 0, insert: 'x' })
  for (const [a, b] of [['foo\nbar', 'foo\n\nbar'], ['xx', ''], ['abab', 'ab']]) {
    const p = patch(a, b)!
    assert.equal(a.slice(0, p.from) + p.insert + a.slice(p.to), b)
  }
})

test('files find their language support', () => {
  assert.equal(serverFor('/a/b.tsx')?.language, 'typescriptreact')
  assert.equal(serverFor('/a/Dockerfile')?.extension.id, 'docker')
  assert.equal(serverFor('/a/.zshrc')?.language, 'shellscript')
  assert.equal(serverFor('/a/x.scss')?.server.program, 'vscode-css-language-server')
  assert.equal(serverFor('/a/constructor'), null)
  assert.equal(serverFor('/a/x.constructor'), null)
  assert.equal(endingOf('/a.b/Makefile'), '')
  assert.equal(formatterFor('/a/x.py', id => id === 'ruff')?.id, 'ruff')
  assert.equal(formatterFor('/a/x.py', () => false), undefined)
  assert.equal(new Set(EXTENSIONS.map(e => e.id)).size, EXTENSIONS.length)
})

test('paths with spaces and letters survive the trip to a server', () => {
  const path = '/Users/a b/Çalışma/x#1.ts'
  assert.equal(pathOf(uriOf(path)), path)
  assert.ok(!uriOf(path).includes(' '))
})

test('servers get answers to their own questions', () => {
  const ask = (method: string, params?: unknown) => replyTo(JSON.stringify({ jsonrpc: '2.0', id: 4, method, params }), '/p/rise', { python: { analysis: { a: 1 } } })
  assert.deepEqual(JSON.parse(ask('workspace/configuration', { items: [{ section: 'python.analysis' }, { section: 'x' }] })!).result, [{ a: 1 }, null])
  assert.equal(JSON.parse(ask('client/registerCapability')!).result, null)
  assert.equal(replyTo('{"id":1,"result":{"method":"x"}}', '/p', undefined), null)
  assert.equal(replyTo('{"method":"textDocument/publishDiagnostics","params":{"id":1}}', '/p', undefined), null)
  const [first] = outgoing('{"id":0,"method":"initialize","params":{"capabilities":{}}}', '/p/rise', undefined)
  assert.equal(JSON.parse(first).params.workspaceFolders[0].name, 'rise')
  assert.equal(outgoing('{"method":"initialized","params":{}}', '/p', { a: 1 }).length, 2)
})

test('new Claude models show up on an older Claude Code', () => {
  const row = (value: string, resolvedModel: string) => ({ value, displayName: value, resolvedModel, supportsEffort: true, supportedEffortLevels: ['high'] })
  const old = claudeModels([row('default', 'claude-opus-5-5'), row('opus', 'claude-opus-5-5'), row('sonnet', 'claude-sonnet-5-5')])
  assert.deepEqual(old.models.map(m => m.id), ['claude-opus-5-6', 'opus', 'claude-sonnet-5-6', 'sonnet'])
  assert.equal(old.current, 'opus')
  assert.deepEqual(old.models[0].efforts, ['high'])
  const fresh = claudeModels([row('default', 'claude-opus-5-6'), row('opus', 'claude-opus-5-6'), row('sonnet', 'claude-sonnet-5-6')])
  assert.deepEqual(fresh.models.map(m => m.id), ['opus', 'sonnet'])
  assert.equal(findModel(fresh.models, 'claude-opus-5-6')?.id, 'opus')
})
