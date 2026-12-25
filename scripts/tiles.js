// Общее у всего, что оживляет тайлы: следить за правками тайлов, двигать их меши, знать,
// насколько видна картинка тайла и попадает ли место на экран.

import { once } from "./clock.js";
import { uncovered } from "./roofs.js";

const MODULE_ID = "burn-living-map";

/**
 * Следить за тайлами сцены. Пересобирается только тронутый тайл и одним заходом на пачку
 * правок; сдвиг, поворот и размер сборки не требуют — их эффекты повторяют каждый кадр.
 * @param {object} o
 * @param {(doc: TileDocument) => any} o.wants  наш ли это тайл
 * @param {(id: string) => boolean} o.has       собран ли уже
 * @param {(id: string) => void} o.drop         разобрать
 * @param {(tile: Tile) => void} o.add          собрать
 * @param {boolean} [o.moves]                   место входит в сборку: сдвиг — тоже повод
 */
export function watchTiles({ wants, has, drop, add, moves = false }) {
  const touched = new Set();
  const run = once(() => {
    const ids = [...touched];
    touched.clear();
    if (!canvas.ready) return;
    // Сперва разобрать всех: вагонетки одного пути собираются заново вместе.
    for (const id of ids) drop(id);
    for (const id of ids) {
      const tile = canvas.tiles?.get(id);
      if (tile) add(tile);
    }
  });
  const touch = (id) => { touched.add(id); run(); };
  Hooks.on("createTile", (doc) => { if (doc.parent === canvas.scene && wants(doc)) touch(doc.id); });
  Hooks.on("updateTile", (doc, changes) => {
    if (doc.parent !== canvas.scene || !moves && !("texture" in changes) && !changes.flags?.[MODULE_ID]) return;
    if (has(doc.id) || wants(doc)) touch(doc.id);
  });
  Hooks.on("deleteTile", (doc) => { if (doc.parent === canvas.scene && has(doc.id)) touch(doc.id); });
  // Только что созданный тайл получает меш позже createTile — ловим отрисовку.
  Hooks.on("drawTile", (tile) => {
    const doc = tile.document;
    if (doc?.parent === canvas.scene && canvas.ready && !has(tile.id) && wants(doc)) touch(tile.id);
  });
}

/**
 * Точки на тайле (`[x, y, …]` в точках сцены, пометка `key`) едут за ним: Мастер двигает,
 * поворачивает, тянет или отражает крышу — трубы и сливы пересчитываются той же правкой.
 */
export function carry(key) {
  Hooks.on("preUpdateTile", (doc, changes) => {
    const list = doc.flags?.[MODULE_ID]?.[key];
    if (!Array.isArray(list) || !list.length || changes.flags?.[MODULE_ID]?.[key]) return;
    const was = { x: doc.x, y: doc.y, width: doc.width, height: doc.height, rotation: doc.rotation, scaleX: doc.texture.scaleX, scaleY: doc.texture.scaleY };
    const now = Object.fromEntries(Object.keys(was).map((k) => [k, changes[k] ?? changes.texture?.[k] ?? was[k]]));
    if (Object.keys(was).every((k) => was[k] === now[k])) return;
    foundry.utils.setProperty(changes, `flags.${MODULE_ID}.${key}`, list.map((p) => moved(p, was, now, key === "scuppers")));
  });
}

function moved([x, y, more, ...rest], was, now, turns) {
  const a = -Math.toRadians(was.rotation), b = Math.toRadians(now.rotation);
  const dx = x - was.x, dy = y - was.y;
  const kx = (now.width * now.scaleX) / (was.width * was.scaleX || 1), ky = (now.height * now.scaleY) / (was.height * was.scaleY || 1);
  const u = (dx * Math.cos(a) - dy * Math.sin(a)) * kx;
  const v = (dx * Math.sin(a) + dy * Math.cos(a)) * ky;
  const to = (n) => Math.round(n * 100) / 100;
  const out = [to(now.x + u * Math.cos(b) - v * Math.sin(b)), to(now.y + u * Math.sin(b) + v * Math.cos(b))];
  // Третье у слива — поворот (0 — носик вверх), у трубы — ширина.
  if (more !== undefined) {
    let turn = Number(more) - was.rotation;
    if (kx < 0) turn = -turn;
    if (ky < 0) turn = 180 - turn;
    out.push(turns ? to((((turn + now.rotation) % 360) + 360) % 360) : more, ...rest);
  }
  return out;
}

/**
 * Сцену растянули с переносом объектов: ядро двигает тайлы сам, а точки из наших пометок —
 * рельсы, трубы, сливы, норы — переносим той же правкой.
 */
export function registerResize() {
  Hooks.on("preUpdateScene", (scene, changed, options) => {
    if (!options.autoReposition || !Array.isArray(changed.tiles)) return;
    const next = scene.clone(foundry.utils.deepClone(changed));
    const kx = next.width / scene.width, ky = next.height / scene.height, k = (kx + ky) / 2;
    const ox = next.dimensions.sceneX - kx * scene.dimensions.sceneX, oy = next.dimensions.sceneY - ky * scene.dimensions.sceneY;
    const to = (n) => Math.round(n * 100) / 100;
    const at = ([x, y, ...rest]) => [to(x * kx + ox), to(y * ky + oy), ...rest];
    for (const data of changed.tiles) {
      const f = scene.tiles.get(data._id)?.flags?.[MODULE_ID];
      if (!f) continue;
      const own = {};
      if (Array.isArray(f.rail?.path)) own.rail = { path: f.rail.path.map(at), lag: to((Number(f.rail.lag) || 0) * k) };
      // У трубы третье число — ширина, у слива — поворот.
      if (Array.isArray(f.chimneys)) own.chimneys = f.chimneys.map((p) => { const [x, y, size, ...rest] = at(p); return size === undefined ? [x, y] : [x, y, to(size * k), ...rest]; });
      if (Array.isArray(f.scuppers)) own.scuppers = f.scuppers.map(at);
      if (f.scupperSize) own.scupperSize = to(f.scupperSize * k);
      if (!foundry.utils.isEmpty(own)) foundry.utils.mergeObject(data, { flags: { [MODULE_ID]: own } });
    }
    // Следы недолгие: проще стереть, чем переносить.
    if (scene.flags?.[MODULE_ID]?.tracks) foundry.utils.setProperty(changed, `flags.${MODULE_ID}.tracks`, _del);
    const pits = scene.flags?.[MODULE_ID]?.burrows;
    if (pits?.length && !changed.flags?.[MODULE_ID]?.burrows) {
      foundry.utils.setProperty(changed, `flags.${MODULE_ID}.burrows`, pits.map((b) => { const [x, y] = at([b.x, b.y]); return { ...b, x: Math.round(x), y: Math.round(y) }; }));
    }
  });
}

/**
 * Загрузить свою картинку и не отдавать её сборщику Foundry: тот при перерисовке холста
 * уничтожает всё, к чему четверть часа не обращались, — и вода или угли пропадали.
 */
export function ownTexture(src) {
  foundry.canvas.TextureLoader.pinSource(src);
  return foundry.canvas.loadTexture(src);
}

/* ------------------------------ Место меша ------------------------------ */

/**
 * Кто и на сколько сдвинул меш. Один тайл бывает и парящим, и плавучим, и на рельсах:
 * каждый кладёт сюда только свой сдвиг от места тайла, а место на всех одно. Раньше каждый
 * помнил своё и принимал чужой сдвиг за правку тайла — сдвиги копились, и тайл уплывал.
 * @type {WeakMap<object, {base: object, set: object|null, by: Map<string, object>}>}
 */
const poses = new WeakMap();

function poseOf(mesh) {
  let p = poses.get(mesh);
  if (!p) poses.set(mesh, (p = { base: {}, set: null, by: new Map() }));
  // Foundry сам переставил меш (правка тайла) — это новое место.
  const { base, set } = p;
  if (!set || mesh.position.x !== set.x || mesh.position.y !== set.y) Object.assign(base, { x: mesh.position.x, y: mesh.position.y });
  if (!set || mesh.rotation !== set.r) base.r = mesh.rotation;
  if (!set || mesh.scale.x !== set.sx || mesh.scale.y !== set.sy) Object.assign(base, { sx: mesh.scale.x, sy: mesh.scale.y });
  return p;
}

function put(mesh, { base, by }) {
  const to = { x: base.x, y: base.y, r: base.r, sx: base.sx, sy: base.sy };
  for (const { x = 0, y = 0, turn = 0, grow = 1 } of by.values()) {
    to.x += x;
    to.y += y;
    to.r += turn;
    to.sx *= grow;
    to.sy *= grow;
  }
  mesh.position.set(to.x, to.y);
  mesh.rotation = to.r;
  mesh.scale.set(to.sx, to.sy);
  return { x: mesh.position.x, y: mesh.position.y, r: mesh.rotation, sx: mesh.scale.x, sy: mesh.scale.y };
}

/**
 * Покачивание — не переезд. Foundry на любой сдвиг меша ищет его по всему дереву поиска сцены и
 * вставляет заново: на карте в тысячи предметов лес на ветру стоил миллисекунды каждый кадр.
 * Дереву говорим, только когда меш ушёл от записанного места на полклетки, сменил размер или
 * появился. Границы у меша всегда точные, а четверть дерева может отстать не больше чем на полклетки.
 */
export function steady(mesh) {
  if (Object.hasOwn(mesh, "_onCanvasBoundsUpdate") || !mesh._onCanvasBoundsUpdate) return;
  let known = null;
  mesh._onCanvasBoundsUpdate = function () {
    const b = this.canvasBounds, near = canvas.grid.size / 2;
    if (known && known.width > 0 === b.width > 0 && known.height > 0 === b.height > 0
      && ["left", "right", "top", "bottom"].every((side) => Math.abs(known[side] - b[side]) < near)) return;
    known = b.clone();
    Object.getPrototypeOf(this)._onCanvasBoundsUpdate.call(this);
  };
  // Убрали со сцены — из дерева он вычеркнут: вернётся — записать заново.
  mesh.once("removed", unsteady, mesh);
}

function unsteady() {
  settled(this);
}

/** Меш больше не качаем: дерево поиска запишет, где он встал. */
export function settled(mesh) {
  if (!Object.hasOwn(mesh, "_onCanvasBoundsUpdate")) return;
  delete mesh._onCanvasBoundsUpdate;
  mesh.off("removed", unsteady, mesh);
  mesh._onCanvasBoundsUpdate();
}

/** Где меш стоит без сдвигов: `{ x, y, r, sx, sy }`. */
export const standing = (mesh) => poseOf(mesh).base;

/** Сдвинуть меш от его места: `who` — кто двигает, `by` — `{ x, y, turn, grow }`. */
export function shift(mesh, who, by) {
  steady(mesh);
  const p = poseOf(mesh);
  p.by.set(who, by);
  p.set = put(mesh, p);
}

/** Больше не двигать: последний ушёл — меш на своём месте. */
export function unshift(mesh, who) {
  if (!mesh || mesh.destroyed || !poses.get(mesh)?.by.has(who)) return;
  const p = poseOf(mesh);
  p.by.delete(who);
  p.set = put(mesh, p);
  if (p.by.size) return;
  poses.delete(mesh);
  settled(mesh);
}

/* ------------------------------ Пол этажа ------------------------------ */

/** Меш картинки пола этажа; картинки нет или она не загружена — null. */
export function floorPicture(level = canvas.level) {
  const mesh = level && canvas.primary?.levelTextures?.find((m) => m.name === `Level.${level.index}.background`);
  return mesh && !mesh.destroyed && mesh.texture?.valid && mesh.texture !== PIXI.Texture.EMPTY ? mesh : null;
}

/** Есть ли под этажом другой: у верхнего пол только там, где непрозрачна его картинка. */
export function isUpper(level = canvas.level) {
  return !!level && [...(canvas.scene?.levels ?? [])].some((l) => l.elevation.base < level.elevation.base);
}

/* ------------------------------ Видимость ------------------------------ */

/**
 * Насколько видна картинка тайла: прозрачность из настроек тайла и затухание над фишкой.
 * Открытую поверхность (крыша над комнатой) ядро прячет в шейдере — спрашиваем отдельно.
 */
export function seenAlpha(mesh) {
  const solid = mesh.unoccludedAlpha ?? 1;
  const tile = mesh.object?.document?.documentName === "Tile" ? mesh.object : null;
  const fade = Math.max(mesh._occlusionState?.fade ?? 0, tile && uncovered(tile) ? 1 : 0);
  return (mesh.alpha ?? 1) * (solid + ((mesh.occludedAlpha ?? solid) - solid) * fade);
}

/** Попадает ли круг сцены на экран: невидимое незачем рисовать каждый кадр. */
export function onScreen(x, y, radius) {
  const { width, height } = canvas.app.renderer.screen;
  const { pivot, scale } = canvas.stage;
  return Math.abs(x - pivot.x) <= width / 2 / scale.x + radius && Math.abs(y - pivot.y) <= height / 2 / scale.y + radius;
}
