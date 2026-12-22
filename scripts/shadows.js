// Тени предметов. Картограф (0.2.43+) выгружает предметы плитками без тени в картинке:
// у плитки пометка `flags.burn-living-map.shadow`, а солнце — у сцены,
// `flags.burn-living-map.shadows`: angle (куда падает тень, градусы по часовой от
// «вправо»), dist (на сколько клеток), blur (размытие, клетки), opacity, fade
// (затухание: 0 — ровная, 1 — тает к концу).
//
// Тень — силуэт картинки плитки, чёрный и размытый, сдвинутый от солнца. Фильтр
// размытия внутри основной группы холста не рисуется, поэтому силуэт запекается в
// уменьшенную текстуру один раз на картинку и размытие (у сотни одинаковых бочек —
// одна текстура), а дальше спрайт лишь следует за своим тайлом: стоит в основной
// группе сразу под ним, поворачивается и тянется вместе с ним, гаснет вместе с ним.
// Рисуется тем же мешем, что и тайлы: обычные спрайты PIXI вперемешку с ними рвали
// пакетную отрисовку на каждом предмете.
//
// Тень видна только на этом компьютере и выключается в настройках («Тени предметов»).

import { once } from "./clock.js";
import { bakeTexture, placeBaked } from "./hover.js";
import { onScreen, watchTiles, seenAlpha } from "./tiles.js";
import { opt } from "./settings.js";

const MODULE_ID = "burn-living-map";
/** Силуэт тени считается в столько точек на клетку: тень мягкая, подробности ей ни к чему. */
const BAKE_PER_CELL = 32;

/** @type {Map<string, {tile: Tile, sprites: PrimarySpriteMesh[], sortedFor: object|null}>} */
const shades = new Map();
/** Запечённые силуэты: ключ — картинка и размытие. */
const bakes = new Map();
/** Какие-то силуэты могли освободиться. */
let stale = false;
let ticking = false;

/** Есть ли у тайла тень от солнца. */
export function shadowOf(doc) {
  const v = doc?.flags?.[MODULE_ID]?.shadow;
  return v === true || Number(v) > 0;
}

/** Солнце сцены; без пометки — как у Картографа по умолчанию. */
function sun() {
  const f = canvas.scene?.flags?.[MODULE_ID]?.shadows ?? {};
  const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return { angle: n(f.angle, 45), dist: n(f.dist, 0.2), blur: n(f.blur, 0.3), opacity: n(f.opacity, 0.55), fade: Math.min(Math.max(n(f.fade, 0), 0), 1) };
}

/** Слои тени, как у Картографа: ровная — один; с затуханием — три, всё дальше и мягче. */
function layers(s) {
  if (s.fade <= 0) return [{ dist: s.dist, blur: s.blur, opacity: s.opacity }];
  const n = 3;
  const opacity = 1 - Math.pow(1 - Math.min(s.opacity, 0.99), 1 / n);
  return Array.from({ length: n }, (_, i) => {
    const reach = s.dist * (1 - s.fade + (s.fade * (i + 1)) / n);
    return { dist: reach * (1 - s.fade / 2), blur: s.blur + reach * s.fade, opacity };
  });
}

function enabled() {
  return opt("enabled") && opt("objectShadows");
}

function forget(id) {
  const s = shades.get(id);
  if (!s) return;
  for (const sp of s.sprites) if (!sp.destroyed) sp.destroy();
  shades.delete(id);
  stale = true;
}

function clearShadows() {
  for (const id of [...shades.keys()]) forget(id);
  sweep();
}

/** Освободить силуэты, которых не держит ни одна тень: тайл сменил размер или картинку. */
function sweep() {
  stale = false;
  const used = new Set();
  for (const sh of shades.values()) for (const b of sh.bakes) used.add(b);
  for (const [key, b] of bakes) {
    if (used.has(b)) continue;
    b.rt.destroy(true);
    bakes.delete(key);
  }
}

export function rebuildShadows() {
  for (const id of [...shades.keys()]) forget(id);
  if (!canvas.ready || !canvas.tiles || !enabled()) return sweep();
  for (const tile of canvas.tiles.placeables) addShadow(tile);
}

/** Тень от солнца тайлу Foundry или мешу Boundless под видом тайла (см. boundless.js). */
export function addShadow(tile) {
  if (!shadowOf(tile.document) || !tile.mesh || shades.has(tile.id) || !canvas.ready || !enabled()) return;
  const ls = layers(sun());
  const sprites = ls.map((l, i) => {
    const Mesh = foundry.canvas.primary.PrimarySpriteMesh;
    const sp = new Mesh({ texture: PIXI.Texture.EMPTY, name: `${MODULE_ID}.shadow.${tile.id}.${i}`, object: null });
    sp.eventMode = "none";
    sp.hoverFade = false;
    sp.visible = false;
    canvas.primary.addChild(sp);
    return sp;
  });
  shades.set(tile.id, { tile, sprites, layers: ls, bakes: [], tex: null, perCell: 0, sortedFor: null });
  if (!ticking) {
    canvas.app.ticker.add(follow);
    ticking = true;
  }
}

export const dropShadow = (id) => forget(id);
export const shadowKeys = () => shades.keys();

/** Силуэт картинки, размытый на `blur` клеток при `perCell` точках картинки на клетку. */
function baked(tex, perCell, blur) {
  const scale = Math.min(1, BAKE_PER_CELL / Math.max(perCell, 1));
  const px = Math.max(0.5, blur * perCell * scale * 0.5);
  const key = `${tex.baseTexture?.uid ?? tex.textureCacheIds?.[0]}|${tex.frame?.x},${tex.frame?.y},${tex.frame?.width}|${scale.toFixed(3)}|${px.toFixed(1)}`;
  let b = bakes.get(key);
  if (!b) {
    b = bakeTexture(tex, { scale, blur: px, tint: 0x000000 });
    bakes.set(key, b);
  }
  return b;
}

function follow() {
  if (!shades.size || !canvas.ready) {
    canvas.app?.ticker.remove(follow);
    ticking = false;
    if (stale) sweep();
    return;
  }
  const grid = canvas.grid.size;
  const s = sun();
  const a = (s.angle * Math.PI) / 180;
  const [ux, uy] = [Math.cos(a), Math.sin(a)];
  for (const sh of shades.values()) {
    const mesh = sh.tile.mesh;
    if (!mesh || mesh.destroyed) continue;
    const tex = mesh.texture;
    const doc = sh.tile.document;
    const reach = Math.hypot(doc.width, doc.height) + s.dist * grid;
    const shown = mesh.visible && sh.tile.visible !== false && tex?.valid && onScreen(mesh.x, mesh.y, reach);
    const perCell = (tex?.orig?.width ?? tex?.width ?? 1) / Math.max(Math.abs(doc.width) / grid, 0.1);
    if (shown && (sh.tex !== tex || sh.perCell !== perCell)) {
      sh.tex = tex;
      sh.perCell = perCell;
      if (sh.bakes.length) stale = true;
      sh.bakes = sh.layers.map((l) => baked(tex, perCell, l.blur));
    }
    const alpha = shown ? seenAlpha(mesh) : 0;
    sh.sprites.forEach((sp, i) => {
      if (sp.destroyed) return;
      if (!shown) { sp.visible = false; return; }
      const l = sh.layers[i];
      const b = sh.bakes[i];
      placeBaked(sp, b, mesh.anchor.x, mesh.anchor.y);
      sp.position.set(mesh.position.x + ux * l.dist * grid, mesh.position.y + uy * l.dist * grid);
      sp.rotation = mesh.rotation;
      sp.scale.set(mesh.scale.x / b.scale, mesh.scale.y / b.scale);
      sp.elevation = mesh.elevation;
      sp.sortLayer = mesh.sortLayer;
      sp.sort = (mesh.sort ?? 0) - 0.5;
      sp.alpha = l.opacity * alpha;
      sp.visible = true;
    });
    if (sh.sortedFor !== mesh) { canvas.primary.sortDirty = true; sh.sortedFor = mesh; }
  }
  if (stale) sweep();
}

export function registerShadows() {
  game.settings.register(MODULE_ID, "objectShadows", {
    name: "BLM.Setting.objectShadows", hint: "BLM.Setting.objectShadowsHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => rebuildShadows()
  });
  Hooks.on("canvasReady", () => rebuildShadows());
  Hooks.on("canvasTearDown", () => clearShadows());
  watchTiles({ wants: shadowOf, has: (id) => shades.has(id), drop: forget, add: addShadow });
  // Солнце сменили у сцены — тени заново.
  const again = once(() => rebuildShadows());
  Hooks.on("updateScene", (doc, change) => {
    if (doc === canvas.scene && foundry.utils.hasProperty(change, `flags.${MODULE_ID}.shadows`)) again();
  });
}
