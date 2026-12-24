import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AcpDriver } from '../src/agents/acp.ts'
import { ClaudeDriver } from '../src/agents/claude.ts'
import type { AgentEvent, Transport } from '../src/agents/types.ts'
import { kindOf, pictureType, sentFiles, sizeText, withFiles, type Attachment } from '../src/files.ts'
import { handoffContext } from '../src/handoff.ts'

const picture: Attachment = { id: '1', name: 'ekran.heic', path: '/a/ekran.heic', size: 10, picture: { path: '/ek/ekran.jpg', mime: 'image/jpeg' } }
const paper: Attachment = { id: '2', name: 'not.pdf', path: '/a/not.pdf', size: 10 }

function wire(answer: (m: any, reply: (o: unknown) => void) => void = () => {}) {
  const sent: any[] = []
  let push = (_: string) => {}
  const transport: Transport = {
    send: line => {
      const m = JSON.parse(line)
      sent.push(m)
      answer(m, o => queueMicrotask(() => push(JSON.stringify(o))))
    },
    close: () => {},
    onLine: f => void (push = f),
    onStderr: () => {},
    onExit: () => {},
  }
  return { transport, sent, push: (o: unknown) => push(JSON.stringify(o)) }
}

test('dosya türü ve boyutu okunur yazılır', () => {
  assert.deepEqual(pictureType('A.PNG'), { mime: 'image/png', ready: true })
  assert.equal(pictureType('foto.heic')?.ready, false)
  assert.equal(pictureType('çizim.svg'), null)
  assert.equal(pictureType('png'), null)
  assert.equal(sizeText(999), '999 B')
  assert.equal(sizeText(1_840_000), '1.8 MB')
  assert.equal(sizeText(999_900), '1.0 MB')
  assert.equal(kindOf({ name: 'Makefile' }), 'File')
})

test('yollar mesajın sonuna eklenir, komut başta kalır', () => {
  assert.equal(withFiles('merhaba', []), 'merhaba')
  const text = withFiles('/code-review', [picture, { path: '/a/src', folder: true }])
  assert.match(text, /^\/code-review\n/)
  assert.match(text, /- \/a\/ekran\.heic \(image\)\n- \/a\/src \(folder\)$/)
  assert.match(withFiles('', [paper]), /^Look at the files I attached/)
})

test('Claude görseli metinden önce alır, ekli dosyayı sormadan okur', async () => {
  const { transport, sent, push } = wire()
  const events: AgentEvent[] = []
  const driver = new ClaudeDriver(transport, { cwd: '/a', mode: 'ask' }, e => void events.push(e))
  await driver.prompt('bak', await sentFiles([picture, paper], async p => `veri:${p}`))
  assert.deepEqual(sent[0].message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'veri:/ek/ekran.jpg' } },
    { type: 'text', text: 'bak' },
  ])
  const ask = (id: string, tool_name: string, file_path: string) =>
    push({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input: { file_path } } })
  ask('1', 'Read', '/a/not.pdf')
  assert.equal(sent.at(-1).response.response.behavior, 'allow')
  assert.equal(events.length, 0)
  ask('2', 'Read', '/a/gizli.txt')
  ask('3', 'Edit', '/a/not.pdf')
  assert.equal(events.filter(e => e.type === 'ask').length, 2)
})

for (const image of [true, false])
  test(`ACP ajanı ${image ? 'görseli doğrudan alır' : 'görsel desteklemiyorsa yalnızca yolu alır'}`, async () => {
    const { transport, sent, push } = wire((m, reply) => {
      const result = m.method === 'initialize' ? { agentCapabilities: { promptCapabilities: { image } } } : m.method === 'session/new' ? { sessionId: 's' } : {}
      if (m.method) reply({ jsonrpc: '2.0', id: m.id, result })
    })
    const events: AgentEvent[] = []
    const driver = new AcpDriver('Copilot', transport, { cwd: '/a', mode: 'ask' }, e => void events.push(e))
    await driver.start()
    await driver.prompt('bak', await sentFiles([picture, paper], async () => 'veri'))
    const { prompt } = sent.find(m => m.method === 'session/prompt').params
    assert.deepEqual(prompt.map((p: any) => p.type), image ? ['image', 'text'] : ['text'])
    const ask = (id: number, kind: string, path: string) =>
      push({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { options: [{ optionId: 'o', kind: 'allow_once' }], toolCall: { kind, locations: [{ path }] } } })
    ask(91, 'read', '/a/not.pdf')
    ask(92, 'read', '/a/gizli.txt')
    ask(93, 'edit', '/a/not.pdf')
    assert.deepEqual(sent.find(m => m.id === 91)?.result.outcome, { outcome: 'selected', optionId: 'o' })
    assert.equal(events.filter(e => e.type === 'ask').length, 2)
  })

test('devirde ekli dosyalar da geçer', () => {
  const text = handoffContext([{ id: '1', kind: 'user', text: '', agent: 'claude', files: [paper] }], 'codex')
  assert.match(text, /Attached files: not\.pdf \[attached: \/a\/not\.pdf\]/)
})
