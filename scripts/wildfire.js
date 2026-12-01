// Пожар: область `fire` с «Пожаром» от половины — горит вся.
//
// Пламя — кадры второй симуляции (горящий пол сверху, assets/fire/wild_*). Чтобы на
// большой области не видно было повтора, плоскость разбита на шестиугольники: у каждого
// тот же кадр под своим углом и со своего места ленты, на стыках они перетекают.
//
// Где горит — маска области, размытая почти на клетку, на медленные пятна: где-то
// прогорело, где-то разгорается. Порог зависит от самого пламени, поэтому край рвут
// языки, а не ровная линия. Слои снизу вверх: гарь с тлеющими трещинами (на полу, под
// тайлами и токенами), пламя, искры; над всем дрожит воздух (см. campfire.js).

import {
  VERT, COMMON, POPS, COPY_FRAG, SPARK_VERT, SPARK_FRAG, SLOTS, FPS,
  grey, sparks, pops, rnd, phaseOf, openAir, needAir, lampCheck, hazy, checkShaders
} from "./campfire.js";

const MODULE_ID = "burn-living-map";
const FRAMES = 120, COLS = 12, ROWS = 10;
const ABOVE_TOKENS = 800;
/** Над фоном уровня, под тайлами: гарь лежит на полу. */
const GROUND_LAYER = 2;
/** Клеток на кадр симуляции и «радиус очага» для искр. */
const SPAN = 2.7, UNIT = 0.8;
/** Языки и отсвет выходят за область на столько клеток. */
const PAD = 2;
/** Над столькими фишками в одной области пламя расступается. */
const TOKENS = 16;

/* ------------------------------ Шейдеры ------------------------------ */

const FIELD = `
uniform sampler2D uMask, uWide;
uniform vec4 uBounds;
uniform float uSpread;
float maskAt(vec2 c) { return texture2D(uMask, (c * uGrid - uBounds.xy) / uBounds.zw).r; }
float wideAt(vec2 c) { return texture2D(uWide, (c * uGrid - uBounds.xy) / uBounds.zw).r; }
float fbm2(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * n2(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return v; }
// Пятна: где-то прогорело, где-то разгорается. «Пожар» ближе к единице — проплешин меньше.
float patches(vec2 c, float t) {
  float s = clamp((uSpread - 0.5) * 2.0, 0.0, 1.0), lo = mix(0.44, 0.20, s);
  return smoothstep(lo, lo + 0.20, fbm2(c * 0.42 + vec2(t * 0.030, -t * 0.021)));
}
`;

const WILD = COMMON + POPS + FIELD + `
uniform float uFlame, uSmoke, uMix, uPass, uK, uSpan;
// Фишки в огне: середина и радиус в клетках. Над ними пламя прозрачнее — видно, кто стоит.
uniform vec3 uTok[${TOKENS}];
uniform sampler2D uLines, uBody, uGas, uCut, uScene;
vec2 cell(float k) { float y = floor(k / ${COLS}.0 + 0.001); return vec2(k - y * ${COLS}.0, y); }
float tap(sampler2D s, vec2 uv, float k, float px) { return texture2D(s, (cell(k) + clamp(uv, 0.5 / px, 1.0 - 0.5 / px)) / vec2(${COLS}.0, ${ROWS}.0)).r; }
// Один шестиугольник: кадр вокруг вершины решётки, под своим углом и со своей фазой.
vec3 patch1(vec2 q, vec2 i) {
  vec2 d = q - (i.x * vec2(1.0, 0.0) + i.y * vec2(0.5, 0.8660254));
  float a = h2(i + 3.7) * 6.2831853, c = cos(a), s = sin(a);
  vec2 uv = 0.5 + vec2(d.x * c - d.y * s, d.x * s + d.y * c) * 0.48;
  float k0 = mod(uK + floor(h2(i + 11.3) * ${FRAMES}.0), ${FRAMES}.0), k1 = mod(k0 + 1.0, ${FRAMES}.0);
  return vec3(mix(tap(uLines, uv, k0, 256.0), tap(uLines, uv, k1, 256.0), uMix),
              mix(tap(uBody, uv, k0, 128.0), tap(uBody, uv, k1, 128.0), uMix),
              mix(tap(uGas, uv, k0, 96.0), tap(uGas, uv, k1, 96.0), uMix));
}
vec3 flames(vec2 q) {
  vec2 s = vec2(q.x - 0.57735027 * q.y, 1.15470054 * q.y), i = floor(s), f = fract(s);
  float z = 1.0 - f.x - f.y;
  vec3 w; vec2 a, b, c;
  if (z > 0.0) { w = vec3(z, f.y, f.x); a = i; b = i + vec2(0.0, 1.0); c = i + vec2(1.0, 0.0); }
  else { w = vec3(-z, 1.0 - f.y, 1.0 - f.x); a = i + vec2(1.0, 1.0); b = i + vec2(1.0, 0.0); c = i + vec2(0.0, 1.0); }
  w = w * w * w; w /= w.x + w.y + w.z;
  vec3 r = vec3(0.0);
  if (w.x > 0.02) r += w.x * patch1(q, a);
  if (w.y > 0.02) r += w.y * patch1(q, b);
  if (w.z > 0.02) r += w.z * patch1(q, c);
  return r;
}
vec4 over(vec4 dst, vec3 c, float a) { return vec4(c * a, a) + dst * (1.0 - a); }
void main() {
  vec2 p = vPos / uGrid, W = wind();
  float t = uTime, M = wideAt(p);
  if (M < 0.006) discard;
  float fa = min(uFlame, 1.0), more = max(uFlame - 1.0, 0.0);
  // Мерцает каждое место само по себе.
  float fl = 0.82 + 0.22 * n2(p * 0.45 + vec2(t * 1.9, -t * 1.3)) + 0.12 * n2(vec2(t * 6.3, p.x * 0.4));
  float fr = smoothstep(0.60, 0.85, n2(p * 0.30 + vec2(t * 0.55, 7.0 - t * 0.4)));
  float flash = 0.0;
  for (int i = 0; i < 3; i++) {
    float ag = uPop[i].z;
    if (ag < 0.0 || ag > 1.0) continue;
    vec2 d = (p - uCenter) / uR - uPop[i].xy;
    flash += uPopB[i].z * uPopB[i].y * exp(-ag * 11.0) * smoothstep(0.0, 0.02, ag) * exp(-dot(d, d) / 0.10);
  }
  vec2 wr = (vec2(n2(p * 3.4 + vec2(0.0, t * 1.5)), n2(p * 3.4 + vec2(17.0, t * 1.7))) - 0.5) * 0.05;
  vec3 A = flames((p + wr) / (uSpan * 0.48));
  // Топливо: по ветру языки сносит за край.
  float K = wideAt(p - W * 0.45 * A.y) * mix(mix(0.36, 0.64, clamp((uSpread - 0.5) * 2.0, 0.0, 1.0)), 1.0, patches(p, t));
  float pres = smoothstep(0.72 - 0.54 * A.y - 0.10 * more, 0.92 - 0.42 * A.y, K + 0.10 * fr);
  float hot = 0.80 + 0.34 * n2(p * 0.8 + vec2(-t * 0.5, t * 0.35)) + 0.12 * fr;
  float h = A.x * pres * fa * hot * (0.90 + 0.16 * fl) * (1.0 + 0.2 * more);
  float bodyS = min(1.0, A.y * 1.25) * pres * fa;
  float gas = A.z * smoothstep(0.04, 0.55, K) * fa;
  float alpha = smoothstep(0.02, 0.60, h);
  float tc = h * mix(0.50, 1.15, smoothstep(0.05, 0.75, bodyS)) + 0.12;
  tc = min(tc, 0.60) + 0.41 * (1.0 - exp(-max(tc - 0.60, 0.0) / 0.44));
  vec4 o = vec4(0.0);
  vec3 add = vec3(1.0, 0.44, 0.13) * smoothstep(0.0, 0.85, M) * fl * fa * mix(0.10, 0.08, uPass);
  o = over(o, vec3(0.50, 0.13, 0.012), smoothstep(0.03, 0.7, gas) * mix(0.42, 0.26, uPass));
  add += vec3(1.0, 0.32, 0.05) * gas * mix(0.16, 0.24, uNight) * (1.0 - 0.6 * smoothstep(0.02, 0.6, h)) * fl;
  o = over(o, heat(clamp(0.12 + bodyS * 0.40, 0.0, 0.52)), smoothstep(0.02, 0.9, bodyS) * 0.64);
  o = vec4(heat(tc) * alpha, alpha * 0.90) + o * (1.0 - alpha * 0.90);
  add += vec3(1.0, 0.42, 0.08) * (bodyS * 0.10 + gas * 0.10) * (1.0 - 0.6 * alpha);
  add += vec3(1.0, 0.62, 0.22) * flash * fa;
  // Чёрный дым перекатывается над огнём — даёт глубину.
  if (uPass < 0.5) {
    float sm = smoothstep(0.50, 0.78, fbm3(vec3(p * 0.95 - W * t * 0.55, t * 0.28))) * smoothstep(0.25, 0.9, K) * min(uSmoke, 1.0);
    o = over(o, vec3(0.075, 0.055, 0.045) + vec3(0.20, 0.06, 0.01) * bodyS, sm * 0.34);
  }
  float clear = 0.0;
  for (int i = 0; i < ${TOKENS}; i++) {
    if (uTok[i].z <= 0.0) break;
    clear = max(clear, smoothstep(1.30, 0.85, length(p - uTok[i].xy) / uTok[i].z));
  }
  o *= 1.0 - 0.80 * clear;
  add *= 1.0 - 0.70 * clear;
  // Ночью огонь освещает землю вокруг и фишки в нём.
  if (uPass > 0.5) add += texture2D(uScene, vUv).rgb * vec3(1.0, 0.60, 0.30) * smoothstep(0.0, 0.8, M) * fl * fa * mix(mix(0.85, 0.35, smoothstep(0.5, 0.95, M)), 1.15, clear) * (1.0 - 0.85 * uLit) * (1.0 - o.a);
  vec3 c = o.rgb + add * (1.0 - 0.6 * uLit * mix(1.0 - uNight, 1.0, uPass));
  c = min(c, 0.80) + 0.20 * (1.0 - exp(-max(c - 0.80, 0.0) / 0.28));
  o = vec4(c, o.a) * min(uStrength, 1.0) * (1.0 - texture2D(uCut, (vPos - uBounds.xy) / uBounds.zw).r);
  gl_FragColor = uPass > 0.5 ? shine(o) : vec4(o.rgb * (1.0 - 0.40 * uLit * (1.0 - uNight)), o.a);
}`;

const SCORCH = COMMON + FIELD + `
uniform vec3 uTok[${TOKENS}];
// Растрескавшийся уголь: расстояние до края ячейки (Вороной) и случайное число ячейки.
vec2 cells(vec2 p) {
  vec2 i = floor(p), f = fract(p), mr = vec2(0.0), mg = vec2(0.0); float md = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), o = vec2(h2(i + g), h2(i + g + 41.7)), r = g + o - f; float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  float e = 8.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 g = mg + vec2(float(x), float(y)), o = vec2(h2(i + g), h2(i + g + 41.7)), r = g + o - f;
    vec2 dr = r - mr;
    if (dot(dr, dr) > 1e-5) e = min(e, dot(0.5 * (mr + r), normalize(dr)));
  }
  return vec2(e, h2(i + mg + 7.7));
}
uniform float uFlame, uPass;
uniform sampler2D uCut;
void main() {
  vec2 p = vPos / uGrid;
  float t = uTime, m = wideAt(p);
  float rough = fbm2(p * 1.9), wild = fbm2(p * 0.8 + 11.0);
  // Край гари рваный: гуляет на полклетки и крошится мелко.
  float s = smoothstep(0.30, 0.52, m + (wild - 0.5) * 0.55 + (rough - 0.5) * 0.35);
  if (s < 0.004) discard;
  // Гарь: уголь с пятнами пепла.
  float grain = n2(p * 11.0) * 0.6 + n2(p * 23.0) * 0.4;
  vec3 c = mix(vec3(0.030, 0.025, 0.022), vec3(0.135, 0.115, 0.100), smoothstep(0.35, 0.8, grain) * (0.4 + 0.6 * rough));
  c = mix(c, vec3(0.27, 0.255, 0.24), smoothstep(0.60, 0.78, fbm2(p * 3.1 + 5.0)) * smoothstep(0.35, 0.70, grain) * 0.70);
  // Уголь тлеет волнами: жар в трещинах, отдельные головёшки накалены целиком.
  vec2 v = cells(p * 8.5 + (vec2(n2(p * 5.1), n2(p * 5.1 + 9.1)) - 0.5) * 0.7);
  float P = patches(p, t);
  float wave = fbm3(vec3(p * 0.85, t * 0.22));
  float br = smoothstep(0.26, 0.64, wave + 0.18 * P) * smoothstep(0.30, 0.62, n2(p * 2.3 + 3.0) * 0.7 + n2(p * 6.1) * 0.3 + 0.12 * P);
  float crack = smoothstep(0.16, 0.0, v.x) * smoothstep(0.30, 0.75, grain);
  float coal = smoothstep(0.52, 0.95, v.y + 0.16 * sin(t * 0.7 + v.y * 40.0)) * smoothstep(0.0, 0.40, v.x) * smoothstep(0.15, 0.75, grain);
  float g = clamp((crack * 0.50 + coal * 0.80) * br * mix(0.45, 1.0, P), 0.0, 1.0) * min(1.0, 0.35 + uFlame) * smoothstep(0.40, 0.85, m);
  c *= 0.72 + 0.40 * smoothstep(0.0, 0.16, v.x);
  float ga = smoothstep(0.03, 0.60, g);
  vec3 ec = heat(clamp(0.06 + g * 0.60, 0.0, 0.70));
  float k = (1.0 - texture2D(uCut, (vPos - uBounds.xy) / uBounds.zw).r) * min(uStrength, 1.0);
  if (uPass > 0.5) {
    float ng = smoothstep(0.0, 0.4, uNight);
    for (int i = 0; i < ${TOKENS}; i++) {
      if (uTok[i].z <= 0.0) break;
      ng *= 1.0 - smoothstep(1.15, 0.95, length(p - uTok[i].xy) / uTok[i].z);
    }
    gl_FragColor = vec4(ec * ga + vec3(1.0, 0.28, 0.03) * g * 0.12, ga) * s * k * (ng + (1.0 - ng) * uLit * 0.6 * ga) * open();
    return;
  }
  c = mix(c, ec, ga) + vec3(1.0, 0.28, 0.03) * g * 0.12 + vec3(0.30, 0.08, 0.01) * smoothstep(0.3, 0.9, m) * P * 0.35 * min(1.0, uFlame);
  gl_FragColor = vec4(c, 1.0) * s * k * 0.88;
}`;

const HAZE_FRAG = COMMON + FIELD + `
uniform sampler2D uScene;
uniform vec2 uScreen;
uniform float uHaze, uZoom, uFlame;
void main() {
  vec2 c0 = vPos / uGrid, p = c0 / uR, W = wind(), dr = -W * uTime * 1.5;
  float t = uTime, M = wideAt(c0 - W * 0.4);
  float m = smoothstep(0.03, 0.55, M + (n2(p * 1.6 - W * t * 0.7) - 0.5) * 0.12 * step(0.01, M));
  if (m < 0.003) discard;
  float a = n3(vec3(p * 3.1 + dr, t * 1.5)), b = n3(vec3(p * 3.1 + dr + vec2(7.3, 3.1), t * 1.5 + 9.0));
  float c = n3(vec3(p * 8.5 + dr * 2.1, t * 3.1)), e = n3(vec3(p * 8.5 + dr * 2.1 + vec2(4.7, 8.9), t * 3.1 + 5.0));
  vec2 o = ((vec2(a, b) - 0.5) + 0.42 * (vec2(c, e) - 0.5)) * m;
  float z = ((a - b) * 0.8 + (c - e) * 0.5) * m;
  float k = uHaze * mix(1.0, 0.45, smoothstep(0.55, 0.95, M)) * min(1.0, uFlame * 1.5);
  vec2 off = o * 0.135 * k * uR * uGrid * uZoom / uScreen;
  vec3 col = texture2D(uScene, clamp(vUv + off, vec2(0.001), vec2(0.999))).rgb * (1.0 + 0.13 * z * k);
  gl_FragColor = vec4(col, 1.0) * open();
}`;

/* ------------------------------ Кадры ------------------------------ */

let assets = null, loading = null, failed = false;

async function load() {
  checkShaders([["wildfire", WILD], ["scorch", SCORCH], ["wild haze", HAZE_FRAG], ["sparks", SPARK_FRAG], ["copy", COPY_FRAG]]);
  const [lines, body, gas] = await Promise.all([grey("wild_lines"), grey("wild_body"), grey("wild_gas")]);
  return { lines, body, gas };
}

function ready(then) {
  if (assets) return true;
  loading ??= load().then((a) => { assets = a; }, (err) => { failed = true; console.error(`${MODULE_ID} | wildfire`, err); });
  loading.then(() => { if (assets) then(); });
  return false;
}

/** Не вышло: пожар рисует прежний шейдер. */
export const wildfireFailed = () => failed;

/* ------------------------------ Пожар ------------------------------ */

/** Случайные точки внутри области, в «радиусах» от её середины, и её площадь в клетках. */
function scatter(tri, center, grid, seed, n) {
  const v = tri.vertices, ix = tri.indices, list = [];
  let total = 0;
  for (let k = 0; k < ix.length; k += 3) {
    const [a, b, c] = [ix[k], ix[k + 1], ix[k + 2]].map((i) => [v[2 * i] / grid, v[2 * i + 1] / grid]);
    const s = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    if (s > 0) list.push([a, b, c, (total += s)]);
  }
  const out = [];
  for (let i = 0; i < n && list.length; i++) {
    const r = rnd(seed + i * 5) * total, [a, b, c] = list.find((t) => t[3] >= r) ?? list.at(-1);
    let x = rnd(seed + i * 5 + 1), y = rnd(seed + i * 5 + 2);
    if (x + y > 1) { x = 1 - x; y = 1 - y; }
    out.push([
      (a[0] + (b[0] - a[0]) * x + (c[0] - a[0]) * y - center.x / grid) / UNIT,
      (a[1] + (b[1] - a[1]) * x + (c[1] - a[1]) * y - center.y / grid) / UNIT
    ]);
  }
  return { points: out, area: total };
}

function rect(b) {
  return new PIXI.Geometry()
    .addAttribute("aVertexPosition", new Float32Array([b.left, b.top, b.right, b.top, b.right, b.bottom, b.left, b.bottom]), 2)
    .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
}

/** Пожар области: те же доводы, что у костра, и широкая маска `wide`. Кадры грузятся — `null`. */
export function makeWildfire(region, { level, tri, cut, mask, wide, bounds, raw, center, radius, grid, looks }, again) {
  if (!ready(again)) return null;
  const seed = Math.floor(phaseOf(region.id) * 100);
  const { points, area } = scatter(tri, center, grid, seed, 32);
  while (points.length < 32) points.push([0, 0]);
  const screen = new Float32Array([1, 1]);
  const frame = new Float32Array([bounds.x, bounds.y, bounds.width, bounds.height]);
  // Мелкой области — язычки мельче, большой — крупнее.
  const span = SPAN * Math.min(1.25, Math.max(0.7, 0.62 + 0.16 * radius));
  const base = {
    uGrid: grid, uR: UNIT, uCenter: new Float32Array([center.x / grid, center.y / grid]), uTime: 0, uNight: 0, uWind: 210, uStrength: 1,
    uFlame: 1, uSmoke: 1, uSpread: 1, uLit: 0, uScreen: screen, uDepth: PIXI.Texture.EMPTY, uDepthAt: 0, uMask: mask, uWide: wide, uBounds: frame, uCut: cut
  };
  const fire = {
    grid, level, screen, points, phase: phaseOf(region.id), elevation: level?.elevation?.bottom ?? 0, rate: Math.pow(SPAN / span, 0.5),
    at: [center.x, center.y], box: raw.clone().pad(PAD * grid), calm: !!game.settings.get("core", "photosensitiveMode"), meshes: [], looks: {}, lit: 0, look: -1e6, pops: [], tokens: new Float32Array(TOKENS * 3)
  };
  const add = (parent, geometry, vert, frag, uniforms, opts) => {
    const mesh = new PIXI.Mesh(geometry, PIXI.Shader.from(vert, frag, { ...base, ...uniforms }));
    mesh.name = `${MODULE_ID}.${region.id}.${opts.name}`;
    mesh.eventMode = "none";
    mesh.blmKind = opts.kind;
    if (parent === canvas.primary) {
      mesh.elevation = fire.elevation;
      mesh.sortLayer = opts.layer;
      mesh.sort = opts.sort ?? 0;
    }
    parent.addChild(mesh);
    fire.meshes.push(mesh);
    return mesh;
  };
  const quad = rect(fire.box);
  // Искр — по площади: до четырёх сеток, у каждой свои выстрелы и свой сдвиг времени.
  const n = Math.min(4, Math.max(1, Math.round(area / 22)));
  for (let i = 0; i < n; i++) fire.pops.push({ pop: new Float32Array(SLOTS * 4), popB: new Float32Array(SLOTS * 3), shift: i * 137.3 });
  const first = { uPop: fire.pops[0].pop, uPopB: fire.pops[0].popB };
  const flame = { ...first, uLines: assets.lines, uBody: assets.body, uGas: assets.gas, uMix: 0, uK: 0, uSpan: span, uPass: 0, uTok: fire.tokens, uScene: PIXI.Texture.EMPTY };
  const spark = { uCoal: new Float32Array(points.flat()), uAmount: 1, uMin: 0.01, uPass: 0, uJit: Math.sqrt(Math.max(area, 1) / 32) * 0.8 / UNIT };
  const both = (list) => { for (const [parent, pass, tail] of [[canvas.primary, 0, ""], [canvas.environment, 1, ".glow"]]) if (parent) list(parent, pass, tail); };
  both((parent, pass, tail) => add(parent, quad, VERT, SCORCH, { uPass: pass, uTok: fire.tokens }, { name: `scorch${tail}`, kind: pass ? "night" : "day", layer: GROUND_LAYER }));
  both((parent, pass, tail) => add(parent, quad, VERT, WILD, { ...flame, uPass: pass }, { name: `wildfire${tail}`, kind: pass ? "night" : "day", layer: ABOVE_TOKENS, sort: 1 }));
  both((parent, pass, tail) => fire.pops.forEach((s, i) => {
    const mesh = add(parent, sparks(), SPARK_VERT, SPARK_FRAG, { ...spark, uPop: s.pop, uPopB: s.popB, uPass: pass }, { name: `sparks${i}${tail}`, kind: pass ? "sparksNight" : "sparks", layer: ABOVE_TOKENS, sort: 2 });
    mesh.blmShift = s.shift;
  }));
  if (canvas.primary.createRenderTexture) {
    const haze = add(openAir(), quad, VERT, HAZE_FRAG, { uScene: PIXI.Texture.EMPTY, uHaze: 1, uZoom: 1 }, { name: "haze", kind: "haze" });
    haze.blmCopy = new PIXI.Mesh(quad, PIXI.Shader.from(VERT, COPY_FRAG, { uScene: PIXI.Texture.EMPTY, uScreen: screen }));
  }
  canvas.primary.sortDirty = true;
  lookWildfire(fire, looks);
  return fire;
}

/** Где стоят фишки в рамке пожара — по их картинке на холсте, она едет и между клетками. */
function standing({ tokens, box, grid }) {
  let n = 0;
  for (const token of canvas.tokens?.placeables ?? []) {
    if (n === TOKENS) break;
    if (!token.visible) continue;
    const c = token.center;
    if (!box.contains(c.x, c.y)) continue;
    tokens[n * 3] = c.x / grid;
    tokens[n * 3 + 1] = c.y / grid;
    tokens[n * 3 + 2] = Math.max(token.w, token.h) / grid / 2;
    n++;
  }
  for (let i = n; i < TOKENS; i++) tokens[i * 3 + 2] = 0;
}

/** Переложить ползунки. */
export function lookWildfire(fire, looks) {
  fire.looks = looks;
  for (const mesh of fire.meshes) {
    if (mesh.destroyed) continue;
    const u = mesh.shader.uniforms;
    u.uFlame = looks.uFlame;
    u.uSmoke = looks.uSmoke;
    u.uSpread = looks.uSpread;
    u.uWind = looks.uWind;
    u.uStrength = looks.uStrength;
    if ("uHaze" in u) u.uHaze = looks.uHaze;
    if ("uAmount" in u) u.uAmount = looks.uFireSparks;
  }
}

export function tickWildfire(fire, clock, shown, night) {
  const { looks, box, grid } = fire;
  const { x: sx, y: sy, width, height } = canvas.app.renderer.screen;
  const st = canvas.stage, zoom = st.scale.x;
  const a = st.worldTransform.apply({ x: box.left, y: box.top }), b = st.worldTransform.apply({ x: box.right, y: box.bottom });
  if (!(shown && b.x > sx && a.x < sx + width && b.y > sy && a.y < sy + height)) {
    for (const mesh of fire.meshes) if (!mesh.destroyed) mesh.visible = false;
    return;
  }
  const t = (clock + fire.phase) * fire.rate, f = t * FPS, k0 = Math.floor(f);
  for (const s of fire.pops) pops(t + s.shift, s.pop, s.popB, looks.uFireSparks, fire.calm ? 0 : 1, fire.points, true);
  fire.screen[0] = width;
  fire.screen[1] = height;
  const depth = canvas.masks?.depth, depthAt = depth?.mapElevation?.(fire.elevation) ?? 0, haze = hazy(fire);
  lampCheck(fire);
  standing(fire);
  const dark = night > 0.02, sparkle = looks.uFireSparks > 0.01, over = dark || fire.lit > 0;
  for (const mesh of fire.meshes) {
    if (mesh.destroyed) continue;
    const u = mesh.shader.uniforms;
    u.uTime = t + (mesh.blmShift ?? 0);
    u.uNight = night;
    u.uLit = fire.lit;
    u.uDepth = depth?.renderTexture ?? PIXI.Texture.EMPTY;
    u.uDepthAt = depthAt;
    if ("uK" in u) { u.uK = k0 % FRAMES; u.uMix = f - k0; }
    if ("uMin" in u) u.uMin = 0.9 / (zoom * UNIT * grid);
    switch (mesh.blmKind) {
      case "day": mesh.visible = true; break;
      case "night":
        mesh.visible = over;
        if ("uScene" in u) u.uScene = canvas.primary.renderTexture;
        break;
      case "sparks": mesh.visible = sparkle; break;
      case "sparksNight": mesh.visible = sparkle && over; break;
      case "haze":
        mesh.visible = haze;
        u.uZoom = zoom;
        if (haze) needAir();
        break;
    }
  }
}
