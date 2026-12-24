// Поведения области Wild Canvas — как шаги (steps.js) и как в FXMaster.
// «Эффект Wild Canvas» — вода, лава, огонь, вырез… с ползунками и звуком;
// «Звук внутри» — звук места, пока токен в области. Поведений на области может
// быть несколько, каждое включается и выключается само.
//
// Раньше всё это лежало пометками области (`flags.burn-living-map.effect`,
// `place` и ползунки). Старые области читаются по-прежнему, а Мастер при
// загрузке сцены переводит их в поведения. Разломы (rift.js) остаются пометками:
// ими распоряжается макрос.

import { EFFECTS, PARAMS, SPEED } from "./shaders.js";
import { saved } from "./settings.js";

const MODULE_ID = "burn-living-map";
export const FX_TYPE = `${MODULE_ID}.effect`;
export const PLACE_TYPE = `${MODULE_ID}.place`;
export const CUT = "cut";
/** Высота места: ничего не рисует, но по ней ложится снег (weather.js). */
export const HEIGHT = "height";
const RIFT = "rift";

/** Ползунки всех эффектов, каждый ключ один раз. */
export const LOOKS = [SPEED, ...Object.values(PARAMS).flat()].filter((l, i, all) => all.findIndex((x) => x.key === l.key) === i);

/** Какие ползунки у какого эффекта: ключ → эффекты. */
export const LOOK_EFFECTS = Object.fromEntries(LOOKS.map(({ key }) => [key,
  key === SPEED.key ? EFFECTS : Object.entries(PARAMS).filter(([, list]) => list.some((p) => p.key === key)).map(([e]) => e)]));
LOOK_EFFECTS.relief = LOOK_EFFECTS.rise = [HEIGHT];
LOOK_EFFECTS.depth = ["water", "swamp"];

/* ------------------------------ Типы поведений ------------------------------ */

class EffectBehaviorData extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    const { StringField, NumberField } = foundry.data.fields;
    const schema = {
      effect: new StringField({
        required: true, blank: false, initial: "water",
        label: "BLM.Effect.Label", hint: "BLM.Effect.Hint",
        choices: () => Object.fromEntries([...EFFECTS, HEIGHT, CUT].map((e) => [e, `BLM.Effect.${e}`]))
      })
    };
    for (const { key, min = 0, max, step = 0.05, initial = 1, fixed, choices } of LOOKS) {
      // Свой ползунок — множитель к настройке мира. «Закреплённый» её заменяет,
      // а пустой (null) — берёт настройку мира: так у выгрузок Картографа.
      schema[key] = new NumberField({
        required: true, nullable: !!fixed, min, max, step,
        initial: fixed ? null : initial,
        label: `BLM.Param.${key}`,
        ...(choices ? { choices: Object.fromEntries(choices.map((c, i) => [i, `BLM.Choice.${key}.${c}`])) } : {})
      });
    }
    // Высота — форма самой области: общей настройки у неё нет.
    schema.relief = new StringField({
      required: true, blank: false, initial: "height", label: "BLM.Param.relief",
      choices: Object.fromEntries(["height", "slope", "abyss"].map((c) => [c, `BLM.Choice.relief.${c}`]))
    });
    schema.rise = new NumberField({ required: true, nullable: false, min: -6, max: 6, step: 0.25, initial: 1.5, label: "BLM.Param.rise", hint: "BLM.Param.riseHint" });
    // Глубина в единицах сцены; 0 или пусто — не знаем, токен в такой воде выглядит как в луже.
    schema.depth = new NumberField({ required: true, nullable: true, min: 0, max: 40, step: 0.5, initial: 0, label: "BLM.Param.depth", hint: "BLM.Param.depthHint" });
    // Номер записи у звучащих эффектов или "off"; список строит окно (ambience.js).
    schema.sound = new StringField({ required: true, blank: false, initial: "0", label: "BLM.Sound.Label" });
    schema.volume = new NumberField({ required: true, nullable: false, min: 0, max: 2, step: 0.05, initial: 1, label: "BLM.Volume.Label", hint: "BLM.Volume.Hint" });
    return schema;
  }
}

class PlaceBehaviorData extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    const { StringField, NumberField } = foundry.data.fields;
    return {
      place: new StringField({
        required: true, blank: false, initial: "tavern",
        label: "BLM.Place.Inside", hint: "BLM.Place.InsideHint",
        // Список мест — в ambience.js, он грузится позже: берём через CONFIG.
        choices: () => Object.fromEntries((CONFIG[MODULE_ID]?.places ?? []).map((k) => [k, `BLM.Place.${k}`]))
      }),
      volume: new NumberField({ required: true, nullable: false, min: 0, max: 2, step: 0.05, initial: 1, label: "BLM.Volume.Label", hint: "BLM.Volume.Hint" })
    };
  }
}

export function registerBehaviors() {
  CONFIG.RegionBehavior.dataModels[FX_TYPE] = EffectBehaviorData;
  CONFIG.RegionBehavior.typeLabels[FX_TYPE] = "BLM.Behavior.effect";
  CONFIG.RegionBehavior.typeIcons[FX_TYPE] = "fa-solid fa-water";
  CONFIG.RegionBehavior.dataModels[PLACE_TYPE] = PlaceBehaviorData;
  CONFIG.RegionBehavior.typeLabels[PLACE_TYPE] = "BLM.Behavior.place";
  CONFIG.RegionBehavior.typeIcons[PLACE_TYPE] = "fa-solid fa-house-chimney";
}

/* ------------------------------ Чтение ------------------------------ */

/** Скрыта ли область от игроков: сама или вместе с токеном, к которому привязана. */
export const concealed = (region) => !!(region?.hidden || region?.attachment?.token?.hidden);

/** Скрытую область игрок не видит, не слышит и не чувствует под ногами; Мастер — видит. */
const secret = (region) => concealed(region) && !game.user.isGM;

/**
 * Эффекты области: `{ id, region, effect, f }`, где `f` — значения ползунков, звука
 * и громкости. Включённые поведения; у области без них — старая пометка.
 * `id` — uuid поведения: у скопированной области id поведений те же, что у исходной.
 * У скрытой области для игрока эффектов нет.
 */
export const effectsOf = (region) => (secret(region) ? [] : laidOn(region));

/** Эффекты области, скрыта она или нет. */
export function laidOn(region) {
  const list = [];
  for (const b of region?.behaviors ?? []) {
    if (b.type === FX_TYPE && !b.disabled && b.system?.effect) list.push({ id: b.uuid, region, effect: b.system.effect, f: b.system });
  }
  const f = region?.flags?.[MODULE_ID];
  if (!list.length && f?.effect) list.push({ id: region.id, region, effect: f.effect, f });
  return list;
}

/** Есть ли у области один из этих эффектов. */
export const hasEffect = (region, names) => effectsOf(region).some((s) => names.includes(s.effect));

/** Звуки внутри области: `{ id, region, place, f }`. */
export function placesOf(region) {
  const list = [];
  if (secret(region)) return list;
  for (const b of region?.behaviors ?? []) {
    if (b.type === PLACE_TYPE && !b.disabled && b.system?.place) list.push({ id: b.uuid, region, place: b.system.place, f: b.system });
  }
  const f = region?.flags?.[MODULE_ID];
  if (!list.length && f?.place) list.push({ id: `${region.id}.place`, region, place: f.place, f });
  return list;
}

/**
 * Звать `then`, когда на сцене могла появиться, пропасть или сдвинуться область с одним из
 * этих эффектов. Ползунки и чужие области (шаблоны, ауры токенов) не в счёт.
 */
export function watchEffects(names, then) {
  const has = (region) => laidOn(region).some((s) => names.includes(s.effect));
  for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) {
    Hooks.on(hook, (region, changes) => {
      if (region.parent !== canvas.scene) return;
      const flags = hook === "updateRegion" ? changes.flags?.[MODULE_ID] : null;
      if (has(region) || flags && ("effect" in flags || "-=effect" in flags)) then();
    });
  }
  onReveal((region) => { if (has(region)) then(); });
  for (const hook of ["createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) {
    Hooks.on(hook, (behavior, changes) => {
      if (behavior.type !== FX_TYPE || behavior.parent?.parent !== canvas.scene) return;
      if (hook !== "updateRegionBehavior" || "disabled" in changes || "effect" in (changes.system ?? {})) then();
    });
  }
}

/** Токен скрыли или показали: вместе с ним скрылись или показались его области. */
export function onReveal(then) {
  Hooks.on("updateToken", (doc, changes) => {
    if (doc.parent !== canvas.scene || !("hidden" in changes)) return;
    for (const region of doc.attachments?.regions ?? []) then(region);
  });
}

/* ------------------------------ Перевод старых пометок ------------------------------ */

const MOVED = ["effect", "place", "sound", "volume", ...LOOKS.map((l) => l.key)];

/**
 * Переводы идут по одному: оба правят те же области. Разом `settleFlow` писал направление
 * в пометку, которую `migrateScene` уже прочитал и снимал, — и оно терялось.
 */
let turn = Promise.resolve();
const inTurn = (job) => (turn = turn.catch(() => {}).then(job));

/**
 * Направление водопада и течение когда-то были общими настройками; теперь они у каждой
 * области свои, а общие значения негде изменить. Области, что до сих пор их брали,
 * получают их себе — вид прежний, — и общие возвращаются к умолчаниям.
 */
export const settleFlow = () => inTurn(async () => {
  if (game.user !== game.users.activeGM) return;
  const old = Object.entries({ waterfall: ["flow"], water: ["current", "drift"] }).flatMap(([effect, keys]) => keys.map((key) => ({ effect, key, value: saved(key) })))
    .filter(({ key, value }) => value !== game.settings.settings.get(`${MODULE_ID}.${key}`)?.default);
  if (!old.length) return;
  for (const scene of game.scenes) {
    for (const region of scene.regions) {
      const updates = [];
      for (const b of region.behaviors) {
        if (b.type !== FX_TYPE) continue;
        const system = Object.fromEntries(old.filter((o) => o.effect === b.system.effect && b.system[o.key] == null).map((o) => [o.key, o.value]));
        if (Object.keys(system).length) updates.push({ _id: b.id, system });
      }
      if (updates.length) await region.updateEmbeddedDocuments("RegionBehavior", updates);
      const f = region.flags?.[MODULE_ID];
      const flags = Object.fromEntries(old.filter((o) => o.effect === f?.effect && f[o.key] == null).map((o) => [o.key, o.value]));
      if (Object.keys(flags).length) await region.update({ flags: { [MODULE_ID]: flags } });
    }
  }
  for (const { key } of old) await game.settings.set(MODULE_ID, key, game.settings.settings.get(`${MODULE_ID}.${key}`).default);
});

/** Старые пометки областей сцены → поведения. Только активный Мастер. */
export const migrateScene = (scene) => inTurn(async () => {
  if (!scene || game.user !== game.users.activeGM) return;
  for (const region of scene.regions) {
    const f = region.flags?.[MODULE_ID];
    if (!f) continue;
    const effect = f.effect && f.effect !== RIFT ? f.effect : null;
    if (!effect && !f.place) continue;
    // Поведение уже есть (Картограф обновил сцену поверх) — пометка просто снимается.
    const has = (type) => region.behaviors.some((x) => x.type === type);
    const data = [];
    if (effect && !has(FX_TYPE)) {
      const system = { effect };
      for (const key of ["sound", "volume", ...LOOKS.map((l) => l.key)]) {
        if (f[key] == null || f[key] === "") continue;
        system[key] = key === "sound" ? String(f[key]) : Number(f[key]);
      }
      data.push({ type: FX_TYPE, name: game.i18n.localize(`BLM.Effect.${effect}`), system });
    }
    if (f.place && !has(PLACE_TYPE)) {
      data.push({ type: PLACE_TYPE, name: game.i18n.localize(`BLM.Place.${f.place}`), system: { place: f.place, volume: Number(f.volume ?? 1) } });
    }
    try {
      if (data.length) await region.createEmbeddedDocuments("RegionBehavior", data, { blmMigrated: true });
      const unset = {};
      // У разлома пометки остаются его — уходит только звук места.
      for (const key of f.effect === RIFT ? ["place"] : MOVED) if (key in f) unset[key] = _del;
      await region.update({ flags: { [MODULE_ID]: unset } });
    } catch (err) {
      console.error(`${MODULE_ID} | перевод области ${region.name} в поведения`, err);
    }
  }
});
