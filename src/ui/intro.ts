import source from '../assets/intro.bin?url'

const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D before;
uniform sampler2D after;
uniform vec2 view;
uniform vec2 grid;
uniform float blend;
uniform float enter;
uniform float leave;
uniform float paper;
out vec4 color;

float noise(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  float pitch = max(view.x / grid.x, view.y / grid.y);
  vec2 at = vec2(gl_FragCoord.x, view.y - gl_FragCoord.y) - view * 0.5;
  vec2 cell = floor(at / pitch + grid * 0.5);
  vec2 local = (at / pitch + grid * 0.5) - cell - 0.5;
  ivec2 texel = ivec2(clamp(cell, vec2(0.0), grid - 1.0));
  float size = mix(texelFetch(before, texel, 0).r, texelFetch(after, texel, 0).r, blend);
  size = mix(size, sqrt(1.0 - size * size), paper) * enter;
  float spread = length((cell - grid * 0.5) / grid.y);
  float order = clamp(spread * 0.62 + noise(cell) * 0.16, 0.0, 1.0);
  float hole = smoothstep(order * 0.62, order * 0.62 + 0.38, leave);
  float soft = 0.75 / pitch;
  float distance = length(local);
  float radius = 0.47 * size * (1.0 - hole);
  float ink = (1.0 - smoothstep(radius - soft, radius + soft, distance)) * smoothstep(0.02, 0.16, size);
  float open = hole <= 0.0 ? 0.0 : 1.0 - smoothstep(hole * 0.78 - soft, hole * 0.78 + soft, distance);
  float tone = mix(ink, 1.0 - ink, paper);
  float alpha = 1.0 - open;
  color = vec4(vec3(tone) * alpha, alpha);
}`

interface Clip {
  width: number
  height: number
  frames: number
  fps: number
  data: Uint8Array
}

async function loadClip(): Promise<Clip> {
  const response = await fetch(source)
  const stream = response.body!.pipeThrough(new DecompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  const head = new DataView(bytes.buffer)
  const width = head.getUint16(0, true)
  const height = head.getUint16(2, true)
  const frames = head.getUint16(4, true)
  const scale = 255 / bytes[7]
  const size = width * height
  const data = new Uint8Array(frames * size)
  const level = new Uint8Array(size)
  for (let i = 0; i < data.length; i++) {
    const cell = i % size
    level[cell] += bytes[8 + i]
    data[i] = level[cell] * scale
  }
  return { width, height, frames, fps: bytes[6], data }
}

function program(gl: WebGL2RenderingContext) {
  const p = gl.createProgram()
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    gl.attachShader(p, shader)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('the intro shader did not compile')
  return p
}

const ENTER = 0.7
const LEAVE = 1.1

export async function playIntro(canvas: HTMLCanvasElement, paper: boolean, onLeave: () => void, signal: AbortSignal) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true })
  if (!gl) return
  const clip = await loadClip()
  if (signal.aborted) return
  const p = program(gl)
  gl.useProgram(p)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const corner = gl.getAttribLocation(p, 'corner')
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  const uniform = (name: string) => gl.getUniformLocation(p, name)
  const names = { view: uniform('view'), blend: uniform('blend'), enter: uniform('enter'), leave: uniform('leave') }
  gl.uniform1i(uniform('before'), 0)
  gl.uniform1i(uniform('after'), 1)
  gl.uniform2f(uniform('grid'), clip.width, clip.height)
  gl.uniform1f(uniform('paper'), paper ? 1 : 0)
  const size = clip.width * clip.height
  const held = [-1, -1]
  for (const unit of [0, 1]) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, clip.width, clip.height, 0, gl.RED, gl.UNSIGNED_BYTE, null)
  }
  const show = (unit: number, frame: number) => {
    if (held[unit] === frame) return
    held[unit] = frame
    gl.activeTexture(gl.TEXTURE0 + unit)
    const pixels = clip.data.subarray(frame * size, (frame + 1) * size)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, clip.width, clip.height, gl.RED, gl.UNSIGNED_BYTE, pixels)
  }

  let skipped = false
  const skip = () => (skipped = true)
  const stop = new AbortController()
  addEventListener('keydown', skip, { signal: stop.signal })
  addEventListener('pointerdown', skip, { signal: stop.signal })

  await new Promise<void>(done => {
    let start = 0
    let leaving = 0
    const length = clip.frames / clip.fps
    const draw = (now: number) => {
      if (signal.aborted) return done()
      start ||= now
      const time = (now - start) / 1000
      if (!leaving && (skipped || time >= length - LEAVE * 0.5)) {
        leaving = now
        onLeave()
      }
      const ratio = Math.min(devicePixelRatio || 1, 2)
      const w = Math.round(canvas.clientWidth * ratio)
      const h = Math.round(canvas.clientHeight * ratio)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }
      const position = Math.min(time * clip.fps, clip.frames - 1)
      const frame = Math.floor(position)
      show(0, frame)
      show(1, Math.min(frame + 1, clip.frames - 1))
      const leave = leaving ? (now - leaving) / 1000 / LEAVE : 0
      gl.uniform2f(names.view, w, h)
      gl.uniform1f(names.blend, position - frame)
      gl.uniform1f(names.enter, Math.min(1, time / ENTER))
      gl.uniform1f(names.leave, Math.min(1, leave))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (leave >= 1) done()
      else requestAnimationFrame(draw)
    }
    requestAnimationFrame(draw)
  })
  stop.abort()
  gl.getExtension('WEBGL_lose_context')?.loseContext()
}
