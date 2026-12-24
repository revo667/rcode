import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handoffBody, handoffContext, isAuthError, isLimitError, parseHandoffs, slug } from '../src/handoff.ts'
import type { Item } from '../src/model.ts'

const items: Item[] = [
  { id: '1', kind: 'user', text: 'Giriş ekranını düzelt', agent: 'claude' },
  { id: '2', kind: 'text', text: 'Hatayı buldum.', agent: 'claude' },
  { id: '3', kind: 'tool', agent: 'claude', title: 'src/login.ts', tool: 'edit', status: 'done' },
  { id: '4', kind: 'error', text: 'usage limit reached', agent: 'claude' },
]

test('yeni ajan öncekinin işini görür', () => {
  const text = handoffContext(items, 'codex')
  assert.match(text, /User: Giriş ekranını düzelt/)
  assert.match(text, /Claude Code: Hatayı buldum/)
  assert.match(text, /Changed files: src\/login\.ts/)
  assert.match(text, /Claude Code stopped: usage limit/)
})

test('aynı ajana devir eklenmez', () => {
  assert.equal(handoffContext(items, 'claude'), '')
})

test('dönen ajan yalnızca görmediğini alır', () => {
  const more: Item[] = [...items, { id: '5', kind: 'text', text: 'Testleri ekledim.', agent: 'codex' }]
  const text = handoffContext(more, 'claude', 4)
  assert.match(text, /Codex: Testleri ekledim/)
  assert.doesNotMatch(text, /Hatayı buldum/)
})

test('uzun sohbette asıl istek ve son kayıtlar kalır', () => {
  const long: Item[] = Array.from({ length: 60 }, (_, i) => ({
    id: String(i),
    kind: 'text',
    text: `${i}-` + 'x'.repeat(900),
    agent: 'claude',
  }))
  const text = handoffContext([items[0], ...long], 'codex')
  assert.ok(text.length < 13000)
  assert.match(text, /Original request: Giriş ekranını düzelt/)
  assert.match(text, /59-x/)
  assert.doesNotMatch(text, /: 3-x/)
})

test('devir gövdesi revo biçiminde', () => {
  const lines = handoffBody(items).split('\n')
  assert.deepEqual(lines.map(l => l.split(':')[0]), ['Hedef', 'Yapıldı', 'Dikkat'])
})

test('Son durum bölümü okunur', () => {
  const [a, b, ...rest] = parseHandoffs(
    '# x\n## Son durum\n### revo/a · 2026-12-23 13:40 · claude\n@abc · 6 dosya\nHedef: bir\nYapildi: iki\ndevamı\n\n### main · 2026-12-22 22:42 · copilot\nSıradaki: üç\n\n## Başka\n### yok · x · y\n',
  )
  assert.equal(rest.length, 0)
  assert.deepEqual([a.branch, a.agent, a.meta], ['revo/a', 'claude', '@abc · 6 dosya'])
  assert.equal(a.fields[1].text, 'iki\ndevamı')
  assert.equal(b.fields[0].label, 'Sıradaki')
})

test('worktree adı git için güvenli', () => {
  assert.match(slug('Şu İĞRENÇ hatayı düzelt lütfen artık!'), /^su-igrenc-hatayi-duzelt-[0-9a-f]{6}$/)
  assert.match(slug('???'), /^chat-[0-9a-f]{6}$/)
})

test('hata türleri ayrılır', () => {
  assert.ok(isAuthError('Codex is not logged in.'))
  assert.ok(isAuthError('could not read usage, you may need to log in'))
  assert.ok(isLimitError("You've hit your usage limit"))
  assert.ok(isLimitError('Kullanım sınırına ulaştın.'))
  assert.ok(!isLimitError('dosya bulunamadı'))
  assert.ok(!isAuthError('dosya bulunamadı'))
})
