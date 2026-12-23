// Костёр: область `fire` с «Пожаром» меньше половины (от половины — wildfire.js).
//
// Пламя — кадры газовой симуляции сверху (assets/fire: нити, мягкое тело,
// раскалённый газ, размытые ореолы), цвет даёт шейдер. Слои снизу вверх:
//   очаг   — свои камни, поленья и угли, если выбран «Свой» (под токенами);
//   костёр — отсвет, угли, газ, пламя, ореол, вспышка и дымок выстрела;
//   искры  — сетка лент с бусинами, полёт считает вершинный шейдер;
//   марево — воздух дрожит: готовая картинка основной группы (пол, тайлы, токены)
//            перерисовывается со сдвигом прямо в своей текстуре, до света и зрения.
// Светящееся рисуется ещё раз поверх освещения с силой по темноте, как у лавы.
//
// Дым остаётся у шейдера FIRE (shaders.js): с `uCamp` 1 он рисует только дым.
// Кадры не загрузились или шейдер не собрался — костёр рисуется по-старому.

import { ownTexture } from "./tiles.js";
import { allBuilt } from "./compile.js";

const MODULE_ID = "burn-living-map";
const DIR = `modules/${MODULE_ID}/assets/fire`;
/** Кадров в ленте, в секунду, и сетка атласа. */
const FRAMES = 127, COLS = 12, ROWS = 11;
export const FPS = 30;
/** Очаг меньше и больше этого, клетки: радиус внутри камней. */
const R_MIN = 0.3, R_MAX = 3;
/** Доля полуразмера области, что приходится на огонь внутри камней. */
const INNER = 0.8;
const ABOVE_TOKENS = 800;
const HEARTH_LAYER = 510;
/** Полуразмер прямоугольников, в радиусах очага. */
const REACH = 4.2, HEARTH = 1.6, HAZE = 3;

/* ------------------------------ Шейдеры ------------------------------ */

// Формат 300 es — чтобы сборка в фоне пригодилась PixiJS (см. compile.js).
const HEAD = `#version 300 es
precision highp float;
out vec4 fragColor;
`;

export const VERT = `#version 300 es
in vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform vec2 uScreen;
out vec2 vPos;
out vec2 vUv;
void main() {
  vPos = aVertexPosition;
  vec3 s = translationMatrix * vec3(aVertexPosition, 1.0);
  vUv = s.xy / uScreen;
  gl_Position = vec4((projectionMatrix * s).xy, 0.0, 1.0);
}`;

export const COMMON = HEAD + `
in vec2 vPos;
in vec2 vUv;
uniform float uGrid, uR, uTime, uStrength, uNight, uWind;
// Светит ли на костёр лампа Foundry: днём она выбеливает пламя, ночью пересвечивает очаг.
uniform float uLit;
uniform vec2 uCenter;
// Крыши над огнём: глубина сцены, как у света Foundry (см. base-lighting в ядре).
uniform sampler2D uDepth;
uniform float uDepthAt;
// Вырез (мост над огнём): там нет ни пламени, ни очага, ни искр, ни марева.
uniform sampler2D uCut;
uniform vec4 uBounds;
float whole() { return 1.0 - texture(uCut, (vPos - uBounds.xy) / uBounds.zw).r; }
float h2(vec2 p) { p = mod(p, 289.0); p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), u.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), u.x), u.y); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(h3(i), h3(i + vec3(1, 0, 0)), u.x), b = mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), u.x);
  float c = mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), u.x), d = mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}
float fbm3(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * n3(p); p = p * 2.1 + vec3(13.1, 7.7, 3.3); a *= 0.5; } return v; }
// Мерцание: ровное дрожание и редкие всполохи.
float flare(float t) { return smoothstep(0.62, 0.86, n2(vec2(t * 0.9, 3.0))); }
float flick(float t) { return 0.80 + 0.13 * n2(vec2(t * 2.6, 1.0)) + 0.10 * n2(vec2(t * 7.3, 7.0)) + 0.28 * flare(t); }
vec2 wind() { float a = radians(uWind); return vec2(cos(a), sin(a)); }
// Виден ли огонь из-под крыши в этой точке экрана.
float open() { vec4 d = texture(uDepth, vUv); return step(d.g - 0.5 / 255.0, uDepthAt) * step(uDepthAt, 254.5 / 255.0 - d.r); }
// Второй проход — поверх света: ночью (и в сумерках) целиком, днём под лампой — само пламя
// своим цветом: тонкое место под лампой иначе белеет и зеленеет.
vec4 shine(vec4 o) {
  float ng = smoothstep(0.0, 0.4, uNight), day = (1.0 - ng) * uLit * 0.9;
  float a = mix(o.a, smoothstep(0.0, 0.5, o.a), 0.5);
  vec3 c = o.a > 0.01 ? o.rgb * min(1.0 / o.a, 1.6) : vec3(0.0);
  return vec4(o.rgb * ng + min(c, vec3(1.0)) * a * day, o.a * ng + a * day) * open();
}
vec3 heat(float h) {
  vec3 c = mix(vec3(0.10, 0.008, 0.0), vec3(0.62, 0.10, 0.008), smoothstep(0.0, 0.20, h));
  c = mix(c, vec3(0.98, 0.34, 0.03), smoothstep(0.14, 0.40, h));
  c = mix(c, vec3(1.0, 0.62, 0.14), smoothstep(0.36, 0.64, h));
  c = mix(c, vec3(1.0, 0.84, 0.42), smoothstep(0.60, 0.84, h));
  return mix(c, vec3(1.0, 0.97, 0.82), smoothstep(0.84, 1.05, h));
}
`;

// Выстрелы поленьев: место (в радиусах), возраст, зерно; направление, сила.
export const POPS = `
uniform vec4 uPop[3]; uniform vec3 uPopB[3];
`;

const CAMP = COMMON + POPS + `
uniform float uFlame, uMix, uPass, uOwn;
// Картинка сцены до света — только второму проходу: ночью огонь освещает ею землю и фишки вокруг.
uniform sampler2D uScene;
uniform vec4 uK;
uniform sampler2D uLines, uBody, uGas, uGlow;
vec2 cell(float k) { float y = floor(k / ${COLS}.0 + 0.001); return vec2(k - y * ${COLS}.0, y); }
float tap(sampler2D s, vec2 uv, float k, float px) { return texture(s, (cell(k) + clamp(uv, 0.5 / px, 1.0 - 0.5 / px)) / vec2(${COLS}.0, ${ROWS}.0)).r; }
float inside(vec2 uv) { vec2 k = step(vec2(0.0), uv) * step(uv, vec2(1.0)); return k.x * k.y; }
vec3 flameTex(vec2 uv, vec2 k) {
  float b = inside(uv);
  // Нити читаются везде, без проверки: у листа есть уменьшенные копии, и на краю кадра видеокарта
  // брала самую мелкую — вокруг костра вставал прямоугольник из чёрточек.
  vec3 o = vec3(mix(tap(uLines, uv, k.x, 256.0), tap(uLines, uv, k.y, 256.0), uMix) * b, 0.0, 0.0);
  if (b > 0.5) o.yz = vec2(mix(tap(uBody, uv, k.x, 128.0), tap(uBody, uv, k.y, 128.0), uMix),
                           mix(tap(uGas, uv, k.x, 96.0), tap(uGas, uv, k.y, 96.0), uMix));
  return o;
}
float glowTex(vec2 uv, float layer) {
  if (inside(uv) < 0.5) return 0.0;
  vec2 c = clamp(uv, 0.5 / 64.0, 1.0 - 0.5 / 64.0);
  vec2 sz = vec2(${COLS}.0, ${ROWS}.0 * 3.0), o = vec2(0.0, layer * ${ROWS}.0);
  return mix(texture(uGlow, (cell(uK.x) + o + c) / sz).r, texture(uGlow, (cell(uK.y) + o + c) / sz).r, uMix);
}
vec4 over(vec4 dst, vec3 c, float a) { return vec4(c * a, a) + dst * (1.0 - a); }
void main() {
  vec2 q = vPos / uGrid - uCenter;           // клетки от середины
  vec2 p = q / uR;                           // радиусы очага
  float r = length(p), t = uTime;
  if (r > ${REACH.toFixed(1)}) discard;
  float fa = min(uFlame, 1.0), size = uFlame > 1.0 ? 1.0 + 0.35 * (uFlame - 1.0) : 0.72 + 0.28 * uFlame;
  float fl = flick(t), fr = flare(t);
  vec2 W = wind();

  // Выстрел полена: вспышка на месте, толчок пламени, клуб дыма.
  float flash = 0.0, warm = 0.0, kick = 0.0, puff = 0.0;
  for (int i = 0; i < 3; i++) {
    float ag = uPop[i].z;
    if (ag < 0.0 || ag > 2.6) continue;
    float f = uPopB[i].y; vec2 d = p - uPop[i].xy; float d2 = dot(d, d);
    flash += uPopB[i].z * f * exp(-ag * 11.0) * smoothstep(0.0, 0.02, ag) * (exp(-d2 / 0.035) * 1.6 + exp(-d2 / 0.30) * 0.40);
    warm += f * exp(-ag * 1.6) * smoothstep(0.0, 0.08, ag) * exp(-d2 / 0.06);
    kick += f * exp(-ag * 4.5) * smoothstep(0.0, 0.06, ag);
    vec2 dir = vec2(cos(uPopB[i].x), sin(uPopB[i].x));
    vec2 pc = d - dir * 0.35 * (1.0 - exp(-ag * 4.0)) - W * 0.42 * ag;
    float pr = 0.10 + 0.34 * (1.0 - exp(-ag * 2.6));
    if (length(pc) < pr * 2.0) {
      float pn = fbm3(vec3(d * 4.5 - W * ag * 1.8, ag * 1.2 + uPop[i].w));
      puff += f * smoothstep(0.02, 0.12, ag) * pow(max(0.0, 1.0 - ag / 1.5), 1.6) * smoothstep(1.0, 0.1, length(pc) / pr + (pn - 0.45) * 1.5);
    }
  }
  fr = min(1.0, fr + kick * 0.45); fl += kick * 0.16;

  // Отсвет на всём вокруг: центр света чуть гуляет.
  vec2 wob = vec2(n2(vec2(t * 2.1, 3.0)) - 0.5, n2(vec2(t * 2.4, 8.0)) - 0.5);
  float gr = length(p + wob * 0.16);
  float edge = smoothstep(${REACH.toFixed(1)}, ${(REACH - 1).toFixed(1)}, r);
  float glow = (exp(-gr * gr * 0.30) * 0.8 + exp(-gr * gr * 0.075) * 0.42) * fl * edge * fa;
  vec3 add = vec3(1.0, 0.46, 0.15) * glow * mix(0.10, 0.07, uPass);
  vec4 o = vec4(0.0);

  if (r < 2.5) {
    // Угли на картинке карты: тлеют волнами. У своего очага светит его маска (HEARTH_FRAG).
    if (uOwn < 0.5) {
      float coal = n2(p * 6.5) * 0.6 + n2(p * 14.0 + 3.1) * 0.4;
      float br = fbm3(vec3(p * 2.1, t * 0.28));
      float ho = smoothstep(0.22, 0.70, br + 0.20 * (0.7 - r) + 0.12 * fr + warm * 0.45);
      add += vec3(1.0, 0.32, 0.05) * smoothstep(0.52, 0.78, coal) * ho * smoothstep(0.95, 0.45, r) * 0.55 * min(1.0, 0.25 + fa);
    }
    // Пламя: две ленты кадров горения, вторая повёрнута и мельче; языки кренятся по ветру.
    vec2 fq = p / size;
    fq -= W * 0.13 * length(fq);
    vec2 wr = (vec2(n2(fq * 5.0 + vec2(0.0, t * 1.7)), n2(fq * 5.0 + vec2(17.0, t * 1.9))) - 0.5) * 0.035;
    vec2 fu = (fq + wr) / (2.62 * (1.0 + 0.13 * fr)) + 0.5;
    vec3 A = flameTex(fu, uK.xy);
    float ca = cos(2.2), sa = sin(2.2);
    vec2 fq2 = vec2(fq.x * ca - fq.y * sa, fq.x * sa + fq.y * ca);
    vec3 B = flameTex((fq2 + wr) / 2.05 + 0.5, uK.zw);
    float h = A.x * (1.0 + 0.10 * fr);
    h = max(h, B.x * mix(0.0, 0.62, fr) * (1.0 - 0.75 * smoothstep(0.15, 0.7, A.x)));
    float bodyS = max(A.y, B.y * 0.55 * fr) * fa;
    h *= fa * (0.84 + 0.20 * min(fl, 1.1));
    float alpha = smoothstep(0.02, 0.62, h);
    // Кончики и тонкий край рыжие, густая середина жёлтая, белое только на нитях.
    float tc = h * mix(0.50, 1.10, smoothstep(0.02, 0.62, bodyS)) + 0.12;
    tc = min(tc, 0.60) + 0.41 * (1.0 - exp(-max(tc - 0.60, 0.0) / 0.44));
    vec3 fc = heat(tc);
    // Раскалённый газ вокруг языков: прозрачный, тёмно-рыжий, шире самого пламени.
    float gas = max(flameTex((fq + wr * 1.6) / 3.05 + 0.5, uK.xy).z, flameTex((fq2 * vec2(1.0, -1.0) + wr) / 3.6 + 0.5, uK.zw).z * 0.75) * fa;
    float ga = smoothstep(0.03, 0.85, gas);
    o = over(o, vec3(0.50, 0.14, 0.015), ga * mix(0.26, 0.17, uPass));
    add += vec3(1.0, 0.33, 0.05) * gas * mix(0.15, 0.24, uNight) * (1.0 - 0.6 * smoothstep(0.02, 0.6, h)) * (0.8 + 0.4 * fl);
    // Мягкое тело под нитями — чтобы пламя было объёмом, а не сеткой.
    o = over(o, heat(clamp(0.12 + bodyS * 0.42, 0.0, 0.54)), smoothstep(0.02, 0.9, bodyS) * 0.62);
    o = vec4(fc * alpha, alpha * 0.92) + o * (1.0 - alpha * 0.92);
    add += vec3(1.0, 0.40, 0.08) * bodyS * 0.07;
    // Ореол: размытые кадры — светится там, где сейчас пламя; на самих языках слабее.
    float b1 = glowTex(fu, 0.0), b2 = glowTex(fu, 1.0), b3 = glowTex(fq / 3.4 + 0.5, 2.0);
    add += (vec3(1.0, 0.62, 0.22) * b1 * 0.20 + vec3(1.0, 0.45, 0.09) * b2 * 0.26 + vec3(1.0, 0.36, 0.05) * b3 * 0.34) * fa * (0.75 + 0.35 * fl) * mix(0.85, 1.10, uNight) * (1.0 - 0.72 * alpha);
    if (uPass < 0.5) o = over(o, mix(vec3(0.46, 0.43, 0.40), vec3(0.15, 0.11, 0.09), uNight) + vec3(0.30, 0.13, 0.03) * fl * exp(-gr * gr * 0.4), clamp(puff, 0.0, 1.0) * 0.40);
    add += vec3(1.0, 0.62, 0.22) * flash * fa;
  }
  // Под лампой ореол нужен один раз: ночью светит нижний проход, днём лампа его сама раздувает.
  add *= 1.0 - 0.6 * uLit * mix(1.0 - uNight, 1.0, uPass);
  if (uPass > 0.5) add += texture(uScene, vUv).rgb * vec3(1.0, 0.56, 0.25) * glow * 0.95 * (1.0 - 0.85 * uLit) * (1.0 - o.a);
  vec3 c = o.rgb + add;
  // Пересвет уходит в жёлто-белый плавно, без плоских пятен.
  c = min(c, 0.80) + 0.20 * (1.0 - exp(-max(c - 0.80, 0.0) / 0.28));
  o = vec4(c, o.a) * min(uStrength, 1.0) * whole();
  // Нижний проход под дневной лампой приглушён: она разгоняет его до белого.
  fragColor = uPass > 0.5 ? shine(o) : vec4(o.rgb * (1.0 - 0.40 * uLit * (1.0 - uNight)), o.a);
}`;

const HEARTH_FRAG = COMMON + POPS + `
uniform float uFlame, uPass;
uniform sampler2D uDay, uFireL, uEmber;
void main() {
  vec2 p = (vPos / uGrid - uCenter) / uR;
  float r = length(p), t = uTime, fa = min(uFlame, 1.0);
  vec2 su = p / ${(HEARTH * 2).toFixed(1)} + 0.5;
  vec4 day = texture(uDay, su);
  if (day.a < 0.004) discard;
  vec3 base = day.rgb / day.a;
  float fl = flick(t), fr = flare(t), warm = 0.0;
  for (int i = 0; i < 3; i++) {
    float ag = uPop[i].z; if (ag < 0.0 || ag > 2.6) continue;
    vec2 d = p - uPop[i].xy; float f = uPopB[i].y;
    warm += f * exp(-ag * 1.6) * smoothstep(0.0, 0.08, ag) * exp(-dot(d, d) / 0.06);
    fl += f * exp(-ag * 4.5) * smoothstep(0.0, 0.06, ag) * 0.16;
  }
  vec2 wob = vec2(n2(vec2(t * 2.1, 3.0)) - 0.5, n2(vec2(t * 2.4, 8.0)) - 0.5);
  vec3 fp = texture(uFireL, su + wob * 0.0016).rgb;
  float em = texture(uEmber, su).r;
  vec3 c = base * 0.92 * mix(0.86, 0.50, smoothstep(1.35, 0.7, r));
  vec3 lit = fp * vec3(1.20, 0.60, 0.24) * fl * mix(0.45, 0.85 - 0.50 * uLit, uNight) * (0.85 + 0.3 * n2(p * 2.0 + wob * 2.0)) * fa;
  c += lit;
  // Угли тлеют волнами: где-то разгорается, где-то остывает.
  float br = fbm3(vec3(p * 2.1, t * 0.28));
  float ho = smoothstep(0.22, 0.70, br + 0.20 * (0.7 - r) + 0.12 * fr + warm * 0.45);
  float eh = em * (0.22 + 1.10 * ho) * (1.0 + 0.35 * smoothstep(0.75, 0.15, r)) * min(1.0, 0.35 + fa);
  float ea = smoothstep(0.03, 0.42, eh) * 0.95;
  vec3 ec = heat(clamp(0.20 + eh * 0.92, 0.0, 1.04));
  c = mix(c, ec, ea);
  c += vec3(1.0, 0.30, 0.04) * em * ho * 0.30;
  // Жар лёг на внутренние бока камней и торцы поленьев.
  float lum = dot(fp, vec3(0.35, 0.45, 0.2));
  float hot = smoothstep(0.10, 0.75, lum) * smoothstep(1.55, 0.85, r) * (0.65 + 0.35 * n2(p * 2.0 + vec2(t * 0.6, -t * 0.4))) * fa;
  c = c * mix(vec3(1.0), vec3(1.02, 0.66, 0.36), hot * 0.75) + vec3(1.0, 0.30, 0.02) * hot * 0.20 * fl * mix(0.8, 1.3, uNight);
  if (uPass > 0.5) {
    // Ночью сами светятся угли, камни — от огня.
    vec4 g = vec4(ec * ea + vec3(1.0, 0.30, 0.04) * em * ho * 0.30, ea) + vec4(lit * 0.55 * (1.0 - 0.85 * uLit) * (1.0 - ea), 0.0);
    float ng = smoothstep(0.0, 0.4, uNight);
    fragColor = g * day.a * (ng + (1.0 - ng) * uLit * 0.95 * ea) * open() * min(uStrength, 1.0) * whole();
    return;
  }
  c *= mix(1.0, mix(0.80, 0.45, ea), uLit * (1.0 - uNight));
  fragColor = vec4(c, 1.0) * day.a * min(uStrength, 1.0) * whole();
}`;

// Марево: горячий воздух преломляет всё, что под ним, — кипит на месте и тянется по ветру.
const HAZE_FRAG = COMMON + POPS + `
uniform sampler2D uScene;
uniform vec2 uScreen;
uniform float uHaze, uZoom, uFlame;
void main() {
  vec2 p = (vPos / uGrid - uCenter) / uR;
  float d = length(p), t = uTime;
  if (d > ${HAZE.toFixed(1)}) discard;
  float fr = flare(t);
  for (int i = 0; i < 3; i++) { float ag = uPop[i].z; if (ag > 0.0 && ag < 2.6) fr += uPopB[i].y * exp(-ag * 4.5) * smoothstep(0.0, 0.06, ag) * 0.45; }
  vec2 W = wind(), dr = -W * t * 1.5;
  float m = smoothstep(2.75, 1.15, d + (n2(p * 1.6 - W * t * 0.7) - 0.5) * 0.7);
  if (m < 0.003) discard;
  float a = n3(vec3(p * 3.1 + dr, t * 1.5)), b = n3(vec3(p * 3.1 + dr + vec2(7.3, 3.1), t * 1.5 + 9.0));
  float c = n3(vec3(p * 8.5 + dr * 2.1, t * 3.1)), e = n3(vec3(p * 8.5 + dr * 2.1 + vec2(4.7, 8.9), t * 3.1 + 5.0));
  vec2 o = ((vec2(a, b) - 0.5) + 0.42 * (vec2(c, e) - 0.5)) * m;
  float z = ((a - b) * 0.8 + (c - e) * 0.5) * m;
  // Само пламя и камни гнутся слабее, чем земля вокруг.
  float k = uHaze * (0.85 + 0.6 * min(fr, 1.0)) * mix(0.30, 1.0, smoothstep(0.85, 1.5, d)) * min(1.0, uFlame * 1.5);
  vec2 off = o * 0.135 * k * uR * uGrid * uZoom / uScreen;
  vec3 col = texture(uScene, clamp(vUv + off, vec2(0.001), vec2(0.999))).rgb * (1.0 + 0.13 * z * k);
  fragColor = vec4(col, 1.0) * open() * whole() * smoothstep(${HAZE.toFixed(1)}, ${(HAZE - 0.2).toFixed(1)}, d);
}`;

/** Кусок картинки сцены в запасную текстуру: читать и писать одну и ту же нельзя. */
export const COPY_FRAG = HEAD + `
in vec2 vPos;
in vec2 vUv;
uniform sampler2D uScene;
void main() { fragColor = vec4(texture(uScene, vUv).rgb, 1.0); }`;

/* ------------------------------ Искры ------------------------------ */

const SEG = 8, EVERY = 2.6;
export const SLOTS = 3;
const BURST = 96, CHIP = 6, EMITTERS = 44, PER = 12, DRAFT = 80;

/** Откуда стреляют поленья и где тлеют угли: места на своём очаге, в радиусах. */
const LOGS = [[0.01, -0.57], [0.25, -0.43], [0.50, -0.02], [0.41, 0.48], [-0.09, 0.50], [-0.50, 0.32], [-0.53, -0.32]];
const COALS = [0.513, 0.147, 0.05, -0.55, 0.191, 0.419, -0.322, 0.078, -0.222, 0.372, 0.784, 0.184, 0.169, -0.672, -0.103, -0.613, 0.144, -0.403, 0.406, 0.744, 0.584, -0.234, 0.119, 0.763, 0.009, 0.431, -0.566, -0.531, -0.466, 0.425, 0.359, 0.041, 0.431, -0.575, -0.491, 0.078, -0.294, -0.416, -0.816, 0.163, 0.316, -0.138, -0.281, -0.747, -0.25, -0.203, 0.294, -0.322, -0.056, -0.434, -0.288, 0.616, 0.222, 0.225, 0.506, -0.006, -0.647, -0.194, -0.491, -0.094, 0.675, -0.081, -0.659, 0.106];

export const rnd = (n) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

/** Выстрелы поленьев к моменту `t`: каждый из трёх слотов живёт своим чередом. `wild` — куда попало. */
export function pops(t, uPop, uPopB, amount, flash, spots = LOGS, wild = false) {
  const P = EVERY * SLOTS;
  for (let b = 0; b < SLOTS; b++) {
    const off = b * EVERY, at = (c) => c * P + off + (rnd(c * 31 + b * 7 + 1) - 0.5) * EVERY * 0.9;
    let c = Math.floor((t - off) / P + 0.5);
    if (at(c) > t) c--;
    const s = c * 97 + b * 13, l = spots[Math.floor(rnd(s + 2) * spots.length)];
    uPop[b * 4] = l[0] + (rnd(s + 5) - 0.5) * 0.1;
    uPop[b * 4 + 1] = l[1] + (rnd(s + 6) - 0.5) * 0.1;
    uPop[b * 4 + 2] = t - at(c);
    uPop[b * 4 + 3] = rnd(s + 8) * 100;
    uPopB[b * 3] = wild ? rnd(s + 3) * 6.283 : Math.atan2(l[1], l[0]) + (rnd(s + 3) - 0.5) * 1.5;
    uPopB[b * 3 + 1] = (0.40 + 0.60 * Math.pow(rnd(s + 4), 1.3)) * Math.min(1, amount);
    uPopB[b * 3 + 2] = flash;
  }
}

/** Одна сетка на все костры: искра — лента из SEG звеньев и квадрат под бусину с ореолом. */
let sparkGeometry = null;
export function sparks() {
  if (sparkGeometry) return sparkGeometry;
  const n = SLOTS * (BURST + CHIP) + EMITTERS * PER + DRAFT, v = [], ix = [];
  for (let i = 0; i < n; i++) {
    let kind, a, b = 0, share;
    if (i < SLOTS * BURST) { kind = 0; a = i % SLOTS; b = Math.floor(i / SLOTS); share = b / BURST; }
    else if (i < SLOTS * (BURST + CHIP)) { const k = i - SLOTS * BURST; kind = 1; a = k % SLOTS; b = Math.floor(k / SLOTS); share = b / CHIP; }
    else if (i < SLOTS * (BURST + CHIP) + EMITTERS * PER) { const k = i - SLOTS * (BURST + CHIP); kind = 2; a = k % EMITTERS; b = Math.floor(k / EMITTERS); share = (b / PER) * 0.6 + (a / EMITTERS) * 0.4; }
    else { kind = 3; a = i - SLOTS * (BURST + CHIP) - EMITTERS * PER; share = a / DRAFT; }
    let base = v.length / 8;
    for (let s = 0; s <= SEG; s++) for (const side of [-1, 1]) v.push(kind, a, b, share, s / SEG, side, 0, i);
    for (let s = 0; s < SEG; s++) { const k = base + s * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    base = v.length / 8;
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) v.push(kind, a, b, share, x, y, 1, i);
    ix.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const buf = new PIXI.Buffer(new Float32Array(v), true, false);
  sparkGeometry = new PIXI.Geometry()
    .addAttribute("a0", buf, 4, false, PIXI.TYPES.FLOAT, 32, 0)
    .addAttribute("a1", buf, 4, false, PIXI.TYPES.FLOAT, 32, 16)
    .addIndex(new Uint16Array(ix));
  // Общая: меш, умирая, не должен уносить её с собой.
  sparkGeometry.refCount++;
  return sparkGeometry;
}

export const SPARK_VERT = `#version 300 es
precision highp float;
in vec4 a0;   // род, группа, номер, доля
in vec4 a1;   // вдоль (или x), поперёк (или y), 0 лента / 1 ореол, сквозной номер
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform float uTime, uR, uGrid, uAmount, uNight, uMin, uWind;
uniform vec2 uCenter, uScreen;
uniform vec4 uPop[3]; uniform vec3 uPopB[3]; uniform vec2 uCoal[32];
// Пожар: точки разбросаны по области, вокруг каждой — круг радиуса uJit; за маской искр нет.
uniform float uJit;
uniform vec4 uBounds;
uniform sampler2D uMask;
out vec4 vA; out vec4 vB; out vec2 vUv; out vec2 vCut;
float h1(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
float gK, gD, gRise, gAmp, gSd, gVz;
vec2 gP, gV, gDr, gUp;
vec2 pos(float u) {
  if (gK > 0.5 && gK < 1.5) {                         // головешка: бросок, один подскок, лежит и остывает
    float g = 9.0, T1 = 2.0 * gVz / g, vz2 = gVz * 0.38, T2 = 2.0 * vz2 / g, z = 0.0; vec2 p = gP + gV * min(u, T1);
    if (u < T1) z = gVz * u - 0.5 * g * u * u;
    else { float w = min(u - T1, T2); p += gV * 0.38 * w; z = vz2 * w - 0.5 * g * w * w; }
    return p + vec2(0.0, -0.30) * z;
  }
  float e = (1.0 - exp(-gD * u)) / gD;
  vec2 p = gP + gV * e + gDr * (u - e) + gUp * gRise * u * u * 0.5;
  vec2 sw = vec2(sin(u * 4.7 + gSd * 6.0) - sin(gSd * 6.0), cos(u * 3.9 + gSd * 9.0) - cos(gSd * 9.0))
          + 0.45 * vec2(sin(u * 11.3 + gSd * 4.0) - sin(gSd * 4.0), cos(u * 9.7 + gSd * 7.0) - cos(gSd * 7.0));
  return p + sw * gAmp * smoothstep(0.0, 0.9, u);
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = vec4(0.0); vB = vec4(0.0); vUv = vCut = vec2(0.0);
  float vis = step(a0.w, uAmount * 0.5 - 0.001);
  if (vis < 0.5) return;
  float kind = a0.x, grp = a0.y, num = a0.z;
  float u = -1.0, life = 1.0, wd = 0.02, tr = 0.05, hot = 1.0, gain = 1.0, hal = 4.0;
  float rad = radians(uWind); gUp = vec2(cos(rad), sin(rad));
  gK = kind; gD = 3.0; gRise = 0.0; gAmp = 0.0; gDr = vec2(0.0); gVz = 0.0; gP = vec2(0.0); gV = vec2(0.0);
  if (kind < 1.5) {
    vec4 pp = uPop[0]; vec3 pb = uPopB[0];
    if (grp > 0.5) { pp = uPop[1]; pb = uPopB[1]; }
    if (grp > 1.5) { pp = uPop[2]; pb = uPopB[2]; }
    float sd = pp.w + num * 7.31 + grp * 3.7, f = pb.y;
    gSd = h1(sd + 9.0);
    if (kind < 0.5) {
      // Пачка: большая часть летит конусом, редкие — куда попало; хвост пачки догоняет мелким треском.
      float late = step(0.72, h1(sd + 1.0));
      u = pp.z - mix(0.07 * h1(sd + 2.0), 0.14 + 0.30 * h1(sd + 2.0), late);
      float an = pb.x + (h1(sd + 3.0) + h1(sd + 4.0) - 1.0) * 1.05 + step(0.86, h1(sd + 5.0)) * (h1(sd + 6.0) - 0.5) * 5.0;
      float q = h1(sd + 7.0);
      gP = pp.xy + vec2(h1(sd + 10.0) - 0.5, h1(sd + 11.0) - 0.5) * 0.10;
      gV = vec2(cos(an), sin(an)) * mix(2.4, 9.6, q * q) * mix(0.75, 1.1, f) * mix(1.0, 0.55, late);
      gD = mix(2.6, 4.6, h1(sd + 12.0));
      gDr = gUp * mix(0.15, 0.50, h1(sd + 13.0)) + vec2(cos(an), sin(an)) * 0.18;
      gRise = mix(0.15, 0.75, h1(sd + 14.0)); gAmp = mix(0.02, 0.07, h1(sd + 15.0));
      life = mix(0.75, 2.1, h1(sd + 16.0)) * mix(0.75, 1.1, f);
      wd = mix(0.014, 0.025, h1(sd + 18.0)) * (1.0 + 0.6 * step(0.80, h1(sd + 17.0)));
      tr = mix(0.045, 0.085, h1(sd + 19.0)); hot = 1.05; gain = 1.25; hal = 4.2;
      vis *= step(a0.w, 0.30 + 0.70 * f);
    } else {
      // Головешки: только на сильный выстрел.
      u = pp.z - 0.05 * h1(sd + 2.0);
      float an = pb.x + (h1(sd + 3.0) - 0.5) * 1.5;
      gVz = mix(2.6, 4.0, h1(sd + 4.0));
      gP = pp.xy; gV = vec2(cos(an), sin(an)) * mix(1.05, 2.0, h1(sd + 5.0)) * 9.0 / (2.0 * gVz);
      life = mix(2.1, 3.1, h1(sd + 6.0)); wd = mix(0.020, 0.032, h1(sd + 7.0)); tr = 0.07; hot = 0.98; gain = 1.1; hal = 3.6;
      vis *= step(0.62, f) * step(0.25, h1(sd + 8.0));
    }
  } else if (kind < 2.5) {
    // Треск угля: уголёк вспыхивает и отдаёт в воздух струйку мелких искр.
    float per = 2.6 + 1.6 * h1(grp * 5.3 + 0.7), kk = uTime / per + h1(grp * 2.9);
    float cyc = mod(floor(kk), 997.0), loc = fract(kk) * per;
    float cs = grp * 17.0 + cyc * 3.1, sd = cs + num * 5.7;
    gSd = h1(sd + 1.0);
    u = loc - num * (0.035 + 0.05 * h1(cs + 2.0)) - 0.04 * h1(sd + 2.0);
    vec2 c = uCoal[int(floor(h1(cs + 3.0) * 31.999))];
    if (uJit > 0.0) { float ja = h1(cs + 21.0) * 6.2831853; gP = c + vec2(cos(ja), sin(ja)) * sqrt(h1(cs + 22.0)) * uJit; c = vec2(0.0); }
    else gP = c;
    vec2 src = gP;
    gP = src + vec2(h1(sd + 3.0) - 0.5, h1(sd + 4.0) - 0.5) * 0.05;
    float an = h1(cs + 4.0) * 6.2831853 + (h1(sd + 5.0) - 0.5) * 2.4;
    gV = vec2(cos(an), sin(an)) * mix(0.35, 1.5, h1(sd + 6.0)) + gUp * 0.35 + c * mix(0.0, 1.1, h1(sd + 14.0));
    gD = mix(2.2, 3.6, h1(sd + 7.0));
    gDr = gUp * mix(0.35, 0.95, h1(sd + 8.0)) + c * mix(0.15, 0.95, h1(sd + 9.0));
    gRise = mix(0.0, 0.45, h1(sd + 10.0)); gAmp = mix(0.05, 0.15, h1(sd + 11.0));
    life = min(mix(1.1, 2.5, h1(sd + 12.0)), per - num * 0.085 - 0.06);
    wd = mix(0.013, 0.023, h1(sd + 13.0)); tr = 0.07; hot = 1.02; gain = 1.3; hal = 4.4;
    vis *= step(0.22, h1(cs + 6.0));
    if (num < 0.5) { gV = vec2(0.0); gDr = vec2(0.0); gRise = 0.0; gAmp = 0.0; u = loc; life = 0.75; wd = 0.026; tr = 0.0; hal = 5.0; gain = 1.0; }
  } else {
    // Искры в тяге пламени.
    float per = 1.1 + 1.5 * h1(grp * 3.1), kk = uTime / per + h1(grp * 7.7);
    float sd = grp * 13.0 + mod(floor(kk), 997.0) * 1.7;
    gSd = h1(sd + 1.0); u = fract(kk) * per; life = per;
    float a = h1(sd) * 6.2831853, r0 = sqrt(h1(sd + 2.0)) * 0.7;
    gP = vec2(cos(a), sin(a)) * r0;
    vec2 outw = gP;
    if (uJit > 0.0) gP = uCoal[int(floor(h1(sd + 8.0) * 31.999))] + gP * uJit * 1.4;
    gV = (outw * 0.9 + vec2(h1(sd + 3.0) - 0.5, h1(sd + 4.0) - 0.5) * 1.3 + gUp * 0.4) * mix(0.7, 1.7, h1(sd + 5.0));
    gD = 1.5; gDr = gUp * 0.45 + outw * 0.4; gRise = 0.25; gAmp = mix(0.03, 0.09, h1(sd + 6.0));
    wd = mix(0.010, 0.018, h1(sd + 7.0)); hot = 0.95;
  }
  float lf = u / life;
  vis *= step(0.0, u) * step(lf, 1.0);
  if (vis < 0.5) return;
  if (uJit > 0.0 && textureLod(uMask, ((uCenter + gP * uR) * uGrid - uBounds.xy) / uBounds.zw, 0.0).r < 0.5) return;
  float tw = 0.72 + 0.28 * sin(uTime * mix(17.0, 33.0, gSd) + gSd * 40.0);
  if (kind > 0.5 && kind < 1.5) tw = 0.85 + 0.15 * sin(uTime * 9.0 + gSd * 40.0);
  float li = smoothstep(0.0, 0.05, u) * pow(1.0 - lf, 0.55) * tw * gain;
  float cool = hot - lf * mix(0.80, 0.62, step(0.5, kind));
  wd *= mix(1.15, 0.55, lf) * (1.0 + 0.25 * sin(3.14159 * min(1.0, lf * 1.6)));
  // Мельче точки экрана искра не делается — тускнеет.
  float px = max(wd, uMin);
  li *= mix(1.0, wd / px, 0.5);
  wd = px;
  vec2 p;
  if (a1.z < 0.5) {
    float uu = max(u - a1.x * tr, 0.0);
    vec2 t0 = pos(uu + 0.004) - pos(max(uu - 0.004, 0.0));
    float L = length(t0); vec2 tg = L > 1e-5 ? t0 / L : vec2(0.0, 1.0);
    p = pos(uu) + vec2(-tg.y, tg.x) * a1.y * wd * 0.95 * pow(1.0 - a1.x, 0.7);
    vB = vec4(a1.x, a1.y, 0.0, 0.0);
  } else {
    float hs = wd * hal * mix(1.0, 1.35, uNight);
    p = pos(u) + a1.xy * hs;
    vB = vec4(a1.x, a1.y, 1.0, wd / hs);
  }
  vA = vec4(cool, li, kind, lf);
  vCut = ((uCenter + p * uR) * uGrid - uBounds.xy) / uBounds.zw;
  vec3 s = translationMatrix * vec3((uCenter + p * uR) * uGrid, 1.0);
  vUv = s.xy / uScreen;
  gl_Position = vec4((projectionMatrix * s).xy, 0.0, 1.0);
}`;

export const SPARK_FRAG = HEAD + `
in vec4 vA; in vec4 vB; in vec2 vUv; in vec2 vCut;
uniform float uNight, uPass, uStrength, uDepthAt, uLit;
uniform sampler2D uDepth, uCut;
vec3 heat(float h) {
  vec3 c = mix(vec3(0.16, 0.012, 0.0), vec3(0.72, 0.11, 0.008), smoothstep(0.0, 0.22, h));
  c = mix(c, vec3(1.0, 0.34, 0.03), smoothstep(0.16, 0.42, h));
  c = mix(c, vec3(1.0, 0.64, 0.14), smoothstep(0.38, 0.66, h));
  c = mix(c, vec3(1.0, 0.86, 0.46), smoothstep(0.62, 0.86, h));
  return mix(c, vec3(1.0, 0.98, 0.86), smoothstep(0.86, 1.04, h));
}
void main() {
  if (vA.y <= 0.0) discard;
  vec4 o;
  if (vB.z < 0.5) {
    float ac = 1.0 - vB.y * vB.y, a = ac * pow(1.0 - vB.x, 1.5);
    if (a < 0.004) discard;
    vec3 c = heat(vA.x - 0.10 - 0.42 * vB.x - 0.25 * (1.0 - ac));
    float k = clamp(a * 1.25, 0.0, 1.0) * clamp(vA.y, 0.0, 1.0);
    o = vec4(c * k, k * 0.55 * smoothstep(0.25, 0.75, vA.x));
  } else {
    float d = length(vB.xy);
    if (d > 1.0) discard;
    float g = exp(-d * d * 5.0) - 0.0067;
    vec3 c = mix(vec3(1.0, 0.30, 0.04), vec3(1.0, 0.55, 0.16), clamp(vA.x, 0.0, 1.0));
    float b = smoothstep(vB.w * 1.12, vB.w * 0.55, d), li = clamp(vA.y, 0.0, 1.0);
    // Остывшая искра только прибавляет свет: с прозрачностью она темнила бы пламя точками.
    vec3 bc = heat(vA.x * mix(0.72, 1.0, li) - 0.16 * smoothstep(vB.w * 0.35, vB.w, d));
    float k = b * smoothstep(0.0, 0.35, li);
    o = vec4(c * g * vA.y * mix(0.26, 0.40, uNight) * (1.0 - k) + bc * k * max(1.0, vA.y), k * 0.6 * smoothstep(0.35, 0.80, vA.x));
  }
  o *= min(uStrength, 1.0) * (1.0 - texture(uCut, vCut).r);
  // Под лампой днём искры рисует второй проход, под ней они зеленеют.
  if (uPass < 0.5) o *= 1.0 - 0.9 * uLit * (1.0 - uNight);
  else {
    vec4 d = texture(uDepth, vUv);
    float ng = smoothstep(0.0, 0.4, uNight);
    o *= (ng + (1.0 - ng) * uLit) * step(d.g - 0.5 / 255.0, uDepthAt) * step(uDepthAt, 254.5 / 255.0 - d.r);
  }
  fragColor = o;
}`;

/* ------------------------------ Кадры ------------------------------ */

let assets = null, loading = null, failed = false;

/** Серая картинка → одноканальная текстура: память вчетверо меньше, чем у цветной. */
export async function grey(name, mip) {
  const res = await fetch(foundry.utils.getRoute(`${DIR}/${name}.webp`));
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const { width: w, height: h } = bmp, data = new Uint8Array(w * h), step = 256;
  const c = new OffscreenCanvas(w, step), g = c.getContext("2d", { willReadFrequently: true });
  // Полосами: целиком три атласа — полсотни мегабайт разом.
  for (let y = 0; y < h; y += step) {
    const n = Math.min(step, h - y);
    g.drawImage(bmp, 0, y, w, n, 0, 0, w, n);
    const px = g.getImageData(0, 0, w, n).data;
    for (let i = 0, o = y * w; i < px.length; i += 4, o++) data[o] = px[i];
    await new Promise((r) => setTimeout(r));
  }
  bmp.close();
  return PIXI.Texture.fromBuffer(data, w, h, {
    format: PIXI.FORMATS.RED, type: PIXI.TYPES.UNSIGNED_BYTE, alphaMode: PIXI.ALPHA_MODES.NO_PREMULTIPLIED_ALPHA,
    scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: mip ? PIXI.MIPMAP_MODES.ON : PIXI.MIPMAP_MODES.OFF, wrapMode: PIXI.WRAP_MODES.CLAMP
  });
}

/** Собираются ли шейдеры на этой видеокарте: PIXI узнаёт об этом молча и поздно. */
export function checkShaders(list) {
  const gl = canvas.app.renderer.gl;
  for (const [name, src] of list) {
    const sh = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    const bad = !gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost() ? gl.getShaderInfoLog(sh) || "?" : null;
    gl.deleteShader(sh);
    if (bad) throw new Error(`shader "${name}": ${bad}`);
  }
}

async function load() {
  checkShaders([["campfire", CAMP], ["hearth", HEARTH_FRAG], ["haze", HAZE_FRAG], ["copy", COPY_FRAG], ["sparks", SPARK_FRAG]]);
  const tex = (n) => ownTexture(`${DIR}/${n}.webp`);
  const [lines, body, gas, glow, day, light, ember] = await Promise.all([
    grey("lines", true), grey("body"), grey("gas"), grey("glow"), tex("hearth_day"), tex("hearth_light"), tex("hearth_ember"),
    allBuilt([[VERT, CAMP], [VERT, HEARTH_FRAG], [VERT, HAZE_FRAG], [VERT, COPY_FRAG], [SPARK_VERT, SPARK_FRAG]])
  ]);
  if (!day || !light || !ember) throw new Error("hearth");
  return { lines, body, gas, glow, day, light, ember };
}

/** Загрузить кадры и собрать шейдеры один раз на игрока; `then` — когда готово. */
function ready(then) {
  if (assets) return true;
  loading ??= load().then((a) => { assets = a; }, (err) => { failed = true; console.error(`${MODULE_ID} | campfire`, err); });
  loading.then(() => { if (assets) then(); });
  return false;
}

/** Не вышло: костёр рисует прежний шейдер. Пока грузится — ещё не «не вышло». */
export const campfireFailed = () => failed;

/* ------------------------------ Марево ------------------------------ */

// Лампы Foundry рисуют пол заново по текстуре основной группы, поэтому меш поверх неё
// пропадал. Марево правит саму текстуру: запасной путь отрисовки группы (CachedContainer)
// зовётся сразу после неё — куски вокруг костров копируются и ложатся обратно со сдвигом.
let air = null, spare = null;
/** Сколько кадров подряд гнуть было нечего. */
let idle = 0;

export function openAir() {
  if (air && !air.destroyed) return air;
  air = new PIXI.Container();
  air.name = `${MODULE_ID}.air`;
  air.eventMode = "none";
  // Сам не рисуется — только держит у мешей место на сцене.
  air.renderable = false;
  air.elevation = air.sortLayer = air.sort = 0;
  canvas.primary.addChild(air);
  return air;
}

function closeAir() {
  if (spare) canvas.primary?.removeRenderTexture(spare);
  spare = null;
  if (air && !air.destroyed) air.destroy({ children: false });
  air = null;
}

function warp(renderer) {
  const list = air && !air.destroyed ? air.children.filter((m) => m.visible) : [];
  if (!list.length) {
    // Марева давно не видно: текстура во весь экран без дела не нужна, понадобится — `needAir` заведёт новую.
    if (++idle === 120) setTimeout(() => {
      if (idle < 120 || !spare) return;
      canvas.primary?.removeRenderTexture(spare);
      spare = null;
    }, 0);
    return;
  }
  idle = 0;
  const scene = canvas.primary.renderTexture;
  for (const m of list) {
    m.blmCopy.shader.uniforms.uScene = scene;
    m.blmCopy.transform = m.transform;
    m.blmCopy.worldAlpha = 1;
    m.blmCopy.render(renderer);
  }
  renderer.batch.flush();
  renderer.renderTexture.bind(scene);
  for (const m of list) {
    m.shader.uniforms.uScene = spare;
    m.render(renderer);
  }
  renderer.batch.flush();
}

/** Запасная текстура — только пока есть что гнуть. */
export function needAir() {
  if (!spare) {
    idle = 0;
    spare = canvas.primary.createRenderTexture({ renderFunction: warp, clearColor: [0, 0, 0, 1] });
    spare.baseTexture.scaleMode = PIXI.SCALE_MODES.LINEAR;
  }
}

/* ------------------------------ Костёр ------------------------------ */

export const phaseOf = (id) => {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return (h % 100000) / 100;
};

function box(center, half) {
  const x = center[0], y = center[1];
  return new PIXI.Geometry()
    .addAttribute("aVertexPosition", new Float32Array([x - half, y - half, x + half, y - half, x + half, y + half, x - half, y + half]), 2)
    .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
}

/**
 * Костёр области. `zone` — её меш, уровень, вырез и рамка (см. makeZone в main.js),
 * `looks` — ползунки (`uFlame`, `uWind`, `uHaze`, …). Пока кадры грузятся — `null`,
 * потом зовётся `again`.
 */
export function makeCampfire(region, { level, cut, bounds, center, radius, grid, looks }, again) {
  if (!ready(again)) return null;
  const R = Math.min(R_MAX, Math.max(R_MIN, radius * INNER));
  const uCenter = new Float32Array([center.x / grid, center.y / grid]);
  const at = [center.x, center.y];
  // Общее для всех слоёв: один набор величин, кадр меняет его один раз.
  const pop = new Float32Array(SLOTS * 4), popB = new Float32Array(SLOTS * 3);
  const screen = new Float32Array([1, 1]), k = new Float32Array(4);
  const base = {
    uGrid: grid, uR: R, uCenter, uTime: 0, uNight: 0, uWind: 210, uStrength: 1, uFlame: 1, uLit: 0, uScreen: screen,
    uPop: pop, uPopB: popB, uDepth: PIXI.Texture.EMPTY, uDepthAt: 0,
    uCut: cut, uBounds: new Float32Array([bounds.x, bounds.y, bounds.width, bounds.height])
  };
  const fire = { R, grid, level, at, pop, popB, screen, k, phase: phaseOf(region.id), rate: Math.min(1.25, Math.max(0.6, Math.pow(0.62 / R, 0.3))), calm: !!game.settings.get("core", "photosensitiveMode"), meshes: [], elevation: level?.elevation.base ?? 0, looks: {}, lit: 0, look: -1e6 };

  const add = (parent, geometry, vert, frag, uniforms, opts = {}) => {
    const mesh = new PIXI.Mesh(geometry, PIXI.Shader.from(vert, frag, { ...base, ...uniforms }));
    mesh.name = `${MODULE_ID}.${region.id}.${opts.name}`;
    mesh.eventMode = "none";
    mesh.blmKind = opts.kind;
    if (parent === canvas.primary) {
      mesh.elevation = fire.elevation;
      mesh.sortLayer = opts.layer;
      mesh.sort = opts.sort ?? 0;
      canvas.primary.addChild(mesh);
    } else parent.addChild(mesh);
    fire.meshes.push(mesh);
    return mesh;
  };

  const ground = box(at, HEARTH * R * grid), wide = box(at, REACH * R * grid), near = box(at, HAZE * R * grid);
  const hearth = { uDay: assets.day, uFireL: assets.light, uEmber: assets.ember };
  const camp = { uLines: assets.lines, uBody: assets.body, uGas: assets.gas, uGlow: assets.glow, uMix: 0, uK: k, uOwn: 0, uPass: 0, uScene: PIXI.Texture.EMPTY };
  const coal = { uCoal: new Float32Array(COALS), uAmount: 1, uMin: 0.01, uPass: 0, uJit: 0, uMask: PIXI.Texture.WHITE };
  add(canvas.primary, ground, VERT, HEARTH_FRAG, { ...hearth, uPass: 0 }, { name: "hearth", kind: "hearth", layer: HEARTH_LAYER });
  add(canvas.primary, wide, VERT, CAMP, camp, { name: "campfire", kind: "camp", layer: ABOVE_TOKENS, sort: 1 });
  add(canvas.primary, sparks(), SPARK_VERT, SPARK_FRAG, coal, { name: "sparks", kind: "sparks", layer: ABOVE_TOKENS, sort: 2 });
  if (canvas.primary.createRenderTexture) {
    const haze = add(openAir(), near, VERT, HAZE_FRAG, { uScene: PIXI.Texture.EMPTY, uHaze: 1, uZoom: 1 }, { name: "haze", kind: "haze" });
    haze.blmCopy = new PIXI.Mesh(near, PIXI.Shader.from(VERT, COPY_FRAG, { uScene: PIXI.Texture.EMPTY, uScreen: screen }));
  }
  if (canvas.environment) {
    add(canvas.environment, ground, VERT, HEARTH_FRAG, { ...hearth, uPass: 1 }, { name: "hearth.glow", kind: "hearthNight" });
    add(canvas.environment, wide, VERT, CAMP, { ...camp, uPass: 1 }, { name: "campfire.glow", kind: "campNight" });
    add(canvas.environment, sparks(), SPARK_VERT, SPARK_FRAG, { ...coal, uPass: 1 }, { name: "sparks.glow", kind: "sparksNight" });
  }
  canvas.primary.sortDirty = true;
  lookCampfire(fire, looks);
  return fire;
}

/** Переложить ползунки. */
export function lookCampfire(fire, looks) {
  fire.looks = looks;
  for (const mesh of fire.meshes) {
    if (mesh.destroyed) continue;
    const u = mesh.shader.uniforms;
    u.uFlame = looks.uFlame;
    u.uWind = looks.uWind;
    u.uStrength = looks.uStrength;
    if ("uOwn" in u) u.uOwn = looks.uHearth > 0.5 ? 1 : 0;
    if ("uHaze" in u) u.uHaze = looks.uHaze;
    if ("uAmount" in u) u.uAmount = looks.uFireSparks;
  }
}

/** Светит ли на костёр лампа (не общий свет) и не накрыт ли он кроной или мостом. */
function underLamp({ at, elevation }) {
  const [x, y] = at;
  let lamp = false;
  for (const s of canvas.effects?.lightSources ?? []) {
    if (!s.active || s === canvas.environment?.globalLightSource) continue;
    const r = Math.max(s.data?.dim ?? 0, s.data?.bright ?? 0);
    if (Math.hypot(s.x - x, s.y - y) < r) { lamp = true; break; }
  }
  if (!lamp) return 0;
  for (const t of canvas.tiles?.placeables ?? []) {
    if (!(t.document.elevation > elevation) || !t.mesh?.visible || t.mesh.alpha < 0.3) continue;
    if (t.bounds.contains(x, y)) return 0;
  }
  return 1;
}

/** Лампы и тайлы двигают редко — смотрим два-три раза в секунду. */
export function lampCheck(fire) {
  const now = performance.now();
  if (Math.abs(now - fire.look) < 400) return;
  fire.look = now;
  fire.lit = underLamp(fire);
}

/** Дрожит ли воздух. С верхнего этажа огонь нижнего виден в проём — над чужим полом не дрожит. */
export function hazy({ level, looks }) {
  return (!level || level.isView !== false) && looks.uHaze > 0.01 && looks.uFlame > 0.01
    && canvas.performance?.mode !== CONST.CANVAS_PERFORMANCE_MODES.LOW;
}

/** Кадр: `clock` — часы зоны, `shown` — виден ли её этаж и горит ли костёр (а не пожар). */
export function tickCampfire(fire, clock, shown, night) {
  const { looks, R, grid, at } = fire;
  const { x: sx, y: sy, width, height } = canvas.app.renderer.screen;
  const t = (clock + fire.phase) * fire.rate;
  const st = canvas.stage, zoom = st.scale.x;
  // За краем экрана не рисуем вовсе.
  const px = st.worldTransform.apply({ x: at[0], y: at[1] }), far = REACH * R * grid * zoom;
  const near = shown && px.x > sx - far && px.x < sx + width + far && px.y > sy - far && px.y < sy + height + far;
  if (!near) {
    for (const mesh of fire.meshes) if (!mesh.destroyed) mesh.visible = false;
    return;
  }
  const f = t * FPS, k0 = Math.floor(f), second = Math.floor(FRAMES * 0.47);
  fire.k[0] = k0 % FRAMES;
  fire.k[1] = (k0 + 1) % FRAMES;
  fire.k[2] = (k0 + second) % FRAMES;
  fire.k[3] = (k0 + second + 1) % FRAMES;
  pops(t, fire.pop, fire.popB, looks.uFireSparks, fire.calm ? 0 : 1);
  fire.screen[0] = width;
  fire.screen[1] = height;
  const depth = canvas.masks?.depth, depthAt = depth?.mapElevation?.(fire.elevation) ?? 0;
  const haze = hazy(fire);
  lampCheck(fire);
  const own = looks.uHearth > 0.5, dark = night > 0.02, sparkle = looks.uFireSparks > 0.01, over = dark || fire.lit > 0;
  for (const mesh of fire.meshes) {
    if (mesh.destroyed) continue;
    const u = mesh.shader.uniforms;
    u.uTime = t;
    u.uNight = night;
    u.uLit = fire.lit;
    u.uDepth = depth?.renderTexture ?? PIXI.Texture.EMPTY;
    u.uDepthAt = depthAt;
    if ("uMix" in u) u.uMix = f - k0;
    switch (mesh.blmKind) {
      case "hearth": mesh.visible = own; break;
      case "hearthNight": mesh.visible = own && over; break;
      case "camp": mesh.visible = true; break;
      case "campNight": mesh.visible = over; u.uScene = canvas.primary.renderTexture; break;
      case "sparks": mesh.visible = sparkle; break;
      case "sparksNight": mesh.visible = sparkle && over; break;
      case "haze":
        mesh.visible = haze;
        u.uZoom = zoom;
        if (haze) needAir();
        break;
    }
    if ("uMin" in u) u.uMin = 0.9 / (zoom * R * grid);
  }
}

/** Убрать костёр или пожар. */
export function dropCampfire(fire) {
  for (const mesh of fire.meshes) {
    if (mesh.destroyed) continue;
    mesh.blmCopy?.destroy();
    mesh.destroy();
  }
  fire.meshes.length = 0;
  if (air && !air.destroyed && !air.children.length) closeAir();
}
