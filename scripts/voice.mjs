import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../src-tauri/', import.meta.url)
const path = p => fileURLToPath(new URL(p, root))
const target = ['-target', 'arm64-apple-macos26.0']
const output = path('bin/rcode-voice-aarch64-apple-darwin')
const sources = ['voice/main.swift', 'voice/guard.m', 'voice/guard.h'].map(path)
if (!existsSync(output) || sources.some(s => statSync(s).mtimeMs > statSync(output).mtimeMs)) {
  mkdirSync(path('bin/'), { recursive: true })
  const object = path('bin/guard.o')
  const run = (...args) => execFileSync('xcrun', args, { stdio: 'inherit' })
  run('clang', '-c', '-O2', '-fobjc-arc', '-fobjc-arc-exceptions', ...target, '-o', object, sources[1])
  run('swiftc', '-O', '-suppress-warnings', ...target, '-import-objc-header', sources[2], '-o', output, sources[0], object)
  rmSync(object)
}
