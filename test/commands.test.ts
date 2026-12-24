import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownCommand, shownOutput } from '../src/commands.ts'

test('commands Claude Code only offers in its own terminal are run directly', () => {
  assert.deepEqual(ownCommand('claude', '/plugin install superpowers@claude-plugins-official'), ['plugin', 'install', 'superpowers@claude-plugins-official'])
  assert.deepEqual(ownCommand('claude', '/plugin'), ['plugin', 'list'])
  assert.deepEqual(ownCommand('claude', '/plugins marketplace add "a b"'), ['plugin', 'marketplace', 'add', 'a b'])
  assert.deepEqual(ownCommand('claude', '/mcp'), ['mcp', 'list'])
  for (const text of ['/compact', 'plugin install x', '/plugin install x\nand explain it', '/', '/constructor', '/mcp serve']) assert.equal(ownCommand('claude', text), null)
  assert.equal(ownCommand('codex', '/plugin'), null)
})

test('command output keeps its lines', () => {
  assert.equal(shownOutput('ok\n', ''), 'ok')
  assert.equal(shownOutput('', ''), 'Done.')
  assert.equal(shownOutput('a\nb', ''), '```\na\nb\n```')
})
