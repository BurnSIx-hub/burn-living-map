// Звуки мест. Два вида:
//  • звук сцены — лес по сезону, пещера, квартал… Выбирается в окне сцены
//    (вкладка «Разное», флаг `ambience`), Картограф ставит его при выгрузке.
//    Слышен на всей сцене ровно — кроме мест со своим звуком.
//  • звук внутри — область с флагом `place` (таверна, дом…): пока слушатель
//    внутри, играет её звук, а звук сцены стихает; на пороге они сменяются
//    за полклетки. Картограф обводит так здание, а звуком сцены ставит округу.
//  • звук области — лава, вода, болото, костёр. Громче всего над самой областью,
//    к `reach` клеткам от края стихает до нуля. Слушатели — как у звуков
//    окружения Foundry (`getListenerPositions`): токены со зрением, у Мастера —
//    выбранные. Вариант записи — в окне области (флаг `sound`, "off" — тишина).
// У области своя громкость — флаг `volume` (1 — как есть, 0 — тишина, до 2), ползунок
// в окне области; Мастер слышит его сразу, ещё не сохранив (`preview`).
// Всё идёт в контекст окружения (`game.audio.environment`) и слушается ползунка
// «Окружение»: громкость области умножается на него. Петли сшиваются перекрёстным затуханием: стык записи не щёлкает.
// Записи — Freesound, авторы в README. Звуки станции — синтез (tools/station_synth.py), записей нет.
//  • горящий тайл (blaze.js) звучит, как большой костёр, — по своей рамке.

import { blazingShapes } from "./blaze.js";
import { effectsOf, laidOn, onReveal, placesOf, FX_TYPE, PLACE_TYPE } from "./fx.js";
import { once } from "./clock.js";
import { opt } from "./settings.js";

const MODULE_ID = "burn-living-map";
const DIR = `modules/${MODULE_ID}/sounds/`;
/** Сколько секунд две копии записи звучат вместе на стыке петли. */
const XF = 3;
/** Громкость звука сцены и звука области над самой областью. */
const PLACE_LOUD = 0.5;
const ZONE_LOUD = 0.7;

// Слой — файл и множитель громкости. Записи на Freesound разной громкости:
// GAIN ровняет громкий 90-й процентиль по окнам 0,4 с к гулу лавы (−24,6 дБ),
// но пики не выше −1 дБ, подъём не больше +18 дБ, спуск — не больше −15.
// Второй множитель в L — поправка на слух поверх выравнивания.
const GAIN = {
  "lava-loop.mp3": 1, "forest-summer.mp3": 1.57, "forest-spring.mp3": 7.33, "forest-autumn.mp3": 4.73,
  "forest-winter.mp3": 3.67, "forest-magic.mp3": 2.43, "desert-wind.mp3": 1.05, "cave.mp3": 0.69, "cave-creepy.mp3": 0.84,
  "cave-drips.mp3": 2.43, "dungeon-air.mp3": 0.41, "dungeon-dark.mp3": 0.52, "town-street.mp3": 1.11,
  "town-village.mp3": 2.48, "town-bells.mp3": 3.2, "tavern.mp3": 0.51, "house-fireplace.mp3": 1.32,
  "water-stream.mp3": 7.94, "water-brook.mp3": 7.94, "swamp-night.mp3": 3.85, "swamp-lilypads.mp3": 4.12,
  "swamp-april.mp3": 1.55, "swamp-frogs.mp3": 1.55, "fire-campfire.mp3": 0.75, "fire-bonfire.mp3": 0.77,
  // Гул станции записан на общий уровень (−24,6 дБ); реактор чуть громче: он ниже и на слух тише вентиляции.
  "station-vent.wav": 0.8, "station-core.wav": 1.2
};
const L = (file, gain = 1) => ({ file, gain: (GAIN[file] ?? 1) * gain });

/** Звук сцены: ключ → варианты, вариант — слои, звучащие вместе. */
const PLACES = {
  "forest-summer": [[L("forest-summer.mp3")]],
  "forest-spring": [[L("forest-spring.mp3")]],
  "forest-autumn": [[L("forest-autumn.mp3")]],
  "forest-winter": [[L("forest-winter.mp3")]],
  "forest-magic":  [[L("forest-magic.mp3")]],
  "desert-1":      [[L("desert-wind.mp3")]],
  "cave-1":        [[L("cave.mp3")]],
  "cave-2":        [[L("cave-creepy.mp3")]],
  "cave-3":        [[L("cave-drips.mp3")]],
  "dungeon-1":     [[L("dungeon-air.mp3")]],
  "dungeon-2":     [[L("cave-creepy.mp3")]],
  "dungeon-3":     [[L("dungeon-dark.mp3")]],
  "town-1":        [[L("town-street.mp3")]],
  "town-2":        [[L("town-village.mp3")]],
  "station-1":     [[L("station-vent.wav")]],
  "station-2":     [[L("station-core.wav")]],
  "tavern":        [[L("tavern.mp3")]],
  "house":         [[L("house-fireplace.mp3")]]
};

/** Звук области: эффект → насколько слышно (клеток) и варианты. */
const ZONES = {
  lava:  { reach: 2, variants: [[L("lava-loop.mp3")]] },
  water: { reach: 2, variants: [[L("water-stream.mp3")], [L("water-brook.mp3")]] },
  // Водопад шумит громче и дальше ручья: та же запись вблизи, слышно за четыре клетки.
  waterfall: { reach: 4, variants: [[L("water-stream.mp3", 1.6)], [L("water-brook.mp3", 1.6)]] },
  // Фонтан журчит тише водопада: ручей вблизи, слышно за три клетки.
  fountain: { reach: 3, variants: [[L("water-brook.mp3")], [L("water-stream.mp3")]] },
  // Третий — апрельское болото, поверх лягушки втрое тише (лягушки — тем же множителем, что болото).
  swamp: { reach: 2, variants: [[L("swamp-night.mp3")], [L("swamp-lilypads.mp3")], [L("swamp-april.mp3"), L("swamp-frogs.mp3", 1 / 3)]] },
  // Первый костёр в полтора раза тише записи.
  fire:  { reach: 5, variants: [[L("fire-campfire.mp3", 1 / 1.5)], [L("fire-bonfire.mp3")]] }
};

/** Разовые звуки: Мастер включает для всех кнопкой в панели звуков. */
const SHOTS = { bells: "town-bells.mp3" };

/* ------------------------------ Петля ------------------------------ */

/** Не загрузилась запись — следующая попытка через столько мс, а не сразу. */
const RETRY = 30_000;
/** Столько мс тишины — и запись отпускается; снова подойдут — загрузится опять. */
const IDLE = 60_000;
/** О каждой негодной записи — одно предупреждение. */
const broken = new Set();

/**
 * Одна запись по кругу: под конец следующая копия вступает, прежняя гаснет.
 * Грузится, когда её впервые слышно, а не при входе на сцену: несжатая запись
 * занимает десятки мегабайт.
 */
export class Bed {
  constructor({ file, gain }) {
    this.src = DIR + file;
    this.gain = gain;
    this.level = 0;
    /** Нынешнее звучание: сменилось или кончилось — опоздавшая загрузка узнаёт себя чужой. */
    this.run = null;
    this.cur = null;
    this.timer = null;
    this.idle = null;
    /** Срез верхов в герцах: ниже — глуше. `null` — запись как есть. */
    this.tone = null;
  }

  /** Сделать глуше или звонче, на ходу. */
  dull(tone) {
    this.tone = tone;
    const node = this.cur?.effects[0];
    node?.frequency.setTargetAtTime(tone, node.context.currentTime, 0.25);
  }

  async #voice(run, fadeIn, first) {
    const s = new foundry.audio.Sound(this.src, { context: game.audio.environment, forceBuffer: true });
    try {
      await s.load();
    } catch {
      // Ниже: ядро и само помечает такой звук `failed`.
    }
    if (this.run !== run) return;
    if (s.failed || !s.loaded) {
      if (!broken.has(this.src)) console.warn(`${MODULE_ID} | sound failed to load: ${this.src}`);
      broken.add(this.src);
      this.timer = setTimeout(() => this.#voice(run, 500, true), RETRY);
      return;
    }
    broken.delete(this.src);
    // Первый проход — с случайного места: два одинаковых звука на разных сценах не в такт.
    const offset = first ? Math.random() * Math.max(0, s.duration - 2 * XF - 1) : 0;
    if (this.tone) s.effects = [new BiquadFilterNode(s.context, { type: "lowpass", frequency: this.tone })];
    await s.play({ volume: 0, offset });
    if (this.run !== run) return void s.stop();
    this.cur = s;
    s.fade(this.level * this.gain, { duration: fadeIn });
    this.timer = setTimeout(() => this.#swap(run), Math.max(1, s.duration - offset - XF) * 1000);
  }

  #swap(run) {
    this.#hush(XF * 1000);
    this.#voice(run, XF * 1000, false);
  }

  /** Нынешняя копия гаснет и замолкает. */
  #hush(ms) {
    const s = this.cur;
    this.cur = null;
    s?.fade(0, { duration: ms }).then(() => s.stop());
  }

  set(level, ms = 250) {
    if (Math.abs(level - this.level) < 0.005 && (level > 0) === (this.level > 0)) return;
    this.level = level;
    this.cur?.fade(level * this.gain, { duration: ms });
    clearTimeout(this.idle);
    if (level > 0) {
      if (!this.run) this.#voice((this.run = {}), 500, true);
    } else if (this.run) this.idle = setTimeout(() => this.stop(), IDLE);
  }

  stop(ms = 500) {
    this.run = null;
    clearTimeout(this.timer);
    clearTimeout(this.idle);
    this.#hush(ms);
  }
}

/** Вариант — несколько слоёв с общей громкостью. */
class Mix {
  constructor(layers) { this.beds = layers.map((l) => new Bed(l)); }
  set(level, ms) { for (const b of this.beds) b.set(level, ms); }
  stop() { for (const b of this.beds) b.stop(); }
}

/* ------------------------------ Что звучит ------------------------------ */

let place = null;            // { key, mix }
const zones = new Map();     // "эффект:вариант" → { mix, regions, reach }
const indoors = new Map();   // ключ звука → { mix, regions }
/** За сколько клеток за краем области «внутри» сменяется звуком сцены. */
const DOORSTEP = 0.5;
/** Громкость, ещё не сохранённая в открытом окне поведения: uuid поведения → громкость. */
const preview = new Map();

/** Громкость звука: открытое окно, поле `volume` поведения, иначе 1. У горящего тайла — 1. */
function volumeOf(src) {
  const v = Number(preview.get(src?.id) ?? src?.f?.volume ?? 1);
  return Number.isFinite(v) ? Math.max(0, v) : 1;
}

/** Пересчитать громкость по нынешним слушателям. */
const relisten = () => listen(canvas.ready ? canvas.sounds.getListenerPositions() : []);

/** Нет токенов, чьими ушами слушать: Мастеру и на сцене без зрения звук идёт за камерой, игроку — нет. */
const byCamera = () => game.user.isGM || !canvas.visibility.tokenVision;

export function registerAmbience() {
  // Список мест для поведения «Звук внутри» (fx.js).
  CONFIG[MODULE_ID] = { ...(CONFIG[MODULE_ID] ?? {}), places: Object.keys(PLACES) };
  game.settings.register(MODULE_ID, "ambience", {
    name: "BLM.Setting.ambience", hint: "BLM.Setting.ambienceHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => rebuildAmbience()
  });
}

const on = () => opt("enabled") && opt("ambience");

/** Вариант звука эффекта: номер записи, нет — первый, "off" — без звука. */
function zoneVariant({ effect, f }) {
  const zone = ZONES[effect];
  if (!zone || f?.sound === "off") return null;
  const i = Number(f?.sound ?? 0);
  return zone.variants[i] ? i : 0;
}

/** Собрать звуки сцены заново: что должно играть — играет, остальное гаснет. */
export function rebuildAmbience() {
  const scene = on() && canvas.ready ? canvas.scene : null;
  if (scene && game.audio.locked) return void game.audio.pending.push(() => rebuildAmbience());

  // Сцена.
  const key = scene?.flags?.[MODULE_ID]?.ambience;
  const want = PLACES[key] ? key : null;
  if (place?.key !== want) {
    place?.mix.stop();
    place = null;
    if (want) {
      place = { key: want, mix: new Mix(PLACES[want][0]) };
    }
  }

  // Места со своим звуком внутри.
  const inside = new Map();
  for (const spot of (scene?.regions.contents ?? []).flatMap(placesOf)) {
    const k = spot.place;
    if (!PLACES[k]) continue;
    if (!inside.has(k)) inside.set(k, []);
    inside.get(k).push(spot);
  }
  for (const [k, z] of indoors) {
    if (!inside.has(k)) { z.mix.stop(); indoors.delete(k); }
  }
  for (const [k, regions] of inside) {
    let z = indoors.get(k);
    if (!z) {
      z = { mix: new Mix(PLACES[k][0]), regions: [] };
      indoors.set(k, z);
    }
    z.regions = regions;
  }

  // Области.
  const groups = new Map();
  for (const spec of (scene?.regions.contents ?? []).flatMap(effectsOf)) {
    const v = zoneVariant(spec);
    if (v === null) continue;
    const id = `${spec.effect}:${v}`;
    if (!groups.has(id)) groups.set(id, { effect: spec.effect, v, regions: [] });
    groups.get(id).regions.push(spec);
  }
  // Горящие тайлы трещат, как большой костёр.
  if (scene) {
    for (const shape of blazingShapes()) {
      if (!groups.has("fire:1")) groups.set("fire:1", { effect: "fire", v: 1, regions: [] });
      groups.get("fire:1").regions.push(shape);
    }
  }
  for (const [id, z] of zones) {
    if (!groups.has(id)) { z.mix.stop(); zones.delete(id); }
  }
  for (const [id, g] of groups) {
    let z = zones.get(id);
    if (!z) {
      z = { mix: new Mix(ZONES[g.effect].variants[g.v]), reach: ZONES[g.effect].reach, regions: [] };
      zones.set(id, z);
    }
    z.regions = g.regions;
  }
  relisten();
}

/** Что звучит и как громко: `api.sounding()` в консоли. */
export function sounding() {
  const lvl = (mix) => Math.round((mix.beds[0]?.level ?? 0) * 100) / 100;
  return {
    scene: place ? { [place.key]: lvl(place.mix) } : {},
    inside: Object.fromEntries([...indoors].map(([k, z]) => [k, lvl(z.mix)])),
    zones: Object.fromEntries([...zones].map(([k, z]) => [k, lvl(z.mix)]))
  };
}

function stopAll() {
  place?.mix.stop();
  place = null;
  for (const z of zones.values()) z.mix.stop();
  zones.clear();
  for (const z of indoors.values()) z.mix.stop();
  indoors.clear();
}

/** Этаж слушателя: тот, что на экране, а если токен не на его высоте — этаж по высоте. */
function levelOf({ elevation }) {
  const at = (l) => elevation >= l.elevation.bottom && elevation < l.elevation.top;
  if (!Number.isFinite(elevation) || !canvas.level || at(canvas.level)) return canvas.level?.id;
  return [...canvas.scene.levels].find(at)?.id ?? canvas.level.id;
}

/** Чьими ушами слушаем: `{ x, y, level }`; у Мастера без выбранного токена — середина экрана. */
export function ears(listeners = canvas.sounds.getListenerPositions()) {
  if (!listeners?.length) listeners = byCamera() ? [{ x: canvas.stage.pivot.x, y: canvas.stage.pivot.y }] : [];
  return listeners.map((p) => ({ x: p.x, y: p.y, level: levelOf(p) }));
}

/** Громкость каждой области по ближайшему слушателю: внутри — полная, к `reach` — ноль. */
function listen(listeners) {
  if (!canvas.ready) return;
  listeners = ears(listeners);
  // Внутри места: его звук, звук сцены — тем тише, чем глубже зашли все слушатели.
  // Громкость места — своей области (у нескольких областей одного звука — самой громкой рядом).
  if (indoors.size) {
    const step = DOORSTEP * canvas.grid.size;
    const depth = (r, p) => Math.max(0, 1 - distance(r, p) / step);
    const levels = new Map([...indoors.keys()].map((k) => [k, 0]));
    let outside = listeners.length ? 0 : 1;
    for (const p of listeners) {
      let here = 0;
      for (const [k, z] of indoors) {
        for (const r of z.regions) {
          const d = depth(r, p);
          levels.set(k, Math.max(levels.get(k), d * volumeOf(r)));
          here = Math.max(here, d);
        }
      }
      outside = Math.max(outside, 1 - here);
    }
    for (const [k, z] of indoors) z.mix.set(PLACE_LOUD * levels.get(k), 600);
    place?.mix.set(PLACE_LOUD * outside, 600);
  } else place?.mix.set(PLACE_LOUD, 600);
  if (!zones.size) return;
  // Каждая область слышна своей громкостью; у нескольких областей одного звука — громче та, что ближе.
  for (const z of zones.values()) {
    const reach = z.reach * canvas.grid.size;
    let level = 0;
    for (const r of z.regions) {
      const vol = volumeOf(r);
      if (vol <= 0) continue;
      let near = Infinity;
      for (const p of listeners) {
        near = Math.min(near, distance(r, p));
        if (near === 0) break;
      }
      const k = Math.max(0, 1 - near / reach);
      level = Math.max(level, ZONE_LOUD * k * k * (3 - 2 * k) * vol);
    }
    z.mix.set(level);
  }
}

/** От слушателя до области (или до области поведения): 0 внутри, иначе до ближайшего края. С другого этажа не слышно. */
function distance(src, p) {
  const region = src.region ?? src;
  if (p.level && !region.includedInLevel(p.level)) return Infinity;
  if (region.polygonTree?.testPoint(p)) return 0;
  let best = Infinity;
  for (const poly of region.polygons ?? []) {
    const pts = poly.points;
    for (let i = 0; i < pts.length; i += 2) {
      const ax = pts[i], ay = pts[i + 1];
      const bx = pts[(i + 2) % pts.length], by = pts[(i + 3) % pts.length];
      best = Math.min(best, segment(p.x, p.y, ax, ay, bx, by));
    }
  }
  return best;
}

function segment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Разовый звук для всех на сцене. */
function playShot(name) {
  const file = SHOTS[name];
  if (!file) return;
  foundry.audio.AudioHelper.play({ src: DIR + file, volume: 0.8 * (GAIN[file] ?? 1), channel: "environment" }, true);
}

/* ------------------------------ Окна ------------------------------ */

const loc = (k) => game.i18n.localize(`BLM.${k}`);

// Окно сцены, вкладка «Разное», рядом с плейлистом: звук места.
Hooks.on("renderSceneConfig", (app, element) => {
  const root = element instanceof HTMLElement ? element : element[0];
  const audio = root?.querySelector('[name="playlist"]')?.closest("fieldset");
  if (!audio || audio.querySelector(`.${MODULE_ID}`)) return;
  const cur = app.document.flags?.[MODULE_ID]?.ambience ?? "";
  const opt = (v, l) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`;
  const group = (label, keys) => `<optgroup label="${label}">${keys.map((k) => opt(k, loc(`Place.${k}`))).join("")}</optgroup>`;
  const keys = Object.keys(PLACES);
  const by = (p) => keys.filter((k) => k.startsWith(p));
  const div = document.createElement("div");
  div.className = `form-group ${MODULE_ID}`;
  div.innerHTML = `
    <label>🔥 ${loc("Place.Label")}</label>
    <div class="form-fields"><select name="flags.${MODULE_ID}.ambience">
      ${opt("", loc("None"))}
      ${group(loc("Place.Forest"), by("forest-"))}
      ${opt("desert-1", loc("Place.desert-1"))}
      ${group(loc("Place.Cave"), by("cave-"))}
      ${group(loc("Place.Dungeon"), by("dungeon-"))}
      ${group(loc("Place.Town"), by("town-"))}
      ${group(loc("Place.Station"), by("station-"))}
      ${opt("tavern", loc("Place.tavern"))}
      ${opt("house", loc("Place.house"))}
    </select></div>
    <p class="hint">${loc("Place.Hint")}</p>`;
  audio.append(div);
});

/** Громкость в окне: двигаешь — слышно сразу, до сохранения. */
function hearVolume(root, id) {
  const hear = (event) => {
    if (event.target.closest?.("range-picker")?.getAttribute("name") !== "system.volume") return;
    const v = Number(event.target.value);
    if (!Number.isFinite(v)) return;
    preview.set(id, v);
    relisten();
  };
  root.addEventListener("input", hear, true);
  root.addEventListener("change", hear, true);
}

/** Окно поведения «Эффект»: какой записью звучит (у лавы, воды, болота, костра). Зовёт main.js. */
export function soundField(app, root, effectSelect) {
  const input = root.querySelector('[name="system.sound"]');
  const row = input?.closest(".form-group");
  const vol = root.querySelector('[name="system.volume"]')?.closest(".form-group");
  if (!row) return;
  const fields = row.querySelector(".form-fields") ?? input.parentElement;
  const draw = () => {
    const e = effectSelect.value;
    const zone = ZONES[e];
    row.style.display = zone ? "" : "none";
    const cur = fields.querySelector('[name="system.sound"]')?.value ?? String(app.document.system.sound ?? 0);
    if (zone) {
      const opts = zone.variants.map((_, i) => [String(i), loc(`Sound.${e}.${i}`)]);
      opts.push(["off", loc("Sound.off")]);
      const pick = opts.some(([v]) => v === cur) ? cur : "0";
      fields.innerHTML = `<select name="system.sound">${opts.map(([v, l]) => `<option value="${v}" ${pick === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    }
    if (vol) vol.style.display = zone && fields.querySelector("select")?.value !== "off" ? "" : "none";
  };
  effectSelect.addEventListener("change", draw);
  row.addEventListener("change", draw);
  draw();
  hearVolume(root, app.document.uuid);
}

// Окно поведения «Звук внутри»: громкость слышна сразу.
Hooks.on("renderRegionBehaviorConfig", (app, element) => {
  if (app.document.type !== PLACE_TYPE) return;
  const root = element instanceof HTMLElement ? element : element[0];
  if (!root || root.dataset.blmHear) return;
  root.dataset.blmHear = "1";
  hearVolume(root, app.document.uuid);
});

// Окно поведения закрыто: несохранённая громкость забыта.
Hooks.on("closeRegionBehaviorConfig", (app) => {
  if (preview.delete(app.document?.uuid)) relisten();
});

// Панель звуков у Мастера: разовые звуки для всех.
Hooks.on("getSceneControlButtons", (controls) => {
  const tools = controls.sounds?.tools;
  if (!tools) return;
  tools[`${MODULE_ID}-bells`] = {
    name: `${MODULE_ID}-bells`,
    order: 50,
    title: "BLM.Shot.bells",
    icon: "fa-solid fa-bell",
    button: true,
    onChange: () => playShot("bells")
  };
});

/* ------------------------------ Хуки ------------------------------ */

// Foundry пересчитывает слушателей при движении токенов, смене выбора и зрения.
Hooks.on("soundsRefresh", (layer, listeners) => listen(listeners));
// Без слушателей звук идёт за камерой.
Hooks.on("canvasPan", () => {
  if (!byCamera()) return;
  const listeners = canvas.sounds?.getListenerPositions?.() ?? [];
  if (!listeners.length) listen(listeners);
});
Hooks.on("canvasReady", () => rebuildAmbience());
Hooks.on("canvasTearDown", () => stopAll());
Hooks.on("updateScene", (scene, changes) => {
  if (scene === canvas.scene && changes.flags?.[MODULE_ID] && "ambience" in changes.flags[MODULE_ID]) rebuildAmbience();
});
const again = once(() => rebuildAmbience());
/** Есть ли у области что озвучить; скрытую тоже считаем: её могли скрыть этой самой правкой. */
const sounds = (region) => laidOn(region).length > 0 || !!region.flags?.[MODULE_ID]?.place || region.behaviors.some((b) => b.type === PLACE_TYPE);
for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) {
  Hooks.on(hook, (region, changes) => {
    if (region.parent !== canvas.scene) return;
    if (sounds(region) || hook === "updateRegion" && changes.flags?.[MODULE_ID]) again();
  });
}
onReveal((region) => { if (sounds(region)) again(); });
for (const hook of ["createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) {
  Hooks.on(hook, (behavior) => {
    if ([FX_TYPE, PLACE_TYPE].includes(behavior.type) && behavior.parent?.parent === canvas.scene) again();
  });
}
