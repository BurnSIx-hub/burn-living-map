// Boundless (SweetyHake): огромный мир Картографа одной сценой, кусками. Тайлы и крыши там —
// меши самого Boundless, а не тайлы Foundry, и хуки тайлов их не видят. Что Boundless ставит
// на холст, отдаём тем же модулям, что оживляют тайлы: под видом тайла — `{id, mesh, document}`,
// где `document` собран из записи манифеста (середина, размер, поворот, высота, картинка,
// пометки `flags.burn-living-map`).
//   тайлы: ветер (кроны, кусты, бельё, ветроуказатели, гамаки), листья и светлячки, парение,
//     «на воде», краны и вагонетки, техника, тени от солнца, колонки;
//   дома (меш крыши) и крыши-тайлы: дым из труб и вода из сливов под дождём. Крыши нижних домов
//     Boundless с верхнего этажа прячет, поэтому там Картограф кладёт их тайлами этого этажа.
// Вода, болото и звуки мест — обычные области сцены, их оживляет main.js как всегда. Живые
// огни и отражение картинок Boundless ведёт сам, туда не вмешиваемся.
//
// Берём и отпускаем по событиям `Boundless.on` (Boundless 1.1.3 и новее): `virtualTileMount` /
// `virtualTileRetire`, `overlayMount` / `overlayRetire` (снятие — до возврата меша в пул),
// `mount` / `unmount`. Наши модули сами сбрасывают взятое при пересборке по хукам тайлов и
// сцены, поэтому раз в полсекунды сверяем их со своим списком — он из событий, а не из
// внутренностей Boundless.

import { addWind, dropWind, windKeys } from "./wind.js";
import { addSmoke, dropSmoke, smokeKeys } from "./chimneys.js";
import { addHover, dropHover, hoverKeys, hoverOf } from "./hover.js";
import { addAfloat, dropAfloat, afloatKeys, afloatOf } from "./afloat.js";
import { addMotion, dropMotion, motionKeys, slewOf, railOf } from "./motion.js";
import { addMachine, dropMachine, machineKeys, machineOf } from "./machines.js";
import { addShadow, dropShadow, shadowKeys, shadowOf } from "./shadows.js";
import { addSpeaker, dropSpeaker, speakerKeys, stateOf } from "./speaker.js";
import { addParticles, dropParticles, particleKeys } from "./particles.js";
import { addScuppers, dropScuppers, scupperKeys } from "./scupper.js";

const MODULE_ID = "burn-living-map";
/** Ключи взятого у Boundless — чтобы не спутать с тайлами Foundry. */
const PREFIX = "boundless:";
/** Раз в столько кадров сверяем модули со списком из событий. */
const RESYNC = 30;

const own = (doc) => doc.flags?.[MODULE_ID] ?? {};
const list = (v) => Array.isArray(v) && v.length > 0;

/** Кто что оживляет: `on` — тайлы или и тайлы, и дома (`roof`), `wants` — по документу под видом тайла. */
const KINDS = [
  { on: "tile", wants: (d) => Number(own(d).wind) > 0 || !!own(d).sock || list(own(d).swing), add: addWind, drop: dropWind, keys: windKeys },
  { on: "tile", wants: (d) => !!own(d).particles, add: addParticles, drop: dropParticles, keys: particleKeys },
  { on: "tile", wants: (d) => hoverOf(d) > 0, add: addHover, drop: dropHover, keys: hoverKeys },
  { on: "tile", wants: (d) => afloatOf(d) > 0, add: addAfloat, drop: dropAfloat, keys: afloatKeys },
  { on: "tile", wants: (d) => !!(slewOf(d) || railOf(d)), add: addMotion, drop: dropMotion, keys: motionKeys },
  { on: "tile", wants: (d) => !!machineOf(d), add: addMachine, drop: dropMachine, keys: machineKeys },
  { on: "tile", wants: (d) => shadowOf(d), add: addShadow, drop: dropShadow, keys: shadowKeys },
  { on: "tile", wants: (d) => !!stateOf(d), add: addSpeaker, drop: dropSpeaker, keys: speakerKeys },
  { on: "roof", wants: (d) => list(own(d).chimneys), add: (t) => addSmoke(t.id, t, own(t.document).chimneys), drop: dropSmoke, keys: smokeKeys },
  { on: "roof", wants: (d) => list(own(d).scuppers), add: addScuppers, drop: dropScuppers, keys: scupperKeys }
];
for (const k of KINDS) k.mesh = new Map();

/** Запись Boundless → тайл для модулей; разбор один на запись. */
const known = new WeakMap();
let ticking = false;

/** Boundless ведёт эту сцену и шлёт события. */
function boundless() {
  const B = globalThis.Boundless;
  return B?.active && typeof B.on === "function" && canvas.scene?.flags?.boundless?.enabled ? B : null;
}

/** Меш ещё наш: Boundless ставит ему имя при установке и снимает, убирая в пул. */
function owner(mesh) {
  const name = mesh.name;
  return () => !mesh.destroyed && mesh.name === name;
}

/* ------------------------------ Тайлы и дома ------------------------------ */

/** Середина картинки по записи. Без якоря x, y — левый верх, с якорем — место якоря. */
function centreOf(s, w, h) {
  const off = (a, size, scale) => (a == null ? 0 : (0.5 - a) * size * (Number(scale) || 1));
  const u = off(s.anchorX, w, s.scaleX), v = off(s.anchorY, h, s.scaleY);
  const r = Math.toRadians(Number(s.rot) || 0);
  return {
    x: s.x + (s.anchorX == null ? w / 2 : 0) + u * Math.cos(r) - v * Math.sin(r),
    y: s.y + (s.anchorY == null ? h / 2 : 0) + u * Math.sin(r) + v * Math.cos(r)
  };
}

/**
 * Boundless снимает тайл, когда за экраном круг вокруг его якоря, а вагонетка уезжает далеко.
 * Поэтому Картограф ставит её якорь у середины пути, за картинкой: круг накрывает весь путь.
 * Стоящий меш возвращаем на якорь посередине — вокруг него вагонетка и ездит.
 */
function recentre({ mesh, tSpec: s = {} }) {
  const outside = (a) => a != null && (a < 0 || a > 1);
  if (!outside(s.anchorX) && !outside(s.anchorY)) return;
  const { x, y } = centreOf(s, Number(s.w) || 0, Number(s.h) || 0);
  mesh.anchor.set(0.5, 0.5);
  mesh.position.set(x, y);
}

/** Крыша открыта — у фишки, под мышью, по Alt: решает Boundless. */
const openedBy = (B, mesh) => () => !!B._isRoofRevealed?.(mesh, canvas.masks?.occlusion?.occludedSurfaces);

function asTile(key, vt, B) {
  const s = vt.tSpec ?? {}, mesh = vt.mesh;
  const w = Number(s.w) || 0, h = Number(s.h) || 0;
  const { x, y } = centreOf(s, w, h);
  const owns = owner(mesh);
  return {
    id: `${PREFIX}t:${key}`, mesh, boundless: true, owns,
    get visible() { return owns(); },
    get bounds() {
      const sw = w * Math.abs(Number(s.scaleX) || 1), sh = h * Math.abs(Number(s.scaleY) || 1);
      return PIXI.Rectangle.fromRotation(x - sw / 2, y - sh / 2, sw, sh, Math.toRadians(Number(s.rot) || 0));
    },
    open: openedBy(B, mesh),
    document: {
      x, y, width: w, height: h, rotation: Number(s.rot) || 0,
      elevation: Number.isFinite(s.elevation) ? s.elevation : mesh.elevation,
      texture: { src: s.src ?? "", anchorX: 0.5, anchorY: 0.5, scaleX: Number(s.scaleX) < 0 ? -1 : 1, scaleY: 1 },
      restrictions: { weather: !!s.restrictsWeather },
      flags: s.flags ?? {}
    }
  };
}

function asHouse(key, ov, B) {
  const s = ov.ovSpec ?? {}, mesh = ov.roofMesh;
  const owns = owner(mesh);
  return {
    id: `${PREFIX}o:${key}`, mesh, boundless: true, owns,
    get visible() { return owns(); },
    open: openedBy(B, mesh),
    document: { x: s.cx, y: s.cy, width: s.w, height: s.h, rotation: Number(s.rot) || 0, flags: s.flags ?? {} }
  };
}

function classify(tile, on) {
  return { tile, kinds: KINDS.filter((k) => (k.on === on || k.on === "roof") && k.wants(tile.document)) };
}

/** Тайл Boundless → разбор (или null, если оживлять нечего). */
function tileInfo(key, vt, B) {
  if (!vt?.mesh || vt.mesh.destroyed) return null;
  let info = known.get(vt);
  if (!info) {
    recentre(vt);
    known.set(vt, (info = classify(asTile(key, vt, B), "tile")));
  }
  return info.kinds.length ? info : null;
}

function houseInfo(key, ov, B) {
  if (!ov?.roofMesh || ov.roofMesh.destroyed) return null;
  let info = known.get(ov);
  if (!info || info.tile.mesh !== ov.roofMesh) known.set(ov, (info = classify(asHouse(key, ov, B), "house")));
  return info.kinds.length ? info : null;
}

/** Модули — по списку: лишнее и сменившее меш отпустить, недостающее взять. */
function sync(want) {
  for (const kind of KINDS) {
    const have = new Set(kind.keys());
    for (const id of have) {
      if (!id.startsWith(PREFIX)) continue;
      const w = want.get(id);
      if (w && w.kinds.includes(kind) && kind.mesh.get(id) === w.tile.mesh) continue;
      kind.drop(id);
      have.delete(id);
    }
    for (const id of kind.mesh.keys()) if (!want.has(id)) kind.mesh.delete(id);
    for (const [id, w] of want) {
      if (have.has(id) || !w.kinds.includes(kind)) continue;
      kind.add(w.tile);
      kind.mesh.set(id, w.tile.mesh);
    }
  }
}

/** Отпустить один тайл во всех модулях — сразу, пока меш ещё не ушёл в пул. */
function release(id) {
  for (const kind of KINDS) {
    if (!kind.mesh.has(id)) continue;
    kind.drop(id);
    kind.mesh.delete(id);
  }
}

/* ------------------------------ События ------------------------------ */

/** Что Boundless держит сейчас, по его событиям: id → тайл и кто его оживляет. */
const live = new Map();
let dirty = false, frame = 0;
let subscribed = null;

function take(info) {
  if (!info) return;
  live.set(info.tile.id, info);
  dirty = true;
}

function letGo(id) {
  live.delete(id);
  release(id);
}

function subscribe(B) {
  if (subscribed === B) return;
  subscribed = B;
  B.on("virtualTileMount", ({ key, vt } = {}) => {
    take(tileInfo(key, vt, B));
    if (vt?.tSpec?.restrictsWeather) for (const then of roofWatchers) then();
  });
  B.on("virtualTileRetire", ({ key } = {}) => letGo(`${PREFIX}t:${key}`));
  B.on("overlayMount", ({ key, ov } = {}) => {
    take(houseInfo(key, ov, B));
    if (ov?.roofMesh) for (const then of roofWatchers) then();
  });
  B.on("overlayRetire", ({ key } = {}) => letGo(`${PREFIX}o:${key}`));
  B.on("mount", () => start());
  B.on("unmount", () => stop());
}

/** Что уже стояло до подписки (модуль включили посреди игры) — один раз. */
function seed(B) {
  for (const [key, vt] of B.activeVirtualTiles ?? []) take(tileInfo(key, vt, B));
  for (const [key, ov] of B.activeOverlays ?? []) take(houseInfo(key, ov, B));
}

/* ------------------------------ Крыши для погоды ------------------------------ */

const roofWatchers = [];
/** Boundless поставил крышу или навес: сухое место под ней пора отметить. */
export const onBoundlessRoof = (then) => { roofWatchers.push(then); };

/** Меши крыш и навесов, что стоят сейчас; без Boundless — пусто. */
export function boundlessRoofs() {
  const B = boundless();
  const houses = [...(B?.activeOverlays?.values() ?? [])].map((ov) => ov.roofMesh);
  const tiles = [...(B?.activeVirtualTiles?.values() ?? [])].filter((vt) => vt.tSpec?.restrictsWeather).map((vt) => vt.mesh);
  return [...houses, ...tiles].filter((m) => m && !m.destroyed);
}

/** Тайлы карты, что стоят сейчас, — под видом тайлов Foundry; без Boundless — пусто. */
export function boundlessTiles() {
  const B = boundless(), tiles = [];
  for (const [key, vt] of B?.activeVirtualTiles ?? []) {
    tileInfo(key, vt, B);
    const tile = known.get(vt)?.tile;
    if (tile?.visible) tiles.push(tile);
  }
  return tiles;
}

/** Карта отдалена: крыши этого этажа Boundless снял, они нарисованы в самой карте. */
export const boundlessRoofsBaked = () =>
  !!boundless()?.visibleLevelLayers?.some((l) => l.level?.isView && l.hasPyramid && l._roofsMountedMode === false);

/* ------------------------------ Кадр ------------------------------ */

function tick() {
  if (!boundless() || !canvas.ready) return stop();
  if (dirty || ++frame >= RESYNC) {
    dirty = false;
    frame = 0;
    sync(live);
  }
}

/** Boundless включается не сразу после готовности холста: ждём его, раз в секунду, до 30 с. */
function start(tries = 30) {
  if (ticking) return;
  const B = boundless();
  if (!B) {
    if (tries > 0 && canvas.scene?.flags?.boundless?.enabled) setTimeout(() => start(tries - 1), 1000);
    return;
  }
  subscribe(B);
  seed(B);
  canvas.app.ticker.add(tick, null, PIXI.UPDATE_PRIORITY.HIGH);
  ticking = true;
}

function stop() {
  if (ticking) canvas.app?.ticker.remove(tick);
  ticking = false;
  live.clear();
  dirty = false;
  for (const kind of KINDS) {
    for (const id of [...kind.keys()]) if (id.startsWith(PREFIX)) kind.drop(id);
    kind.mesh.clear();
  }
}

export function registerBoundless() {
  // Подписаться заранее: тайлы первой установки Boundless ставит до своего события `mount`.
  Hooks.once("ready", () => {
    const B = globalThis.Boundless;
    if (typeof B?.on === "function") subscribe(B);
  });
  // Boundless поднимает свой мир после готовности холста.
  Hooks.on("canvasReady", () => setTimeout(start, 500));
  Hooks.on("canvasTearDown", () => stop());
}
