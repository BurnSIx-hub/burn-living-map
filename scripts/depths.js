// Глубина: токен в воде и болоте погружается. По мелкому — только круги и брызги (particles.js);
// глубже вода закрывает его с краёв, у кромки пена; в глубоком месте токен плывёт: над водой
// одно лицо. Считается от размера токена: великану по колено там, где гоблин плывёт.
//
// Глубину знает картинка рельефа Картографа (relief.js), а где её там нет — поле «Глубина»
// поведения «Эффект Wild Canvas». Нет ни того ни другого — вид прежний.
//
// Рисует фильтр на картинке токена: вода — это картинка пола под ним, чуть колышется. Имя,
// полоски и значки Foundry рисует отдельно, выше, их вода не закрывает. Документ не меняется.

import { pouredAt } from "./relief.js";
import { FloorUnder, floorUniforms } from "./floor.js";
import { simTime } from "./clock.js";
import { opt } from "./settings.js";

/** Доли роста токена (рост — его размер в клетках): до первой видны только круги, со второй он плывёт. */
export const WADE = 0.3, SWIM = 0.8;
/** Глубже этого вид уже не меняется. */
const DEEPEST = 1.3;
/** За сколько секунд токен погружается на свой рост. */
const PLUNGE = 1.2;

const FRAG = `
precision highp float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler, uMap;
uniform vec4 inputSize, outputFrame;
uniform mat3 uWorld, uMapMat;
uniform vec2 uMid, uHalf;
uniform vec3 uMapTint, uWater;
uniform float uSink, uMurk, uTime, uGrid, uHasMap, uPower;
float hash(vec2 p) { p = mod(p, 289.0); p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
void main() {
  vec2 at = (uWorld * vec3(vTextureCoord * inputSize.xy + outputFrame.xy, 1.0)).xy;
  vec2 cell = at / uGrid, p = (at - uMid) / uHalf;
  float t = uTime;
  // Волна: медленно гнёт и кромку воды, и то, что под ней.
  vec2 wave = vec2(noise(cell * 2.6 + vec2(t * 0.35, 3.0)), noise(cell * 2.6 + vec2(8.0, -t * 0.30))) - 0.5;
  float r = length(p - vec2(0.0, -0.06)) + wave.x * 0.16 + (noise(cell * 7.0 + t * 0.4) - 0.5) * 0.07;
  // Что над водой: сперва всё, кроме края, под конец — одно лицо.
  float dry = uSink < ${SWIM} ? mix(1.0, 0.62, clamp((uSink - ${WADE}) / ${(SWIM - WADE).toFixed(1)}, 0.0, 1.0)) : mix(0.62, 0.46, smoothstep(${SWIM}, ${DEEPEST}, uSink));
  float under = smoothstep(dry - 0.03, dry + 0.05, r), swim = smoothstep(${WADE + 0.2}, ${SWIM}, uSink);
  vec4 own = texture2D(uSampler, vTextureCoord + wave * 0.045 * uGrid * under / length(uWorld[0].xy) * inputSize.zw);
  if (own.a < 0.004) { gl_FragColor = own; return; }
  vec3 water = uWater;
  if (uHasMap > 0.5) {
    // Где карта прозрачна — свой цвет воды.
    vec4 map = texture2D(uMap, (uMapMat * vec3(at + wave * 0.16 * uGrid, 1.0)).xy);
    water = map.rgb * uMapTint + uWater * (1.0 - map.a);
  }
  // Блики: тонкая светлая сетка, как на дне.
  float net = abs(noise(cell * 3.4 + vec2(t * 0.22, -t * 0.13)) - noise(cell * 3.4 + vec2(-t * 0.17, t * 0.20) + 19.0));
  water += (1.0 - uMurk) * 0.10 * smoothstep(0.10, 0.0, net);
  float deep = smoothstep(dry, dry + 0.45, r);
  float hide = mix(mix(0.50, 0.72, deep), mix(0.66, 0.94, deep), swim);
  hide = mix(hide, 1.0 - 0.35 * (1.0 - hide), uMurk);
  // На плаву вода переплёскивает и через то, что наверху.
  float film = swim * mix(0.10, 0.26, uMurk) * smoothstep(0.15, dry, r);
  float k = max(under * hide, film) * uPower;
  // Кромка: светлая пена у воды, тонкая мутная линия у болота.
  float line = smoothstep(0.055, 0.0, abs(r - dry - 0.01)) * smoothstep(0.25, 0.65, noise(cell * 5.0 + vec2(-t * 0.3, t * 0.2)));
  vec3 rgb = mix(own.rgb, water * own.a, k);
  rgb = mix(rgb, mix(vec3(0.93, 0.97, 1.0), vec3(0.62, 0.64, 0.42), uMurk) * own.a, line * mix(0.55, 0.35, uMurk) * uPower);
  gl_FragColor = vec4(rgb, own.a);
}`;

class WaterOverToken extends PIXI.Filter {
  constructor() {
    super(undefined, FRAG, {
      uWorld: new PIXI.Matrix(), uMid: new Float32Array(2), uHalf: new Float32Array([1, 1]), uWater: new Float32Array(3),
      uSink: 0, uMurk: 0, uTime: 0, uGrid: 100, uPower: 1, ...floorUniforms(canvas.level)
    });
    this.resolution = canvas.app.renderer.resolution;
    /** Своя картинка пола — когда у этажа её нет (Boundless). */
    this.floor = this.uniforms.uHasMap ? null : new FloorUnder();
  }

  apply(manager, input, output, clear) {
    // Точка экрана → точка сцены: здесь, а не в тикере, иначе при сдвиге карты вода отставала бы.
    this.uniforms.uWorld.copyFrom(canvas.stage.worldTransform).invert();
    super.apply(manager, input, output, clear);
  }
}

/** Глубина под точкой в долях роста токена; неизвестна — 0. `f` — поля области, где он стоит. */
export function depthFor(token, x, y, f) {
  const own = Number(f?.depth), cells = pouredAt(x, y) || (own > 0 ? own / (canvas.scene.grid.distance || 5) : 0);
  return cells / Math.max(0.25, Math.min(token.document.width, token.document.height));
}

const WATER = [0.23, 0.42, 0.50], SWAMP = [0.27, 0.30, 0.16];

/** Каждый кадр: токен погружается к глубине `depth` (доли роста) или выходит из воды. */
export function plunge(w, token, depth, murky, dt) {
  const want = Math.min(DEEPEST, depth), step = dt / PLUNGE;
  w.sink = w.sink === undefined ? want : w.sink + Math.max(-step, Math.min(step, want - w.sink));
  if (depth > 0) w.murk = murky ? 1 : 0;
  const mesh = token.mesh;
  if (!(w.sink > WADE - 0.06) || !mesh || mesh.destroyed) return emerge(w);
  if (w.water?.mesh !== mesh || !mesh.filters?.includes(w.water.filter)) {
    emerge(w);
    w.water = { mesh, filter: new WaterOverToken() };
    mesh.filters = [w.water.filter, ...(mesh.filters ?? [])];
  }
  const u = w.water.filter.uniforms, c = token.center;
  u.uMid[0] = c.x;
  u.uMid[1] = c.y;
  u.uHalf[0] = token.w / 2;
  u.uHalf[1] = token.h / 2;
  u.uGrid = canvas.grid.size;
  if (mesh.renderable) w.water.filter.floor?.update(u, mesh, c);
  u.uSink = w.sink;
  u.uMurk = w.murk ?? 0;
  u.uWater.set(w.murk ? SWAMP : WATER);
  u.uTime = simTime() % 3600;
  // Вошёл в воду — она поднимается к краю токена, а не проступает разом.
  u.uPower = Math.min(1, opt("strength")) * Math.min(1, (w.sink - WADE + 0.06) / 0.06);
}

/** Снять воду с токена. */
export function emerge(w) {
  if (!w.water) return;
  const { mesh, filter } = w.water;
  w.water = null;
  if (!mesh.destroyed && mesh.filters) {
    const rest = mesh.filters.filter((f) => f !== filter);
    mesh.filters = rest.length ? rest : null;
  }
  filter.floor?.destroy();
  filter.destroy?.();
}
