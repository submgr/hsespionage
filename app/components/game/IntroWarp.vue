<script setup lang="ts">
/**
 * Coded "space travel" for the first ~45s of the game intro (replaces the video's own tunnel).
 *
 * Soft, out-of-focus light streaks rush out of a vanishing point (colour fringing, film grain,
 * glowing core, slight spiral like the video's vortex). The intro video keeps playing underneath
 * for its soundtrack; its clock drives this scene, so the beats below stay locked to the music.
 * Around 0:45 the canvas dissolves and the video's own frames take over.
 */
const props = withDefaults(defineProps<{
  /** The intro <video>: source of time (and of the soundtrack). */
  video: HTMLVideoElement | null
  /** Fraction of CSS pixels rendered; the look is soft, so a low value is invisible. */
  renderScale?: number
}>(), {
  renderScale: 0.6,
})

// ── Timeline (seconds of the intro video) ────────────────────────────────
// Audio map: 0–2 opening hit · 2–8.5 quiet · 9.0 music + narrator in · 40–44.4 crescendo ·
// 44.5 drop. At the handoff the video is still a dark navy tunnel with teal/lilac ribbons in a
// tight spiral (it only turns pale ~48s), so the warp ends in exactly that look.
const WARP_HANDOFF_START = 44.2
const WARP_HANDOFF_END = 46.2

type Key = [number, number]

const SPEED: Key[] = [
  [0, 3.2], [1.6, 2.2], [3.2, 0.32], [8.6, 0.42],
  [9.05, 2.6], [10.8, 1.05], [20, 1.15], [30, 1.25], [40, 1.35], [44.3, 3.4], [47, 3.0],
]
const DENSITY: Key[] = [
  [0, 0.6], [3.2, 0.24], [8.6, 0.3], [9.05, 0.72], [40, 0.78], [43.8, 1.0], [45.5, 0.8],
]
const GLOW: Key[] = [
  [0, 0.7], [3.2, 0.35], [8.6, 1.0], [9.3, 0.55], [40, 0.65], [43.4, 1.35], [44.6, 0.45],
]
// 0 cool teal/blue · 1 violet/pink · 2 green/teal · 3 teal/lilac (the video at 0:45)
const PALETTE: Key[] = [
  [0, 0], [17, 0], [23, 1], [29, 1], [34, 2], [40, 2], [44.3, 3],
]
const WHITE: Key[] = [[0, 0], [40, 0], [43.4, 0.22], [44.3, 0.03]]
const TWIST: Key[] = [[0, 0.1], [9, 0.16], [23, 0.3], [34, 0.2], [44.3, 0.55]]
const FLASHES: Array<[t: number, strength: number]> = [[0.02, 0.55], [9.0, 0.85], [44.35, 0.45]]

const smooth = (x: number) => x * x * (3 - 2 * x)

const keyAt = (keys: Key[], t: number) => {
  if (t <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; i += 1) {
    const [t1, v1] = keys[i]
    if (t <= t1) {
      const [t0, v0] = keys[i - 1]
      return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0))
    }
  }
  return keys[keys.length - 1][1]
}

const flashAt = (t: number) => FLASHES.reduce((sum, [t0, s]) => {
  if (t < t0 - 0.05) return sum
  const k = t < t0 ? (t - (t0 - 0.05)) / 0.05 : Math.exp(-(t - t0) / 0.38)
  return sum + s * k
}, 0)

// Distance travelled = ∫ speed dt, tabulated so a seek (skip, debug) lands on the right spot.
const TRAVEL_STEP = 0.02
const TRAVEL_SPAN = 50
const travelTable = (() => {
  const n = Math.ceil(TRAVEL_SPAN / TRAVEL_STEP) + 1
  const table = new Float32Array(n)
  for (let i = 1; i < n; i += 1) {
    table[i] = table[i - 1] + keyAt(SPEED, (i - 0.5) * TRAVEL_STEP) * TRAVEL_STEP * 0.16
  }
  return table
})()

const travelAt = (t: number) => {
  const x = Math.max(0, Math.min(TRAVEL_SPAN, t)) / TRAVEL_STEP
  const i = Math.floor(x)
  const a = travelTable[Math.min(i, travelTable.length - 1)]
  const b = travelTable[Math.min(i + 1, travelTable.length - 1)]
  return a + (b - a) * (x - i)
}

// ── Shader ───────────────────────────────────────────────────────────────
const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uRes;
uniform float uTime, uTravel, uRoll, uTwist, uPalette, uWhite, uFlash, uDensity, uGlow;
uniform vec2 uCenter;

const float TAU = 6.28318530718;

float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }

const vec3 PAL[12] = vec3[12](
  vec3(0.18, 0.90, 0.78), vec3(0.23, 0.42, 1.00), vec3(0.54, 0.36, 1.00),   // cool
  vec3(1.00, 0.23, 0.55), vec3(0.66, 0.33, 0.97), vec3(0.13, 0.83, 0.93),   // violet / pink
  vec3(0.20, 0.83, 0.60), vec3(0.18, 0.83, 0.75), vec3(0.65, 0.95, 0.99),   // green / teal
  vec3(0.28, 0.86, 0.80), vec3(0.74, 0.74, 0.96), vec3(0.62, 0.92, 0.95)    // teal / lilac (video at 0:45)
);

vec3 palColor(float h) {
  float ps = clamp(uPalette, 0.0, 3.0);
  int i0 = int(min(floor(ps), 3.0));
  int i1 = min(i0 + 1, 3);
  float m = smoothstep(0.0, 1.0, fract(ps));
  if (ps >= 3.0) m = 0.0;
  int c = int(h * 2.999);
  return mix(PAL[i0 * 3 + c], PAL[i1 * 3 + c], m);
}

// One streak per angular bin: depth z rushes toward the camera, projected radius = k / z.
// rr holds three radii (red, green, blue) for the colour fringe.
vec3 streak(float id, float bins, float layer, float d, vec3 rr, float speedMul, float len, float widthMul) {
  float hid = mod(id, bins);
  float h1 = hash11(hid * 1.731 + layer * 91.7);
  if (h1 > uDensity) return vec3(0.0);
  float h2 = hash11(hid * 7.13 + layer * 13.1);
  float h3 = hash11(hid * 3.97 + layer * 51.3);
  float h4 = hash11(hid * 11.3 + layer * 7.7);
  d -= (h4 - 0.5) * 0.5;

  float z = 0.03 + fract(h2 - uTravel * speedMul * (0.7 + 0.6 * h3)) * 1.2;
  float head = 0.12 / z;
  float tail = 0.12 / (z + len * (0.6 + 0.8 * h3));
  vec3 body = smoothstep(tail * 0.75, tail, rr) * (1.0 - smoothstep(head, head * 1.12 + 0.02, rr));
  vec3 ramp = mix(vec3(0.25), vec3(1.0), smoothstep(vec3(tail), vec3(head), rr));
  float appear = smoothstep(1.23, 0.85, z);

  // Out of focus near the camera: wider and softer toward the edges of the screen.
  float w = min(0.45, (0.05 + 0.2 * h3) * widthMul * (0.55 + 1.7 * smoothstep(0.05, 1.1, rr.g)));
  float g = exp(-(d * d) / (w * w));
  vec3 col = palColor(fract(h2 * 7.31 + h4));
  return col * g * body * ramp * appear * (0.45 + 0.9 * h4) / (0.6 + 2.0 * w);
}

vec3 layer(float a, vec3 rr, float bins, float layerId, float speedMul, float len, float widthMul) {
  float fa = a / TAU * bins;
  float id = floor(fa);
  float d = fract(fa) - 0.5;
  float side = d > 0.0 ? 1.0 : -1.0;
  return streak(id, bins, layerId, d, rr, speedMul, len, widthMul)
       + streak(id + side, bins, layerId, d - side, rr, speedMul, len, widthMul);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec2 p = uv - uCenter;
  float cr = cos(uRoll), sr = sin(uRoll);
  p = mat2(cr, -sr, sr, cr) * p;
  float r = length(p) + 1e-4;
  float a = atan(p.y, p.x) + uTwist * log(r + 0.03);
  vec3 rr = vec3(r * 0.982, r, r * 1.018);

  vec3 light = vec3(0.0);
  light += layer(a, rr, 34.0, 0.0, 0.85, 0.38, 1.7) * 1.05;
  light += layer(a, rr, 70.0, 1.0, 1.0, 0.26, 0.95) * 0.9;
  light += layer(a + 0.02, rr, 150.0, 2.0, 1.25, 0.12, 0.35) * 0.65;

  // Nebula drifting outward + glowing core.
  float lr = log(r);
  float neb = fbm(vec2(cos(a), sin(a)) * 1.6 + vec2(lr * 1.4 - uTravel * 0.9, lr * 0.6 + uTime * 0.02));
  light += mix(palColor(0.1), palColor(0.6), neb) * pow(neb, 2.6) * 0.55 * smoothstep(0.02, 0.45, r);
  vec3 core = mix(palColor(0.5), vec3(1.0), 0.35);
  light += core * uGlow * (exp(-r * 9.0) * 0.9 + exp(-r * 2.4) * 0.16);

  light *= 1.0 + uWhite * (0.4 + 2.0 * exp(-r * 3.0));
  vec3 col = 1.0 - exp(-light * 1.25);

  vec3 navy = vec3(0.0196, 0.043, 0.118);
  vec3 base = mix(navy, vec3(0.16, 0.2, 0.27), uWhite * 0.2);
  col = base + col * (1.0 - base);
  col += vec3(0.92, 0.96, 1.0) * uFlash * (0.55 + 0.45 * exp(-r * 2.0));

  vec2 q = gl_FragCoord.xy / uRes;
  float vig = pow(16.0 * q.x * q.y * (1.0 - q.x) * (1.0 - q.y), 0.2);
  col *= mix(0.5, 1.0, vig);
  col += (hash21(gl_FragCoord.xy + floor(uTime * 24.0) * vec2(17.3, 41.7)) - 0.5) * 0.07;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`

// ── WebGL plumbing ───────────────────────────────────────────────────────
const canvasRef = ref<HTMLCanvasElement | null>(null)
const failed = ref(false)
const done = ref(false)

let gl: WebGL2RenderingContext | null = null
let program: WebGLProgram | null = null
let raf = 0
let resizeObserver: ResizeObserver | null = null
let uniforms: Record<string, WebGLUniformLocation | null> = {}
let clock = 0
let lastFrame = 0

const compile = (ctx: WebGL2RenderingContext, type: number, src: string) => {
  const shader = ctx.createShader(type)
  if (!shader) throw new Error('shader')
  ctx.shaderSource(shader, src)
  ctx.compileShader(shader)
  if (!ctx.getShaderParameter(shader, ctx.COMPILE_STATUS)) {
    throw new Error(ctx.getShaderInfoLog(shader) || 'compile')
  }
  return shader
}

const init = () => {
  const canvas = canvasRef.value
  if (!canvas) return false
  const ctx = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
  if (!ctx) return false
  try {
    const prog = ctx.createProgram()!
    ctx.attachShader(prog, compile(ctx, ctx.VERTEX_SHADER, VERT))
    ctx.attachShader(prog, compile(ctx, ctx.FRAGMENT_SHADER, FRAG))
    ctx.linkProgram(prog)
    if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) throw new Error(ctx.getProgramInfoLog(prog) || 'link')
    ctx.useProgram(prog)
    const buf = ctx.createBuffer()
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buf)
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), ctx.STATIC_DRAW)
    const loc = ctx.getAttribLocation(prog, 'aPos')
    ctx.enableVertexAttribArray(loc)
    ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0)
    for (const name of ['uRes', 'uTime', 'uTravel', 'uRoll', 'uTwist', 'uPalette', 'uWhite', 'uFlash', 'uDensity', 'uGlow', 'uCenter']) {
      uniforms[name] = ctx.getUniformLocation(prog, name)
    }
    gl = ctx
    program = prog
    return true
  } catch (err) {
    console.warn('[IntroWarp] WebGL unavailable, showing the video instead', err)
    return false
  }
}

const resize = () => {
  const canvas = canvasRef.value
  if (!canvas || !gl) return
  const scale = Math.max(0.25, Math.min(1, props.renderScale))
  const w = Math.max(2, Math.round(canvas.clientWidth * scale))
  const h = Math.max(2, Math.round(canvas.clientHeight * scale))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    gl.viewport(0, 0, w, h)
  }
}

/** Smooth clock that follows the video (currentTime updates in coarse steps). */
const advanceClock = (now: number) => {
  const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0
  lastFrame = now
  const video = props.video
  if (!video) return clock
  const vt = video.currentTime || 0
  if (video.paused || video.readyState < 2) {
    clock = vt
  } else {
    clock += dt
    if (Math.abs(clock - vt) > 0.2) clock = vt
    else clock += (vt - clock) * 0.08
  }
  return clock
}

const frame = (now: number) => {
  raf = 0
  if (!gl || !program || done.value) return
  const t = advanceClock(now)
  const canvas = canvasRef.value!
  const handoff = smooth(Math.max(0, Math.min(1, (t - WARP_HANDOFF_START) / (WARP_HANDOFF_END - WARP_HANDOFF_START))))
  canvas.style.opacity = String(1 - handoff)
  if (handoff >= 1) {
    done.value = true
    return
  }
  resize()
  gl.uniform2f(uniforms.uRes, canvas.width, canvas.height)
  gl.uniform1f(uniforms.uTime, t)
  gl.uniform1f(uniforms.uTravel, travelAt(t))
  gl.uniform1f(uniforms.uRoll, 0.045 * t + 0.16 * Math.sin(t * 0.21))
  gl.uniform1f(uniforms.uTwist, keyAt(TWIST, t) + 0.05 * Math.sin(t * 0.37))
  gl.uniform1f(uniforms.uPalette, keyAt(PALETTE, t))
  gl.uniform1f(uniforms.uWhite, keyAt(WHITE, t))
  gl.uniform1f(uniforms.uFlash, Math.min(1, flashAt(t)))
  gl.uniform1f(uniforms.uDensity, keyAt(DENSITY, t))
  gl.uniform1f(uniforms.uGlow, keyAt(GLOW, t) * (1 + 0.06 * Math.sin(t * 2.3)))
  gl.uniform2f(uniforms.uCenter, 0.045 * Math.sin(t * 0.17), 0.03 * Math.sin(t * 0.23 + 1.1))
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  raf = requestAnimationFrame(frame)
}

const start = () => {
  if (raf || done.value || failed.value) return
  raf = requestAnimationFrame(frame)
}

onMounted(() => {
  if (!init()) {
    failed.value = true
    return
  }
  resizeObserver = new ResizeObserver(resize)
  if (canvasRef.value) resizeObserver.observe(canvasRef.value)
  resize()
  start()
})

onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  resizeObserver?.disconnect()
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  gl = null
  program = null
  uniforms = {}
})
</script>

<template>
  <canvas
    v-show="!failed && !done"
    ref="canvasRef"
    class="intro-warp"
    aria-hidden="true"
  />
</template>

<style scoped>
.intro-warp {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}
</style>
