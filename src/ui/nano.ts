interface Word {
  root: Element
  start: number
  end: number
  begin: number
  dots: Float32Array
}

const FLY = 0.46
const SETTLE = 0.16
const STAGGER = 0.12
const GAP = 0.024
const BACKLOG = 0.7
const BUDGET = 14_000
const GRAIN = 1.5
const FIELDS = 5
const NAME = 'nano'

export class Nano {
  private canvas: HTMLCanvasElement
  private ground: HTMLElement
  private ctx: CanvasRenderingContext2D
  private plate = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  private observer: ResizeObserver
  private seen = new WeakMap<Element, string>()
  private words: Word[] = []
  private dots = 0
  private cursor = 0
  private frame = 0
  private rescue = 0
  private width = 0
  private height = 0

  constructor(canvas: HTMLCanvasElement, ground: HTMLElement) {
    this.canvas = canvas
    this.ground = ground
    this.ctx = canvas.getContext('2d')!
    for (const el of this.texts()) this.seen.set(el, el.textContent!)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.resize()
  }

  destroy() {
    this.observer.disconnect()
    this.clear()
  }

  feed() {
    if (document.visibilityState !== 'visible') {
      for (const el of this.texts().slice(-2)) this.seen.set(el, el.textContent!)
      return
    }
    for (const el of this.texts().slice(-2)) {
      const text = el.textContent!
      const known = this.seen.get(el) ?? ''
      this.seen.set(el, text)
      if (text === known) continue
      if (text.startsWith(known)) this.assemble(el, known.length)
      else this.mend(el, known, text)
    }
    if (!this.words.length) return
    this.hide(performance.now() / 1000)
    this.frame ||= requestAnimationFrame(t => this.tick(t / 1000))
    clearTimeout(this.rescue)
    this.rescue = window.setTimeout(() => this.clear(), 2200)
  }

  private mend(root: Element, known: string, text: string) {
    let same = 0
    while (same < known.length && known[same] === text[same]) same++
    const kept: Word[] = []
    let start = Infinity
    let begin = Infinity
    for (const word of this.words) {
      if (word.root !== root || word.end <= same) {
        kept.push(word)
        continue
      }
      start = Math.min(start, word.start)
      begin = Math.min(begin, word.begin)
      this.dots -= word.dots.length / FIELDS
    }
    this.words = kept
    if (start < Infinity) this.assemble(root, start, begin)
    else this.assemble(root, Math.min(known.length, text.length))
  }

  private texts() {
    return [...this.ground.querySelectorAll('.said > .markdown')]
  }

  private clear() {
    cancelAnimationFrame(this.frame)
    clearTimeout(this.rescue)
    this.frame = 0
    this.words = []
    this.dots = 0
    CSS.highlights.delete(NAME)
    this.ctx.clearRect(0, 0, this.width, this.height)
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
  }

  private assemble(root: Element, from: number, begin?: number) {
    const view = this.canvas.getBoundingClientRect()
    const base = this.ground.getBoundingClientRect()
    const found: { start: number; text: string; rect: DOMRect; font: string }[] = []
    const range = document.createRange()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let offset = 0
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const end = offset + node.length
      if (end > from) {
        const style = getComputedStyle(node.parentElement!)
        const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        for (const match of node.data.slice(Math.max(0, from - offset)).matchAll(/\S+/g)) {
          const at = Math.max(0, from - offset) + match.index
          range.setStart(node, at)
          range.setEnd(node, at + match[0].length)
          const rect = range.getClientRects()[0]
          if (rect?.width && rect.bottom > view.top && rect.top < view.bottom)
            found.push({ start: offset + at, text: match[0], rect, font })
        }
      }
      offset = end
    }
    if (!found.length) return

    const left = Math.min(...found.map(w => w.rect.left)) - 2
    const top = Math.min(...found.map(w => w.rect.top)) - 2
    const right = Math.min(view.right, Math.max(...found.map(w => w.rect.right))) + 2
    const bottom = Math.max(...found.map(w => w.rect.bottom)) + 2
    const scale = 2
    const w = Math.ceil((right - left) * scale)
    const h = Math.ceil((bottom - top) * scale)
    const { plate } = this
    plate.canvas.width = w
    plate.canvas.height = h
    plate.setTransform(scale, 0, 0, scale, 0, 0)
    for (const { text, rect, font } of found) {
      plate.font = font
      plate.fillText(text, rect.left - left, rect.top - top + plate.measureText(text).fontBoundingBoxAscent)
    }
    const { data } = plate.getImageData(0, 0, w, h)

    const now = performance.now() / 1000
    this.cursor = begin ?? Math.max(now, this.cursor)
    const gap = Math.min(GAP, Math.max(0, now + BACKLOG - this.cursor) / found.length)
    const letters = found.reduce((n, f) => n + f.text.length, 0)
    const keep = Math.min(1, Math.max(0, BUDGET - this.dots) / (letters * 22))
    for (const { start, text, rect } of found) {
      const dots: number[] = []
      for (let y = rect.top; y < rect.bottom; y += GRAIN)
        for (let x = rect.left; x < Math.min(rect.right, right); x += GRAIN) {
          const pixel = (Math.floor((y - top) * scale) * w + Math.floor((x - left) * scale)) * 4 + 3
          if (data[pixel] < 110 || (keep < 1 && Math.random() > keep)) continue
          const angle = Math.random() * Math.PI * 2
          const reach = 10 + Math.random() ** 2 * 62
          dots.push(x - base.left, y - base.top, Math.cos(angle) * reach + 16, Math.sin(angle) * reach * 0.7 + 12, Math.random() * STAGGER)
        }
      this.words.push({ root, start, end: start + text.length, begin: this.cursor, dots: Float32Array.from(dots) })
      this.dots += dots.length / FIELDS
      this.cursor += gap
    }
  }

  private hide(now: number) {
    const firsts = new Map<Element, number>()
    for (const word of this.words)
      if (now < word.begin + FLY + STAGGER) firsts.set(word.root, Math.min(firsts.get(word.root) ?? Infinity, word.start))
    const ranges: Range[] = []
    for (const [root, start] of firsts) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let offset = 0
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (offset + node.length > start) {
          const range = document.createRange()
          range.setStart(node, start - offset)
          range.setEnd(root, root.childNodes.length)
          ranges.push(range)
          break
        }
        offset += node.length
      }
    }
    if (ranges.length) CSS.highlights.set(NAME, new Highlight(...ranges))
    else CSS.highlights.delete(NAME)
  }

  private tick(now: number) {
    this.frame = 0
    const life = FLY + STAGGER + SETTLE
    this.words = this.words.filter(w => {
      const alive = w.root.isConnected && now < w.begin + life
      if (!alive) this.dots -= w.dots.length / FIELDS
      return alive
    })
    if (!this.words.length) return this.clear()
    this.hide(now)
    const { ctx } = this
    const view = this.canvas.getBoundingClientRect()
    const base = this.ground.getBoundingClientRect()
    const ox = base.left - view.left
    const oy = base.top - view.top
    ctx.clearRect(0, 0, this.width, this.height)
    ctx.fillStyle = getComputedStyle(this.canvas).color
    for (const { begin, dots } of this.words) {
      const age = now - begin
      if (age <= 0) continue
      const gone = Math.max(0, age - FLY - STAGGER) / SETTLE
      ctx.globalAlpha = Math.min(1, age / 0.14) * (1 - gone)
      for (let i = 0; i < dots.length; i += FIELDS) {
        const t = Math.min(1, Math.max(0, (age - dots[i + 4]) / FLY))
        const away = (1 - t) ** 3
        const turn = away * 1.9
        const cos = Math.cos(turn) * away
        const sin = Math.sin(turn) * away
        const dx = dots[i + 2]
        const dy = dots[i + 3]
        ctx.fillRect(ox + dots[i] + dx * cos - dy * sin, oy + dots[i + 1] + dx * sin + dy * cos, 1.25, 1.25)
      }
    }
    ctx.globalAlpha = 1
    this.frame = requestAnimationFrame(t => this.tick(t / 1000))
  }
}

export const canAssemble = () => 'highlights' in CSS && !matchMedia('(prefers-reduced-motion: reduce)').matches
