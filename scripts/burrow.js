// Норы. Токен зарывается (действие движения «Копать», `burrow`) — на месте, где он
// ушёл под землю, остаётся нора с кучкой вынутой земли; где вылез — ещё одна.
// Цвет норы и кучки берётся с картинки пола под ней: в траве — травянистый край
// и бурая земля, на песке — песчаная, на снегу — белёсая.
//
// Норы — флаг сцены `burrows` (пишет активный Мастер, какую бы сцену он ни смотрел),
// поэтому видны всем и остаются после перезагрузки. Скрытый токен нор не оставляет:
// нора выдала бы его игрокам.
// Засыпать — кнопка в окне сцены, вкладка «Окружение»,
// или `game.modules.get("burn-living-map").api.clearBurrows()`.

import { surfaceAt } from "./particles.js";
import { VERT300 } from "./shaders.js";
import { built } from "./compile.js";
import { opt } from "./settings.js";

const MODULE_ID = "burn-living-map";
const BURROW = "burrow";
/**
 * Прямо на полу своего этажа: над картинкой пола и водой эффектов (слой 1),
 * под тайлами (500) — мебель, деревья и крыши стоят поверх норы.
 */
const PITS = 2;
/** Новая нора ближе этого (в клетках) к старой — та же нора. */
const SAME = 0.6;
const KEEP = 80;

/** Контейнер нор на пол каждого этажа: высота пола → контейнер. */
const layers = new Map();
/** Готовые картинки нор, чтобы новая нора не перерисовывала старые: ключ → спрайт. */
const sprites = new Map();
/** Ждём сборку шейдера: таймер следующей попытки. */
let waiting = null;
/** Записи нор по очереди: две подряд читали бы один и тот же список, и одна терялась. */
let queue = Promise.resolve();
/** Последнее действие движения каждого токена на всех сценах (по uuid): от него понятно, где он нырнул. */
const actions = new Map();
/**
 * Откуда и каким действием ходил каждый токен (по uuid): отмена хода возвращает его туда и в то же
 * действие, а вырытое этим ходом засыпается. Помним последние TRAIL ходов.
 */
const trails = new Map();
const TRAIL = 30;
const colors = new Map();

const loc = (k) => game.i18n.localize(`BLM.${k}`);
const isGM = () => game.users.activeGM?.isSelf ?? false;

/* ------------------------------ Где копали ------------------------------ */

function centerOf(scene, pos) {
  const g = scene.grid;
  return { x: pos.x + ((pos.width ?? 1) * g.sizeX) / 2, y: pos.y + ((pos.height ?? 1) * g.sizeY) / 2 };
}

function sizeOf(pos) {
  return Math.max(pos.width ?? 1, pos.height ?? 1);
}

/** Запомнить ход: место и действие до него. В `pits` лягут норы, что он оставил. */
function remember(doc, { x, y }, action) {
  const trail = trails.get(doc.uuid) ?? [];
  const step = { x, y, action, pits: [] };
  trail.push(step);
  trails.set(doc.uuid, trail.slice(-TRAIL));
  return step;
}

/** Ход отменён, токен снова в `x, y`: норы отменённых ходов засыпать, прежнее действие вернуть. */
function recall(doc, { x, y }) {
  const trail = trails.get(doc.uuid) ?? [];
  const i = trail.findLastIndex((s) => s.x === x && s.y === y);
  if (i < 0) return undefined;
  const undone = trail.splice(i);
  if (isGM()) save(() => fillIn(doc.parent, undone.flatMap((s) => s.pits)));
  return undone[0].action;
}

const save = (job) => { queue = queue.then(job).catch((err) => console.warn(`${MODULE_ID} | could not save a burrow`, err)); };

/** Мастер дописывает норы в сцену; рядом со старой новую не роет. Вырытое — в `pits`. */
function dig(scene, spots, pits) {
  if (isGM() && spots.length) save(() => digNow(scene, spots, pits));
}

async function fillIn(scene, pits) {
  const list = scene.flags?.[MODULE_ID]?.burrows ?? [];
  const left = list.filter((b) => !pits.some((p) => p.seed === b.seed && p.x === b.x && p.y === b.y));
  if (left.length < list.length) await scene.setFlag(MODULE_ID, "burrows", left);
}

async function digNow(scene, spots, pits) {
  const list = [...(scene.flags?.[MODULE_ID]?.burrows ?? [])];
  const before = list.length;
  const g = scene.grid.size;
  for (const s of spots) {
    // В воде, лаве и болоте норы не остаётся.
    if (surfaceAt(s.x, s.y, s.level, scene)) continue;
    if (list.some((b) => (b.level ?? null) === (s.level ?? null) && Math.hypot(b.x - s.x, b.y - s.y) < g * SAME)) continue;
    const pit = { x: Math.round(s.x), y: Math.round(s.y), size: s.size, seed: Math.floor(Math.random() * 1e6), level: s.level ?? null };
    list.push(pit);
    pits.push(pit);
  }
  if (list.length === before) return;
  await scene.setFlag(MODULE_ID, "burrows", list.slice(-KEEP));
}

export async function clearBurrows() {
  if (!game.user.isGM) return;
  await canvas.scene?.unsetFlag(MODULE_ID, "burrows");
}

/* ------------------------------ Рисунок ------------------------------ */

function rng(seed) {
  let s = (seed % 2147483646) + 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function shade(c, k) {
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f(c >> 16) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
}

function mix(a, b, f) {
  const ch = (c, s) => (c >> s) & 255;
  const m = (s) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * f);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}

/**
 * Средний цвет картинки пола у точки: картинки уровней сцены (фон) уменьшаются
 * в квадрат 8×8 вокруг точки. Не вышло — бурая земля.
 */
function groundColor(x, y, levelId) {
  const floor = floorOf(levelId);
  // Сменили картинку пола — цвет другой.
  const pictures = (canvas.primary.levelTextures ?? []).map((m) => m.texture?.baseTexture?.uid ?? "").join(",");
  const key = `${canvas.scene.id}:${levelId ?? ""}:${pictures}:${Math.round(x / 10)}:${Math.round(y / 10)}`;
  if (colors.has(key)) return colors.get(key);
  let out = 0x6b5038;
  try {
    const span = canvas.grid.size * 0.8;
    const rt = PIXI.RenderTexture.create({ width: 8, height: 8 });
    const root = new PIXI.Container();
    root.scale.set(8 / (span * 2));
    root.position.set(-(x - span) * root.scale.x, -(y - span) * root.scale.y);
    for (const m of canvas.primary.levelTextures ?? []) {
      if (m.destroyed || !m.visible || !m.texture?.valid || m.texture === PIXI.Texture.EMPTY) continue;
      // Передний план сцены и этажи выше — не пол под норой.
      if (m.elevation > floor) continue;
      const sp = root.addChild(new PIXI.Sprite(m.texture));
      sp.anchor.copyFrom(m.anchor);
      sp.position.copyFrom(m.position);
      sp.scale.copyFrom(m.scale);
      sp.rotation = m.rotation;
    }
    if (root.children.length) {
      canvas.app.renderer.render(root, { renderTexture: rt, clear: true });
      const px = canvas.app.renderer.extract.pixels(rt);
      let r = 0, g = 0, b = 0, n = 0;
      for (let k = 0; k < px.length; k += 4) {
        if (px[k + 3] < 128) continue;
        // `extract` отдаёт непремноженный цвет.
        r += px[k];
        g += px[k + 1];
        b += px[k + 2];
        n++;
      }
      if (n) out = (Math.min(255, Math.round(r / n)) << 16) | (Math.min(255, Math.round(g / n)) << 8) | Math.min(255, Math.round(b / n));
      // Картинки ещё нет — бурую землю не запоминаем, в другой раз цвет найдётся.
      if (n) colors.set(key, out);
    }
    root.destroy({ children: true });
    rt.destroy(true);
  } catch (err) {
    console.warn(`${MODULE_ID} | could not read the floor colour under a burrow`, err);
  }
  return out;
}

// Нора сверху — карта высот, освещённая один раз. Единица длины — радиус норы r,
// начало — её середина, y вниз (как на холсте). Свет — сверху слева, как у
// картинок FA: тени ложатся вправо вниз.
//
// Высота складывается из: воронки (стенки круче к краю, дно ниже), валика
// разрыхлённого грунта по краю, горки вынутой земли из комьев, дорожки
// просыпавшейся земли от норы к горке и редких комьев вокруг. Нормаль — по
// разностям высоты, тень — пробежкой к свету; глубина гасит свет в норе.
// Грунт — смесь пола и сырой земли с зерном, камешками и корешками; по краю он
// крошится на пол, за горкой на пол падает мягкая тень.
const PIT_FRAG = `#version 300 es
precision highp float;
in vec2 vPos;
out vec4 fragColor;
uniform vec2 uSize;
uniform float uExt;
uniform vec2 uHeap;
uniform float uHeapR;
uniform float uSeed;
uniform vec3 uFloor;
uniform vec3 uSoil;
// Вид норы (STYLES): глубина воронки, свет на дне, высота кучи, тень на полу,
// сила рельефа, контур по краю земли.
uniform float uDepth, uDark, uHeapK, uShadow, uRelief, uOutline;
// Колодец в середине (насколько резко уходит вниз) и наклон хода: самое глубокое
// место сдвинуто к краю — ход уходит под землю вбок, под нависающую стенку.
uniform float uShaft;
uniform vec2 uSlant;
// Вытянутость норы вдоль хода (1 — круглая) и сколько комьев раскидано вокруг.
uniform float uStretch, uScatterK;
// Сколько точек высоты и слоёв шума считать: числа снаружи, чтобы сборщик шейдеров
// Windows не разворачивал циклы — развёрнутые он собирал секундами, и игра висла.
uniform float uTaps, uOctaves;

const vec3 L = vec3(-0.56, -0.62, 0.55);
#define RELIEF uRelief

float hash(vec2 p) {
  p = fract(p * vec2(234.34, 435.345) + uSeed * 0.013);
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    if (float(i) >= uOctaves) break;
    s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5;
  }
  return s;
}
// Комья: в каждой клетке сетки свой бугорок, круглый, разной высоты.
// keep — доля клеток, где ком есть (1 — во всех).
float lumps(vec2 p, float scale, float keep) {
  vec2 g = p * scale;
  vec2 i = floor(g), f = fract(g);
  float h = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 c = i + o;
      if (hash(c + 11.7) > keep) continue;
      vec2 at = o + vec2(0.2, 0.2) + 0.6 * vec2(hash(c), hash(c + 7.3));
      float rr = 0.32 + 0.3 * hash(c + 3.1);
      vec2 d = (f - at) / rr;
      // Ком чуть сплюснут и повёрнут — не шарик.
      float t = hash(c + 5.5) * 6.2832;
      d = mat2(cos(t), -sin(t), sin(t), cos(t)) * d * vec2(1.0, 1.25);
      float q = dot(d, d);
      if (q < 1.0) h = max(h, sqrt(1.0 - q) * (0.55 + 0.45 * hash(c + 9.0)));
    }
  }
  return h;
}

// Высота, где земля разрыта (soil 0..1) и щели между комьями (gap: 1 — глубоко между ними).
float height(vec2 p, out float soil, out float gap) {
  // Нора вытянута вдоль хода: расстояние считаем в сжатых по ходу координатах.
  vec2 sd = length(uSlant) > 1e-4 ? normalize(uSlant) : vec2(1.0, 0.0);
  vec2 pf = vec2(dot(p, sd) / uStretch, dot(p, vec2(-sd.y, sd.x)));
  float d = length(pf);
  vec2 dir = length(p) > 1e-4 ? normalize(p) : vec2(1.0, 0.0);
  // Край норы неровный. Шум — по точке, а не по направлению: иначе по стенке
  // бегут лучи от середины.
  float R = 1.0 + 0.3 * (fbm(p * 0.9 + uSeed * 0.37) - 0.5) + 0.08 * (noise(p * 3.5 + 3.0) - 0.5);
  float t = d / R;
  float h = 0.0;
  // Середина воронки сдвинута наклоном хода; у края сдвига нет — край на месте.
  float tc = length(pf - vec2(length(uSlant) / uStretch, 0.0) * (1.0 - min(t, 1.0))) / R;
  // Профиль воронки: у края полого (видно стенки), к середине круто вниз.
  if (t < 1.0) h -= uDepth * (1.0 - pow(min(tc, 1.0), 2.4)) * (0.92 + 0.16 * fbm(p * 3.0));
  // Колодец: дна не видно.
  if (t < 1.0) h -= uShaft * smoothstep(0.55, 0.15, tc);
  // Валик по краю: выше со стороны горки.
  float toward = dot(dir, normalize(uHeap)) * 0.5 + 0.5;
  // Не pow: у отрицательного числа его нет, и часть видеокарт рисует черноту.
  float off = (d - R * 1.07) / (0.15 + 0.06 * toward);
  float rim = exp(-off * off);
  h += rim * (0.16 + 0.12 * toward) * (0.65 + 0.7 * fbm(p * 5.0));
  // Горка: основание неровное, на ней комья.
  vec2 q = p - uHeap;
  float qd = length(q);
  vec2 qdir = qd > 1e-4 ? q / qd : vec2(1.0, 0.0);
  float HR = uHeapR * (1.0 + 0.55 * (fbm(q * 1.1 + uSeed * 0.71 + 5.0) - 0.5) + 0.14 * (noise(q * 4.0 + 2.0) - 0.5));
  float k = qd / HR;
  float mound = k < 1.0 ? pow(1.0 - k * k, 1.35) : 0.0;
  // Крупные комья — на всей горке, мелкие — между ними и у подножия.
  float inHeap = smoothstep(1.05, 0.3, k);
  float clods = lumps(p, 3.4, 1.0) * inHeap;
  float fine = lumps(p * 1.07 + 3.3, 8.0, 0.85) * smoothstep(1.15, 0.45, k);
  float bump = max(clods * 0.34, fine * 0.13);
  h += (mound * 0.8 + bump + (fbm(p * 9.0) - 0.5) * 0.05 * mound) * uHeapK;
  gap = inHeap * (1.0 - smoothstep(0.0, 0.12, bump));
  // Дорожка просыпавшейся земли от норы к горке.
  vec2 ab = uHeap;
  float u = clamp(dot(p, ab) / dot(ab, ab), 0.0, 1.0);
  float lane = length(p - ab * u) / (0.55 + 0.25 * fbm(p * 2.5));
  float spill = smoothstep(1.0, 0.0, lane) * step(R * 0.9, d);
  h += spill * (0.05 + 0.1 * lumps(p, 9.0, 0.7)) * uHeapK;
  // Редкие комья вокруг: гуще у норы и в сторону горки.
  float near = smoothstep(2.6, 1.0, d) * (0.35 + 0.65 * toward);
  float scatter = lumps(p, 7.0, min(0.9, 0.18 * near * uScatterK)) * step(R * 1.05, d) * step(1.05, k);
  h += scatter * 0.14;
  // Где земля: нора с валиком, горка, дорожка, комья. Край крошится.
  float crumble = (noise(p * 14.0) - 0.5) * 0.12 + (noise(p * 31.0) - 0.5) * 0.06;
  float pitSoil = smoothstep(0.0, 0.07, R * (1.3 + 0.12 * toward) + crumble - d);
  // Подножие горки осыпается на пол: край рваный, с отдельными крошками.
  float heapSoil = smoothstep(0.0, 0.07, 1.1 + crumble * 2.6 - k) * step(0.05, uHeapK);
  float laneSoil = smoothstep(0.0, 0.1, 0.9 + crumble * 2.0 - lane) * step(0.0, 1.0 - u * 0.95) * step(0.05, uHeapK);
  soil = max(max(pitSoil, heapSoil), max(laneSoil, step(0.02, scatter)));
  return h;
}

void main() {
  vec2 p = (vPos / uSize * 2.0 - 1.0) * uExt;
  vec3 l = normalize(L);
  float slope = l.z / length(l.xy);
  float e = 0.012;
  // Высота нужна в 23 точках: здесь, у четырёх соседей (наклон) и в 18 шагах к свету
  // (не заслоняет ли рельеф — тень). Вызов height один на все: каждый лишний
  // вставляется в шейдер целиком, и сборка растёт на секунды.
  float soil = 0.0, gap = 0.0, h = 0.0, hx = 0.0, hy = 0.0, occl = 0.0;
  for (int i = 0; i < 23; i++) {
    if (float(i) >= uTaps) break;
    float t = float(i - 4) * 0.055;
    vec2 o = normalize(l.xy) * t;
    if (i == 0) o = vec2(0.0);
    else if (i == 1) o = vec2(e, 0.0);
    else if (i == 2) o = vec2(-e, 0.0);
    else if (i == 3) o = vec2(0.0, e);
    else if (i == 4) o = vec2(0.0, -e);
    float s, g;
    float hh = height(p + o, s, g);
    if (i == 0) { h = hh; soil = s; gap = g; }
    else if (i == 1) hx += hh;
    else if (i == 2) hx -= hh;
    else if (i == 3) hy += hh;
    else if (i == 4) hy -= hh;
    else occl = max(occl, ((hh - h) * RELIEF - t * slope) / (t * 0.6 + 0.05));
  }
  vec3 n = normalize(vec3(-hx / (2.0 * e) * RELIEF, -hy / (2.0 * e) * RELIEF, 1.0));
  float diff = max(dot(n, l), 0.0);
  float lit = 1.0 - smoothstep(0.0, 0.35, occl);

  // Цвет грунта: сырая земля с оттенком пола, пятнами, зерном и камешками.
  float d = length(p);
  vec3 c = mix(uSoil, uFloor * 0.8, 0.22 * smoothstep(1.0, 1.6, d));
  c *= 0.82 + 0.36 * fbm(p * 4.0 + 7.0);
  float grain = noise(p * 46.0);
  c *= 0.9 + 0.2 * grain;
  vec2 pc = floor(p * 26.0);
  float peb = step(0.965, hash(pc + 2.0));
  float pebShape = smoothstep(0.42, 0.25, length(fract(p * 26.0) - 0.5));
  c = mix(c, mix(uFloor, vec3(0.62, 0.58, 0.52), 0.5) * (0.85 + 0.3 * hash(pc)), peb * pebShape * 0.85);
  // Сырее и темнее вглубь, суше на макушке горки.
  float wet = smoothstep(0.0, -0.9, h);
  c *= mix(1.0, 0.55, wet);
  c = mix(c, c * 1.28 + 0.03, smoothstep(0.2, 0.8, h));
  // Корешки в стенке норы.
  float root = smoothstep(0.035, 0.0, abs(fbm(p * vec2(3.0, 9.0) + 9.0) - 0.5)) * smoothstep(-0.15, -0.6, h) * smoothstep(-1.2, -0.7, h);
  c = mix(c, vec3(0.42, 0.33, 0.24), root * 0.55);

  // Глубина гасит свет понемногу: стенки видны, дно уходит в темноту.
  float depth = smoothstep(-0.1, -1.4, h);
  float ao = mix(1.0, uDark, pow(depth, 2.5));
  // В щелях между комьями свет не достаёт.
  ao *= mix(1.0, 0.68, gap);
  // В тени норы не черно: небо светит сверху, и стенку видно.
  vec3 col = c * (0.3 + 1.1 * diff * mix(0.22, 1.0, lit)) * ao;
  // Отблеск по светлым кромкам комьев.
  col += vec3(0.05) * pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 12.0) * lit * (1.0 - depth);

  // Тень рельефа на полу вокруг.
  float floorShadow = (1.0 - lit) * uShadow * (1.0 - soil);
  // Контур по краю земли — как обводка у картинок карты.
  float rimLine = smoothstep(0.02, 0.4, soil) * (1.0 - smoothstep(0.6, 0.99, soil)) * uOutline;
  col = mix(col, uSoil * 0.12, min(1.0, rimLine * 1.6));
  float a = soil + (1.0 - soil) * floorShadow;
  fragColor = vec4(col * soil, a);
}`;


/**
 * Вынутая земля: бурая, с оттенком пола. На тёмном полу (сырая земля, ночная
 * трава) не темнее предела — иначе горка сливается с полом.
 */
function freshSoil(floor) {
  let c = mix(shade(floor, 0.8), 0x6b4a2f, 0.55);
  const lum = (0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255;
  if (lum < 0.3) c = shade(c, 0.3 / Math.max(lum, 0.05));
  return c;
}

/** Поля картинки вокруг норы, в её радиусах: горка с комьями уходит до ~2,7. */
const EXT = 3;
/** Точек картинки на точку сцены: нору разглядывают вблизи. */
const RES = 2;
const MAX_SIDE = 1024;

const rgb = (c) => new Float32Array([((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]);

/** Виды нор — семейство ходов с контуром: у каждой новой норы вид свой (по зерну). */
const STYLES = [
  { scale: 0.85, depth: 1.3, dark: 0, heap: 0.45, shadow: 0.25, relief: 0.6, outline: 1, shaft: 1.6, slant: 0.4 },
  // Земля рассыпана вокруг, без кучи.
  { scale: 0.85, depth: 1.3, dark: 0, heap: 0, shadow: 0.25, relief: 0.6, outline: 1, shaft: 1.6, slant: 0.4, scatter: 3.5 },
  // Длинный ход.
  { scale: 0.8, depth: 1.3, dark: 0, heap: 0.35, shadow: 0.25, relief: 0.6, outline: 1, shaft: 1.7, slant: 0.5, stretch: 1.45 },
  // Узкий лаз.
  { scale: 0.62, depth: 1.4, dark: 0, heap: 0.3, shadow: 0.2, relief: 0.6, outline: 1, shaft: 2, slant: 0.35, scatter: 1.5 },
  // С высокой кучей.
  { scale: 0.8, depth: 1.3, dark: 0, heap: 0.85, shadow: 0.3, relief: 0.65, outline: 1, shaft: 1.6, slant: 0.4 },
  // Широкий, с россыпью.
  { scale: 1, depth: 1.2, dark: 0, heap: 0.2, shadow: 0.25, relief: 0.6, outline: 1, shaft: 1.5, slant: 0.3, stretch: 1.15, scatter: 2.5 }
];

/** Нора картинкой: шейдер считает её один раз, дальше — обычный спрайт. */
function pitSprite(b, grid) {
  const style = STYLES[b.seed % STYLES.length];
  const rnd = rng(b.seed);
  const r = grid * 0.36 * style.scale * Math.min(3, b.size ?? 1);
  const floor = groundColor(b.x, b.y, b.level);
  const soil = freshSoil(floor);
  const a = rnd() * Math.PI * 2;
  const reach = 1.45 + 0.15 * rnd();
  const side = Math.min(MAX_SIDE, Math.ceil(2 * EXT * r * RES));
  const verts = new Float32Array([0, 0, side, 0, side, side, 0, side]);
  const quad = new PIXI.Geometry().addAttribute("aVertexPosition", verts, 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const mesh = new PIXI.Mesh(quad, PIXI.Shader.from(VERT300, PIT_FRAG, {
    uSize: new Float32Array([side, side]),
    uExt: EXT,
    uTaps: 23,
    uOctaves: 5,
    uHeap: new Float32Array([Math.cos(a) * reach, Math.sin(a) * reach]),
    uHeapR: 0.85 + 0.2 * rnd(),
    uSeed: (b.seed % 997) + 0.5,
    uFloor: rgb(floor),
    uSoil: rgb(soil),
    uShaft: style.shaft,
    uStretch: style.stretch ?? 1,
    uScatterK: style.scatter ?? 1,
    // Ход уходит прочь от кучи: землю выбрасывают назад.
    uSlant: new Float32Array([-Math.cos(a) * style.slant, -Math.sin(a) * style.slant]),
    uDepth: style.depth, uDark: style.dark, uHeapK: style.heap, uShadow: style.shadow, uRelief: style.relief, uOutline: style.outline
  }));
  const rt = PIXI.RenderTexture.create({ width: side, height: side });
  canvas.app.renderer.render(mesh, { renderTexture: rt, clear: true });
  mesh.destroy({ children: true });
  quad.destroy();
  const sp = new PIXI.Sprite(rt);
  const span = 2 * EXT * r;
  sp.scale.set(span / side);
  sp.position.set(b.x - span / 2, b.y - span / 2);
  return sp;
}

/** Высота пола этажа; нора без этажа (старая запись) — на земле. */
function floorOf(levelId) {
  const e = levelId ? canvas.scene?.levels?.get(levelId)?.elevation : null;
  const v = e?.base ?? e?.bottom;
  return Number.isFinite(v) ? v : 0;
}

/** Убрать картинки норы; звать и после сброса видеокарты: нарисованное в её памяти пропало. */
export function clearPits() {
  for (const l of layers.values()) if (!l.destroyed) l.destroy({ children: true, texture: true, baseTexture: true });
  layers.clear();
  sprites.clear();
}

const keyOf = (b) => `${b.x}:${b.y}:${b.seed}:${b.size ?? 1}:${b.level ?? ""}`;

/** Виден ли этаж с того, что на экране; нора без этажа (старая запись) — на земле, видна всегда. */
function levelSeen(id) {
  if (!id || !canvas.level || id === canvas.level.id) return true;
  return canvas.level.visibility?.levels?.has(id) ?? true;
}

/**
 * Норы по этажам: каждая лежит на полу своего этажа. Рисуются норы видимых отсюда
 * этажей (Foundry 14 при смене этажа перерисовывает холст — тогда и отбираем); нижние
 * под верхним закрывает картинка его пола. Готовые норы не перерисовываются:
 * новая нора — один новый спрайт.
 */
export function drawBurrows() {
  if (!canvas.ready || !canvas.primary || !opt("enabled")) return clearPits();
  const list = canvas.scene?.flags?.[MODULE_ID]?.burrows ?? [];
  if (!list.length) return clearPits();
  // Шейдер ещё собирается в фоне — нарисуем, как будет готов.
  clearTimeout(waiting);
  if (!built(VERT300, PIT_FRAG)) {
    waiting = setTimeout(drawBurrows, 50);
    return;
  }
  const keep = new Set();
  const grid = canvas.grid.size;
  // Сначала цвет пола под всеми новыми норами: чтение картинки ждёт видеокарту,
  // и вперемежку с рисованием каждая нора ждала бы предыдущую.
  for (const b of list) if (levelSeen(b.level) && !sprites.has(keyOf(b))) groundColor(b.x, b.y, b.level);
  for (const b of list) {
    if (!levelSeen(b.level)) continue;
    const floor = floorOf(b.level);
    const key = keyOf(b);
    keep.add(key);
    if (sprites.has(key)) continue;
    let layer = layers.get(floor);
    if (!layer || layer.destroyed) {
      layer = new PIXI.Container();
      layer.name = `${MODULE_ID}.burrows`;
      layer.eventMode = "none";
      layer.elevation = floor;
      layer.sortLayer = PITS;
      layer.sort = 0;
      layers.set(floor, layer);
      canvas.primary.addChild(layer);
      canvas.primary.sortDirty = true;
    }
    sprites.set(key, layer.addChild(pitSprite(b, grid)));
  }
  for (const [key, sp] of sprites) {
    if (keep.has(key)) continue;
    sp.destroy({ texture: true, baseTexture: true });
    sprites.delete(key);
  }
}

/* ------------------------------ Хуки ------------------------------ */

export function registerBurrows() {
  Hooks.once("ready", () => {
    for (const scene of game.scenes) for (const t of scene.tokens) actions.set(t.uuid, t.movementAction);
  });
  Hooks.on("canvasReady", () => {
    // Картинки пола могут догрузиться позже холста: цвет возьмём, когда всё на месте.
    setTimeout(() => drawBurrows(), 0);
  });
  Hooks.on("canvasTearDown", () => clearPits());
  Hooks.on("updateScene", (scene, changes) => {
    if (scene !== canvas.scene) return;
    const f = changes.flags?.[MODULE_ID];
    if (f && ("burrows" in f || "-=burrows" in f)) drawBurrows();
  });

  // Шёл по пути: где сменилось «копает» на другое или обратно — там нора.
  Hooks.on("moveToken", (doc, movement) => {
    const scene = doc.parent;
    if (!scene) return;
    let prev = actions.get(doc.uuid) ?? "walk";
    // Отмена хода возвращает токен, а не роет.
    if (movement.method === "undo") {
      actions.set(doc.uuid, recall(doc, movement.passed?.waypoints?.at(-1) ?? movement.destination) ?? prev);
      return;
    }
    let at = movement.origin;
    const step = remember(doc, at, prev);
    const spots = [];
    for (const wp of movement.passed?.waypoints ?? []) {
      // Перенос идёт своим действием: под землёй токен или нет, он не меняет.
      const act = CONFIG.Token.movement.actions[wp.action]?.teleport ? prev : wp.action ?? prev;
      if ((act === BURROW) !== (prev === BURROW) && at) spots.push({ ...centerOf(scene, at), size: sizeOf(at), level: at.level ?? doc.level ?? null });
      prev = act;
      at = wp;
    }
    actions.set(doc.uuid, prev);
    if (!doc.hidden) dig(scene, spots, step.pits);
  });

  // Сменил действие на месте: зарылся или вылез тут же.
  Hooks.on("updateToken", (doc, changes, options) => {
    const scene = doc.parent;
    if (!scene || !("movementAction" in changes)) return;
    if ("x" in changes || "y" in changes) return;
    const prev = actions.get(doc.uuid);
    const now = changes.movementAction;
    actions.set(doc.uuid, now);
    if (options?.isUndo) { recall(doc, doc._source); return; }
    const step = remember(doc, doc._source, prev ?? now);
    if (prev === undefined || doc.hidden || (prev === BURROW) === (now === BURROW)) return;
    // По записи, а не по виду: пока токен едет, `doc.x` — место на экране, а не то, где он встал.
    dig(scene, [{ ...centerOf(scene, doc._source), size: sizeOf(doc._source), level: doc.level ?? null }], step.pits);
  });
  Hooks.on("createToken", (doc) => actions.set(doc.uuid, doc.movementAction));
  Hooks.on("deleteToken", (doc) => { actions.delete(doc.uuid); trails.delete(doc.uuid); });

  // Окно сцены, «Окружение»: засыпать норы.
  Hooks.on("renderSceneConfig", (app, element) => {
    const root = element instanceof HTMLElement ? element : element[0];
    const tab = root?.querySelector('.tab[data-tab="environment"]');
    if (!tab || tab.querySelector(`.${MODULE_ID}-burrows`) || !game.user.isGM) return;
    const n = app.document.flags?.[MODULE_ID]?.burrows?.length ?? 0;
    const set = document.createElement("fieldset");
    set.className = `${MODULE_ID}-burrows`;
    set.innerHTML = `
      <legend>🔥 ${loc("Burrows.Title")}</legend>
      <div class="form-group">
        <label>${game.i18n.format("BLM.Burrows.Count", { n })}</label>
        <div class="form-fields"><button type="button" ${n ? "" : "disabled"}><i class="fa-solid fa-trowel"></i> ${loc("Burrows.Clear")}</button></div>
        <p class="hint">${loc("Burrows.Hint")}</p>
      </div>`;
    const button = set.querySelector("button");
    button.addEventListener("click", async (ev) => {
      ev.preventDefault();
      button.disabled = true;
      await app.document.unsetFlag(MODULE_ID, "burrows");
      set.querySelector("label").textContent = game.i18n.format("BLM.Burrows.Count", { n: 0 });
    });
    tab.append(set);
  });
}
