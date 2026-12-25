// На что ложится снег погоды (weather.js). Земля — закрашенные текстуры, дорожки, ковры, большие
// картинки-карты — под снегом, предметы — телега, куст, манекен — над ним: сугроб выглядывает
// из-под них. Не угадали — Мастер решает сам в окне тайла (пометка `snow`: "bury" или "clear").
//
// Снег — лист в стопке тайлов, под самым нижним предметом. Земля, что лежит выше какого-то
// предмета, получает свой кусок снега: по её силуэту и сразу над ней.
//
// Порядок берём с мешей, а не из документов: FA Nexus раскладывает свои тайлы по-своему.

import { afloatOf } from "./afloat.js";
import { boundlessTiles } from "./boundless.js";
import { hoverOf } from "./hover.js";
import { machineOf } from "./machines.js";
import { railOf, slewOf } from "./motion.js";
import { shadowOf } from "./shadows.js";
import { seenAlpha } from "./tiles.js";

const MODULE_ID = "burn-living-map";
/** Слой тайлов в основной группе холста. */
const TILES = 500;
/** Картинка от стольких клеток по меньшей стороне — кусок карты, а не предмет. */
const WIDE = 12;
/** Силуэт земли — не больше стольких точек по стороне. */
const COVER_MAX = 1024;
/** Папки с тем, что лежит плашмя (названия — как у Forgotten Adventures). */
const FLAT = /(^|[/_ ])(rugs|carpets|tracks|floors|flooring|floor_(?:inlays|breaks)|paths?)([/_ ][^/]*)?\//i;
/** Папки, где земля лежит вперемешку с мелочью: земля там — от стольких клеток. */
const MIXED = /(^|[/_ ])(textures?|overlays?)([/_ ][^/]*)?\//i, SMALL = 3;
/** В тех же папках и дорожками рисуют и то, что стоит. */
const STANDS = /fence|railing|wall|palisade|hedge|rope|chain|cart|wagon/i;
/** Части зданий и россыпи FA Nexus: рамка у них большая, а внутри — предметы. */
const BUILT = ["building", "buildingDoorFrame", "buildingSills", "buildingWindowSill", "assetScatter"];

/** Что решил Мастер: "bury" — засыпает, "clear" — не ложится, "" — модуль решает сам. */
const choice = (doc) => {
  const v = doc?.flags?.[MODULE_ID]?.snow;
  return v === "bury" || v === "clear" ? v : "";
};

/** Тайл уезжает со своего места: снегу на нём не удержаться. */
const travels = (doc) => !!(railOf(doc) || slewOf(doc));

/** Тайл качается на месте или работает, как техника: сам по себе он не земля. */
function sways(doc) {
  const f = doc.flags?.[MODULE_ID] ?? {};
  return Number(f.wind) > 0 || !!f.sock || !!f.swing || hoverOf(doc) > 0 || afloatOf(doc) > 0 || !!machineOf(doc);
}

/** Лежит ли тайл плашмя, как земля. */
function flat(doc) {
  if (travels(doc)) return false;
  const own = choice(doc);
  if (own) return own === "bury";
  if (sways(doc)) return false;
  const f = doc.flags?.["fa-nexus"] ?? {}, cell = canvas.grid.size, least = Math.min(doc.width, doc.height);
  // Три ближайшие папки: дальше — уже название набора, а не то, что в нём лежит.
  const src = (doc.texture?.src ?? "").replaceAll("%20", " ").split("/").slice(-4).join("/");
  if (f.maskedTiling || f.buildingFill || f.flattened) return true;
  if (BUILT.some((key) => f[key])) return false;
  if (f.pathsV2 || f.pathV2 || f.path) return !STANDS.test(src) && !doc.parent?.walls.some((w) => w.flags?.["fa-nexus"]?.pathWall?.tileId === doc.id);
  if (FLAT.test(src) || least >= SMALL * cell && MIXED.test(src)) return !STANDS.test(src.split("/").pop());
  // Большое, но с тенью — туша или корабль, а не земля.
  return least >= WIDE * cell && !shadowOf(doc);
}

/** Решённое про тайлы: спрашиваем часто, а меняется оно только с правкой тайла. */
let known = new WeakMap();
const isFlat = (doc) => known.get(doc) ?? (known.set(doc, flat(doc)), known.get(doc));

/**
 * Где лежать снегу этажа: `sheet` — место общего листа `{ sortLayer, sort }` или `null`, если
 * предметов нет; `over` — земля выше предметов: `[{ tile, sort, tied }]`, снизу вверх. `tied` —
 * ту же сортировку делит другой тайл: место куска решает порядок в стопке.
 */
export function snowBed(floor) {
  const list = [], roof = canvas.level?.elevation.top ?? Infinity;
  for (const tile of [...(canvas.tiles?.placeables ?? []), ...boundlessTiles()]) {
    const mesh = tile.mesh, doc = tile.document;
    // Под крышами снега нет и так.
    if (!mesh || mesh.destroyed || !mesh.visible || !tile.visible || mesh.sortLayer !== TILES || mesh.elevation < floor || mesh.elevation >= roof && mesh.elevation > floor || doc.restrictions?.weather) continue;
    list.push({ tile, elevation: mesh.elevation, sort: mesh.sort ?? 0, flat: isFlat(doc) });
  }
  const here = list.filter((t) => t.elevation === floor);
  let low = Infinity;
  for (const t of here) if (!t.flat && t.sort < low) low = t.sort;
  let ground = -Infinity;
  for (const t of here) if (t.sort < low && t.sort > ground) ground = t.sort;
  // Тени предметов FA Nexus — отдельным слоем сразу под ними: на снегу их тоже видно.
  const shades = canvas.primary.children.filter((c) => Number.isFinite(c.faNexusSort) && c.sortLayer === TILES);
  let top = low;
  for (const c of shades) if (c.elevation === floor && c.sort > ground && c.sort < top) top = c.sort;
  const sheet = low === Infinity ? null : { sortLayer: TILES, sort: ground === -Infinity ? top - 1 : ground + (top - ground) / 4 };
  const over = list.filter((t) => t.flat && (t.elevation === floor ? t.sort >= low : choice(t.tile.document) === "bury"));
  if (!over.length) return { sheet, over };
  over.sort((a, b) => a.elevation - b.elevation || a.sort - b.sort);
  // Кусок снега — между своей землёй и тем, что над ней.
  const all = [...list, ...shades].map(({ elevation, sort }) => ({ elevation, sort })).sort((a, b) => a.elevation - b.elevation || a.sort - b.sort);
  let i = 0;
  return {
    sheet,
    over: over.map(({ tile, elevation, sort }) => {
      while (i < all.length && (all[i].elevation < elevation || all[i].elevation === elevation && all[i].sort <= sort)) i++;
      const twin = all[i - 2];
      if (twin?.elevation === elevation && twin.sort === sort) return { tile, sort, tied: true };
      const next = all[i]?.elevation === elevation ? all[i].sort : sort + 1;
      return { tile, sort: sort + (next - sort) / 4, tied: false };
    })
  };
}

/** Из чего сейчас нарисован тайл: поменялось — силуэт снимаем заново. */
export function drawnFrom(tile) {
  const { x, y, width, height } = tile.bounds, parts = [x, y, width, height, tile.document.rotation, tile.document.texture.scaleX, tile.document.texture.scaleY];
  const walk = (d) => {
    const base = d.texture?.baseTexture;
    parts.push(d.visible ? 1 : 0, base ? `${base.uid}${base.valid ? "+" : "-"}` : "");
    for (const c of d.children) walk(c);
  };
  walk(tile.mesh);
  return parts.join();
}

/**
 * Силуэт тайла: `{ rt, at }`, где `at` — место на сцене `[x, y, ширина, высота]`. Закрашенные
 * текстуры и дорожки FA Nexus рисует не самим мешем, а тем, что в него вложено, — снимаем и это.
 */
export function silhouette(tile) {
  // Поле вокруг — чтобы снег накрыл и самый край; растянутая картинка выходит за рамку тайла.
  const { scaleX, scaleY } = tile.document.texture, more = Math.max(1, Math.abs(scaleX), Math.abs(scaleY)) - 1, frame = tile.bounds;
  const { x, y, width, height } = frame.clone().pad(4 + more * frame.width / 2, 4 + more * frame.height / 2), mesh = tile.mesh, renderer = canvas.app.renderer;
  const k = Math.min(1, COVER_MAX / Math.max(width, height));
  const rt = PIXI.RenderTexture.create({ width: Math.max(2, Math.ceil(width * k)), height: Math.max(2, Math.ceil(height * k)), scaleMode: PIXI.SCALE_MODES.LINEAR });
  const sx = rt.width / width, sy = rt.height / height, root = new PIXI.Container();
  root.scale.set(sx, sy);
  root.position.set(-x * sx, -y * sy);
  if (mesh.alpha > 0 && mesh.texture?.valid) {
    const sp = root.addChild(new PIXI.Sprite(mesh.texture));
    sp.anchor.copyFrom(mesh.anchor);
    sp.position.copyFrom(mesh.position);
    sp.scale.copyFrom(mesh.scale);
    sp.rotation = mesh.rotation;
  }
  renderer.render(root, { renderTexture: rt, clear: true });
  root.destroy({ children: true });
  const to = new PIXI.Matrix(sx, 0, 0, sy, -x * sx, -y * sy).append(mesh.localTransform);
  for (const child of mesh.children) {
    if (!child.visible) continue;
    renderer.render(child, { renderTexture: rt, clear: false, transform: to });
    // Место вложенного PixiJS помнит по родителю: пусть посчитает заново.
    child.transform._parentID = -1;
  }
  return { rt, at: [x, y, width, height] };
}

/** Видна ли земля под куском снега. */
export const groundSeen = (tile) => !!tile.mesh && !tile.mesh.destroyed && tile.mesh.visible && tile.visible && (tile.mesh.alpha === 0 || seenAlpha(tile.mesh) > 0.01);

/* ------------------------------ Окно тайла ------------------------------ */

Hooks.on("updateTile", (doc) => known.delete(doc));
// Сменилась клетка сцены — сменилась и мерка.
Hooks.on("canvasReady", () => { known = new WeakMap(); });
// Стена вдоль дорожки FA Nexus — это забор: появляется и пропадает она отдельно от тайла.
for (const hook of ["createWall", "deleteWall"]) Hooks.on(hook, (doc) => { if (doc.flags?.["fa-nexus"]?.pathWall) known = new WeakMap(); });

Hooks.on("renderTileConfig", (app, element) => {
  const root = element instanceof HTMLElement ? element : element[0];
  const tab = root?.querySelector('.tab[data-tab="appearance"]') ?? root?.querySelector(".tab[data-tab]");
  if (!tab || tab.querySelector(`.${MODULE_ID}-snow`)) return;
  const loc = (k) => game.i18n.localize(`BLM.Snow.${k}`), now = choice(app.document);
  const set = document.createElement("fieldset");
  set.className = `${MODULE_ID}-snow`;
  set.innerHTML = `
    <legend>🔥 ${loc("Title")}</legend>
    <div class="form-group">
      <label>${loc("Label")}</label>
      <div class="form-fields"><select name="flags.${MODULE_ID}.snow">
        ${["", "bury", "clear"].map((v) => `<option value="${v}" ${v === now ? "selected" : ""}>${loc(v || "auto")}</option>`).join("")}
      </select></div>
      <p class="hint">${loc("Hint")}</p>
    </div>`;
  tab.append(set);
});
