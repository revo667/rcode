export type Weather = 'light' | 'heavy' | 'frozen'

interface Drop {
  x: number
  y: number
  depth: number
}

interface Splash {
  x: number
  y: number
  age: number
  force: number
}

interface Ledge {
  left: number
  right: number
  top: number
}

const SPLASH = 0.42
const PATIENCE = 45_000
const COLUMN = 392
const LEDGES = '.user, .ask, .failure'

export class Rain {
  private canvas: HTMLCanvasElement
  private scene: HTMLElement
  private ctx: CanvasRenderingContext2D
  private observer: ResizeObserver
  private control = new AbortController()
  private width = 0
  private height = 0
  private drops: Drop[] = []
  private splashes: Splash[] = []
  private ledges: Ledge[] = []
  private stale = true
  private weather: Weather = 'light'
  private speed = 1
  private density = 0
  private active = performance.now()
  private frame = 0
  private last = 0

  constructor(canvas: HTMLCanvasElement, scene: HTMLElement) {
    this.canvas = canvas
    this.scene = scene
    this.ctx = canvas.getContext('2d')!
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.observer.observe(scene.firstElementChild!)
    const { signal } = this.control
    const stir = () => {
      this.active = performance.now()
      this.wake()
    }
    for (const name of ['pointermove', 'keydown', 'focus']) addEventListener(name, stir, { signal, passive: true })
    scene.addEventListener(
      'scroll',
      () => {
        this.stale = true
        stir()
      },
      { signal, passive: true },
    )
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.control.abort()
  }

  setWeather(weather: Weather) {
    this.weather = weather
    this.active = performance.now()
    this.wake()
  }

  refresh() {
    this.wake()
  }

  private resize() {
    this.stale = true
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (w && h && (w !== this.width || h !== this.height)) {
      const ratio = Math.min(devicePixelRatio || 1, 2)
      this.canvas.width = Math.round(w * ratio)
      this.canvas.height = Math.round(h * ratio)
      this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      this.width = w
      this.height = h
      this.drops = this.drops.filter(d => d.x < w)
      this.draw()
    }
    this.wake()
  }

  private survey() {
    this.stale = false
    const origin = this.canvas.getBoundingClientRect()
    this.ledges = []
    for (const el of this.scene.querySelectorAll(LEDGES)) {
      const r = el.getBoundingClientRect()
      const top = r.top - origin.top
      if (top > 0 && top < this.height) this.ledges.push({ left: r.left - origin.left + 8, right: r.right - origin.left - 8, top })
    }
  }

  private wake() {
    if (this.frame) return
    this.last = 0
    this.frame = requestAnimationFrame(t => this.tick(t))
  }

  private tick(now: number) {
    this.frame = 0
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60
    this.last = now
    if (!this.width) return
    if (this.stale) this.survey()
    const frozen = this.weather === 'frozen'
    const heavy = this.weather === 'heavy'
    const watched = document.hasFocus() && now - this.active < PATIENCE
    const density = heavy ? 1 : watched ? 0.4 : 0
    const speed = frozen ? 0 : heavy ? 1.2 : 0.85
    this.speed += (speed - this.speed) * Math.min(1, dt * 3.5)
    if (!frozen) {
      this.density += (density - this.density) * Math.min(1, dt * 1.6)
      const wanted = Math.round((this.width * this.height * this.density) / 5200)
      if (this.drops.length < wanted) {
        const births = Math.min(wanted - this.drops.length, Math.ceil(wanted * dt * 2.4))
        for (let i = 0; i < births; i++) this.drops.push(this.born())
      }
      this.fall(dt, wanted)
    }
    for (const s of this.splashes) s.age += dt
    this.splashes = this.splashes.filter(s => s.age < SPLASH)
    this.draw()
    const resting = frozen ? this.speed < 0.01 : !density && !this.drops.length
    if (!resting || this.splashes.length) this.frame = requestAnimationFrame(t => this.tick(t))
  }

  private born(): Drop {
    return { x: Math.random() * this.width, y: -Math.random() * this.height * 0.5, depth: Math.random() ** 1.6 }
  }

  private fall(dt: number, wanted: number) {
    const kept: Drop[] = []
    for (const drop of this.drops) {
      const from = drop.y
      drop.y += (340 + drop.depth * 620) * this.speed * dt
      let ground = this.height
      for (const l of this.ledges)
        if (from <= l.top && drop.y > l.top && drop.x > l.left && drop.x < l.right) ground = Math.min(ground, l.top)
      if (drop.y < ground) {
        kept.push(drop)
        continue
      }
      this.splashes.push({ x: drop.x, y: ground, age: 0, force: 0.35 + drop.depth * 0.65 })
      if (kept.length < wanted) kept.push(Object.assign(drop, this.born()))
    }
    this.drops = kept
  }

  private shade(x: number) {
    const half = Math.min(COLUMN, this.width / 2 - 40)
    const out = (Math.abs(x - this.width / 2) - half) / 70
    return 0.24 + 0.76 * Math.min(1, Math.max(0, out))
  }

  private draw() {
    const { ctx, width, height } = this
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = getComputedStyle(this.canvas).color
    for (const { x, y, depth } of this.drops) {
      const length = 12 + depth * 46
      const thick = 1 + depth * 0.9
      const shade = this.shade(x) * (0.22 + depth * 0.6)
      for (let part = 0; part < 4; part++) {
        ctx.globalAlpha = shade * (1 - part * 0.27)
        ctx.fillRect(x, y - (length * (part + 1)) / 4, thick, length / 4)
      }
    }
    for (const { x, y, age, force } of this.splashes) {
      const t = age / SPLASH
      const reach = 3 + 20 * force * (1 - (1 - t) ** 2)
      const dash = 9 * force * (1 - t) + 1
      ctx.globalAlpha = (1 - t) * (0.35 + 0.55 * this.shade(x)) * (0.4 + force * 0.6)
      ctx.fillRect(x - reach - dash, y - 1.5, dash, 1.5)
      ctx.fillRect(x + reach, y - 1.5, dash, 1.5)
      const hop = Math.sin(Math.min(1, t * 1.25) * Math.PI) * 13 * force
      ctx.fillRect(x - reach * 0.45, y - 2 - hop, 1.5, 3)
      ctx.fillRect(x + reach * 0.55, y - 2 - hop * 0.7, 1.5, 3)
    }
    ctx.globalAlpha = 1
  }
}
