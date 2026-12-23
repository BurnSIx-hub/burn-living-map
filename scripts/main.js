import { VERT300, FRAG, EFFECTS, SPEED } from "./shaders.js";
import { built, forgetBuilt } from "./compile.js";
import { registerWind, rebuildWind } from "./wind.js";
import { registerParticles, rebuildParticles, forgetParticles } from "./particles.js";
import { registerAmbience, rebuildAmbience, soundField, sounding } from "./ambience.js";
import { registerBehaviors, effectsOf, laidOn, migrateScene, onReveal, settleFlow, FX_TYPE, LOOKS, LOOK_EFFECTS, CUT, HEIGHT } from "./fx.js";
import { rebuildClouds } from "./clouds.js";
import { drawGuide, registerWeather, rebuildWeather, tryLand } from "./weather.js";
import { registerRing, openRing, closeRing } from "./ring.js";
import { registerBurrows, drawBurrows, clearBurrows, clearPits } from "./burrow.js";
import { registerSteps, surfaceUnder } from "./steps.js";
import { registerBlaze, rebuildBlaze, heatOf } from "./blaze.js";
import { registerFirelight, resizeFirelights } from "./firelight.js";
import { registerRoofs, rebuildRoofs } from "./roofs.js";
import { registerMachines, rebuildMachines } from "./machines.js";
import { registerHover, rebuildHover } from "./hover.js";
import { registerAfloat, rebuildAfloat } from "./afloat.js";
import { registerShadows, rebuildShadows } from "./shadows.js";
import { registerMotion, rebuildMotion, motionStatus } from "./motion.js";
import { registerSpeakers, rebuildSpeakers, speakerSource } from "./speaker.js";
import { registerScuppers, rebuildScuppers } from "./scupper.js";
import { registerChimneys, rebuildChimneys } from "./chimneys.js";
import { registerBoundless } from "./boundless.js";
import { RIFT, riftUniforms, openness, riftApi } from "./rift.js";
import { makeCampfire, lookCampfire, tickCampfire, dropCampfire, campfireFailed } from "./campfire.js";
import { makeWildfire, lookWildfire, tickWildfire, wildfireFailed } from "./wildfire.js";
import { takeSettings, openPanel, WildCanvasPanel } from "./panel.js";
import { simTime, once, STEP } from "./clock.js";
import { opt, takeOff, tryOn, watchSettings } from "./settings.js";
import { floorPicture, isUpper, onScreen, registerResize } from "./tiles.js";

// 🔥 Wild Canvas. Область сцены с поведением «Эффект Wild Canvas» (fx.js)
// оживает: поверх картинки ложится меш с шейдером эффекта. Меш живёт в
// основной группе холста сразу над фоном своего уровня (`sortLayer` 1 —
// выше фона, ниже тайлов, токенов и рисунков), поэтому его перекрывает всё,
// что стоит на полу, а свет и зрение Foundry работают как обычно.
//
// Область с эффектом `cut` ничего не рисует: она вырезает эффекты своего уровня,
// не трогая их берег, — так мост остаётся сухим, а вода течёт под ним.

const MODULE_ID = "burn-living-map";
const loc = (k) => game.i18n.localize(`BLM.${k}`);

/** Маска области — в восьмую долю масштаба: тени и пене подробности ни к чему. */
const MASK_SCALE = 0.125;
/** Сторона маски области, не больше: столько тянет любая видеокарта. */
const TARGET_MAX = 8192;
/** Вырез чёткий, поэтому подробнее маски. */
const CUT_SCALE = 0.25;
/** Дым тянется за область на столько клеток (у широкого огня дальше) и идёт поверх токенов. */
const SMOKE_REACH = 9;
const ABOVE_TOKENS = 800;
/** Сразу над тайлами (500), ниже токенов (700): фонтан нарисован тайлом. */
const FOUNTAIN_LAYER = 510;
/** Что поверх чего, когда области наложены: снизу вверх. Одинаковые — по порядку на сцене. */
const ORDER = ["water", "lava", "swamp", "waterfall", "neon", RIFT, "fog"];
/** Часы зоны не копим без конца: у больших чисел шейдеру не хватает точности. Секунды. */
const CLOCK_REST = 1800, CLOCK_MAX = 14400;

/** Ключ — uuid поведения. @type {Map<string, {spec: object, region: Region, mesh: PIXI.Mesh, mask: PIXI.RenderTexture, cut: PIXI.RenderTexture, clock: number}>} */
const zones = new Map();
let ticking = false;

/** Значения ползунков до сохранения из окон поведений, по uuid. У окна настроек — `tryOn`. */
const preview = {};

/* ------------------------------ Настройки ------------------------------ */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "enabled", {
    name: "BLM.Setting.Enabled", hint: "BLM.Setting.EnabledHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => { redraw(); rebuildAmbience(); }
  });
  game.settings.register(MODULE_ID, "strength", {
    name: "BLM.Setting.Strength", hint: "BLM.Setting.StrengthHint",
    scope: "client", config: true, type: Number, default: 1,
    range: { min: 0.2, max: 1.5, step: 0.1 },
    onChange: () => settled("strength")
  });
  // Вид — для всех за столом; у области поверх него свой множитель.
  for (const { key, min = 0, max, step = 0.05, initial = 1, choices } of LOOKS) {
    game.settings.register(MODULE_ID, key, {
      name: `BLM.Setting.${key}`,
      scope: "world", config: true, type: Number, default: initial,
      ...(choices ? { choices: Object.fromEntries(choices.map((c, i) => [i, `BLM.Choice.${key}.${c}`])) } : { range: { min, max, step } }),
      onChange: () => settled(key)
    });
  }
  // Ветер в кронах — тайлы с пометкой `wind` (см. wind.js).
  registerWind();
  // Крыши видны с улицы, значки дверей под крышей спрятаны (см. roofs.js).
  registerRoofs();
  // Листопад, снег и светлячки от крон — пометка `particles` (см. particles.js).
  registerParticles();
  // Гул лавы над областями `lava` и в двух клетках вокруг (см. ambience.js).
  registerAmbience();
  // Сугробы при снеге и мокрый пол при дожде (см. weather.js).
  registerWeather();
  // Норы там, где токен зарылся (см. burrow.js).
  registerBurrows();
  // Шаги по поверхностям: разметка, области, сетка Картографа (см. steps.js).
  registerSteps();
  // Эффект и звук места — поведения области (см. fx.js).
  registerBehaviors();
  // Пожар на тайле: пламя по его картинке, дым, свет и треск (см. blaze.js).
  registerBlaze();
  // Область с огнём: вместе с ней ставится источник света (см. firelight.js).
  registerFirelight();
  // Техника: вентиляторы крутятся, огоньки серверов мигают (см. machines.js).
  registerMachines();
  // Парение: дирижабль плывёт, покачивается, тень ползёт по земле (см. hover.js).
  registerHover();
  // На воде: лист бумаги, поплавок едва покачиваются (см. afloat.js).
  registerAfloat();
  // Тени предметов от солнца сцены: Картограф выгружает предметы без тени (см. shadows.js).
  registerShadows();
  registerMotion();
  // Колонки: эквалайзер под музыку, кольца, кнопка на панели тайла (см. speaker.js).
  registerSpeakers();
  // Сливы крыш под дождём: вода по лотку, струя в воронку (см. scupper.js).
  registerScuppers();
  // Сцену растянули: рельсы, трубы, сливы и норы — вместе с ней (см. tiles.js).
  registerResize();
  // Дым из труб на крышах: клубы по ветру, гаснут вместе с крышей (см. chimneys.js).
  registerChimneys();
  // Мир Boundless: его кроны и дома — свои меши, не тайлы (см. boundless.js).
  registerBoundless();
  // Кольцо погоды и времени суток под курсором, клавиша Мастера (см. ring.js).
  registerRing();
  // Треск горящего тайла: загорелся, погас, переехал.
  const crackle = once(() => rebuildAmbience());
  for (const hook of ["createTile", "updateTile", "deleteTile"]) {
    Hooks.on(hook, (doc, changes) => {
      if (doc.parent !== canvas.scene) return;
      if (heatOf(doc) > 0 || hook === "updateTile" && "blaze" in (changes.flags?.[MODULE_ID] ?? {})) crackle();
    });
  }
  // Все настройки — в своём окне (см. panel.js). Его открывает плитка BurnHub,
  // а без BurnHub — кнопка в настройках игры.
  takeSettings();
  watchSettings();
  if (!game.modules.get("burnhub")?.active) {
    game.settings.registerMenu(MODULE_ID, "panel", {
      name: "BLM.Title", label: "BLM.Panel.Open", hint: "BLM.Panel.Hint",
      icon: "fa-solid fa-water", type: WildCanvasPanel, restricted: false
    });
  }
});

Hooks.once("ready", () => {
  settleFlow().catch((err) => console.warn(`${MODULE_ID} | could not move the old flow settings to regions`, err));
  game.modules.get(MODULE_ID).api = { rebuildMachines, rebuildHover, rebuildAfloat, rebuildMotion, motionStatus, rebuildScuppers, rebuildChimneys, rebuildSpeakers, speakerSource, rebuild, rebuildWind, rebuildParticles, rebuildWeather, rebuildBlaze, clearBurrows, surfaceUnder, status, sounding, EFFECTS, rift: riftApi, openRing, closeRing };
  Hooks.callAll("hubRegisterTile", {
    moduleId: MODULE_ID,
    title: loc("Title"),
    icon: "fa-solid fa-water",
    onClick: () => openPanel()
  });
});

/* ------------------------------ Холст ------------------------------ */

/** Собрать заново всё, что модуль рисует. */
function redraw() {
  const all = [rebuild, rebuildWind, rebuildParticles, rebuildClouds, rebuildWeather, drawGuide, drawBurrows, rebuildBlaze, rebuildMachines, rebuildHover, rebuildAfloat, rebuildShadows, rebuildMotion, rebuildChimneys, () => rebuildScuppers(true), rebuildSpeakers, rebuildRoofs];
  for (const build of all) build();
}

// Видеодрайвер сбросился: PIXI сам загружает заново картинки из файлов, а нарисованное в
// памяти видеокарты (маски, запечённые тени, листья) остаётся пустым.
Hooks.once("canvasReady", () => canvas.app.view.addEventListener("webglcontextrestored", () => setTimeout(() => {
  forgetBuilt();
  forgetParticles();
  clearPits();
  redraw();
}, 0)));

Hooks.on("canvasReady", () => {
  rebuild();
  // Старые пометки областей — в поведения; пересборку дадут хуки поведений.
  migrateScene(canvas.scene);
});
Hooks.on("canvasTearDown", () => clear());
/** Тронутые области: пересобираются только они и одним заходом на пачку правок. */
const touched = new Set();
const run = once(() => {
  const regions = new Set(touched);
  touched.clear();
  rebuild(regions);
});
const again = (region) => { touched.add(region); run(); };

/** Области с вырезами, что вошли в последнюю сборку. */
let cutting = [];

/**
 * Наша ли область: есть эффект сейчас или был до правки. Шаблоны заклинаний и ауры
 * токенов в Foundry 14 — тоже области, и двигаются они с каждым шагом.
 */
function ours(region) {
  if (laidOn(region).length || cutting.includes(region)) return true;
  for (const zone of zones.values()) if (zone.region === region) return true;
  return false;
}

/** Правки области, от которых меняется рисунок. */
const SHAPING = ["shapes", "levels", "restriction", "_shapeConstraints", "hidden", "attachment"];

for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) {
  Hooks.on(hook, (region, changes) => {
    if (region.parent !== canvas.scene || !ours(region)) return;
    const flags = changes?.flags?.[MODULE_ID];
    if (hook !== "updateRegion" || SHAPING.some((k) => k in changes) || flags && ("effect" in flags || "-=effect" in flags)) again(region);
    else if (flags) refreshLooks();
  });
}
onReveal((region) => { if (ours(region)) again(region); });

for (const hook of ["createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) {
  Hooks.on(hook, (behavior, changes) => {
    if (behavior.type !== FX_TYPE || behavior.parent?.parent !== canvas.scene) return;
    // Поменялись только ползунки — пересобирать незачем.
    if (hook === "updateRegionBehavior" && !("effect" in (changes.system ?? {})) && !("disabled" in changes)) refreshLooks();
    else again(behavior.parent);
  });
}

/** Что не собралось у этого игрока: эффект → журнал видеокарты. */
const broken = new Map();
const checked = new Set();
const failures = [];

/**
 * Собирается ли шейдер на этой видеокарте. PIXI собирает его только при первом кадре и
 * молча не рисует, поэтому проверяем сами и один раз говорим игроку.
 */
function compiles(effect) {
  if (checked.has(effect)) return !broken.has(effect);
  checked.add(effect);
  const gl = canvas.app.renderer.gl;
  const sh = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(sh, FRAG[effect]);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    broken.set(effect, gl.getShaderInfoLog(sh) ?? "");
    console.error(`${MODULE_ID} | shader "${effect}" failed to compile:`, broken.get(effect));
    ui.notifications.warn(game.i18n.format("BLM.Broken", { effect: loc(`Effect.${effect}`) }));
  }
  gl.deleteShader(sh);
  return !broken.has(effect);
}

/** Для игрока, у которого не видно: `game.modules.get("burn-living-map").api.status()` в консоли. */
function status() {
  const gl = canvas.app?.renderer?.gl;
  const high = gl?.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  const report = {
    version: game.modules.get(MODULE_ID).version,
    enabled: opt("enabled"),
    strength: opt("strength"),
    regions: canvas.scene?.regions.filter((r) => effectsOf(r).length).length ?? 0,
    drawn: zones.size,
    hidden: [...zones.values()].filter((z) => !z.mesh.visible).length,
    webgl: gl ? gl.getParameter(gl.VERSION) : "none",
    highPrecision: !!high?.precision,
    performance: game.settings.get("core", "performanceMode"),
    broken: Object.fromEntries(broken),
    failures
  };
  console.log(`${MODULE_ID} | status`, report);
  return report;
}

function clear(only = null) {
  for (const [id, { region, mesh, glow, mask, cut, camp, wild, wide }] of zones) {
    if (only && !only.has(region)) continue;
    zones.delete(id);
    if (camp) dropCampfire(camp);
    if (wild) dropCampfire(wild);
    wide?.destroy(true);
    if (glow && !glow.destroyed) glow.destroy();
    if (!mesh.destroyed) mesh.destroy();
    mask.destroy(true);
    if (cut !== PIXI.Texture.EMPTY) cut.destroy(true);
  }
}

/** Собрать области: все или только тронутые. Тронут вырез — все: он режет чужие. */
function rebuild(only = null) {
  const regions = canvas.scene?.regions.contents ?? [];
  const cuts = regions.filter((r) => effectsOf(r).some((s) => s.effect === CUT));
  if (only && [...only].some((r) => cuts.includes(r) || cutting.includes(r))) only = null;
  // Часы зон переживают пересборку: соседняя область не дёргает чужую анимацию.
  const clocks = new Map([...zones].map(([id, zone]) => [id, zone.clock]));
  clear(only);
  cutting = [];
  if (!canvas.ready || !canvas.scene || !canvas.primary) return;
  if (!opt("enabled")) return;
  cutting = cuts;
  for (const spec of regions.flatMap((r) => (only && !only.has(r) ? [] : effectsOf(r)))) {
    const { region, effect } = spec;
    if (!EFFECTS.includes(effect)) continue;
    try {
      if (!compiles(effect)) continue;
      const zone = makeZone(spec, cuts, regions.indexOf(region));
      if (!zone) continue;
      zone.clock = clocks.get(spec.id) ?? zone.clock;
      zones.set(spec.id, zone);
    } catch (err) {
      failures.push(`${region.name}: ${err.message ?? err}`);
      console.error(`${MODULE_ID} | region ${region.name}`, err);
    }
  }
  canvas.primary.sortDirty = true;
  if (zones.size && !ticking) {
    canvas.app.ticker.add(tick);
    ticking = true;
  }
}

/**
 * Уровень области: тот, что на экране, если область на нём (без уровней — на всех), иначе
 * первый из её уровней. Смену уровня Foundry проводит через перерисовку холста.
 */
function levelOf(region) {
  const ids = [...region.levels];
  if (canvas.level && (!ids.length || ids.includes(canvas.level.id))) return canvas.level;
  return canvas.scene.levels.get(ids[0]) ?? canvas.scene.firstLevel ?? null;
}

/** Настройка мира, умноженная на ползунок эффекта. Старая галочка рыбок — true или false. */
function look(spec, key) {
  const own = preview[spec.id]?.[key] ?? spec.f?.[key];
  const world = opt(key);
  if (LOOKS.find((l) => l.key === key)?.fixed) return own == null ? world : Number(own);
  return world * (own == null ? 1 : Number(own));
}

const uniformOf = (key) => `u${key[0].toUpperCase()}${key.slice(1)}`;

/** Сдвиг хеша рыбок из зерна сцены: флаг `seed` (Картограф пишет зерно карты),
 *  иначе id сцены. Строка → два числа до 64 (FNV-1a). */
function fishSeed() {
  const text = String(canvas.scene?.flags?.[MODULE_ID]?.seed || canvas.scene?.id || "");
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return new Float32Array([(h & 0xffff) / 1024, (h >>> 16) / 1024]);
}

/** Форма шейдера для ползунков; скорость идёт в часы зоны, а не сюда. */
function looksOf(spec) {
  const looks = Object.fromEntries(LOOKS.filter((l) => l.key !== SPEED.key).map(({ key }) => [uniformOf(key), look(spec, key)]));
  looks.uStrength = opt("strength");
  // Вид рыбы «без рыбы» (последний в списке) гасит рыб, сколько бы их ни было.
  if (looks.uFishKind === 3) looks.uFish = 0;
  if (spec.effect === "waterfall") Object.assign(looks, fallUniforms(spec.region, looks.uFlow));
  return looks;
}

/**
 * Водопад: где вдоль течения кромка и низ области, в клетках. От них шейдер меряет, сколько
 * вода уже пролетела. Зависит от направления, поэтому считается вместе с ползунками.
 */
function fallUniforms(region, flow) {
  const grid = canvas.grid.size;
  const rad = (Number(flow) || 0) * Math.PI / 180, dx = Math.cos(rad), dy = Math.sin(rad);
  const v = region.triangulation?.vertices ?? [];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < v.length; i += 2) {
    const a = (v[i] * dx + v[i + 1] * dy) / grid;
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return { uFall: new Float32Array(Number.isFinite(lo) ? [lo, hi] : [0, 1]) };
}

/** Переложить ползунки в работающие шейдеры: без пересборки, можно хоть каждый кадр. */
function refreshLooks() {
  for (const zone of zones.values()) {
    const { spec, mesh, glow, camp, wild } = zone;
    if (mesh.destroyed) continue;
    // После правки у поведения новый `system`: старый помнил бы прежние ползунки.
    const now = effectsOf(spec.region).find((s) => s.id === spec.id);
    if (now) spec.f = now.f;
    zone.speed = look(spec, SPEED.key);
    const looks = looksOf(spec);
    if (camp) lookCampfire(camp, looks);
    if (wild) lookWildfire(wild, looks);
    Object.assign(mesh.shader.uniforms, looks);
    if (glow && !glow.destroyed) Object.assign(glow.shader.uniforms, looks);
  }
}

/** Настройка сохранена. */
function settled(key) {
  refreshLooks();
  if (key === "spread") resizeFirelights();
}

/** Меш эффекта не выходит за край сцены: дальше карты нет. У Boundless края нет. */
function within(b) {
  return canvas.scene.flags?.boundless?.enabled ? b : b.clone().fit(canvas.dimensions.sceneRect);
}

function makeZone(spec, cuts, index) {
  const { region, effect } = spec;
  const tri = region.triangulation;
  if (!tri?.indices?.length) return null;
  const grid = canvas.grid.size;
  // Поля вокруг: размытый край выходит за контур на полклетки.
  const raw = region.bounds;
  const pad = grid * (effect === "fire" ? SMOKE_REACH + 0.35 * Math.min(raw.width, raw.height) / grid / 2 : effect === "waterfall" ? 2.5 : effect === "fog" ? 2.2 : effect === RIFT ? 1 : 0.5);
  const b = raw.clone().pad(pad);
  const at = within(b);
  if (!(at.width > 0 && at.height > 0)) return null;
  // Туман редеет к краю на клетку: маска размыта шире, рваный край даёт шейдер.
  const mask = drawMask(tri, b, grid, effect === "fog" ? 1.1 : 0.35);

  // Меш — прямоугольник с полями; форму даёт маска.
  const verts = new Float32Array([at.left, at.top, at.right, at.top, at.right, at.bottom, at.left, at.bottom]);
  const geometry = new PIXI.Geometry()
    .addAttribute("aVertexPosition", verts, 2)
    .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const level = levelOf(region);
  const cut = drawCut(cuts.filter((c) => (!level || c.includedInLevel(level.id)) && c.bounds.intersects(b)), b);
  const shader = PIXI.Shader.from(VERT300, FRAG[effect], {
    ...looksOf(spec),
    uCamp: 0,
    // Явно: программа у обоих проходов одна, и без них после первой ночи меш рисовался
    // вторым проходом и днём (у пожара пропадал дым, у лавы — всё, кроме свечения).
    uPass: 0,
    uNight: 0,
    uScreen: new Float32Array([1, 1]),
    uDepth: PIXI.Texture.EMPTY,
    uDepthAt: 0,
    uMask: mask,
    uCut: cut,
    uBounds: new Float32Array([b.x, b.y, b.width, b.height]),
    uTime: 0,
    uGrid: grid,
    uCenter: new Float32Array([raw.center.x / grid, raw.center.y / grid]),
    uRadius: Math.min(raw.width, raw.height) / grid / 2,
    uFishSeed: fishSeed(),
    // Разлом: ось и размер щели по форме области, насколько открыт (см. rift.js).
    ...(effect === RIFT ? riftUniforms(region, grid) : {}),
    // Вода и лава берут картинку пола: вода её преломляет и несёт, у лавы светятся
    // её трещины (см. shaders.js).
    ...(MAPPED.has(effect) ? floorUniforms(level) : {})
  });
  const mesh = new PIXI.Mesh(geometry, shader);
  mesh.name = `${MODULE_ID}.${spec.id}`;
  mesh.elevation = level?.elevation.base ?? 0;
  // Фонтан Картографа — тайл (слой тайлов 500): эффект под ним был не виден совсем.
  mesh.sortLayer = effect === "fire" ? ABOVE_TOKENS : effect === "fountain" ? FOUNTAIN_LAYER : 1;
  mesh.sort = Math.max(0, ORDER.indexOf(effect)) + index / 1e6;
  mesh.eventMode = "none";
  mesh.blmLevel = level;
  // Шейдер собирается в фоне, до готовности область не рисуется (см. tick).
  mesh.visible = built(VERT300, FRAG[effect]);
  canvas.primary.addChild(mesh);
  // Светящееся (лава, огонь, разлом, неон) — ещё раз, вторым проходом того же шейдера,
  // поверх освещения сцены: ночью оно не темнеет вместе с картой (см. uPass в shaders.js).
  // Как свет светлячков, в группе окружения; днём (темнота 0) не рисуется.
  let glow = null;
  if (GLOWING.has(effect) && canvas.environment) {
    glow = new PIXI.Mesh(geometry, PIXI.Shader.from(VERT300, FRAG[effect], { ...shader.uniforms, uPass: 1, uNight: 0 }));
    glow.name = `${MODULE_ID}.${spec.id}.glow`;
    glow.eventMode = "none";
    glow.visible = false;
    canvas.environment.addChild(glow);
  }
  const zone = { spec, region, effect, mesh, glow, mask, cut, at, camp: null, wild: null, wide: null, speed: look(spec, SPEED.key), clock: simTime() % CLOCK_REST };
  if (effect === "fire") zone.hearth = { level, tri, bounds: b, raw, grid };
  return zone;
}

/** «Пожар» до половины — костёр в середине области, дальше горит она вся. */
const isWild = (zone) => zone.mesh.shader.uniforms.uSpread >= 0.5;

/**
 * Костёр (campfire.js) или пожар (wildfire.js) кадрами симуляции — что из них сейчас нужно.
 * Кадры ещё грузятся — `null`, разгорится, как будут. Не загрузились — рисует прежний шейдер.
 */
function kindle(zone) {
  const wild = isWild(zone);
  if (wild ? zone.wild || wildfireFailed() : zone.camp || campfireFailed()) return;
  if (zone.waiting === wild) return;
  zone.waiting = wild;
  const { level, tri, bounds, raw, grid } = zone.hearth;
  const opts = { level, tri, cut: zone.cut, mask: zone.mask, bounds, raw, within, center: raw.center, radius: Math.min(raw.width, raw.height) / grid / 2, grid, looks: looksOf(zone.spec) };
  const again = () => { zone.waiting = null; };
  if (wild) {
    zone.wide ??= drawMask(tri, bounds, grid, 0.95);
    zone.wild = makeWildfire(zone.region, { ...opts, wide: zone.wide }, again);
  } else zone.camp = makeCampfire(zone.region, opts, again);
}

/** Эффекты, что светятся сами. */
const GLOWING = new Set(["lava", "fire", RIFT, "neon"]);
/** Эффекты, что смотрят на картинку пола под собой. */
const MAPPED = new Set(["water", "lava"]);

/**
 * Картинка пола уровня: текстура фона, как она лежит на сцене (сдвиг, размер, поворот,
 * отражение) и её оттенок. Нет фона (Boundless, сцена без картинки) или не загружен —
 * `uHasMap` 0, шейдер обходится без неё.
 */
function floorUniforms(level) {
  const uUpper = isUpper(level) ? 1 : 0;
  const mesh = floorPicture(level);
  if (!mesh) return { uMap: PIXI.Texture.EMPTY, uMapMat: new PIXI.Matrix(), uMapTint: new Float32Array([1, 1, 1]), uHasMap: 0, uUpper };
  const tex = mesh.texture;
  mesh.transform.updateLocalTransform();
  // Точка сцены → точка меша → доля картинки.
  const uMapMat = mesh.transform.localTransform.clone().invert()
    .scale(1 / (tex.orig?.width ?? tex.width), 1 / (tex.orig?.height ?? tex.height)).translate(mesh.anchor.x, mesh.anchor.y);
  return { uMap: tex, uMapMat, uMapTint: new Float32Array(new PIXI.Color(mesh.tint).toRgbArray()), uHasMap: 1, uUpper };
}

/** Темнота сцены сейчас: 0 — день, 1 — ночь. */
function darkness() {
  return canvas.environment?.darknessLevel ?? canvas.scene?.environment?.darknessLevel ?? 0;
}

/** Силуэт области в низком разрешении, размытый: 1 внутри, 0 снаружи. */
function drawMask(tri, b, grid, soft = 0.35) {
  const { rt, w, h, s } = target(b, MASK_SCALE);
  const g = new PIXI.Container();
  // Зеркала — только снаружи сцены: у области, что заходит за край, они ложились внутрь.
  const flips = beyondEdges(tri);
  if (flips.length) {
    const r = canvas.dimensions.sceneRect;
    const inner = new PIXI.Graphics().beginFill(0xffffff).drawRect((r.x - b.x) * s, (r.y - b.y) * s, r.width * s, r.height * s).endFill();
    inner.blendMode = PIXI.BLEND_MODES.ERASE;
    g.addChild(silhouette(flips, b, s), inner);
  }
  g.addChild(silhouette([tri], b, s));
  const blur = new PIXI.BlurFilter(grid * soft * s, 4);
  blur.padding = Math.ceil(grid * s * Math.max(1, soft * 2));
  g.filters = [blur];
  g.filterArea = new PIXI.Rectangle(0, 0, w, h);
  canvas.app.renderer.render(g, { renderTexture: rt, clear: true });
  g.destroy({ children: true });
  return rt;
}

/**
 * Область, что упирается в край сцены (озеро, река за край карты), продолжается за
 * него своим зеркалом: иначе размытая маска у края гаснет, и по рамке карты бежит
 * пена, как у берега. Зеркала — только через края, которых область касается.
 */
function beyondEdges(tri) {
  const r = canvas.dimensions.sceneRect;
  const v = tri.vertices;
  const eps = 1;
  let left = false, right = false, top = false, bottom = false;
  for (let i = 0; i < v.length; i += 2) {
    left ||= v[i] <= r.left + eps;
    right ||= v[i] >= r.right - eps;
    top ||= v[i + 1] <= r.top + eps;
    bottom ||= v[i + 1] >= r.bottom - eps;
  }
  const flips = [];
  const fx = [null, ...(left ? [r.left] : []), ...(right ? [r.right] : [])];
  const fy = [null, ...(top ? [r.top] : []), ...(bottom ? [r.bottom] : [])];
  for (const x of fx) {
    for (const y of fy) {
      if (x === null && y === null) continue;
      const m = new Float32Array(v.length);
      for (let i = 0; i < v.length; i += 2) {
        m[i] = x === null ? v[i] : 2 * x - v[i];
        m[i + 1] = y === null ? v[i + 1] : 2 * y - v[i + 1];
      }
      flips.push({ vertices: m, indices: tri.indices });
    }
  }
  return flips;
}

/** Вырезы в рамке области; без них — пустая маска. */
function drawCut(cuts, b) {
  if (!cuts.length) return PIXI.Texture.EMPTY;
  const { rt, s } = target(b, CUT_SCALE);
  const g = silhouette(cuts.map((c) => c.triangulation).filter((t) => t?.indices?.length), b, s);
  canvas.app.renderer.render(g, { renderTexture: rt, clear: true });
  g.destroy();
  return rt;
}

/** Текстура под область; у огромной (река через мир Boundless) масштаб мельче, иначе видеокарта её не создаст. */
function target(b, scale) {
  const s = Math.min(scale, TARGET_MAX / Math.max(b.width, b.height));
  const w = Math.max(4, Math.ceil(b.width * s));
  const h = Math.max(4, Math.ceil(b.height * s));
  return { rt: PIXI.RenderTexture.create({ width: w, height: h, scaleMode: PIXI.SCALE_MODES.LINEAR }), w, h, s };
}

function silhouette(tris, b, s) {
  const g = new PIXI.Graphics();
  g.beginFill(0xffffff, 1);
  for (const tri of tris) {
    const v = tri.vertices, ix = tri.indices;
    for (let k = 0; k < ix.length; k += 3) {
      const pts = [];
      for (let j = 0; j < 3; j++) {
        const n = ix[k + j];
        pts.push((v[2 * n] - b.x) * s, (v[2 * n + 1] - b.y) * s);
      }
      g.drawPolygon(pts);
    }
  }
  g.endFill();
  return g;
}

function tick() {
  if (!zones.size) {
    canvas.app.ticker.remove(tick);
    ticking = false;
    return;
  }
  const dt = Math.min(canvas.app.ticker.deltaMS / 1000, STEP);
  const night = darkness();
  const { width, height } = canvas.app.renderer.screen, depth = canvas.masks?.depth;
  for (const zone of zones.values()) {
    const { mesh, glow, region } = zone;
    if (mesh.destroyed) continue;
    // Часы копят время со своей скоростью, поэтому смена скорости не дёргает картинку.
    zone.clock += dt * zone.speed;
    // Сначала — пока области не видно: на глазах картинка дёрнулась бы.
    if (zone.clock > CLOCK_REST) {
      const { at } = zone;
      if (zone.clock > CLOCK_MAX || !onScreen(at.x + at.width / 2, at.y + at.height / 2, Math.hypot(at.width, at.height) / 2)) zone.clock = 0;
    }
    mesh.shader.uniforms.uTime = zone.clock;
    if (zone.effect === RIFT) mesh.shader.uniforms.uOpen = openness(region);
    // На многоэтажной сцене — только на видимых этажах.
    const shown = mesh.blmLevel?.isVisible ?? true;
    const ready = built(VERT300, FRAG[zone.effect]);
    mesh.visible = shown && ready;
    if (glow && !glow.destroyed) {
      const u = glow.shader.uniforms;
      u.uTime = zone.clock;
      u.uNight = night;
      if (zone.effect === RIFT) u.uOpen = mesh.shader.uniforms.uOpen;
      glow.visible = shown && ready && night > 0.02;
      if (glow.visible) {
        u.uScreen[0] = width;
        u.uScreen[1] = height;
        u.uDepth = depth?.renderTexture ?? PIXI.Texture.EMPTY;
        u.uDepthAt = depth?.mapElevation?.(mesh.elevation) ?? 0;
      }
    }
    if (zone.effect === "fire") {
      const wild = isWild(zone), own = wild ? !wildfireFailed() : !campfireFailed();
      // Кадры ещё грузятся — пока один дым, без прежнего огня.
      mesh.shader.uniforms.uCamp = own ? 1 : 0;
      if (glow && !glow.destroyed) {
        glow.shader.uniforms.uCamp = own ? 1 : 0;
        if (own) glow.visible = false;
      }
      if (own) kindle(zone);
      if (zone.camp) tickCampfire(zone.camp, zone.clock, shown && own && !wild, night);
      if (zone.wild) tickWildfire(zone.wild, zone.clock, shown && own && wild, night);
      // Костёр горит своими мешами, этот рисует один дым: без дыма он пуст, а места занимает много.
      if (own && mesh.shader.uniforms.uSmoke < 0.01) mesh.visible = false;
    }
  }
}

/* ------------------------------ Окно области ------------------------------ */

// Окно поведения «Эффект Wild Canvas»: ползунки только выбранного эффекта, двигаешь — видно сразу.
const HINTS = {
  waterfall: "Effect.WaterfallHint", fountain: "Effect.FountainHint", fire: "Effect.FireHint", [RIFT]: "Effect.RiftHint", [HEIGHT]: "Effect.HeightHint", [CUT]: "Effect.CutHint",
  water: "Effect.Hint", lava: "Effect.Hint", swamp: "Effect.Hint", fog: "Effect.Hint"
};
Hooks.on("renderRegionBehaviorConfig", (app, element) => {
  if (app.document.type !== FX_TYPE) return;
  const root = element instanceof HTMLElement ? element : element[0];
  const select = root?.querySelector('select[name="system.effect"]');
  if (!select || select.dataset.blm) return;
  select.dataset.blm = "1";
  if (!root.dataset.blmNames) {
    root.dataset.blmNames = "1";
    const touched = (event) => {
      const input = event.target.closest?.("[data-blm-world]");
      if (!input) return;
      input.setAttribute("name", input.dataset.blmWorld);
      delete input.dataset.blmWorld;
    };
    // До `live` ниже: та узнаёт ползунок по имени.
    for (const event of ["input", "change"]) root.addEventListener(event, touched, true);
  }
  const groups = new Map(Object.keys(LOOK_EFFECTS).map((key) => [key, root.querySelector(`[name="system.${key}"]`)?.closest(".form-group")]));
  const hint = select.closest(".form-group")?.querySelector(".hint");
  // Пустой «закреплённый» ползунок показывает настройку мира, но в поведение её не пишет:
  // поле без имени в форму не попадает, имя возвращается, как только ползунок тронули.
  for (const { key, fixed } of LOOKS) {
    if (!fixed || app.document.system[key] != null) continue;
    const input = root.querySelector(`[name="system.${key}"]`);
    if (!input) continue;
    input.value = String(opt(key));
    input.removeAttribute("name");
    input.dataset.blmWorld = `system.${key}`;
  }
  const relief = root.querySelector('[name="system.relief"]');
  const show = () => {
    const e = select.value;
    for (const [key, effects] of Object.entries(LOOK_EFFECTS)) {
      const g = groups.get(key);
      if (g) g.style.display = effects.includes(e) ? "" : "none";
    }
    if (e === HEIGHT && groups.get("rise")) groups.get("rise").style.display = relief?.value === "height" ? "" : "none";
    if (hint) {
      hint.textContent = HINTS[e] ? loc(HINTS[e]) : "";
      hint.style.display = HINTS[e] ? "" : "none";
    }
  };
  select.addEventListener("change", show);
  relief?.addEventListener("change", show);
  show();
  heightField(app, root);
  soundField(app, root, select);
  const mine = (preview[app.document.uuid] ??= {});
  live(root, (name) => name.startsWith("system.") && LOOKS.some((l) => `system.${l.key}` === name), (key, value) => { mine[key] = value; });
});

Hooks.on("closeRegionBehaviorConfig", (app) => {
  if (app.document?.type !== FX_TYPE) return;
  delete preview[app.document.uuid];
  refreshLooks();
  tryLand(app.document.uuid, null);
});

/** Высота в открытом окне: снег ложится по ней сразу, обрыв и вал подсвечены на карте. */
function heightField(app, root) {
  const id = app.document.uuid, field = (name) => root.querySelector(`[name="system.${name}"]`)?.value;
  const show = () => tryLand(id, field("effect") === HEIGHT ? { region: app.document.parent, relief: field("relief"), rise: Number(field("rise")) } : null);
  if (!root.dataset.blmHeight) {
    root.dataset.blmHeight = "1";
    for (const event of ["input", "change"]) root.addEventListener(event, show);
  }
  show();
}

// Окно настроек модуля: те же ползунки, видно сразу. Закрыл без сохранения — вернулось как было.
Hooks.on("renderWildCanvasPanel", (app, element) => live(element, (name) => name.startsWith(`${MODULE_ID}.`), tryOn));
Hooks.on("closeWildCanvasPanel", () => {
  takeOff();
  refreshLooks();
});

/** Движение ползунка внутри `root` — сразу на холст: `ours` — наше ли поле, `put` — куда положить. */
function live(root, ours, put) {
  if (root.dataset.blmLive) return;
  root.dataset.blmLive = "1";
  root.addEventListener("input", (event) => {
    const name = (event.target.closest?.("range-picker") ?? event.target.closest?.("select"))?.getAttribute("name") ?? "";
    if (!ours(name)) return;
    const value = Number(event.target.value);
    if (!Number.isFinite(value)) return;
    put(name.split(".").pop(), value);
    refreshLooks();
  }, true);
}
