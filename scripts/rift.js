// Разломы — аномалии в полу. Сам разлом — эффект области «rift» (шейдер RIFT
// в shaders.js, рисует main.js). Здесь то, что делает его аномалией:
//
// - разлом открывается и закрывается: щель растёт от середины к концам
//   (uOpen 0..1). Открытие видят все, у кого сцена на экране: хук createRegion;
//   закрытие — пометка `closing`, через OPEN_TIME Мастер удаляет область;
// - разлом бывает и поведением области (окно Wild Canvas): открывается и закрывается
//   так же, только свет ему не ставится;
// - ось и размеры щели берутся из формы области (главная ось её точек), так что
//   разлом ложится вдоль любой нарисованной области; у круга — направление по id;
// - Мастер ставит разлом протяжкой мыши (`placeRift`) или пускает «шторм
//   аномалий» (`startStorm`): разломы сами возникают в выбранном месте и гаснут;
// - у разлома может быть свет Foundry (виден ночью, освещает токены) и срок
//   жизни (`expires`). Свет ходит за областью. За сроками всех сцен следит главный
//   Мастер, после перезагрузки тоже.
//
// Из макроса: `game.modules.get("burn-living-map").api.rift.place({ color: 0 })`.

import { simTime } from "./clock.js";
import { concealed, FX_TYPE, laidOn, onReveal } from "./fx.js";

const MODULE_ID = "burn-living-map";
export const RIFT = "rift";
/** Сколько секунд разлом открывается и закрывается. */
const OPEN_TIME = 2.2;
/** Цвет света и рамки области — как `riftColor`: фиолетовый, бирюзовый, золотой, алый. */
const COLORS = ["#9a5cff", "#4cd8ff", "#ffc452", "#ff4760"];

const loc = (k) => game.i18n.localize(`BLM.Rift.${k}`);
const clock = simTime;
const isRift = (r) => laidOn(r).some((s) => s.effect === RIFT);
const own = (r) => r.flags?.[MODULE_ID] ?? {};
const main = () => !!game.users.activeGM?.isSelf;
/** Номер цвета 0–3, что бы ни прислал макрос. */
const tone = (c) => Math.min(COLORS.length - 1, Math.max(0, Math.round(Number(c) || 0)));

/* ------------------------------ Открытие и закрытие ------------------------------ */

/** Таймеры сроков жизни: uuid области → setTimeout. */
const timers = new Map();
/** Разломы, что открываются или закрываются у этого игрока: id → { from, opening }. */
const motion = new Map();

// Модуль подключается раньше main.js, поэтому эти хуки срабатывают до пересборки мешей.
const open = (region) => motion.set(region.id, { from: clock(), opening: true });
Hooks.on("preCreateRegion", (region) => {
  // Закрытый разлом вернули через Ctrl+Z или скопировали: он снова открыт, прошедший срок не в счёт.
  const f = own(region), stale = {};
  if (f.closing) stale.closing = _del;
  if (f.expires < Date.now()) stale.expires = _del;
  if (Object.keys(stale).length) region.updateSource({ flags: { [MODULE_ID]: stale } });
});
Hooks.on("createRegion", (region) => {
  if (!isRift(region)) return;
  open(region);
  if (!main()) return;
  const f = own(region);
  if (f.expires) schedule(region, f.expires - Date.now());
  lightLater(region);
});
Hooks.on("createRegionBehavior", (behavior) => {
  if (behavior.type === FX_TYPE && behavior.system.effect === RIFT) open(behavior.parent);
});
Hooks.on("updateRegionBehavior", (behavior, changes) => {
  if (behavior.type === FX_TYPE && changes.system?.effect === RIFT) open(behavior.parent);
});
Hooks.on("updateRegion", (region, changes) => {
  const flags = changes.flags?.[MODULE_ID] ?? {};
  if (flags.closing === true) motion.set(region.id, { from: clock(), opening: false });
  // Закрыли только разлом, область осталась; или закрытие отменили — щель снова раскрывается.
  // Отмена снимает и все пометки разом, без слова о `closing`: тогда видно по щели, что сходилась.
  else if (("closing" in flags || "-=closing" in flags || motion.get(region.id)?.opening === false) && !own(region).closing) {
    if (!isRift(region)) motion.delete(region.id);
    else { open(region); lightLater(region); }
  }
  else if (["shapes", "levels", "hidden", "attachment"].some((k) => k in changes)) moveLight(region);
});
onReveal((region) => moveLight(region));
Hooks.on("deleteRegion", (region) => {
  motion.delete(region.id);
  // Удалили область вручную: свет разлома и срок его жизни уходят вместе с ней.
  clearTimeout(timers.get(region.uuid));
  timers.delete(region.uuid);
  if (main()) dropLight(region.parent, region);
});

/** Насколько разлом открыт у этого игрока: 0..1. */
export function openness(region) {
  const mo = motion.get(region.id);
  if (!mo) return own(region).closing ? 0 : 1;
  const k = Math.min(1, Math.max(0, (clock() - mo.from) / OPEN_TIME));
  return mo.opening ? k : 1 - k;
}

/** Строка → число 0..1 (FNV-1a): у всех игроков одно и то же. */
function seedOf(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h / 4294967296;
}

/** Формы шейдера: ось щели — главная ось точек области, полуоси — в клетках. */
export function riftUniforms(region, grid) {
  const v = region.triangulation?.vertices ?? [];
  const c = region.bounds.center;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < v.length; i += 2) {
    const dx = v[i] - c.x, dy = v[i + 1] - c.y;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const seed = seedOf(region.id);
  // Почти круг — своя ось не угадывается, направление берём из id.
  const elongated = Math.hypot(sxx - syy, 2 * sxy) > 0.08 * (sxx + syy);
  const angle = elongated ? 0.5 * Math.atan2(2 * sxy, sxx - syy) : seed * Math.PI;
  const ax = Math.cos(angle), ay = Math.sin(angle);
  let half = 0, side = 0;
  for (let i = 0; i < v.length; i += 2) {
    const dx = v[i] - c.x, dy = v[i + 1] - c.y;
    half = Math.max(half, Math.abs(dx * ax + dy * ay));
    side = Math.max(side, Math.abs(dy * ax - dx * ay));
  }
  return {
    uAxis: new Float32Array([ax, ay]),
    uHalf: new Float32Array([Math.max(half / grid, 0.5), Math.max(side / grid, 0.3)]),
    uSeed: seed * 64,
    uOpen: openness(region)
  };
}

/* ------------------------------ Мастер: открыть, закрыть ------------------------------ */

function gmOnly() {
  if (game.user.isGM) return true;
  ui.notifications.warn(loc("GMOnly"));
  return false;
}

function schedule(region, ms) {
  clearTimeout(timers.get(region.uuid));
  timers.set(region.uuid, setTimeout(() => {
    timers.delete(region.uuid);
    closeRift(region);
  }, Math.max(0, ms)));
}

/**
 * Открыть разлом.
 * @param {object} o
 * @param {number} o.x, o.y   середина, пиксели сцены
 * @param {number} [o.length] длина, клеток (по умолчанию 3)
 * @param {number} [o.width]  ширина области, клеток (по умолчанию 0,45 длины, не меньше 0,8)
 * @param {number} [o.angle]  направление, градусы (по умолчанию случайное)
 * @param {number} [o.color]  0 фиолетовый, 1 бирюзовый, 2 золотой, 3 алый
 * @param {number} [o.life]   через сколько секунд закрыться сам; 0 — пока не закроют
 * @param {boolean} [o.light] свет Foundry вокруг (виден в темноте, освещает токены)
 * @param {Level|string|null} [o.level] этаж (по умолчанию тот, что у Мастера на экране)
 */
async function openRift({ x, y, length = 3, width = null, angle = null, color = 0, life = 0, light = true, scene = canvas.scene, storm = false, level = scene === canvas.scene ? canvas.level : null } = {}) {
  if (!gmOnly() || !scene || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const grid = scene.grid.size;
  length = Math.max(1, Number(length) || 3);
  width = Math.max(0.8, Number(width) || length * 0.45);
  angle = Number.isFinite(Number(angle)) && angle !== null ? Number(angle) : Math.random() * 180;
  color = tone(color);
  const f = { effect: RIFT, riftColor: color, ...(light ? { lit: true } : {}), ...(storm ? { storm: true } : {}) };
  if (life > 0) f.expires = Date.now() + life * 1000;
  if (typeof level === "string") level = scene.levels.get(level);
  const levels = level ? [level.id] : [];
  const [region] = await scene.createEmbeddedDocuments("Region", [{
    name: loc("Name"),
    color: COLORS[color],
    shapes: [{ type: "ellipse", x, y, radiusX: (length * grid) / 2, radiusY: (width * grid) / 2, rotation: angle }],
    levels,
    flags: { [MODULE_ID]: f }
  }]);
  return region ?? null;
}

/** Свет загорается, когда щель уже раскрылась наполовину; ставит его главный Мастер. */
function lightLater(region) {
  if (main() && own(region).lit) setTimeout(() => lightUp(region), (OPEN_TIME * 1000) / 2);
}

/** Поставить разлому свет (пометка `lit`): размер — по самой области, поэтому годится и вернувшейся через Ctrl+Z. */
async function lightUp(region) {
  const scene = region.parent;
  const gone = () => !scene?.regions.has(region.id) || own(region).closing || !isRift(region);
  if (gone() || lightsOf(scene, region).length) return;
  const { radiusX = scene.grid.size * 1.5, radiusY = scene.grid.size * 0.7 } = region.shapes[0] ?? {};
  const d = scene.grid.distance / scene.grid.size;
  await scene.createEmbeddedDocuments("AmbientLight", [{
    ...placeOf(region),
    config: {
      dim: radiusX * d + 1.5 * scene.grid.distance, bright: Math.max(0.5 * scene.grid.distance, radiusY * d),
      color: COLORS[tone(own(region).riftColor)], alpha: 0.3, luminosity: 0.45, attenuation: 0.8,
      animation: { type: "energy", speed: 3, intensity: 3 }
    },
    flags: { [MODULE_ID]: { rift: region.id } }
  }]);
  // Пока свет ставился, разлом закрыли.
  if (gone()) dropLight(scene, region);
}

/** Закрыть разлом: щель сходится у всех, потом область и свет удаляются. */
async function closeRift(region) {
  if (!gmOnly() || !region?.parent || !isRift(region) || own(region).closing) return;
  const scene = region.parent;
  clearTimeout(timers.get(region.uuid));
  timers.delete(region.uuid);
  // У разлома из прежней версии пометки `lit` нет, а свет есть.
  const lit = lightsOf(scene, region).length > 0;
  await region.update({ flags: { [MODULE_ID]: { closing: true, ...(lit ? { lit } : {}) } } });
  setTimeout(() => { if (own(region).closing) dropLight(scene, region); }, 800);
  setTimeout(() => finish(region), OPEN_TIME * 1000 + 300);
}

/** Щель сошлась. Есть у области другие поведения — убрать только разлом, иначе всю область. */
async function finish(region) {
  const scene = region.parent;
  if (!scene?.regions.has(region.id) || !own(region).closing) return;
  dropLight(scene, region);
  const rifts = region.behaviors.filter((b) => b.type === FX_TYPE && b.system.effect === RIFT);
  if (region.behaviors.size === rifts.length) return region.delete();
  if (rifts.length) await region.deleteEmbeddedDocuments("RegionBehavior", rifts.map((b) => b.id));
  const f = own(region), unset = {};
  for (const key of ["closing", "expires", "storm", "lit", "riftColor", ...(f.effect === RIFT ? ["effect"] : [])]) if (key in f) unset[key] = _del;
  await region.update({ flags: { [MODULE_ID]: unset } });
}

/** Свет разлома: по пометке света. У копии области пометок разлома хватает, а света своего нет. */
const lightsOf = (scene, region) => scene?.lights.filter((l) => l.flags?.[MODULE_ID]?.rift === region.id) ?? [];

/** Где стоять свету: середина области, её этаж; скрытый разлом не светит. */
function placeOf(region) {
  const { center } = region.bounds, levels = [...region.levels];
  const level = region.parent.levels.get(levels[0]) ?? region.parent.firstLevel;
  return { x: Math.round(center.x), y: Math.round(center.y), levels, elevation: level?.elevation.base ?? 0, hidden: concealed(region) };
}

/** Область разлома сдвинули, скрыли или перенесли на другой этаж — свет за ней. */
function moveLight(region) {
  if (!main() || !isRift(region)) return;
  const lights = lightsOf(region.parent, region);
  // Мимо истории слоя: Ctrl+Z отменяет сдвиг области, а не света.
  if (lights.length) region.parent.updateEmbeddedDocuments("AmbientLight", lights.map((l) => ({ _id: l.id, ...placeOf(region) })), { isUndo: true });
}

function dropLight(scene, region) {
  const ids = lightsOf(scene, region).map((l) => l.id);
  if (ids.length) scene.deleteEmbeddedDocuments("AmbientLight", ids);
}

/** Закрыть все разломы сцены (`storm` — только те, что открыл шторм). */
function closeRifts({ scene = canvas.scene, storm = false } = {}) {
  if (!gmOnly() || !scene) return 0;
  const list = scene.regions.filter((r) => isRift(r) && !own(r).closing && (!storm || own(r).storm));
  for (const r of list) closeRift(r);
  return list.length;
}

/** Сроки жизни разломов всех сцен — у главного Мастера; недозакрытые после перезагрузки убрать. */
function resume() {
  if (!main()) return;
  for (const scene of game.scenes) {
    for (const r of [...scene.regions]) {
      const f = own(r);
      if (!f.closing && !f.expires || !isRift(r)) continue;
      if (!f.closing) {
        if (!timers.has(r.uuid)) schedule(r, f.expires - Date.now());
      // Закрывает другой Мастер — даём ему закончить; вышел раньше — закончим за него.
      } else setTimeout(() => finish(r), motion.has(r.id) ? OPEN_TIME * 1000 + 2000 : 0);
    }
  }
}
Hooks.once("ready", resume);
// Главный Мастер вышел — сроки у того, кто им стал.
Hooks.on("userConnected", () => resume());

/* ------------------------------ Мастер: поставить мышью ------------------------------ */

/**
 * Поставить разлом мышью: протянуть по полу — разлом ляжет вдоль, длиной с протяжку;
 * щелчок — разлом длины `length` случайного направления. Esc или правая кнопка — отмена.
 * Остальные настройки — как у `openRift`; `quiet` — без подсказки.
 */
function placeRift(opts = {}) {
  if (!gmOnly() || !canvas.ready) return Promise.resolve(null);
  return new Promise((resolve) => {
    const view = canvas.app.view;
    const line = canvas.controls.addChild(new PIXI.Graphics());
    const tint = Number(`0x${COLORS[tone(opts.color)].slice(1)}`);
    let start = null, placed = false;
    const at = (e) => canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY });
    const done = (value) => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("keydown", key, true);
      if (!line.destroyed) line.destroy();
      view.style.cursor = "";
      resolve(value);
    };
    const down = (e) => {
      if (e.target !== view) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      // Второй щелчок двойного: разлом уже открывается.
      if (placed) return;
      if (e.button !== 0) return done(null);
      start = at(e);
    };
    const move = (e) => {
      // Над холстом движение не отдаём Foundry: иначе PIXI сбросит курсор-прицел.
      if (e.target === view) {
        e.stopImmediatePropagation();
        view.style.cursor = "crosshair";
      }
      if (!start) return;
      const p = at(e);
      const w = 3 / canvas.stage.scale.x;
      line.clear().lineStyle(w, tint, 0.9).moveTo(start.x, start.y).lineTo(p.x, p.y);
    };
    const up = async (e) => {
      if (!start) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const end = at(e), from = start;
      start = null;
      placed = true;
      const dx = end.x - from.x, dy = end.y - from.y;
      const len = Math.hypot(dx, dy) / canvas.grid.size;
      const where = len >= 1
        ? { x: (from.x + end.x) / 2, y: (from.y + end.y) / 2, length: len, angle: Math.toDegrees(Math.atan2(dy, dx)) }
        : { x: from.x, y: from.y };
      let made = null;
      try {
        made = await openRift({ ...opts, ...where });
      } finally {
        // Не вышло — холст всё равно снова принимает щелчки.
        done(made);
      }
    };
    const key = (e) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      done(null);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("keydown", key, true);
    view.style.cursor = "crosshair";
    if (!opts.quiet) ui.notifications.info(loc("PlaceHint"));
  });
}

/* ------------------------------ Шторм аномалий ------------------------------ */

let storm = null;
const rand = (a, b) => a + Math.random() * (b - a);

/** Откуда брать места: видимая часть сцены, вокруг токенов (на их этаже) или внутри области. */
function picker(scene, area, radius) {
  const grid = scene.grid.size;
  // Этаж — тот, что на экране сейчас: сцену Мастер потом может и закрыть.
  const level = canvas.level;
  const rect = scene.dimensions.sceneRect;
  if (area === "region") {
    const reg = canvas.regions?.controlled?.[0]?.document;
    if (!reg) return null;
    const b = reg.bounds;
    return () => {
      for (let i = 0; i < 20; i++) {
        const p = { x: rand(b.left, b.right), y: rand(b.top, b.bottom), level };
        if (reg.polygonTree?.testPoint?.(p) ?? true) return p;
      }
      return null;
    };
  }
  if (area === "tokens") {
    const chosen = canvas.tokens?.controlled?.map((t) => t.document) ?? [];
    const ids = (chosen.length ? chosen : scene.tokens.filter((t) => t.hasPlayerOwner)).map((t) => t.id);
    if (!ids.length) return null;
    return () => {
      const t = scene.tokens.get(ids[Math.floor(Math.random() * ids.length)]);
      if (!t) return null;
      const r = rand(1.5, Math.max(2, radius)) * grid, a = rand(0, Math.PI * 2);
      const p = { x: t.x + (t.width * grid) / 2 + Math.cos(a) * r, y: t.y + (t.height * grid) / 2 + Math.sin(a) * r, level: t.level };
      return rect.contains(p.x, p.y) ? p : null;
    };
  }
  // Видимая часть сцены у Мастера в момент запуска, с отступом в клетку.
  const { width, height } = canvas.app.renderer.screen;
  const s = canvas.stage.scale.x;
  const v = new PIXI.Rectangle(canvas.stage.pivot.x - width / 2 / s, canvas.stage.pivot.y - height / 2 / s, width / s, height / s);
  const r = v.intersection(rect).pad(-grid);
  if (r.width <= 0 || r.height <= 0) return null;
  return () => ({ x: rand(r.left, r.right), y: rand(r.top, r.bottom), level });
}

/**
 * Шторм аномалий: раз в `every` секунд, пока живых разломов шторма меньше `count`,
 * в выбранном месте открывается новый и живёт около `life` секунд.
 * `area`: "view" — видимая часть сцены, "tokens" — вокруг выделенных токенов
 * (иначе — токенов игроков) в радиусе `radius` клеток, "region" — внутри выделенной области.
 */
function startStorm({ count = 3, every = 5, life = 12, length = [1.5, 3.5], color = 0, light = true, area = "view", radius = 6 } = {}) {
  if (!gmOnly() || !canvas.ready) return false;
  const scene = canvas.scene;
  const pick = picker(scene, area, radius);
  // Новой буре негде идти — прежняя продолжается.
  if (!pick) { ui.notifications.warn(loc("NoArea")); return false; }
  stopStorm({ close: false, quiet: true });
  const grid = scene.grid.size;
  const [lo, hi] = Array.isArray(length) ? length : [length, length];
  let busy = false;
  const spawn = async () => {
    if (busy || !game.scenes.has(scene.id)) return;
    const live = scene.regions.filter((r) => isRift(r) && own(r).storm && !own(r).closing);
    if (live.length >= count) return;
    busy = true;
    try {
      for (let i = 0; i < 12; i++) {
        const p = pick();
        if (!p || live.some((r) => Math.hypot(r.bounds.center.x - p.x, r.bounds.center.y - p.y) < grid * 2.5)) continue;
        await openRift({ ...p, length: rand(lo, hi), color, light, life: life * rand(0.7, 1.3), scene, storm: true });
        break;
      }
    } finally { busy = false; }
  };
  storm = { scene, timer: setInterval(spawn, Math.max(1, every) * 1000) };
  spawn();
  ui.notifications.info(loc("StormOn"));
  return true;
}

/** Остановить шторм; `close` — заодно закрыть его разломы. */
function stopStorm({ close = true, quiet = false } = {}) {
  if (!storm) return false;
  clearInterval(storm.timer);
  const scene = storm.scene;
  storm = null;
  if (close) closeRifts({ scene, storm: true });
  if (!quiet) ui.notifications.info(loc("StormOff"));
  return true;
}

const stormRunning = () => !!storm;

export const riftApi = { open: openRift, close: closeRift, closeAll: closeRifts, place: placeRift, storm: startStorm, calm: stopStorm, stormRunning };
