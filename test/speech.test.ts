import assert from 'node:assert/strict'
import { test } from 'node:test'
import { command, cut, isEcho, sentences, verdict } from '../src/speech.ts'

test('yarım cümle bekler, biten cümle okunur', () => {
  const text = 'Hatayı buldum. Şimdi düzel'
  const { raw, end } = cut(text, 0, false)
  assert.equal(raw, 'Hatayı buldum.')
  assert.equal(cut(text, end, true).raw, ' Şimdi düzel')
})

test('kapanmamış kod bloğu okunmaz', () => {
  const text = 'Şöyle:\n```ts\nconst a = 1\nconst b'
  assert.equal(cut(text, 0, false).raw, 'Şöyle:\n')
  assert.deepEqual(sentences('Şöyle:\n```ts\nconst a = 1\n```\nBitti.'), ['Şöyle:', 'Kodu ekrana yazdım.', 'Bitti.'])
})

test('işaretler ve yollar temizlenir', () => {
  assert.deepEqual(sentences('1. **Kural** `src/rules/score.ts:12` içinde\n- [Belge](https://a.b/c) hazır. Sürüm 2.5 oldu.'), [
    'Kural score.ts içinde',
    'Belge hazır.',
    'Sürüm 2.5 oldu.',
  ])
  assert.deepEqual(sentences('| a | b |\n|---|---|\n| 1 | 2 |\n'), ['Tablo ekranda.'])
})

test('hoparlörden dönen ses kullanıcı sanılmaz', () => {
  assert.ok(isEcho('testlerin hepsi geçti', 'Testlerin hepsi geçti. Commit atmadım.'))
  assert.ok(!isEcho('bir de şunu düzelt', 'Testlerin hepsi geçti. Commit atmadım.'))
})

test('sesli komutlar', () => {
  assert.deepEqual(command('Tamam, sus.'), { kind: 'hush' })
  assert.deepEqual(command('Durdur'), { kind: 'stop' })
  assert.deepEqual(command("Antigravity'ye geç."), { kind: 'agent', agent: 'antigravity' })
  assert.deepEqual(command("Claude'a geç"), { kind: 'agent', agent: 'claude' })
  assert.equal(command('Sunucuyu durdur ve logları göster'), null)
  assert.equal(command('Claude dosyasını düzeltip testlere bir daha bak sonra geç'), null)
})

test('sesle izin yalnız açık ifadeyle ve tek seferlik verilir', () => {
  const choices = [
    { id: 'a', label: 'İzin ver', kind: 'allow' as const },
    { id: 'b', label: 'Bu oturumda hep', kind: 'always' as const },
    { id: 'c', label: 'Reddet', kind: 'deny' as const },
  ]
  assert.equal(verdict('İzin ver.', choices)?.id, 'a')
  assert.equal(verdict('Hayır', choices)?.id, 'c')
  assert.equal(verdict('evet', choices), null)
  assert.equal(verdict('hep izin ver', choices), null)
})
