// Общее у всего, что оживляет тайлы: следить за правками тайлов, знать, насколько
// видна картинка тайла и попадает ли место на экран.

import { once } from "./clock.js";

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
 * Загрузить свою картинку и не отдавать её сборщику Foundry: тот при перерисовке холста
 * уничтожает всё, к чему четверть часа не обращались, — и вода или угли пропадали.
 */
export function ownTexture(src) {
  foundry.canvas.TextureLoader.pinSource(src);
  return foundry.canvas.loadTexture(src);
}

/** Насколько видна картинка тайла: прозрачность из настроек тайла и затухание над фишкой. */
export function seenAlpha(mesh) {
  const solid = mesh.unoccludedAlpha ?? 1;
  const fade = mesh._occlusionState?.fade ?? 0;
  return (mesh.alpha ?? 1) * (solid + ((mesh.occludedAlpha ?? solid) - solid) * fade);
}

/** Попадает ли круг сцены на экран: невидимое незачем рисовать каждый кадр. */
export function onScreen(x, y, radius) {
  const { width, height } = canvas.app.renderer.screen;
  const { pivot, scale } = canvas.stage;
  return Math.abs(x - pivot.x) <= width / 2 / scale.x + radius && Math.abs(y - pivot.y) <= height / 2 / scale.y + radius;
}
