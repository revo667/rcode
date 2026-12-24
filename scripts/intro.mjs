import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const [input, output, cols = '224', levels = '28'] = process.argv.slice(2)
const FPS = 15
const w = Number(cols)
const h = Math.round((w * 9) / 16 / 2) * 2
const max = Number(levels) - 1
const raw = execFileSync(
  'ffmpeg',
  ['-v', 'error', '-i', input, '-vf', `hqdn3d=4:3:9:9,fps=${FPS},scale=${w}:${h}:flags=area,unsharp=5:5:1.1,format=gray`, '-f', 'rawvideo', '-'],
  { maxBuffer: 1 << 28 },
)
const size = w * h
const frames = Math.floor(raw.length / size)
const curve = Uint8Array.from({ length: 256 }, (_, v) => {
  const x = Math.min(1, Math.max(0, (v / 255 - 0.05) / 0.72))
  return Math.round(x ** 0.54 * max)
})
const out = Buffer.alloc(8 + frames * size)
out.writeUInt16LE(w, 0)
out.writeUInt16LE(h, 2)
out.writeUInt16LE(frames, 4)
out[6] = FPS
out[7] = max
for (let f = 0; f < frames; f++)
  for (let i = 0; i < size; i++) {
    const now = curve[raw[f * size + i]]
    const before = f ? curve[raw[(f - 1) * size + i]] : 0
    out[8 + f * size + i] = (now - before + 256) & 255
  }
const packed = gzipSync(out, { level: 9 })
writeFileSync(output, packed)
console.log(`${w}x${h}, ${frames} kare, ${(packed.length / 1024).toFixed(0)} KB`)
