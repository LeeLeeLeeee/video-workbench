// Whole-picture effects. Runs on the small picture (one texel per scene pixel) before it is enlarged,
// and only ever reads whole texels, so pixels stay square.
import type { ResolvedScene as Scene } from '../shared/types'
import { clamp, corner, levelAt, rad, screen, type View } from './motion'

const WAVES = 8, BEAMS = 6
const source = `#version 300 es
precision highp float;
uniform sampler2D tex;
uniform vec2 size;
uniform int waveCount;
uniform vec4 waveAt[${WAVES}];    // center, radius, width
uniform vec4 waveBy[${WAVES}];    // push, squash, rings, broken
uniform vec4 waveInk[${WAVES}];   // color, strength
uniform vec4 blurSplit;           // blur vector, split vector
uniform vec2 bloom;               // amount, threshold
uniform int beamCount;
uniform vec4 beamAt[${BEAMS}];    // start, direction
uniform vec4 beamInk[${BEAMS}];   // color, amount
uniform vec2 beamSize[${BEAMS}];  // width, length
uniform vec3 grade;               // vignette, gray, impact threshold (negative: off)
uniform vec3 dark, light;
uniform vec3 keep[2];             // colors that stay when the rest turns gray, black: none
out vec4 result;
const float bayer[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);

vec3 texel(vec2 p) { return texelFetch(tex, ivec2(clamp(floor(p), vec2(0), size - 1.)), 0).rgb; }
float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
vec3 blurred(vec2 p) {
  float n = ceil(max(abs(blurSplit.x), abs(blurSplit.y)));
  if (n < 1.) return texel(p);
  vec3 sum = vec3(0);
  for (float i = 0.; i <= n; i++) sum += texel(p + .5 + blurSplit.xy * (i / n - .5));
  return sum / (n + 1.);
}
// Same hue as a kept color.
float kept(vec3 c) {
  vec3 tint = c - lum(c);
  if (length(tint) < .06) return 0.;
  float best = 0.;
  for (int i = 0; i < 2; i++) {
    vec3 want = keep[i] - lum(keep[i]);
    if (length(want) > .01) best = max(best, dot(normalize(tint), normalize(want)));
  }
  return step(.93, best);
}
float cell(float a, float b) { return fract(sin(a * 12.9898 + b * 78.233) * 43758.5453); }

void main() {
  vec2 at = vec2(floor(gl_FragCoord.x), size.y - 1. - floor(gl_FragCoord.y));
  float dot4 = (bayer[int(at.x) % 4 + int(at.y) % 4 * 4] + .5) / 16.;
  vec2 p = at;
  vec4 ink = vec4(0);
  for (int i = 0; i < waveCount; i++) {
    vec2 d = at - waveAt[i].xy;
    d.y /= waveBy[i].y;
    float r = length(d), width = waveAt[i].w;
    for (float n = 0.; n < waveBy[i].z; n++) {
      float R = waveAt[i].z - n * width * 1.6;
      if (R <= 0.) break;
      float x = (r - R) / width, weak = 1. - n / waveBy[i].z;
      if (abs(x) < 1.) p -= d / max(r, 1.) * vec2(1., waveBy[i].y) * waveBy[i].x * weak * cos(x * 1.5708);
      float part = floor((atan(d.y, d.x) + 3.1416) * max(6., R * .35) / 3.1416);
      if (abs(r - R) < max(.75, width * .1) && cell(part, float(i) * 7. + n) >= 1. - (1. - waveBy[i].w) * waveInk[i].a * weak) ink = vec4(waveInk[i].rgb, 1);
    }
  }
  p = floor(p + .5);
  vec3 c = blurred(p);
  vec2 split = floor(blurSplit.zw + .5);
  if (split != vec2(0)) c = vec3(blurred(p - split).r, c.g, blurred(p + split).b);
  if (ink.a > 0.) c = ink.rgb;
  if (grade.z >= 0.) {
    result = vec4(lum(c) > grade.z ? light : dark, 1);
    return;
  }
  if (bloom.x > 0.) {
    vec3 sum = vec3(0);
    float total = 0.;
    for (float y = -6.; y <= 6.; y++) for (float x = -6.; x <= 6.; x++) {
      float weight = exp(-(x * x + y * y) / 14.);
      vec3 s = texel(p + vec2(x, y));
      sum += s * smoothstep(bloom.y, 1., max(s.r, max(s.g, s.b))) * weight;
      total += weight;
    }
    c += sum / total * bloom.x;
  }
  for (int i = 0; i < beamCount; i++) {
    vec2 d = at - beamAt[i].xy, dir = beamAt[i].zw;
    float along = dot(d, dir) / beamSize[i].y;
    if (along < 0. || along > 1.) continue;
    float edge = abs(dot(d, vec2(-dir.y, dir.x))) / (beamSize[i].x * (.5 + along * .3));
    float power = (1. - along) * (1. - smoothstep(.6, 1., edge));
    c += beamInk[i].rgb * beamInk[i].a * floor(power * 6. + dot4) / 6.;
  }
  c = mix(c, vec3(lum(c)), grade.y * (1. - kept(c)));
  vec2 far = (at + .5) / size * 2. - 1.;
  c *= 1. - floor(grade.x * smoothstep(.5, 1.45, length(far)) * 12. + dot4) / 12.;
  result = vec4(c, 1);
}`

type Gl = { gl: WebGL2RenderingContext; at: (name: string) => WebGLUniformLocation | null }
let shared: Gl | undefined

function start(): Gl {
  if (shared && !shared.gl.isContextLost()) return shared
  const gl = document.createElement('canvas').getContext('webgl2', { alpha: false, antialias: false, depth: false })
  if (!gl) throw new Error('화면 이펙트에 쓸 WebGL2를 열 수 없습니다.')
  const program = gl.createProgram()
  for (const [type, text] of [
    [gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }'],
    [gl.FRAGMENT_SHADER, source]
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('쉐이더 오류 ' + gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('쉐이더 오류 ' + gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST)
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
  return shared = { gl, at: name => gl.getUniformLocation(program, name) }
}

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
const strongest = <T extends { at: { ms: number }; ms: number; amount: number }>(list: T[], ms: number) =>
  list.map(e => ({ e, amount: levelAt(e, ms) })).filter(row => row.amount > 0).sort((a, b) => b.amount - a.amount)
const along = (angle = 0, amount = 0) => [Math.cos(rad(angle)) * amount, Math.sin(rad(angle)) * amount]

// Returns the picture to enlarge: the shaded one, or `picture` itself when no whole-picture effect is on.
export function shade(picture: HTMLCanvasElement, scene: Scene, ms: number, view: View): HTMLCanvasElement {
  const on = (e: { at: { ms: number }; ms: number }) => ms >= e.at.ms && ms < e.at.ms + e.ms
  const waves = screen(scene, '파동', ms).filter(on).slice(-WAVES)
  const beams = strongest(screen(scene, '빛줄기', ms), ms).slice(0, BEAMS)
  const [blur] = strongest(screen(scene, '방향 블러', ms), ms)
  const [split] = strongest(screen(scene, '색 분리', ms), ms)
  const [bloom] = strongest(screen(scene, '블룸', ms), ms)
  const vignette = strongest(screen(scene, '비네트', ms), ms)[0]?.amount ?? 0
  const [gray] = strongest(screen(scene, '색 빼기', ms), ms)
  const impact = screen(scene, '임팩트 프레임', ms).find(on)
  if (!waves.length && !beams.length && !blur && !split && !bloom && !vignette && !gray && !impact) return picture

  const { gl, at } = start()
  const canvas = gl.canvas as HTMLCanvasElement
  if (canvas.width !== view.w) canvas.width = view.w
  if (canvas.height !== view.h) canvas.height = view.h
  gl.viewport(0, 0, view.w, view.h)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture)
  const [ox, oy] = corner(view)
  gl.uniform2f(at('size'), view.w, view.h)
  gl.uniform1i(at('waveCount'), waves.length)
  if (waves.length) {
    const t = waves.map(e => clamp((ms - e.at.ms) / e.ms))
    gl.uniform4fv(at('waveAt'), waves.flatMap((e, i) => [e.center[0] - ox, e.center[1] - oy, e.radius * (1 - (1 - t[i]) ** 2), e.width]))
    gl.uniform4fv(at('waveBy'), waves.flatMap((e, i) => [e.power * (1 - t[i]), e.squash ?? 1, e.rings ?? 1, e.broken ?? 0]))
    gl.uniform4fv(at('waveInk'), waves.flatMap((e, i) => [...rgb(e.color ?? '#000000'), e.color ? Math.min(1, 2 * (1 - t[i])) : 0]))
  }
  gl.uniform1i(at('beamCount'), beams.length)
  if (beams.length) {
    gl.uniform4fv(at('beamAt'), beams.flatMap(({ e }) => [e.center[0] - ox, e.center[1] - oy, ...along(e.angle, 1)]))
    gl.uniform4fv(at('beamInk'), beams.flatMap(({ e, amount }) => [...rgb(e.color), amount]))
    gl.uniform2fv(at('beamSize'), beams.flatMap(({ e }) => [e.width, e.length]))
  }
  gl.uniform4fv(at('blurSplit'), [...along(blur?.e.angle, blur?.amount), ...along(split?.e.angle, split?.amount)])
  gl.uniform2f(at('bloom'), bloom?.amount ?? 0, bloom?.e.threshold ?? 1)
  gl.uniform3f(at('grade'), vignette, gray?.amount ?? 0, impact ? impact.threshold ?? 0.35 : -1)
  gl.uniform3fv(at('dark'), rgb(impact?.colors[0] ?? '#000000'))
  gl.uniform3fv(at('light'), rgb(impact?.colors[1] ?? '#ffffff'))
  gl.uniform3fv(at('keep'), [0, 1].flatMap(i => rgb(gray?.e.keep?.[i] ?? '#000000')))
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  return canvas
}
