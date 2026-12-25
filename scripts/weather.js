// Погода на земле. Падает сам снег или дождь Foundry (погода сцены), а здесь —
// что от него остаётся на полу:
//   снег (`snow`, `blizzard`) — то тут, то там наметает снег. Это одно поле высоты на всю сцену,
//     а не штампы: пятна разной величины и формы, где по ветру вытянуты, где комом, со светом и
//     тенью, рваным краем и порошей вокруг. Каждое место копит снег и теряет его в свой срок;
//     Скалы снег видит по стенам сцены и по областям «Высота»: на обрыве и у края его нет,
//     у подножия — вал;
//   дождь (`rain`, `rainStorm`) — пол мокнет: слабые отражения неба в лужах,
//     круги от капель и мелкие брызги. Знаем рельеф (relief.js) — лужи собираются в низинах
//     со дна к краям и после дождя сохнут обратно, а снег раньше заносит ямы и сходит с бугров.
// Под крышами (тайлы, что не пускают погоду, и крыши Boundless), под потолком этажа, в областях
// ядра «без погоды» и в воде, лаве и болоте ничего нет.
// Рисует каждый игрок у себя; на полу, под токенами; свет Foundry ложится сверху. Снег лежит на
// земле, но под предметами: что земля, а что предмет, решает snowbed.js.

import { VERT300 } from "./shaders.js";
import { built } from "./compile.js";
import { once } from "./clock.js";
import { floorPicture, isUpper } from "./tiles.js";
import { boundlessRoofs, boundlessRoofsBaked, onBoundlessRoof } from "./boundless.js";
import { CUT, effectsOf, FX_TYPE, hasEffect, HEIGHT, onReveal, watchEffects } from "./fx.js";
import { onRelief, reliefLay } from "./relief.js";
import { opt, weatherPower } from "./settings.js";
import { drawnFrom, groundSeen, silhouette, snowBed } from "./snowbed.js";

const MODULE_ID = "burn-living-map";
const SNOW = { snow: 1, blizzard: 2.2 };
const RAIN = { rain: 1, rainStorm: 1.8 };
/** Ниже токенов (700) и кругов на воде (650), выше тайлов. Снег — здесь, пока на полу нет предметов. */
const GROUND = 640;
/** Маска «куда падает» — в восьмую долю масштаба. */
const MASK_SCALE = 0.125;
/** …но не больше стольких точек по стороне: в мире на 1000 клеток восьмая доля — это гигабайт. */
const MASK_MAX = 4096;
/** Обычный снег, что пошёл при игроке, ложится столько секунд и столько же тает; метель — примерно вдвое дольше. */
const SNOWFALL = 12;
/** Лужа в низине при обычном дожде, футы: за сколько секунд набирается и за сколько потом высыхает. */
const PUDDLE = 1, FILL = 40, DRY_UP = 60;
/** Как часто сверять снег со стопкой тайлов, мс, и сколько силуэтов снимать за раз. */
const RESTACK = 300, AT_ONCE = 6;

/** Слои на полу: `{ mesh, frag }` — снег, мокрый пол или оба, пока под дождём тает снег. */
const layers = [];
/** Маска «куда падает», одна на все слои. */
let mask = null;
/** Снег на земле, что лежит выше предметов: id тайла → `{ tile, mesh, cover, from }`. */
const patches = new Map();
/** Когда снег сверяли со стопкой тайлов. */
let stacked = 0;
let ticking = false;
/** Сколько намело (1 — обычный снег): меняется постепенно вслед за силой погоды. `null` — уже лежит. */
let laid = null;
/** Как сильно его тянет по ветру: меняется вслед за погодой, а пока снег тает — прежнее. */
let gust = 1;
/** Сколько воды собралось, футы: растёт под дождём и сохнет после. Только где известен рельеф; `null` — уже полно. */
let soak = null;
/** Какой силы был дождь: лужи после него той же яркости. */
let poured = 1;
/** Сцена прошлой сборки: пошёл ли снег при игроке или он пришёл на снежную. */
let last = null;
/** Перерисовать маску чуть погодя: ставит `registerWeather`. */
let repaint = null;
/** Время общее для всех: у игроков за столом снег лежит одинаково. */
const clock = () => (game.time.serverTime / 1000) % 36000;

const on = () => opt("enabled") && opt("groundWeather");

/** Высота пола этажа на экране: погода лежит на нём, а не на земле под его картинкой. */
const floorHere = () => canvas.level?.elevation.base ?? 0;

/** Картинка пола верхнего этажа: где она прозрачна, пола нет. У нижнего этажа — null. */
const upperFloor = () => (isUpper() ? floorPicture() : null);

/* ------------------------------ Сборка ------------------------------ */

export function rebuildWeather() {
  clearWeather();
  if (!canvas.ready || !canvas.primary) return;
  // Выключил у себя и включил снова — как заново пришёл на сцену.
  if (!on()) return void (last = null);
  const w = canvas.scene?.weather ?? "";
  // Пришёл на снежную сцену — снег уже лежит; включили при игроке — ложится с нуля, сняли — тает.
  if (last !== canvas.scene.id) laid = soak = null;
  if (!SNOW[w]) laid ??= 0;
  if (!RAIN[w]) soak ??= 0;
  last = canvas.scene.id;
  if (SNOW[w] || laid) lay(SNOW_FRAG, GROUND, 0, snowLook());
  if (RAIN[w] || soak && reliefLay()) lay(WET_FRAG, 1, -1, { uHeavy: RAIN[w] ?? 1, uFull: PUDDLE, uSoak: 0, uFalls: 0 });
  if (!layers.length) return;
  stacked = 0;
  canvas.primary.sortDirty = true;
  if (!ticking) {
    canvas.app.ticker.add(tick);
    ticking = true;
  }
}

function clearWeather() {
  if (ticking) canvas.app?.ticker.remove(tick);
  ticking = false;
  for (const { mesh } of layers.splice(0)) if (!mesh.destroyed) mesh.destroy();
  for (const id of [...patches.keys()]) dropPatch(id);
  mask?.destroy(true);
  mask = null;
}

/** Ветер и рисунок снега у сцены свои и постоянные: от её id, чтобы у всех игроков одни. */
function snowLook() {
  const n = [...(canvas.scene.id ?? "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 3600, 7);
  const a = (n / 1800) * Math.PI;
  return { uWind: new Float32Array([Math.cos(a), Math.sin(a)]), uSeed: n / 20, uGust: gust };
}

/** Тайлы-крыши: Foundry не пускает под них погоду. Крыши ниже этого этажа его не накрывают. */
function roofs() {
  const floor = floorHere();
  return (canvas.tiles?.placeables ?? []).filter((t) => t.document.restrictions?.weather && !t.document.hidden && (t.document.elevation ?? 0) >= floor && t.mesh && !t.mesh.destroyed);
}

/** Крыши домов и навесы Boundless: у него они не тайлы, а свои меши. */
function meshRoofs() {
  const floor = floorHere();
  return boundlessRoofs().filter((m) => m.restrictsWeather && (m.elevation ?? 0) >= floor);
}

const SURFACE = "defineSurface";
/** Поведение ядра «без погоды»: снег и дождь Foundry в такую область не идут. */
const NO_WEATHER = "suppressWeather";
const inBoundless = () => !!canvas.scene.flags?.boundless?.enabled;

/**
 * Поверхности (области Foundry) этого этажа на подходящей высоте. В сценах Boundless — только
 * с пометкой Картографа `exact`: раньше он растягивал пол и потолок комнаты на всю карту.
 * Скрытая область — не поверхность и для ядра; иначе сухое пятно выдало бы её игрокам.
 */
function surfacesWhere(fits) {
  const marked = inBoundless(), level = canvas.level?.id;
  const at = (region, side) => fits(region.elevation?.[side] ?? NaN);
  const lies = (region) => region.behaviors.some((b) => {
    if (b.type !== SURFACE || b.disabled) return false;
    const side = b.system.placement;
    return side === "both" ? at(region, "bottom") || at(region, "top") : at(region, side);
  });
  return canvas.scene.regions.filter((region) => region.active && (!marked || region.flags?.["burn-kartograf"]?.exact === true)
    && (!level || region.includedInLevel(level)) && lies(region));
}

/** Потолки: поверхности выше пола этого этажа. */
function ceilings() {
  const floor = floorHere();
  return surfacesWhere((z) => Number.isFinite(z) && z > floor);
}

/** Пол этажа в Boundless: картинки, как у этажа Foundry, нет — где он есть, говорит область. */
function boundlessFloors() {
  const floor = floorHere();
  return inBoundless() ? surfacesWhere((z) => z === floor) : [];
}

/** Области «без погоды»: действуют там же, где у ядра, — на видимом этаже, на любой высоте. */
const sheltered = () => canvas.scene.regions.filter((region) => region.behaviors.some((b) => b.type === NO_WEATHER && b.viewed));

/** Всё, что держит погоду над этим этажом, и его пол (пусто — пол везде). */
const covers = () => ({ tiles: roofs(), meshes: meshRoofs(), regions: [...ceilings(), ...sheltered()], floors: boundlessFloors() });

/* ------------------------------ Скалы ------------------------------ */

/** Полоса скалы и вал под ней, в клетках от кромки вниз. */
const ROCK = [-0.35, 1.35], HEAP = [0, 2.3];
/** То же, когда неизвестно, какая сторона ниже: поровну в обе. */
const ROCK_BOTH = [0, 0.75], HEAP_BOTH = [0, 1.3];
/** Прямая перемычка не длиннее стольких клеток между глухими стенами — окно, а не скала. */
const WINDOW = 5;

/**
 * Кромки обрывов — ломаные по стенам, через которые не пройти, но видно и светит. Картограф
 * ведёт их так, что низ — справа по ходу `[dy, -dx]`, поэтому его отрезки не переворачиваем.
 * Стена вдоль кромки области «Высота» не в счёт: область о своём обрыве знает больше.
 */
function cliffs(sided, list) {
  const level = canvas.level?.id, low = [], solid = new Set(), from = new Map(), to = new Map();
  const key = (p) => `${Math.round(p[0] / 4)},${Math.round(p[1] / 4)}`;
  const put = (map, p, seg) => { const k = key(p); map.has(k) ? map.get(k).push(seg) : map.set(k, [seg]); };
  for (const { document: d } of canvas.walls?.placeables ?? []) {
    if (level && !d.includedInLevel(level)) continue;
    const a = [d.c[0], d.c[1]], b = [d.c[2], d.c[3]];
    if (d.sight || d.door) solid.add(key(a)).add(key(b));
    else if (d.move && !d.light && !alongLand(a, b, list)) {
      const seg = { a, b };
      low.push(seg);
      put(from, a, seg);
      put(to, b, seg);
    }
  }
  const taken = new Set();
  const take = (map, p) => {
    const seg = map.get(key(p))?.find((g) => !taken.has(g));
    if (seg) taken.add(seg);
    return seg;
  };
  const lines = [];
  for (const seg of low) {
    if (taken.has(seg)) continue;
    taken.add(seg);
    const line = [seg.a, seg.b];
    for (let g, p; ;) {
      p = line.at(-1);
      if ((g = take(from, p))) line.push(g.b);
      else if (!sided && (g = take(to, p))) line.push(g.a);
      else break;
    }
    for (let g, p; ;) {
      p = line[0];
      if ((g = take(to, p))) line.unshift(g.a);
      else if (!sided && (g = take(from, p))) line.unshift(g.b);
      else break;
    }
    if (!isWindow(line, solid, key)) lines.push(line);
  }
  return lines;
}

/** Окно или решётка: прямая короткая перемычка, оба конца на глухих стенах. */
function isWindow(line, solid, key) {
  const a = line[0], b = line.at(-1), size = canvas.grid.size, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!len || len > WINDOW * size || !solid.has(key(a)) || !solid.has(key(b))) return false;
  return line.every((p) => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / len < 0.1 * size);
}

/** Полоса вдоль ломаных: от `band[0]` до `band[1]` клеток вбок, на изломах — с клином. */
function ribbon(lines, band, sides, color) {
  const v = [], size = canvas.grid.size;
  const tri = (...pts) => { for (const p of pts) v.push(p[0], p[1]); };
  for (const line of lines) {
    const closed = line.length > 3 && Math.hypot(line[0][0] - line.at(-1)[0], line[0][1] - line.at(-1)[1]) < 4;
    for (const side of sides) {
      let last = null;
      const span = closed ? line.length + 1 : line.length;
      for (let k = 1; k < span; k++) {
        const p = line[k - 1] ?? line[0], q = line[k] ?? line[1];
        const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy);
        if (l < 0.5) continue;
        const n = [(dy / l) * side * size, (-dx / l) * side * size];
        const off = (o, m, t) => [o[0] + m[0] * t, o[1] + m[1] * t];
        for (const t of band) if (t && last) tri(p, off(p, last, t), off(p, n, t));
        if (k < line.length) {
          const a = off(p, n, band[0]), b = off(p, n, band[1]), c = off(q, n, band[1]), d = off(q, n, band[0]);
          tri(a, b, c, a, c, d);
        }
        last = n;
      }
    }
  }
  const verts = new Float32Array(v), index = new Uint32Array(v.length / 2).map((_, i) => i);
  return new PIXI.Mesh(new PIXI.MeshGeometry(verts, new Float32Array(v.length), index), new PIXI.MeshMaterial(PIXI.Texture.WHITE, { tint: color }));
}

/** Скалы на маске: зелёным — где снегу не удержаться, синим — вал у подножия. */
const BARE = 0x00ff00, BANK = 0x0000ff;

/** Слой скал на маске: складывается с прочими, края размыты; `cell` — клетка в точках маски. */
function reliefLayer(root, color, cell) {
  const box = root.addChild(new PIXI.Container());
  const soft = new PIXI.BlurFilter(Math.max(0.5, (color === BARE ? 0.12 : 0.36) * cell), 4, 1);
  soft.blendMode = PIXI.BLEND_MODES.ADD;
  box.filters = [soft];
  return box;
}

/** Скалы, найденные по стенам. */
function paintCliffs(root, cell, list) {
  const sided = !!canvas.scene.flags?.["burn-kartograf"], sides = sided ? [1] : [1, -1];
  const lines = cliffs(sided, list);
  if (!lines.length) return;
  reliefLayer(root, BARE, cell).addChild(ribbon(lines, sided ? ROCK : ROCK_BOTH, sides, BARE));
  reliefLayer(root, BANK, cell).addChild(ribbon(lines, sided ? HEAP : HEAP_BOTH, sides, BANK));
}

/* ------------------------------ Высота ------------------------------ */

// Области с эффектом «Высота» — высота места в клетках над землёй сцены. Обрыв идёт по кромке
// области, где высоты по обе стороны разные: ширина его — разница, низ — там, где ниже. Поэтому
// у террас бок о бок лишних обрывов нет. Меньшая область лежит поверх большей.

/** Пропасть глубже любой ямы. */
const ABYSS = -6;
/** Высоты в открытых окнах, ещё не сохранённые: uuid поведения → `{ region, relief, rise }`. */
const trying = new Map();
/** Подсветка обрыва и вала, пока такое окно открыто. */
let guide = null;

/** Области этажа. */
function regionsHere() {
  const level = canvas.level?.id;
  return canvas.scene.regions.filter((region) => !level || region.includedInLevel(level));
}

/** Области с высотой: `{ region, relief, rise }`, от большей к меньшей. */
function landsOf(regions) {
  const list = regions.flatMap((region) => effectsOf(region).filter((s) => s.effect === HEIGHT && !trying.has(s.id))
    .map(({ f }) => ({ region, relief: f.relief ?? "height", rise: Number(f.rise ?? 0) })));
  for (const land of trying.values()) if (regions.includes(land.region)) list.push(land);
  return list.sort((a, b) => b.region.area - a.region.area);
}

const steep = (list) => list.filter((land) => land.relief !== "slope");
const heightOf = (land) => (land.relief === "abyss" ? ABYSS : land.rise);

/** Высота точки: у самой малой из областей, где она лежит; вне их — 0. */
function heightAt(list, x, y) {
  for (let i = list.length - 1; i >= 0; i--) {
    const { region } = list[i];
    if (region.bounds.contains(x, y) && region.polygonTree.testPoint({ x, y })) return heightOf(list[i]);
  }
  return 0;
}

/** Идёт ли стена вдоль кромки одной из этих областей: оба конца и середина не дальше клетки. */
function alongLand(a, b, list) {
  if (!list.length) return false;
  const size = canvas.grid.size;
  const points = [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]].map(([x, y]) => ({ x, y }));
  return list.some(({ region }) => region.bounds.clone().pad(size).contains(a[0], a[1]) && points.every((p) => region.polygons.some(({ points: v }) => {
    for (let i = 0, j = v.length - 2; i < v.length; j = i, i += 2) {
      const q = foundry.utils.closestPointToSegment(p, { x: v[j], y: v[j + 1] }, { x: v[i], y: v[i + 1] });
      if (Math.hypot(q.x - p.x, q.y - p.y) < size) return true;
    }
    return false;
  })));
}

/** Обрывы по кромкам областей: `{ region, low, drop, line }` — уровень подножия, перепад и ломаная, низ справа по ходу. */
function ledges(list) {
  const size = canvas.grid.size, out = [];
  for (const { region } of list) {
    for (const { points: v } of region.polygons) {
      const runs = [];
      let run = null;
      for (let i = 0; i < v.length; i += 2) {
        const x = v[i], y = v[i + 1], dx = v[(i + 2) % v.length] - x, dy = v[(i + 3) % v.length] - y, l = Math.hypot(dx, dy);
        if (l < 0.5) continue;
        // Мелкими кусками: сосед мог кончиться посреди длинной стороны.
        const parts = Math.ceil(l / (size / 2)), nx = (dy / l) * size * 0.15, ny = (-dx / l) * size * 0.15;
        for (let k = 0; k < parts; k++) {
          const at = (t) => [x + dx * t / parts, y + dy * t / parts];
          const m = at(k + 0.5), right = heightAt(list, m[0] + nx, m[1] + ny), left = heightAt(list, m[0] - nx, m[1] - ny);
          if (right === left) run = null;
          else if (run?.right === right && run.left === left) run.line.push(at(k + 1));
          else runs.push(run = { right, left, line: [at(k), at(k + 1)] });
        }
      }
      // Обход начался посреди обрыва: конец и начало — один кусок.
      const head = runs[0], tail = runs.at(-1);
      if (runs.length > 1 && head.right === tail.right && head.left === tail.left && head.line[0][0] === v[0] && head.line[0][1] === v[1] && run === tail) {
        head.line.unshift(...runs.pop().line.slice(0, -1));
      }
      for (const { right, left, line } of runs) out.push({ region, low: Math.min(right, left), drop: Math.abs(right - left), line: right < left ? line : line.reverse() });
    }
  }
  return out;
}

/**
 * Обрывы областей на маске. Обрыв и вал ложатся только на то, что не выше их подножия; `lip` —
 * ещё и полоска поверху. Области идут от большей к меньшей: склон стирает обрывы тех, что под ним.
 */
function paintLedges(root, cell, list, lip = true) {
  const lands = steep(list), all = ledges(lands), { sceneRect } = canvas.dimensions;
  const { NORMAL, ERASE, SRC_ATOP } = PIXI.BLEND_MODES;
  for (const low of new Set(all.map((ledge) => ledge.low))) {
    for (const color of [BARE, BANK]) {
      const box = reliefLayer(root, color, cell);
      const floor = box.addChild(new PIXI.Graphics());
      if (low >= 0) floor.beginFill(0x000000, 1).drawShape(sceneRect.clone()).endFill();
      for (const land of lands) fill(box, [land.region], 0x000000, heightOf(land) <= low ? NORMAL : ERASE);
      for (const { region, relief } of list) {
        if (relief === "slope") fill(box, [region], 0x000000, SRC_ATOP);
        for (const { drop, line } of all.filter((ledge) => ledge.low === low && ledge.region === region)) {
          box.addChild(ribbon([line], [0, color === BARE ? drop : drop * 1.33 + 0.5], [1], color)).blendMode = SRC_ATOP;
          if (lip && color === BARE) box.addChild(ribbon([line], [-Math.min(0.35, drop / 2), 0], [1], color));
        }
      }
    }
  }
}

/** Пропасти: без меньших областей, что лежат поверх них. */
function paintAbyss(root, list, color) {
  if (!list.some((land) => land.relief === "abyss")) return;
  // Свой слой: иначе `ERASE` стёр бы и то, что уже на маске.
  const box = root.addChild(new PIXI.Container());
  box.filters = [new PIXI.AlphaFilter(1)];
  for (const { region, relief } of steep(list)) fill(box, [region], color, relief === "abyss" ? PIXI.BLEND_MODES.NORMAL : PIXI.BLEND_MODES.ERASE);
}

/** Где скал по стенам нет: пологие склоны и мосты. Небо (красный) остаётся. */
const flatten = (root, regions) => fill(root, regions, 0xff0000, PIXI.BLEND_MODES.MULTIPLY);

/** Высота, которую сейчас выбирают в окне поведения `id`; `null` — окно закрыли. */
export function tryLand(id, land) {
  if (land) trying.set(id, land);
  else if (!trying.delete(id)) return;
  drawGuide();
  repaint?.();
}

function dropGuide() {
  if (guide && !guide.destroyed) guide.destroy({ children: true, texture: true, baseTexture: true });
  guide = null;
}

/** Подсветить на карте обрывы (оранжевым), валы (голубым) и пропасть (лиловым). */
export const drawGuide = once(() => {
  dropGuide();
  if (!canvas.ready || ![...trying.values()].some((land) => land.region.parent === canvas.scene)) return;
  const r = canvas.dimensions.sceneRect, rt = blankMask(r), root = maskRoot(rt, r), list = landsOf(regionsHere());
  // Непрозрачная подложка: иначе размытый край делится на почти нулевую прозрачность и светится.
  root.addChild(new PIXI.Graphics()).beginFill(0x000000, 1).drawRect(r.x, r.y, r.width, r.height).endFill();
  paintLedges(root, canvas.grid.size * root.scale.x, list, false);
  paintAbyss(root, list, 0xff0000);
  canvas.app.renderer.render(root, { renderTexture: rt, clear: true });
  root.destroy({ children: true });
  guide = canvas.interface.addChild(new PIXI.Sprite(rt));
  guide.position.set(r.x, r.y);
  guide.width = r.width;
  guide.height = r.height;
  guide.eventMode = "none";
  const paint = new PIXI.ColorMatrixFilter();
  paint.matrix = [0.5, 0.55, 0.45, 0, 0, 0.2, -0.25, 0.8, 0, 0, 0.8, -0.9, 1, 0, 0, 0.5, 0, 0.5, 0, 0];
  guide.filters = [paint];
});

/* ------------------------------ Снег ------------------------------ */

/** Поле снега: где он сейчас и сколько его. Им же рисуются следы на нём (tracks.js). */
export const SNOW_FIELD = `
uniform sampler2D uMask, uRelief;
uniform vec4 uBounds;
uniform vec2 uWind;
uniform float uTime, uGrid, uAmount, uGust, uSeed, uHasRelief;
float hash(vec2 p) { p = mod(p, 289.0); p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// Дробная часть — вычитанием, а не fract: у границы ячейки они округляются по-разному,
// и в снегу появлялись точки.
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
// Шум вместе с наклоном: рельеф получает свет без лишних замеров.
vec3 slope(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + vec2(1, 1));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}
vec3 hills(vec2 p, int n) {
  vec3 o = vec3(0.0);
  float a = 0.5, soft = 1.0;
  mat2 R = mat2(1.6, 1.2, -1.2, 1.6), M = mat2(1.0);
  for (int i = 0; i < n; i++) {
    vec3 k = slope(p);
    o += a * vec3(k.x, k.yz * M * soft);
    p = R * p + vec2(17.1, 9.2);
    M = R * M;
    a *= 0.5;
    soft *= 0.55;
  }
  return o;
}
// Открыто ли небо над местом (в клетках).
vec3 place(vec2 p) { return texture(uMask, (p * uGrid - uBounds.xy) / uBounds.zw).rgb; }
float open(vec2 p) { return place(p).r; }
// Вал у подножия скалы: на самой скале его нет.
float heap(vec2 p) { vec3 k = place(p); return k.b * (1.0 - k.g); }
// Ямы и колеи заносит раньше и толще, с макушек бугров снег сдувает.
float hollow(vec2 p) {
  if (uHasRelief < 0.5) return 0.0;
  float k = (texture(uRelief, (p * uGrid - uBounds.xy) / uBounds.zw).g - 0.5) * 4.0;
  return k > 0.0 ? 0.42 * min(sqrt(k), 1.0) * min(uAmount * 1.6, 1.0) : 0.34 * k;
}
// Где сейчас намело: каждое место копит снег и теряет его в свой срок.
float phase(vec2 i) { float h = hash(i); return 0.5 + 0.5 * sin(uTime * (0.08 + 0.10 * hash(i + 5.7)) + h * 40.0); }
float gathered(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(phase(i), phase(i + vec2(1, 0)), u.x), mix(phase(i + vec2(0, 1)), phase(i + vec2(1, 1)), u.x), u.y);
}
// Глубина снега (ниже нуля — голый пол) и её наклон, в осях ветра.
vec3 depth(vec2 q, int n) {
  // Ветер петляет: намёты гнутся и меняют направление от места к месту.
  vec2 s = q + 4.5 * (vec2(noise(q * 0.13 + 13.0), noise(q * 0.13 + 57.0)) - 0.5);
  s += 1.1 * (vec2(noise(s * 0.45 + 3.1), noise(s * 0.45 + 31.7)) - 0.5);
  vec2 along = vec2(0.6, 1.65);
  float windy = smoothstep(0.42, 0.72, noise(q * 0.21 + 71.0) + 0.1 * (uGust - 1.0));
  // Где комом, где намётом по ветру; то, чего здесь нет, не считаем.
  vec3 lump = vec3(0.0), streak = vec3(0.0);
  if (windy < 1.0) lump = hills(s * 1.05 + 11.0, n) * vec3(1.0, 1.05, 1.05);
  if (windy > 0.0) streak = hills(s * along + 47.0, n) * vec3(1.0, along);
  vec3 h = mix(lump, streak, windy);
  // Меньше обычного снега — пятна сходят быстрее, чем прибывают сверх него.
  float more = uAmount - 1.0;
  h.x -= mix(0.82, 0.48, gathered(q * 0.55)) + 0.16 * (noise(q * 0.24 + 140.0) - 0.5) - more * (more < 0.0 ? 0.3 : 0.06);
  return h;
}
`;

const SNOW_FRAG = `#version 300 es
precision highp float;
in vec2 vPos;
out vec4 fragColor;
uniform float uStrength;
// Силуэт земли под этим куском снега; у общего листа — белое.
uniform sampler2D uCover;
uniform vec4 uCoverAt;
${SNOW_FIELD}
// Крупинки: в клетке сетки одна, своего размера; чем ближе намёт, тем их больше.
float grains(vec2 p, float many, float px) {
  vec2 i = floor(p);
  float h = hash(i + 2.3);
  vec2 c = i + 0.28 + 0.44 * vec2(hash(i + 3.3), hash(i + 8.1));
  float r = 0.10 + 0.18 * hash(i + 6.6), w = px + 0.05;
  return step(1.0 - many, h) * smoothstep(r + w, r - w, length((p - c) * vec2(1.0, 0.8 + 0.4 * h)));
}
void main() {
  vec2 p = vPos / uGrid;
  float px = fwidth(p.x) + fwidth(p.y), m = open(p);
  // С запасом в пару точек: иначе край засыпанной картинки проступал бы тонкой линией.
  vec2 k = (vPos - uCoverAt.xy) / uCoverAt.zw, e = 1.5 / vec2(textureSize(uCover, 0));
  float cover = max(texture(uCover, k).a, max(max(texture(uCover, k + e).a, texture(uCover, k - e).a), max(texture(uCover, k + vec2(e.x, -e.y)).a, texture(uCover, k + vec2(-e.x, e.y)).a)));
  cover = min(1.0, 2.0 * cover);
  if (m < 0.3 || cover < 0.01) discard;
  mat2 W = mat2(uWind.x, -uWind.y, uWind.y, uWind.x);
  vec2 q = W * p + uSeed;
  vec2 L = W * normalize(vec2(-0.75, -0.65));
  vec3 d = depth(q, 5);
  // У крыш и воды снег сходит на нет рваным краем, а не обрезан по линейке.
  vec2 r = mat2(0.8, 0.6, -0.6, 0.8) * p;
  float mid = 0.5 * (noise(r * 8.0 + 5.0) + noise(p * 6.3 + 2.0));
  vec2 at = p + 0.35 * (vec2(noise(p * 3.1 + 60.0), noise(p * 3.1 + 90.0)) - 0.5);
  float bare = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = 0.7854 * float(i);
    bare += 0.125 * (1.0 - open(at + (i % 2 == 0 ? 0.18 : 0.4) * vec2(cos(a), sin(a))));
  }
  // Скалы: на стене и у кромки снега нет, у подножия он копится валом.
  float bank = heap(at);
  vec2 rise = vec2(heap(at + vec2(0.22, 0)) - heap(at - vec2(0.22, 0)), heap(at + vec2(0, 0.22)) - heap(at - vec2(0, 0.22))) / 0.44;
  // Вал не лента: где по колено, где пусто.
  float full = 0.42 * smoothstep(0.25, 0.75, noise(q * 0.42 + 200.0)) * min(uAmount, 1.1);
  float lift = full * bank - 0.75 * place(at).g - 0.45 * bare + hollow(at);
  d.x += lift;
  d.yz = d.yz * (1.0 - 0.4 * bank) + W * rise * 0.5 * full;
  if (d.x < -0.3) discard;
  // Крупа: по краю снег рвётся на комочки, вокруг ложится порошей.
  float near = smoothstep(0.07, 0.025, px);
  float fine = mix(0.5, 0.5 * (noise(mat2(0.95, 0.31, -0.31, 0.95) * p * 19.0) + noise(r * 23.0 + 8.0)), near);
  // Рваный только край: в глубине сугроба тот же шум протыкал бы дырочки.
  float edge = d.x + ((fine - 0.5) * 0.045 + (mid - 0.5) * 0.06) * smoothstep(0.07, 0.01, d.x);
  float body = smoothstep(-0.03, 0.085, edge);
  float close = smoothstep(-0.15, 0.015, d.x + (mid - 0.5) * 0.08);
  float many = close * close * 0.85;
  float seen = max(grains(p * 13.0, many, px * 6.5), max(grains(r * 21.0 + 4.0, many, px * 10.5), grains(r * 8.0 + 11.0, many * 0.5, px * 4.0)));
  float dust = max(0.85 * mix(many * 0.35, seen, near), 0.30 * close * close * close * smoothstep(0.3, 0.75, mid));
  // Рельеф: круто у края, полого сверху; по глубокому — рябь поперёк ветра.
  float deep = max(d.x, 0.0);
  vec2 g = d.yz * 4.0 * exp(-deep * 6.0);
  float wave = (noise(q * vec2(0.9, 0.5) + 9.0) - 0.5) * 9.0 + q.x * 13.0 + q.y * 1.5;
  float rip = smoothstep(0.05, 0.16, d.x) * smoothstep(0.45, 0.7, noise(q * 0.5 + 23.0));
  g += vec2(13.0, 1.5) * cos(wave) * 0.020 * rip * smoothstep(0.05, 0.02, px);
  g += (vec2(noise(q * 7.0 + 1.0), noise(q * 7.0 + 40.0)) - 0.5) * 0.14;
  vec3 N = normalize(vec3(-g * 0.55, 1.0));
  float light = dot(N, normalize(vec3(L, 0.9)));
  float sun = smoothstep(0.1, 0.98, light);
  vec3 col = mix(vec3(0.665, 0.72, 0.80), vec3(0.915, 0.935, 0.965), sun);
  col *= 0.965 + 0.05 * fine;
  // Тень намёта на полу с подветренной от света стороны.
  float under = body > 0.99 ? 0.0 : smoothstep(-0.02, 0.16, depth(q + L * 0.13, 3).x + lift) * (1.0 - body);
  vec4 o = vec4(vec3(0.10, 0.14, 0.24) * 0.26 * under, 0.26 * under);
  float a = max(body * 0.99, dust * (1.0 - body));
  o = vec4(col * a, a) + o * (1.0 - a);
  // Редкие искры на свету.
  vec2 c = floor(p * 26.0);
  float tw = hash(c);
  vec2 sp = (c + 0.2 + 0.6 * vec2(hash(c + 1.3), hash(c + 7.9))) / 26.0;
  o.rgb += body * sun * step(0.985, tw) * smoothstep(0.012, 0.0, length(p - sp)) * pow(0.5 + 0.5 * sin(uTime * (0.8 + tw * 2.0) + tw * 900.0), 6.0) * 0.5;
  fragColor = o * uStrength * cover * smoothstep(0.3, 0.7, m);
}`;

/* ------------------------------ Мокрый пол ------------------------------ */

const WET_FRAG = `#version 300 es
precision highp float;
in vec2 vPos;
out vec4 fragColor;
uniform sampler2D uMask, uRelief;
uniform vec4 uBounds;
uniform float uTime, uGrid, uStrength, uHeavy, uSoak, uFull, uFalls, uHasRelief;
// По модулю 289, как в shaders.js: время в аргументе за минуты съедало точность.
float hash(vec2 p) { p = mod(p, 289.0); p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return v;
}
vec4 over(vec4 dst, vec3 c, float a) { return vec4(c * a, a) + dst * (1.0 - a); }
// Лужи берут цвет туч поверх пола (а не прибавляют свет): так их видно и на тёмном
// камне, и на светлом песке. Было — прибавка в десятые доли яркости, на тёмном
// камне незаметная.
void main() {
  vec2 at = texture(uMask, (vPos - uBounds.xy) / uBounds.zw).rg;
  // На отвесной скале вода не стоит.
  float m = at.r * (1.0 - at.g);
  if (m < 0.02) discard;
  vec2 p = vPos / uGrid;
  float t = uTime;
  // Лужи там, где пол ниже: пятна шума. Вокруг них просто мокро.
  float n = fbm(p * 0.3 + 11.0);
  float puddle = smoothstep(0.5, 0.56, n);
  float rim = smoothstep(0.46, 0.5, n) * (1.0 - puddle);
  float damp = smoothstep(0.28, 0.5, n);
  // Знаем рельеф: вода собирается со дна низин к краям, на буграх и склонах не стоит. На ровном —
  // те же пятна шума, что растут и сохнут вместе с низинами.
  if (uHasRelief > 0.5) {
    // Край чуть гуляет: у полной лужи он не повторяет точки картинки.
    vec2 stray = vec2(noise(p * 3.1 + 5.0) + 0.5 * noise(p * 7.3), noise(p * 3.1 + 47.0) + 0.5 * noise(p * 7.3 + 23.0)) - 0.75;
    vec4 land = texture(uRelief, ((p + 0.22 * stray) * uGrid - uBounds.xy) / uBounds.zw);
    float share = clamp(uSoak / uFull, 0.0, 1.0), rag = (noise(p * 5.0 + 31.0) - 0.5) * 0.5 + (noise(p * 13.0) - 0.5) * 0.25;
    float shore = smoothstep(0.38, 0.62, land.a + rag * 0.3), level = uSoak - land.r * 12.75 + rag * min(0.3, uSoak);
    float pit = smoothstep(0.0, 0.07, level) * shore;
    float hump = max(0.0, 0.5 - land.g) * 4.0 + land.b * 6.0;
    n -= 0.2 * smoothstep(0.1, 0.7, hump) + 0.14 * (1.0 - share);
    // В низине выше воды — на полке, на стенке — луж мало: оттуда стекает ко дну.
    n -= 0.12 * shore * smoothstep(0.0, 0.6, -level);
    puddle = max(smoothstep(0.5, 0.56, n), pit);
    rim = max(smoothstep(0.46, 0.5, n), smoothstep(-0.12, 0.0, level) * shore) * (1.0 - puddle);
    damp = max(damp * share, max(puddle, rim));
  }
  // Отражение неба: медленные светлые и тёмные разводы туч.
  float sky = fbm(p * 0.22 + vec2(t * 0.025, t * 0.012));
  vec3 refl = mix(vec3(0.42, 0.48, 0.56), vec3(0.82, 0.86, 0.92), smoothstep(0.35, 0.7, sky));
  // Мокрое темнее сухого и чуть блестит пятнами.
  vec4 o = vec4(0.0);
  o = over(o, vec3(0.0), 0.12 * damp);
  float gloss = smoothstep(0.55, 0.85, fbm(p * 0.9 + vec2(t * 0.05, 0.0)));
  o.rgb += refl * gloss * damp * 0.06;
  // Лужа — зеркало неба, у края тёмная кайма.
  o = over(o, vec3(0.05, 0.06, 0.07), rim * 0.25);
  o = over(o, refl * 0.85, puddle * 0.42);
  // Круги от капель: в лужах ярко, на мокром — слабо.
  float rings = 0.0;
  for (int k = 0; k < 3; k++) {
    vec2 q = p * (2.2 + float(k) * 1.1) + float(k) * 7.7;
    vec2 cell = floor(q);
    float h = hash(cell);
    float ph = fract(t * (0.7 + 0.5 * h) * uHeavy + h * 13.0);
    vec2 c = cell + 0.2 + 0.6 * vec2(hash(cell + 3.3), hash(cell + 8.1));
    float d = length(q - c);
    float r = 0.04 + ph * 0.32;
    rings += smoothstep(0.035, 0.0, abs(d - r)) * (1.0 - ph) * step(0.3, h);
  }
  o.rgb += refl * rings * (puddle * 0.45 + damp * 0.08) * uFalls;
  // Брызги: короткие светлые точки, на мокром везде.
  vec2 sc = floor(p * 6.0);
  float sh = hash(sc + floor(t * 4.0 * uHeavy));
  vec2 sp = (sc + vec2(hash(sc + 1.1), hash(sc + 2.9))) / 6.0;
  o.rgb += refl * smoothstep(0.035, 0.0, length(p - sp)) * step(0.9, sh) * 0.3 * damp * uFalls;
  fragColor = o * min(uStrength, max(1.0, 1.0 / max(o.a, 0.001))) * m;
}`;

/** Прямоугольник сцены. */
const sheet = (x, y, w, h) => new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([x, y, x + w, y, x + w, y + h, x, y + h]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));

/** Положить слой на всю сцену: `sortLayer` и `sort` — место среди тайлов этажа. */
function lay(frag, sortLayer, sort, look) {
  const r = canvas.dimensions.sceneRect;
  mask ??= paintMask(blankMask(r), r);
  const mesh = new PIXI.Mesh(sheet(r.x, r.y, r.width, r.height), PIXI.Shader.from(VERT300, frag, {
    uMask: mask, uRelief: reliefLay() ?? PIXI.Texture.EMPTY, uHasRelief: reliefLay() ? 1 : 0, uBounds: new Float32Array([r.x, r.y, r.width, r.height]),
    uTime: clock(), uGrid: canvas.grid.size, uStrength: 0, uAmount: 0, uCover: PIXI.Texture.WHITE, uCoverAt: new Float32Array([0, 0, 1, 1]), ...look
  }));
  mesh.name = `${MODULE_ID}.${frag === SNOW_FRAG ? "snow" : "wet"}`;
  mesh.eventMode = "none";
  mesh.elevation = floorHere();
  mesh.sortLayer = sortLayer;
  mesh.sort = sort;
  // Шейдер собирается в фоне, до готовности слой не рисуется (см. tick).
  mesh.visible = false;
  canvas.primary.addChild(mesh);
  layers.push({ mesh, frag });
}

/** Снегу — его место в стопке тайлов: над землёй, под предметами. */
function restack(snow) {
  const { sheet: place, over } = snowBed(floorHere());
  put(snow, snow.elevation, place?.sortLayer ?? GROUND, place?.sort ?? 0);
  const here = new Map(over.map(({ tile }) => [tile.id, tile]));
  for (const [id, { tile }] of patches) if (here.get(id) !== tile) dropPatch(id);
  let left = AT_ONCE;
  for (const { tile, sort, tied } of over) {
    const from = drawnFrom(tile);
    let patch = patches.get(tile.id);
    if (patch?.from !== from) {
      if (!left) continue;
      left--;
      dropPatch(tile.id);
      patches.set(tile.id, patch = patchOn(tile, from, snow));
    }
    put(patch.mesh, tile.mesh.elevation, tile.mesh.sortLayer, sort);
    if (tied) follow(patch.mesh, tile.mesh);
  }
}

/** Сортировка одна на нескольких: кусок — в стопке сразу за своей землёй, пересортировка его не сдвинет. */
function follow(mesh, ground) {
  const stack = canvas.primary;
  if (stack.sortDirty) stack.sortChildren();
  mesh.zIndex = ground.zIndex;
  const at = stack.children.indexOf(ground), now = stack.children.indexOf(mesh);
  if (now !== at + 1) stack.setChildIndex(mesh, now < at ? at : at + 1);
}

function put(mesh, elevation, sortLayer, sort) {
  if (mesh.elevation === elevation && mesh.sortLayer === sortLayer && mesh.sort === sort) return;
  mesh.elevation = elevation;
  mesh.sortLayer = sortLayer;
  mesh.sort = sort;
  canvas.primary.sortDirty = true;
}

/** Кусок того же снега по силуэту земли. */
function patchOn(tile, from, snow) {
  const cover = silhouette(tile), mesh = new PIXI.Mesh(sheet(...cover.at), PIXI.Shader.from(VERT300, SNOW_FRAG, {
    ...snow.shader.uniforms, uCover: cover.rt, uCoverAt: new Float32Array(cover.at)
  }));
  mesh.name = `${MODULE_ID}.snow.${tile.id}`;
  mesh.eventMode = "none";
  canvas.primary.addChild(mesh);
  return { tile, mesh, cover: cover.rt, from };
}

function dropPatch(id) {
  const patch = patches.get(id);
  if (!patch) return;
  patches.delete(id);
  if (!patch.mesh.destroyed) {
    patch.mesh.geometry.destroy();
    patch.mesh.destroy();
  }
  patch.cover.destroy(true);
}

/** Место следов на снегу: прямо над ним. Снега нет — `null`. */
export function overSnow() {
  const snow = layers.find(({ mesh, frag }) => frag === SNOW_FRAG && !mesh.destroyed)?.mesh;
  if (!snow) return null;
  let top = snow;
  for (const { mesh } of patches.values()) if (mesh.elevation === snow.elevation && mesh.sort > top.sort) top = mesh;
  return top;
}

/** Эффекты, на которых не бывает ни луж, ни снега. */
const DRY = ["water", "waterfall", "fountain", "lava", "swamp", "fire", "rift"];

/** Залить области одним цветом. */
function fill(root, regions, color, blend = PIXI.BLEND_MODES.NORMAL) {
  const g = root.addChild(new PIXI.Graphics());
  g.blendMode = blend;
  g.beginFill(color, 1);
  for (const reg of regions) {
    const tri = reg.triangulation;
    if (!tri?.indices?.length) continue;
    const v = tri.vertices, ix = tri.indices;
    for (let k = 0; k < ix.length; k += 3) {
      const pts = [];
      for (let j = 0; j < 3; j++) pts.push(v[2 * ix[k + j]], v[2 * ix[k + j] + 1]);
      g.drawPolygon(pts);
    }
  }
  g.endFill();
}

/** Пустая маска на всю сцену. */
function blankMask(r) {
  const s = Math.min(MASK_SCALE, MASK_MAX / Math.max(r.width, r.height));
  const side = (v) => Math.max(4, Math.ceil(v * s));
  return PIXI.RenderTexture.create({ width: side(r.width), height: side(r.height), scaleMode: PIXI.SCALE_MODES.LINEAR });
}

/** Корень рисунка маски: внутри него — координаты сцены. */
function maskRoot(rt, r) {
  const root = new PIXI.Container(), sx = rt.width / r.width, sy = rt.height / r.height;
  root.scale.set(sx, sy);
  root.position.set(-r.x * sx, -r.y * sy);
  return root;
}

/** Силуэты крыш чёрным: тайлы и меши Boundless. */
function printRoofs(root, tiles, meshes) {
  // Место, размер и поворот — из документа тайла, не из меша: в хуке
  // `updateScene` (Мастер включил дождь) меш стоит ещё в своих координатах
  // (середина — в половине размера), и лужи выходили в домах.
  for (const t of tiles) {
    const m = t.mesh;
    if (!m.texture?.valid) continue;
    const d = t.document;
    const sp = root.addChild(new PIXI.Sprite(m.texture));
    sp.anchor.set(d.texture?.anchorX ?? 0.5, d.texture?.anchorY ?? 0.5);
    sp.position.set(d.x, d.y);
    sp.width = d.width;
    sp.height = d.height;
    if ((d.texture?.scaleX ?? 1) < 0) sp.scale.x *= -1;
    if ((d.texture?.scaleY ?? 1) < 0) sp.scale.y *= -1;
    sp.angle = d.rotation ?? 0;
    sp.tint = 0x000000;
  }
  for (const m of meshes) {
    if (!m.texture?.valid) continue;
    const sp = root.addChild(new PIXI.Sprite(m.texture));
    sp.anchor.copyFrom(m.anchor);
    sp.position.copyFrom(m.position);
    sp.scale.copyFrom(m.scale);
    sp.rotation = m.rotation;
    sp.tint = 0x000000;
  }
}

/**
 * Комнаты, что сейчас видны изнутри: красное — под потолком или в области «без погоды», если
 * крыша сверху не нарисована. Таких нет или Boundless показывает карту издали — `null`.
 */
export function paintRooms(old) {
  const rooms = [...ceilings(), ...sheltered()];
  if (!rooms.length || boundlessRoofsBaked()) {
    old?.destroy(true);
    return null;
  }
  const r = canvas.dimensions.sceneRect, rt = old ?? blankMask(r), root = maskRoot(rt, r);
  const drawn = (m) => m.visible && !m.occluded;
  fill(root, rooms, 0xff0000);
  printRoofs(root, roofs().filter((t) => drawn(t.mesh)), meshRoofs().filter(drawn));
  canvas.app.renderer.render(root, { renderTexture: rt, clear: true });
  root.destroy({ children: true });
  return rt;
}

/** Красный — куда падает снег или дождь; крыши, потолки и вода, лава, болото этого этажа — чёрные. Зелёный и синий — скалы и валы. */
function paintMask(rt, r) {
  const root = maskRoot(rt, r);
  const upper = upperFloor(), cover = covers();
  if (upper) {
    // Верхний этаж мокнет только там, где есть его пол: красным — непрозрачное картинки.
    const sp = root.addChild(new PIXI.Sprite(upper.texture));
    sp.anchor.copyFrom(upper.anchor);
    sp.position.copyFrom(upper.position);
    sp.scale.copyFrom(upper.scale);
    sp.rotation = upper.rotation;
    const red = new PIXI.ColorMatrixFilter();
    red.matrix = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
    sp.filters = [red];
  } else if (cover.floors.length) {
    fill(root, cover.floors, 0xff0000);
  } else {
    const sky = root.addChild(new PIXI.Graphics());
    sky.beginFill(0xff0000, 1).drawRect(r.x, r.y, r.width, r.height).endFill();
  }
  // Мост над водой мокнет, как пол; крыши — последними: под ними сухо всё.
  const here = regionsHere(), bridges = here.filter((reg) => hasEffect(reg, [CUT])), list = landsOf(here);
  fill(root, here.filter((reg) => hasEffect(reg, DRY)), 0x000000);
  paintAbyss(root, list, 0x000000);
  fill(root, bridges, 0xff0000);
  const cell = canvas.grid.size * root.scale.x;
  paintCliffs(root, cell, steep(list));
  flatten(root, list.filter((land) => land.relief === "slope").map((land) => land.region));
  paintLedges(root, cell, list);
  flatten(root, bridges);
  printRoofs(root, cover.tiles, cover.meshes);
  fill(root, cover.regions, 0x000000);
  canvas.app.renderer.render(root, { renderTexture: rt, clear: true });
  root.destroy({ children: true });
  return rt;
}

/* ------------------------------ Кадр ------------------------------ */

function tick() {
  // Издали Boundless рисует крыши прямо в карте, под погодой: лужи и снег легли бы на них.
  const baked = boundlessRoofsBaked(), power = opt("strength") * weatherPower(), dt = Math.min(canvas.app.ticker.deltaMS / 1000, 0.1);
  for (const { mesh, frag } of [...layers]) {
    if (mesh.destroyed) continue;
    const ready = built(VERT300, frag), u = mesh.shader.uniforms;
    mesh.visible = ready && !baked;
    if (!ready) continue;
    u.uTime = clock();
    if (frag === WET_FRAG) {
      gather(u, dt, power);
      continue;
    }
    const snow = SNOW[canvas.scene.weather] ?? 0, step = dt / SNOWFALL;
    const toward = (from, to) => from + Math.max(-step, Math.min(step, to - from));
    if (snow) gust = laid ? toward(gust, snow) : snow;
    const want = Math.min(2.5, snow * power);
    laid = laid === null ? want : toward(laid, want);
    u.uGust = gust;
    u.uAmount = laid;
    u.uStrength = Math.min(1, u.uAmount * 6);
    // Снег сняли, и он дотаял.
    if (!laid && !snow) {
      gone(SNOW_FRAG);
      continue;
    }
    if (performance.now() - stacked > RESTACK) {
      stacked = performance.now();
      restack(mesh);
    }
    for (const patch of patches.values()) {
      const p = patch.mesh.shader.uniforms;
      patch.mesh.visible = mesh.visible && groundSeen(patch.tile);
      for (const key of ["uTime", "uGust", "uAmount", "uStrength"]) p[key] = u[key];
    }
  }
}

/** Лужи: под дождём прибывают, после него сохнут. Без рельефа — как есть, пока идёт дождь. */
function gather(u, dt, power) {
  const rain = RAIN[canvas.scene.weather] ?? 0, want = PUDDLE * rain * Math.min(1, power);
  soak = soak === null ? want : soak < want ? Math.min(want, soak + dt * rain * PUDDLE / FILL) : Math.max(want, soak - dt * PUDDLE / DRY_UP);
  u.uSoak = soak;
  u.uFalls = rain ? 1 : 0;
  // Дождь кончился: вид луж прежний, они только мельчают и под конец сходят на нет.
  if (rain) poured = weatherPower();
  u.uStrength = opt("strength") * poured * (rain ? 1 : Math.min(1, soak * 8));
  if (!soak && !rain) gone(WET_FRAG);
}

/** Снег дотаял или лужи высохли: слой больше не нужен. */
function gone(frag) {
  const i = layers.findIndex((layer) => layer.frag === frag);
  layers.splice(i, 1)[0].mesh.destroy();
  if (frag === SNOW_FRAG) for (const id of [...patches.keys()]) dropPatch(id);
  if (!layers.length) clearWeather();
}

/** Снег на экране: значения его шейдера; снега нет или он ещё не готов — `null`. */
export function snowNow() {
  const layer = layers.find(({ mesh, frag }) => frag === SNOW_FRAG && !mesh.destroyed && mesh.visible);
  return layer?.mesh.shader.uniforms ?? null;
}

/** Маска «куда падает» (красный — открытое небо); без погоды на земле — `null`. */
export const skyMask = () => mask;

/**
 * Что над точкой этого этажа: "open" — небо, "roof" — крыша или потолок, "calm" — погоды здесь
 * нет вовсе (область «без погоды»).
 */
export function skyOver(p) {
  const within = (region) => region.polygonTree?.testPoint(p);
  if (sheltered().some(within)) return "calm";
  const over = (mesh) => mesh.containsCanvasPoint?.(p, 0.5);
  if (roofs().some((t) => over(t.mesh)) || meshRoofs().some(over) || ceilings().some(within)) return "roof";
  return "open";
}

/** Сколько в нынешней погоде снега, метели, дождя или грозы; 0 — сухо. */
export const fallNow = () => (SNOW[canvas.scene?.weather] ?? RAIN[canvas.scene?.weather] ?? 0) * weatherPower();

/* ------------------------------ Настройки ------------------------------ */

export function registerWeather() {
  game.settings.register(MODULE_ID, "groundWeather", {
    name: "BLM.Setting.groundWeather", hint: "BLM.Setting.groundWeatherHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => rebuildWeather()
  });
  Hooks.on("canvasReady", () => {
    drawGuide();
    rebuildWeather();
  });
  Hooks.on("canvasTearDown", (_canvas, { nextScene } = {}) => {
    clearWeather();
    dropGuide();
    // Холст пустеет: вернётся на сцену — как пришёл заново.
    if (!nextScene) last = null;
  });
  // Крыши и вода — маска слоя; перерисовать её на месте, только если есть на чём.
  const again = repaint = foundry.utils.debounce(() => {
    if (!canvas.ready) return;
    if (mask) paintMask(mask, canvas.dimensions.sceneRect);
  }, 300);
  for (const hook of ["createTile", "updateTile", "deleteTile"]) {
    Hooks.on(hook, (doc, changes) => {
      if (doc.parent === canvas.scene && (doc.restrictions?.weather || hook === "updateTile" && changes.restrictions)) again();
    });
  }
  // Картинка новой крыши грузится сколько угодно: место под ней сухое с того мига, как она встала.
  Hooks.on("drawTile", (tile) => {
    if (canvas.ready && tile.document?.parent === canvas.scene && tile.document.restrictions?.weather) again();
  });
  // Скалы — это стены; двери щёлкают часто, но скал не меняют.
  const EDGE = ["c", "move", "sight", "light", "door", "levels"];
  for (const hook of ["createWall", "updateWall", "deleteWall"]) {
    Hooks.on(hook, (doc, changes) => {
      if (doc.parent === canvas.scene && (hook !== "updateWall" || EDGE.some((k) => k in changes))) again();
    });
  }
  onRelief(() => { if (canvas.ready) rebuildWeather(); });
  watchEffects([...DRY, HEIGHT, CUT], () => {
    drawGuide();
    again();
  });
  Hooks.on("updateRegionBehavior", (b, { system = {} }) => {
    if (b.type === FX_TYPE && b.parent?.parent === canvas.scene && ("relief" in system || "rise" in system)) again();
  });
  onBoundlessRoof(again);
  const holds = (b) => b.type === SURFACE || b.type === NO_WEATHER;
  const surface = (region) => { if (region.parent === canvas.scene && region.behaviors.some(holds)) again(); };
  for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) Hooks.on(hook, surface);
  onReveal(surface);
  for (const hook of ["createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) {
    Hooks.on(hook, (b) => { if (holds(b) && b.parent?.parent === canvas.scene) again(); });
  }
}
