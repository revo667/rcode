import { levels } from '../voice.ts'

const ROWS = 13
const STEP = 5
const SPEED = 420
const TRACE = 256
const TICK = 1 / 60

export class Waves {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private observer: ResizeObserver
  private width = 0
  private height = 0
  private mine = new Float32Array(TRACE)
  private theirs = new Float32Array(TRACE)
  private head = 0
  private inside = 0
  private outside = 0
  private carry = 0
  private time = 0
  private last = 0
  private frame = 0
  private moving = true
  private still = matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.frame = requestAnimationFrame(t => this.tick(t))
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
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
    this.draw()
  }

  private tick(now: number) {
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : TICK
    this.last = now
    this.time += dt
    const heard = now - levels.inAt < 160 ? levels.in : 0
    const said = now - levels.outAt < 160 ? levels.out : 0
    this.inside += (heard - this.inside) * Math.min(1, dt * 18)
    this.outside += (said - this.outside) * Math.min(1, dt * 18)
    this.carry += dt
    while (this.carry >= TICK) {
      this.carry -= TICK
      this.head = (this.head + 1) % TRACE
      this.mine[this.head] = this.inside < 0.02 ? 0 : this.inside
      this.theirs[this.head] = this.outside < 0.02 ? 0 : this.outside
    }
    const moving = this.mine.some(Boolean) || this.theirs.some(Boolean)
    if (moving || this.moving) this.draw()
    this.moving = moving
    this.frame = requestAnimationFrame(t => this.tick(t))
  }

  private past(trace: Float32Array, distance: number) {
    const back = distance / SPEED / TICK
    const i = Math.floor(back)
    if (i + 1 >= TRACE) return 0
    const a = trace[(this.head - i + TRACE) % TRACE]
    const b = trace[(this.head - i - 1 + TRACE) % TRACE]
    return a + (b - a) * (back - i)
  }

  private draw() {
    const { ctx, width, height, time } = this
    if (!width) return
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = getComputedStyle(this.canvas).color
    const pitch = height / ROWS
    const cols = Math.ceil(width / STEP) + 1
    const power = new Float32Array(cols)
    const phase = new Float32Array(cols)
    for (let c = 0; c < cols; c++) {
      const x = Math.min(width, c * STEP)
      const fromMe = this.past(this.mine, width - x) * (0.35 + (0.65 * x) / width)
      const fromAgent = this.past(this.theirs, x) * (0.35 + 0.65 * (1 - x / width))
      power[c] = Math.max(fromMe, fromAgent)
      phase[c] = (fromMe > fromAgent ? x : -x) * 0.045
    }
    for (let r = 0; r < ROWS; r++) {
      const base = (r + 0.5) * pitch
      const centre = 1 - Math.abs((r + 0.5) / ROWS - 0.5) * 2
      ctx.beginPath()
      const under: number[] = []
      for (let c = 0; c < cols; c++) {
        const x = Math.min(width, c * STEP)
        const force = power[c] * centre
        const sway = this.still ? 0 : Math.sin(phase[c] + time * 7 + r * 0.55) * force * pitch * 1.5
        const half = (1 + force * pitch * 0.92) / 2
        const y = base + sway
        if (c) ctx.lineTo(x, y - half)
        else ctx.moveTo(x, y - half)
        under.push(y + half)
      }
      for (let c = cols - 1; c >= 0; c--) ctx.lineTo(Math.min(width, c * STEP), under[c])
      ctx.closePath()
      ctx.fill()
    }
  }
}
