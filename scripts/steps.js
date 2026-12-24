// Шаги. Токен идёт — у всех за столом звучат шаги по тому, на что он ступает.
// По чему идёт, решается так, первое найденное:
//   1. область с поведением «Шаги: поверхность» — ручная разметка важнее всего;
//   2. области «Wild Canvas»: вода, водопад и фонтан — вода, болото — грязь, огонь —
//      горящая земля; лава шагов не даёт (она гудит сама); вырез (мост) — дерево;
//   3. сетка поверхностей сцены — флаг `surfaces`, его пишет Картограф при выгрузке:
//      по букве на клетку;
//   4. ничего — тишина. Чужую карту без сетки и без областей угадывать не берёмся.
// Считаются области этажа, по которому токен идёт. Летящий (выше 1 фута над своим
// полом или действие «Полёт»), копающий и перенесённый не шагают, отмена хода — тоже.
// Скрытый токен слышит только Мастер.
//
// Перенесено из «Location Misc» (footstep-sounds). Прежний ключ поведения
// `footstep-sounds.surfaceType` Foundry 14 не принимал: тип должен быть объявлен
// в `module.json` модуля (`documentTypes`) и начинаться с его id. Теперь —
// `burn-living-map.surface`.

import { SYNTH, playSynth } from "./steps-synth.js";
import { effectsOf } from "./fx.js";
import { opt } from "./settings.js";

const MODULE_ID = "burn-living-map";
const BEHAVIOR_TYPE = `${MODULE_ID}.surface`;
const DIR = `modules/${MODULE_ID}/sounds/steps`;

const LIVE_SURFACE = { water: "water", waterfall: "water", fountain: "water", swamp: "swamp", fire: "fire", cut: "wood" };
/** Буквы сетки Картографа. */
const LETTERS = { w: "water", m: "mud", e: "metal", n: "snow", g: "gravel", k: "creaky_wood", o: "wood", s: "stone", a: "sand", r: "grass", d: "dirt" };

const SOUND_FILES = {
  metal:       ["metal1.mp3",  "metal2.ogg",  "metal3.ogg",  "metal4.ogg"],
  stone:       ["stone1.ogg",  "stone2.ogg",  "stone3.ogg",  "stone4.ogg",  "stone5.ogg"],
  gravel:      ["gravel1.ogg", "gravel2.ogg", "gravel3.ogg", "gravel4.ogg", "gravel5.ogg"],
  dirt:        ["dirt1.ogg"],
  sand:        ["sand1.ogg",   "sand2.ogg",   "sand3.ogg",   "sand4.ogg",   "sand5.ogg",   "sand6.ogg"],
  snow:        ["snow1.ogg",   "snow2.ogg",   "snow3.ogg",   "snow4.ogg",   "snow5.ogg",   "snow6.ogg"],
  wood:        ["wood1.ogg",   "wood2.ogg",   "wood3.ogg",   "wood4.ogg",   "wood5.ogg"],
  creaky_wood: ["creaky1.ogg", "creaky2.ogg", "creaky3.ogg", "creaky4.ogg"],
  water:       ["water1.wav", "water2.wav", "water3.wav", "water4.wav", "water5.wav", "water6.wav"],
  mud:         ["mud1.wav",   "mud2.wav",   "mud3.wav",   "mud4.wav",   "mud5.wav",   "mud6.wav"]
};
/** Шаг по траве в жизни почти не слышен, а записи лезли вперёд: звучит как земля. Болото — как грязь. */
const STAND_IN = { grass: "dirt", swamp: "mud" };
/** Первый шаг в поверхность: всплеск. Нет здесь — обычный шаг. */
const ENTRY_FILES = { water: "water_entry.wav" };
/** Где первый шаг звучит иначе (файлом или синтезом). */
const HAS_ENTRY = new Set(["water", "mud", "swamp", "fire"]);

const SURFACES = ["metal", "stone", "gravel", "dirt", "grass", "sand", "snow", "wood", "creaky_wood", "water", "mud", "fire"];
const LABEL = { creaky_wood: "CreakyWood" };
const labelKey = (s) => `FOOTSTEPS.Surface.${LABEL[s] ?? s[0].toUpperCase() + s.slice(1)}`;

/** Громкость: записи разные, а шагать должны вровень. Дерево записано тихо, его не трогаем. */
const GAIN = { metal: 0.54, stone: 0.66, gravel: 0.64, dirt: 1.24, creaky_wood: 0.6, water: 0.69, mud: 0.83, sand: 0.92, snow: 1.27, fire: 0.7 };
/** Срез верхов, Гц: без него шаг звучит вплотную к уху. */
const TONE = 3200;
/** Между шагами, мс: спокойная ходьба. Токен скользит по 6 клеток в секунду, шаг на каждую — уже топот. */
const STEP_MS = 420;
/** С клавиатуры токен идёт по клетке за раз: чаще этого шаги не звучат. */
const COOLDOWN_MS = 330;

const order = {};
const lockUntil = new Map();

/* ------------------------------ Поведение области ------------------------------ */

class FootstepSurfaceBehaviorData extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    return {
      surfaceType: new foundry.data.fields.StringField({
        required: true, blank: false, initial: "stone",
        label: "FOOTSTEPS.SurfaceType.Label", hint: "FOOTSTEPS.SurfaceType.Hint",
        choices: Object.fromEntries(SURFACES.map((s) => [s, labelKey(s)]))
      })
    };
  }
}

/* ------------------------------ Звук ------------------------------ */

/** Где на экране идёт: слышно с той стороны, а чем дальше от середины, тем тише. */
function heard(point) {
  const { x, y } = canvas.clientCoordinatesFromCanvas(point);
  const dx = (2 * x) / window.innerWidth - 1, dy = (2 * y) / window.innerHeight - 1;
  return { pan: Math.clamp(dx * 0.6, -0.6, 0.6), near: 1 / (1 + 0.5 * (dx * dx + dy * dy)) };
}

async function play(under, point, entry = false) {
  const surface = STAND_IN[under] ?? under;
  // До первого щелчка браузер держит звук: шаги копились бы и прозвучали разом.
  if (!opt("enabled") || !opt("footsteps") || game.audio.locked || !canvas.ready) return;
  const { pan, near } = heard(point);
  const volume = (GAIN[surface] ?? 1) * near;
  if (SYNTH.has(surface)) return playSynth(surface, { entry, volume, pan });
  const files = SOUND_FILES[surface];
  if (!files?.length) return;
  const k = (order[surface] = ((order[surface] ?? -1) + 1) % files.length);
  const file = (entry && ENTRY_FILES[surface]) || files[k];
  const sound = new foundry.audio.Sound(`${DIR}/${surface}/${file}`, { context: game.audio.environment });
  try {
    await sound.load();
  } catch {
    return;
  }
  if (sound.failed) return;
  sound.effects = [
    new BiquadFilterNode(sound.context, { type: "lowpass", frequency: TONE, Q: 0.5 }),
    new StereoPannerNode(sound.context, { pan })
  ];
  sound.play({ volume });
}

/* ------------------------------ По чему идёт ------------------------------ */

function inside(region, p, level) {
  try {
    return (!level || region.includedInLevel(level)) && (region.polygonTree?.testPoint(p) ?? false);
  } catch {
    return false;
  }
}

/** Ручная разметка: поведение «Шаги: поверхность». */
function marked(scene, p, level) {
  for (const region of scene.regions) {
    const b = region.behaviors.find((x) => x.type === BEHAVIOR_TYPE && !x.disabled);
    if (b && inside(region, p, level)) return b.system.surfaceType;
  }
  return undefined;
}

/** Области «Wild Canvas». Лава — `null`: там тихо, а не «смотри дальше». */
function living(scene, p, level) {
  let found;
  for (const region of scene.regions) {
    const e = effectsOf(region).map((s) => s.effect).sort((a, b) => (b === "cut") - (a === "cut")).find((x) => x in LIVE_SURFACE || x === "lava");
    if (!e) continue;
    if (!inside(region, p, level)) continue;
    // Мост поверх воды — дерево, что бы ни было под ним.
    if (e === "cut") return LIVE_SURFACE.cut;
    found ??= e === "lava" ? null : LIVE_SURFACE[e];
  }
  return found;
}

/**
 * Сетка Картографа: буква клетки под точкой. У многоэтажной сцены — своя на этаж (`levels`);
 * у одноэтажной `levels` — остаток прежней выгрузки, когда этажей было больше.
 */
function gridded(scene, p, level) {
  const all = scene.flags?.[MODULE_ID]?.surfaces;
  const s = all?.levels && scene.levels.size > 1 ? all.levels[level] : all;
  if (!s?.cells || !s.w) return undefined;
  const r = canvas.dimensions.sceneRect;
  const g = canvas.grid.size;
  const x = Math.floor((p.x - r.x) / g), y = Math.floor((p.y - r.y) / g);
  if (x < 0 || y < 0 || x >= s.w || y >= s.h) return undefined;
  return LETTERS[s.cells[y * s.w + x]] ?? null;
}

/** Что под ногами; болото здесь отдельно от грязи: оно жидкое, следов не держит. */
export function footing(scene, p, level = canvas.level?.id) {
  const own = marked(scene, p, level);
  if (own !== undefined) return own;
  const live = living(scene, p, level);
  if (live !== undefined) return live;
  return gridded(scene, p, level) ?? null;
}

export function surfaceUnder(scene, p, level) {
  const found = footing(scene, p, level);
  return found === "swamp" ? "mud" : found;
}

/* ------------------------------ Шаг ------------------------------ */

/** Сколько мс токен идёт от `a` до `b`: как считает анимация Foundry, с замедлением от действия и местности. */
export function legTime(doc, a, b) {
  const { speedMultiplier = 1 } = CONFIG.Token.movement.actions[b.action]?.getAnimationOptions?.(doc) ?? {};
  const speed = (CONFIG.Token.movement.defaultSpeed * speedMultiplier) / Math.min(b.terrain?.difficulty ?? 1, 10);
  const up = ((b.elevation ?? 0) - (a.elevation ?? 0)) * canvas.dimensions.distancePixels;
  return (Math.hypot(b.x - a.x, b.y - a.y, up) / canvas.dimensions.size / speed) * 1000;
}

/** Идёт ли токен ногами: не летит, не копает, не перенесён; высота — над полом своего этажа. */
export function afoot(scene, { action, elevation, level }) {
  if (action === "fly" || action === "burrow" || CONFIG.Token.movement.actions[action]?.teleport) return false;
  const floor = scene.levels?.get(level)?.elevation.base;
  return (elevation ?? 0) - (Number.isFinite(floor) ? floor : 0) <= 1;
}

function onMove(doc, movement) {
  const scene = doc.parent;
  if (!scene || scene !== canvas.scene || movement.method === "undo") return;
  if (doc.hidden && !game.user.isGM) return;

  // Отметки по пути, две на клетку: когда токен там, где это и что под ногами.
  const g = scene.grid?.size ?? 100;
  const middle = (q) => ({ x: q.x + (doc.width * g) / 2, y: q.y + (doc.height * g) / 2 });
  const marks = [{ time: 0, cells: 0, here: footing(scene, middle(movement.origin), movement.origin.level ?? doc.level) }];
  let from = movement.origin, time = 0, cells = 0;
  for (const to of movement.passed?.waypoints ?? []) {
    const ms = legTime(doc, from, to), len = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / g;
    const level = to.level ?? doc.level, walks = afoot(scene, { action: to.action, elevation: to.elevation, level });
    const n = Math.ceil(len * 2);
    for (let i = 1; i <= n; i++) {
      const k = i / n, point = middle({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
      marks.push({ time: time + ms * k, cells: cells + len * k, point, walks, here: footing(scene, point, level) });
    }
    time += ms;
    cells += len;
    from = to;
  }
  if (marks.length < 2) return;
  // Первый шаг — сразу, на первую клетку; последний — когда токен дошёл, остальные поровну между ними.
  const first = marks.find((m) => m.cells > 0.99)?.time ?? time, more = Math.min(60, Math.round((time - first) / STEP_MS));
  let steps = [], prev = marks[0].here;
  for (let i = 0; i <= more; i++) {
    const wait = more ? ((time - first) * i) / more : 0;
    const { point, walks, here } = more ? marks.find((m) => m.time >= first + wait - 1e-6) ?? marks.at(-1) : marks.at(-1);
    // Шаг из размеченного на неразмеченное (из воды на берег) ещё звучит прежним.
    if (walks && (here ?? prev)) steps.push({ sound: here ?? prev, point, wait });
    prev = here;
  }
  // Вход в воду, грязь и огонь слышен, даже если пришёлся между шагами: он вместо ближайшего.
  marks.forEach(({ time: at, point, walks, here }, i) => {
    if (!walks || !HAS_ENTRY.has(here) || here === marks[i - 1].here) return;
    const wait = more ? Math.max(0, at - first) : 0;
    steps = steps.filter((s) => Math.abs(s.wait - wait) >= STEP_MS / 2);
    steps.push({ sound: here, point, wait, entry: true });
  });
  const t = Date.now();
  // Прежний шаг ещё звучит — ждём; но входы не пропускаем.
  if (t < (lockUntil.get(doc.id) ?? 0)) steps = steps.filter((s) => s.entry);
  if (!steps.length) return;
  lockUntil.set(doc.id, t + Math.max(...steps.map((s) => s.wait)) + COOLDOWN_MS);
  for (const step of steps) setTimeout(() => canvas.scene === scene && play(step.sound, step.point, step.entry), step.wait);
}

/* ------------------------------ Хуки ------------------------------ */

export function registerSteps() {
  CONFIG.RegionBehavior.dataModels[BEHAVIOR_TYPE] = FootstepSurfaceBehaviorData;
  CONFIG.RegionBehavior.typeLabels[BEHAVIOR_TYPE] = "FOOTSTEPS.BehaviorLabel";
  CONFIG.RegionBehavior.typeIcons[BEHAVIOR_TYPE] = "fa-solid fa-shoe-prints";
  game.settings.register(MODULE_ID, "footsteps", {
    name: "BLM.Setting.footsteps", hint: "BLM.Setting.footstepsHint",
    scope: "client", config: true, type: Boolean, default: true
  });
  Hooks.on("deleteToken", (doc) => lockUntil.delete(doc.id));
  Hooks.on("moveToken", onMove);
}
