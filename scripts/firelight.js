// Свет огня: Мастер ставит область с огнём — рядом появляется обычный источник света
// Foundry. Его видно в слое освещения, можно подвинуть и перекрасить. Область двигают,
// растягивают, выключают, удаляют — свет следует за ней.
//
// Связь — в id: у света тот же, что у области. Поэтому копия света или области ни к кому
// не привязана, а удалённый руками свет сам не возвращается. Каким огонь был до правки,
// каждый Мастер помнит сам (`seen`) и переносит на свет только разницу — своё место, цвет
// и радиус света остаются. Меняет свет только главный Мастер.
//
// Сцены Картографа приходят целиком, без хуков областей, и со своим светом; горящие
// тайлы светят сами (см. blaze.js).

import { concealed, FX_TYPE, laidOn, onReveal } from "./fx.js";
import { saved } from "./settings.js";

const MODULE_ID = "burn-living-map";
const FIRE = "fire";

/** Огонь, каким его видели последний раз: uuid области → `stateOf`; null — ставить было ещё негде. */
const seen = new Map();
/** Свет областей, где огня не стало: uuid области → данные света; null — света не было. */
const gone = new Map();
/** Очередь области: следующее действие ждёт ответа сервера на прежнее. */
const queue = new Map();

const main = () => !!game.users.activeGM?.isSelf;
/**
 * Свои правки света — мимо истории слоя: Ctrl+Z отменяет то, что сделал Мастер. Объект
 * каждый раз новый: ядро дописывает в него сам запрос, и общий спутал бы соседние.
 */
const quiet = () => ({ isUndo: true });

const fires = (region) => region.behaviors.filter((b) => b.type === FX_TYPE && b.system?.effect === FIRE);
/** Горит сейчас. */
const burning = (region) => laidOn(region).some((s) => s.effect === FIRE);
/** Огонь на области есть, пусть и выключенный. */
const laid = (region) => burning(region) || fires(region).length > 0;

/** Где и как светить: середина области, радиусы в единицах сетки сцены. Нет формы — null. */
function stateOf(region) {
  const { size, distance } = region.parent.grid;
  const b = region.bounds;
  if (!(b.width > 0 && b.height > 0)) return null;
  const behavior = fires(region).find((f) => !f.disabled) ?? fires(region)[0];
  const spread = (behavior?.system ?? region.flags?.[MODULE_ID])?.spread ?? saved("spread");
  // Костёр горит в середине области и больше трёх клеток не бывает (campfire.js), пожар — вся область.
  const reach = spread >= 0.5 ? Math.max(b.width, b.height) / size / 2 : Math.min(3, Math.min(b.width, b.height) / size / 2);
  // Как костёр Картографа: 3 клетки ярко, 6 тускло; шире огонь — дальше свет.
  const cells = (n) => Math.round(n * 2) / 2 * distance;
  // Высота — пола этажа: там же нарисовано пламя.
  const levels = [...region.levels];
  const level = region.parent.levels.get(levels[0]) ?? region.parent.firstLevel;
  return {
    x: Math.round(b.center.x), y: Math.round(b.center.y), dim: cells(reach + 5.5), bright: cells(reach + 2.5),
    levels, elevation: level?.elevation.base ?? 0, lit: burning(region) && !concealed(region)
  };
}

/** Огонь нарисован поверх уже горящей лампы (жаровня, костёр с карты): второй свет не нужен. */
function litAlready(scene, { x, y, levels }) {
  return scene.lights.some((l) => !scene.regions.has(l.id) && !l.hidden && !l.config.negative && l.config.dim + l.config.bright > 0
    && Math.hypot(l.x - x, l.y - y) <= scene.grid.size
    && (!levels.length || !l.levels.size || levels.some((id) => l.levels.has(id))));
}

const lamp = (id, { x, y, dim, bright, levels, elevation, lit }) => ({
  _id: id, x, y, levels, elevation, hidden: !lit,
  config: {
    dim, bright, color: "#ff9a3c", alpha: 0.35, coloration: 1, attenuation: 0.5, luminosity: 0.5,
    animation: { type: "flame", speed: 3, intensity: 3 }
  }
});

/** Что поменять у света: огонь был `was`, стал `now`. Чего Мастер коснулся сам — не трогаем. */
function changesOf({ _source: light }, was, now) {
  const out = {};
  if (now.x !== was.x || now.y !== was.y) Object.assign(out, { x: light.x + now.x - was.x, y: light.y + now.y - was.y });
  if ((now.dim !== was.dim || now.bright !== was.bright) && light.config.dim === was.dim && light.config.bright === was.bright) {
    out.config = { dim: now.dim, bright: now.bright };
  }
  if (now.elevation !== was.elevation && light.elevation === was.elevation) out.elevation = now.elevation;
  if (!now.levels.equals(was.levels) && light.levels.equals(was.levels)) out.levels = now.levels;
  if (now.lit !== was.lit) out.hidden = !now.lit;
  return out;
}

/** Привести свет области к её огню. `put` — огонь только что поставили, `undo` — вернули отменой. */
async function settle(scene, id, key, { put = false, undo = false }) {
  const region = scene.regions.get(id), light = scene.lights.get(id), was = seen.get(key);
  if (!region || !laid(region)) {
    seen.delete(key);
    // Свет запоминаем с тем огнём, к которому он был: вернут огонь — вернётся и свет Мастера.
    if (light) gone.set(key, { light: light.toObject(), was });
    else if (!region) gone.set(key, null);
    if (light && main()) await light.delete(quiet());
    return;
  }
  const now = stateOf(region);
  if (!now) {
    if (put) seen.set(key, null);
    return;
  }
  seen.set(key, now);
  if (!main()) return;
  if (light) {
    const changes = was ? changesOf(light, was, now) : {};
    if (Object.keys(changes).length) await light.update(changes, quiet());
    return;
  }
  const back = undo || put ? gone.get(key) : undefined;
  gone.delete(key);
  if (undo && back === null || !put && was !== null) return;
  if (!back && litAlready(scene, now)) return;
  const data = back?.light ?? lamp(id, now);
  // Пока огня не было, область могли подвинуть или скрыть.
  if (back?.was) foundry.utils.mergeObject(data, changesOf({ _source: back.light }, back.was, now));
  await scene.createEmbeddedDocuments("AmbientLight", [data], { ...quiet(), keepId: true });
}

function ask(region, how = {}) {
  const { parent: scene, id, uuid: key } = region;
  if (!scene || !game.user.isGM) return;
  const job = (queue.get(key) ?? Promise.resolve())
    .then(() => settle(scene, id, key, how))
    .catch((err) => console.error(`${MODULE_ID} | fire light`, err))
    .finally(() => { if (queue.get(key) === job) queue.delete(key); });
  queue.set(key, job);
}

/** Запомнить огни сцены, у которых есть свет: дальше он пойдёт за ними отсюда. */
function remember(scene) {
  if (!scene || !game.user.isGM) return;
  for (const region of scene.regions) {
    if (queue.has(region.uuid) || !scene.lights.has(region.id) || !laid(region)) continue;
    const now = stateOf(region);
    if (now) seen.set(region.uuid, now);
  }
}

/** Поменялся общий «Пожар»: у огней без своего значения другой размер. */
export function resizeFirelights() {
  for (const scene of game.scenes) {
    for (const region of scene.regions) if (scene.lights.has(region.id) && laid(region)) ask(region);
  }
}

export function registerFirelight() {
  Hooks.once("ready", () => game.scenes.forEach(remember));
  Hooks.on("createScene", remember);
  // Картограф обновляет сцену без хуков и перерисовывает её.
  Hooks.on("canvasReady", () => remember(canvas.scene));
  // Смена размеров сцены сама сдвигает и области, и свет.
  Hooks.on("updateScene", (scene, changes, options) => { if (options.autoReposition) remember(scene); });

  Hooks.on("createRegion", (region, options) => { if (laid(region)) ask(region, { put: true, undo: !!options.isUndo }); });
  Hooks.on("updateRegion", (region) => { if (laid(region) || seen.has(region.uuid)) ask(region); });
  Hooks.on("deleteRegion", (region) => { if (laid(region)) ask(region); });
  onReveal((region) => { if (laid(region)) ask(region); });

  // Поведение добавили, сменили ему эффект, выключили или убрали.
  Hooks.on("createRegionBehavior", (behavior, options) => {
    if (behavior.type !== FX_TYPE || behavior.system.effect !== FIRE) return;
    // Перевод старых пометок (fx.js) огня не ставит: он там уже был.
    ask(behavior.parent, { put: !options.blmMigrated });
  });
  Hooks.on("updateRegionBehavior", (behavior, changes) => {
    if (behavior.type === FX_TYPE) ask(behavior.parent, { put: changes.system?.effect === FIRE });
  });
  Hooks.on("deleteRegionBehavior", (behavior) => { if (behavior.type === FX_TYPE && behavior.parent) ask(behavior.parent); });
}
