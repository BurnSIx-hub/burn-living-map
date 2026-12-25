// Рельеф сцены: ямы, бугры, колеи и глубина налитого. Картограф кладёт его картинкой во флаг
// `relief` — `{ v, src, levels: { этаж: { src } } }`, правило этажей то же, что у `surfaces`.
// Картинка растянута на всю сцену, и в ней не цвета, а числа:
//   R — высота земли, футы: (R − 128) / 12.7;
//   G — глубина налитой жидкости, футы: G / 10; 0 — нет или неизвестна;
//   B — низины: 0 — вода стечёт, иначе высота над дном этой низины, футы: (255 − B) / 20.
// По нему собираются лужи и снег (weather.js) и тонут токены (depths.js).

import { VERT300 } from "./shaders.js";
import { ownTexture } from "./tiles.js";

const MODULE_ID = "burn-living-map";
/** Футов в клетке: рельеф всегда в футах, какие бы единицы ни были у сцены. */
const CELL_FEET = 5;

/** `{ src, pixels, width, height, lay }` — рельеф этажа на экране; `lay` — картинка для шейдеров погоды. */
let now = null;
/** Что грузится или загружено: опоздавшая загрузка узнаёт себя чужой. */
let asked = null;
const waiting = [];

/** Звать `then`, когда рельеф загрузился, сменился или пропал. */
export const onRelief = (then) => waiting.push(then);

/** Картинка рельефа для шейдеров: R — высота над дном низины, G — ямка или бугор, B — крутизна, A — насколько это низина (край — на половине). Нет — `null`. */
export const reliefLay = () => now?.lay ?? null;

function sourceHere() {
  const all = canvas.scene?.flags?.[MODULE_ID]?.relief;
  const own = all?.levels && canvas.scene.levels.size > 1 ? all.levels[canvas.level?.id] : all;
  return typeof own?.src === "string" && own.src ? own.src : null;
}

/** Глубина налитой жидкости под точкой, в клетках; 0 — картинка её не знает. */
export function pouredAt(x, y) {
  if (!now) return 0;
  const r = canvas.dimensions.sceneRect;
  const i = Math.floor(((x - r.x) / r.width) * now.width), j = Math.floor(((y - r.y) / r.height) * now.height);
  if (i < 0 || j < 0 || i >= now.width || j >= now.height) return 0;
  return now.pixels[4 * (j * now.width + i) + 1] / 10 / CELL_FEET;
}

/* ------------------------------ Загрузка ------------------------------ */

function drop() {
  now?.lay.destroy(true);
  now = null;
}

async function load() {
  const src = canvas.ready ? sourceHere() : null, job = (asked = {});
  if (!src) {
    const had = !!now;
    drop();
    if (had) for (const then of waiting) then();
    return;
  }
  let next = null;
  try {
    const texture = await ownTexture(src);
    if (asked !== job) return;
    if (!texture?.valid) throw new Error(src);
    next = { src, ...readPixels(texture), lay: layOf(texture) };
  } catch (err) {
    if (asked !== job) return;
    console.warn(`${MODULE_ID} | relief picture failed to load: ${src}`, err);
  }
  drop();
  now = next;
  for (const then of waiting) then();
}

/** Числа картинки — в память: глубину под токеном спрашивают каждый кадр. */
function readPixels(texture) {
  const { width, height } = texture.baseTexture.resource;
  const sheet = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  sheet.drawImage(texture.baseTexture.resource.source, 0, 0);
  return { width, height, pixels: sheet.getImageData(0, 0, width, height).data };
}

// Ямка или бугор — насколько место ниже или выше того, что вокруг: на ровном склоне ноль.
const LAY_FRAG = `#version 300 es
precision highp float;
in vec2 vPos;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uCell;
float land(vec2 p) { return (texture(uSrc, p).r * 255.0 - 128.0) / 12.7; }
void main() {
  vec2 p = vPos;
  float here = land(p), odd = 0.0;
  for (int k = 0; k < 3; k++) {
    float around = 0.0;
    for (int i = 0; i < 12; i++) {
      float a = 0.5236 * float(i);
      around += land(p + uCell * (k == 0 ? 0.5 : k == 1 ? 1.1 : 2.0) * vec2(cos(a), sin(a))) / 12.0;
    }
    if (abs(around - here) > abs(odd)) odd = around - here;
  }
  vec2 e = 0.15 * uCell;
  float steep = length(vec2(land(p + vec2(e.x, 0)) - land(p - vec2(e.x, 0)), land(p + vec2(0, e.y)) - land(p - vec2(0, e.y)))) / 0.3;
  // Высота над дном низины — и чуть за её краем, взятая у соседей; сам край скруглён. Иначе берег
  // полной лужи шёл бы по точкам картинки: ступеньками и прямыми. На огромной карте точек на клетку
  // меньше восьми — скругляем уже, чтобы не стереть колеи.
  ivec2 at = ivec2(p * vec2(textureSize(uSrc, 0))), top = textureSize(uSrc, 0) - 1;
  float tight = 0.35 * pow(max(1.0, 8.0 / (uCell.x * float(top.x + 1))), 2.0);
  float low = 0.0, sum = 0.0, all = 0.0, own = texelFetch(uSrc, clamp(at, ivec2(0), top), 0).b;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    float b = texelFetch(uSrc, clamp(at + ivec2(x, y), ivec2(0), top), 0).b, w = exp(-tight * float(x * x + y * y));
    all += w;
    if (b > 0.0) {
      low += w * (1.0 - b);
      sum += w;
    }
  }
  fragColor = vec4(own > 0.0 ? 1.0 - own : sum > 0.0 ? low / sum : 1.0, clamp(0.5 + odd / 4.0, 0.0, 1.0), clamp(steep / 10.0, 0.0, 1.0), sum / all);
}`;

function layOf(texture) {
  const { width, height } = texture, r = canvas.dimensions.sceneRect, size = canvas.grid.size;
  const quad = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const mesh = new PIXI.Mesh(quad, PIXI.Shader.from(VERT300, LAY_FRAG, { uSrc: texture, uCell: new Float32Array([size / r.width, size / r.height]) }));
  mesh.scale.set(width, height);
  const lay = PIXI.RenderTexture.create({ width, height, scaleMode: PIXI.SCALE_MODES.LINEAR });
  canvas.app.renderer.render(mesh, { renderTexture: lay, clear: true });
  mesh.destroy();
  quad.destroy();
  return lay;
}

export const rebuildRelief = () => void load();

export function registerRelief() {
  Hooks.on("canvasReady", rebuildRelief);
  Hooks.on("canvasTearDown", () => {
    asked = null;
    drop();
  });
  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas.scene && "relief" in (changes.flags?.[MODULE_ID] ?? {})) rebuildRelief();
  });
}
