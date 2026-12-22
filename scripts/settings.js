// Настройки модуля из памяти. `game.settings.get` дорог: на каждое чтение Foundry 14
// собирает документ Setting (у личных) или ищет его перебором (у настроек мира), а
// эффекты читают настройки каждый кадр. Здесь значение берётся у ядра один раз и
// забывается, как только настройку поменяли.

const MODULE_ID = "burn-living-map";
const cache = new Map();
/** Двигают ползунок в окне настроек: значение уже видно, но ещё не сохранено. */
const trial = new Map();

/** Значение настройки модуля; у ползунка в открытом окне — то, что на нём сейчас. */
export function opt(key) {
  return trial.has(key) ? trial.get(key) : saved(key);
}

/** Сохранённое значение, что бы ни стояло на ползунке. */
export function saved(key) {
  let value = cache.get(key);
  if (value === undefined) cache.set(key, (value = game.settings.get(MODULE_ID, key)));
  return value;
}

/** Сила погоды сцены, 0–1: её ставит кольцо погоды (ring.js), без него — полная. */
export function weatherPower() {
  const v = Number(canvas.scene?.flags?.[MODULE_ID]?.weatherPower ?? 1);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
}

/** Примерить значение до сохранения. */
export const tryOn = (key, value) => trial.set(key, value);

/** Снять примерку: с одной настройки или со всех. */
export function takeOff(key) {
  if (key === undefined) trial.clear();
  else trial.delete(key);
}

/** Зовётся в конце init: забывать значение раньше, чем `onChange` настройки его прочтёт. */
export function watchSettings() {
  for (const s of game.settings.settings.values()) {
    if (s.namespace !== MODULE_ID) continue;
    const own = s.onChange;
    s.onChange = (...args) => {
      cache.delete(s.key);
      trial.delete(s.key);
      return own?.(...args);
    };
  }
}

// Прочитанное до загрузки мира — умолчания, а не настройки; удалённая настройка onChange не зовёт.
Hooks.once("setup", () => cache.clear());
Hooks.on("deleteSetting", () => cache.clear());
