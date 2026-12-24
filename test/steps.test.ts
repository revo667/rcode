import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commandStep, stepLabel, stepOf, stepTitle } from '../src/steps.ts'

const cases: [string, string][] = [
  ['cd /a/b; ls; cat notlar.md 2>/dev/null | head -100', 'analyze'],
  ['cd /a/b; sed -n 1,40p src/chat.cpp; sed -n 300,340p src/x.cpp', 'read'],
  ['cd /a/b && grep -rn "a\\|b; rm -rf x" src | head -5', 'search'],
  ['git status --short; grep -rn x src', 'analyze'],
  ["cd /a; python3 - <<'EOF'\np='a.h'\ns=open(p).read()\nopen(p,'w').write(s)\nEOF\ngrep -n x a.h", 'edit'],
  ["python3 - <<'EOF'\nprint('rm -rf / ; git push')\nEOF", 'run'],
  ['cat > src/a.ts <<EOF\ngit push\nEOF', 'write'],
  ['echo merhaba >> not.txt', 'write'],
  ['grep -rn x src 2>/dev/null', 'search'],
  ['cmake --build build --target game-client 2>&1 | grep -E "error" -A3', 'build'],
  ['cmake --build build --target run_tests', 'test'],
  ['(cmake -S . -B /tmp/h -G Ninja && ninja -C /tmp/h) > /tmp/log 2>&1', 'build'],
  ['cp a.cpp /tmp/a.cpp; sed -i \'\' "s/a/b/" a.cpp; ./build/run_tests', 'test'],
  ['npm run build', 'build'],
  ['npm test', 'test'],
  ['npm install -g @openai/codex', 'install'],
  ['CARGO_TARGET_DIR=/tmp/t npx tauri build --bundles app', 'build'],
  ['git add -A && git commit -m "push ve test"', 'commit'],
  ['git -C /a/b push origin main', 'push'],
  ['git checkout -b deneme', 'git'],
  ['curl -s https://example.com | jq .a', 'web'],
  ['curl -L -o a.zip https://example.com/a.zip', 'download'],
  ['sleep 240; cat /tmp/log', 'wait'],
  ['sleep 2; cat /tmp/log', 'read'],
  ['rm -rf build', 'remove'],
  ['for f in *.ts; do wc -l "$f"; done', 'analyze'],
  ["/bin/zsh -lc 'cargo test --quiet'", 'test'],
  ['open /Applications/rcode.app', 'run'],
  ['rm -rf /tmp/x; mv a b', 'move'],
  ['rm -rf /tmp/x; diff a b', 'analyze'],
  ["printf 'Hedef: x' | ~/.revo667/bin/revo devret claude", 'write'],
  ['unzip -l a.zip', 'analyze'],
  ['', 'run'],
]

for (const [command, step] of cases)
  test(`komut: ${command.split('\n')[0].slice(0, 60) || 'boş'}`, () => assert.equal(commandStep(command), step))

test('yeni dosya yazma, değişiklik düzenleme sayılır', () => {
  assert.equal(stepOf('edit', 'a.ts', '+bir\n+iki'), 'write')
  assert.equal(stepOf('edit', 'a.ts', '-bir\n+iki'), 'edit')
  assert.equal(stepOf('edit', 'a.ts', '@@ -1 +1 @@\n+iki'), 'edit')
  assert.equal(stepOf('edit', 'a.ts'), 'edit')
})

test('bitince ad değişir', () => {
  assert.equal(stepLabel('analyze', 'running'), 'Analyzing')
  assert.equal(stepLabel('analyze', 'done'), 'Analyzed')
  assert.equal(stepLabel('build', 'failed'), 'Build')
})

test('başlıktan klasör değiştirme atılır', () => {
  assert.equal(stepTitle('run', 'cd /a/b; git diff'), 'git diff')
  assert.equal(stepTitle('run', 'cd "/a b" && ls'), 'ls')
  assert.equal(stepTitle('run', 'cd /a/b'), 'cd /a/b')
})
