import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const [out, shape] = process.argv.slice(2)
const full = shape === 'full'
const N = 1024
const SUB = 4
const TILE = { from: 100, to: 924, radius: 185 }
const PITCH = 62
const BAR = 44
const TOP = 512 - (8 * PITCH + BAR) / 2
const LEAN = 37 / BAR
const ROWS = [
  [[290, 610]],
  [[290, 690]],
  [[290, 430], [580, 730]],
  [[290, 430], [580, 730]],
  [[290, 690]],
  [[290, 610]],
  [[290, 430], [478, 628, LEAN]],
  [[290, 430], [530, 680, LEAN]],
  [[290, 430], [582, 732, LEAN]],
]

const inTile = (x, y) => {
  if (full) return true
  const reach = (TILE.to - TILE.from) / 2 - TILE.radius
  const dx = Math.max(Math.abs(x - 512) - reach, 0)
  const dy = Math.max(Math.abs(y - 512) - reach, 0)
  return Math.hypot(dx, dy) <= TILE.radius
}

const inLetter = (x, y) => {
  const row = Math.floor((y - TOP) / PITCH)
  const down = y - TOP - row * PITCH
  if (!ROWS[row] || down > BAR) return false
  return ROWS[row].some(([from, to, lean = 0]) => x >= from - 11 + lean * down && x <= to - 11 + lean * down)
}

const raw = Buffer.alloc(N * (N * 4 + 1))
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    let tile = 0
    let white = 0
    for (let k = 0; k < SUB * SUB; k++) {
      const x = i + ((k % SUB) + 0.5) / SUB
      const y = j + (Math.floor(k / SUB) + 0.5) / SUB
      if (!inTile(x, y)) continue
      tile++
      if (inLetter(x, y)) white++
    }
    const at = j * (N * 4 + 1) + 1 + i * 4
    raw.fill(tile ? Math.round((255 * white) / tile) : 0, at, at + 3)
    raw[at + 3] = Math.round((255 * tile) / SUB ** 2)
  }

const table = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
const crc = bytes => ~bytes.reduce((c, b) => table[(c ^ b) & 255] ^ (c >>> 8), ~0) >>> 0
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const box = Buffer.alloc(body.length + 8)
  box.writeUInt32BE(data.length)
  body.copy(box, 4)
  box.writeUInt32BE(crc(body), body.length + 4)
  return box
}
const head = Buffer.alloc(13)
head.writeUInt32BE(N)
head.writeUInt32BE(N, 4)
head.set([8, 6], 8)
const parts = [chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...parts]))
