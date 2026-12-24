import type { AgentId } from '../agents/types.ts'

export type Variant = 'stage' | 'band'
type Field = (x: number, y: number) => number

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const ease = (t: number) => 1 - (1 - t) ** 4

const box = (x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number) => {
  const qx = Math.abs(x - cx) - hw + r
  const qy = Math.abs(y - cy) - hh + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

const segment = (x: number, y: number, ax: number, ay: number, bx: number, by: number) => {
  const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2))
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))
}

const RAYS = [0.98, 0.8, 0.92, 0.74, 1, 0.82, 0.9, 0.78, 0.96, 0.76, 0.94, 0.84].map((length, i) => {
  const a = ((i + 0.5) / 12) * Math.PI * 2
  return [Math.cos(a) * length, Math.sin(a) * length]
})

export type Figure = AgentId | 'terminal' | 'ide'

export const FIGURES: Record<Figure, Field> = {
  terminal: (x, y) =>
    Math.min(
      Math.abs(box(x, y, 0, 0, 1.08, 0.8, 0.16)) - 0.065,
      segment(x, y, -0.62, -0.36, -0.22, 0) - 0.1,
      segment(x, y, -0.22, 0, -0.62, 0.36) - 0.1,
      box(x, y, 0.3, 0.38, 0.34, 0.09, 0.02),
    ),
  ide: (x, y) => {
    const side = Math.abs(x)
    return Math.min(
      segment(side, y, 0.56, -0.52, 1.06, 0) - 0.12,
      segment(side, y, 1.06, 0, 0.56, 0.52) - 0.12,
      segment(x, y, 0.2, -0.78, -0.2, 0.78) - 0.12,
    )
  },
  claude: (x, y) => {
    let d = Math.hypot(x, y) - 0.2
    for (const [rx, ry] of RAYS) d = Math.min(d, segment(x, y, 0, 0, rx, ry) - 0.075)
    return d
  },
  codex: (x, y) =>
    Math.min(
      segment(x, y, -0.86, -0.62, -0.2, 0) - 0.15,
      segment(x, y, -0.2, 0, -0.86, 0.62) - 0.15,
      box(x, y, 0.5, 0.62, 0.42, 0.15, 0.02),
    ),
  antigravity: (x, y) => {
    const legs = Math.abs(x) * 0.98
    const arch = 0.86 - 1.72 * Math.exp(-((legs / 0.46) ** 2) * 0.9)
    const slope = Math.hypot(1, (3.1 * legs * Math.exp(-((legs / 0.46) ** 2) * 0.9)) / 0.2116)
    return Math.max(Math.abs(y - arch - 0.02) / slope - 0.16, Math.abs(y + 0.06) - 0.86, Math.abs(x) - 0.88 + (0.8 - y) * 0.5)
  },
  copilot: (x, y) => {
    const head = box(x, y, 0, 0.12, 0.9, 0.62, 0.42)
    const lens = Math.min(box(x, y, -0.4, -0.3, 0.42, 0.4, 0.26), box(x, y, 0.4, -0.3, 0.42, 0.4, 0.26))
    const glass = Math.min(box(x, y, -0.4, -0.32, 0.24, 0.22, 0.14), box(x, y, 0.4, -0.32, 0.24, 0.22, 0.14))
    const eyes = Math.min(box(x, y, -0.26, 0.36, 0.09, 0.19, 0.09), box(x, y, 0.26, 0.36, 0.09, 0.19, 0.09))
    return Math.max(Math.min(head, lens), -glass, -eyes)
  },
}

const STEP = 4

export class Engraving {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private variant: Variant
  private observer: ResizeObserver
  private width = 0
  private height = 0
  private rows = 0
  private cols = 0
  private pitch = 0
  private figure: Figure
  private from: Float32Array = new Float32Array()
  private to: Float32Array = new Float32Array()
  private morph = 1
  private reveal = 0
  private running = false
  private energy = 0
  private pointer = { x: 0, y: 0, on: false, power: 0 }
  private frame = 0
  private last = 0
  private time = 0
  private still = matchMedia('(prefers-reduced-motion: reduce)')

  constructor(canvas: HTMLCanvasElement, variant: Variant, figure: Figure) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.variant = variant
    this.figure = figure
    if (variant === 'band' || this.still.matches) this.reveal = 1
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
  }

  setFigure(figure: Figure) {
    if (figure === this.figure) return
    const now = new Float32Array(this.to.length)
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c
        now[i] = this.from[i] + (this.to[i] - this.from[i]) * this.front(c, r)
      }
    this.from = now
    this.figure = figure
    this.to = this.sample(figure)
    this.morph = this.still.matches ? 1 : 0
    this.wake()
  }

  setRunning(running: boolean) {
    this.running = running
    this.wake()
  }

  point(x: number, y: number, on: boolean) {
    if (this.still.matches) return
    this.pointer = { ...this.pointer, x, y, on }
    this.wake()
  }

  refresh() {
    this.wake()
  }

  private front(c: number, r: number) {
    if (this.morph >= 1) return 1
    const at = c / this.cols + Math.abs(r / this.rows - 0.5) * 0.35
    return smooth(0, 0.22, this.morph * 1.45 - at)
  }

  private sample(figure: Figure) {
    const out = new Float32Array(this.rows * this.cols)
    if (this.variant === 'band') return out
    const field = FIGURES[figure]
    const size = Math.min(this.height * 0.4, this.width * 0.36)
    const soft = (this.pitch / size) * 0.45
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const x = (c * STEP - this.width / 2) / size
        const y = ((r + 0.5) * this.pitch - this.height / 2) / size
        out[r * this.cols + c] = Math.abs(x) > 1.3 || Math.abs(y) > 1.2 ? 0 : smooth(soft, -soft, field(x, y))
      }
    return out
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    const ratio = Math.min(devicePixelRatio || 1, 2)
    this.canvas.width = Math.round(w * ratio)
    this.canvas.height = Math.round(h * ratio)
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.width = w
    this.height = h
    this.rows = this.variant === 'band' ? 9 : Math.max(8, Math.round(h / 12))
    this.pitch = h / this.rows
    this.cols = Math.ceil(w / STEP) + 2
    this.to = this.sample(this.figure)
    this.from = this.to.slice()
    this.morph = 1
    this.draw()
    this.wake()
  }

  private wake() {
    if (!this.frame) {
      this.last = 0
      this.frame = requestAnimationFrame(t => this.tick(t))
    }
  }

  private tick(now: number) {
    this.frame = 0
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60
    this.last = now
    this.time += dt
    const calm = this.still.matches
    this.morph = Math.min(1, this.morph + dt / 1.1)
    this.reveal = Math.min(1, this.reveal + dt / 1.5)
    const wanted = this.running && !calm ? 1 : 0
    this.energy += (wanted - this.energy) * Math.min(1, dt * 4)
    this.pointer.power += ((this.pointer.on ? 1 : 0) - this.pointer.power) * Math.min(1, dt * 7)
    this.draw()
    const settled =
      this.morph >= 1 &&
      this.reveal >= 1 &&
      Math.abs(this.energy - wanted) < 0.004 &&
      Math.abs(this.pointer.power - (this.pointer.on ? 1 : 0)) < 0.004
    if (!settled || wanted) this.frame = requestAnimationFrame(t => this.tick(t))
  }

  private draw() {
    const { ctx, width, height, rows, cols, pitch, time, energy, pointer } = this
    if (!rows) return
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = getComputedStyle(this.canvas).color
    const band = this.variant === 'band'
    const thin = band ? 1 : 1.1
    const thick = pitch * (band ? 0.78 : 0.84)
    const top = new Float32Array(cols)
    const bottom = new Float32Array(cols)
    const bumping = this.morph < 1 && !band
    for (let r = 0; r < rows; r++) {
      const base = (r + 0.5) * pitch
      const delay = band ? 0 : Math.abs(r / rows - 0.5) * 0.5
      const drawn = ease(clamp((this.reveal * 1.5 - delay) / 1)) * (width + STEP)
      const end = Math.min(cols, Math.ceil(drawn / STEP) + 1)
      if (end < 2) continue
      const middle = 1 - Math.abs((r + 0.5) / rows - 0.5) * 2
      for (let c = 0; c < end; c++) {
        const x = c * STEP
        const i = r * cols + c
        const f = this.front(c, r)
        let ink = this.from[i] + (this.to[i] - this.from[i]) * f
        let y = base
        if (bumping) {
          const wave = f * (1 - f) * 4
          ink = Math.max(ink, wave * 0.55)
          y += wave * Math.sin(r * 0.9 + this.morph * 14) * pitch * 0.55
        }
        if (energy > 0.003) {
          if (band) {
            const a = Math.sin(x * 0.012 - time * 3.1 + r * 0.5) * Math.sin(x * 0.0043 + time * 0.9)
            const p = Math.max(0, Math.sin(x * 0.021 - time * 4.6 - r * 0.72)) ** 4
            y += a * pitch * 2.1 * energy * middle
            ink = Math.max(ink, p * energy * (0.3 + middle * 0.7))
          } else y += Math.sin(x * 0.014 - time * 2.4 + r * 0.34) * pitch * 0.34 * energy
        }
        if (pointer.power > 0.003) {
          const dx = (x - pointer.x) / 120
          const dy = (base - pointer.y) / 82
          const near = Math.exp(-(dx * dx + dy * dy)) * pointer.power
          y += Math.sign(dy || 1) * near * Math.min(1, Math.abs(dy) * 1.6) * pitch * 1.5
        }
        const half = (thin + (thick - thin) * ink) / 2
        top[c] = y - half
        bottom[c] = y + half
      }
      const limit = Math.min(width, drawn)
      ctx.beginPath()
      ctx.moveTo(0, top[0])
      for (let c = 1; c < end; c++) ctx.lineTo(Math.min(c * STEP, limit), top[c])
      for (let c = end - 1; c >= 0; c--) ctx.lineTo(Math.min(c * STEP, limit), bottom[c])
      ctx.closePath()
      ctx.fill()
    }
  }
}
