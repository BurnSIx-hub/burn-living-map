// Настройки модуля из памяти. `game.settings.get` дорог: на каждое чтение Foundry 14
// собирает документ Setting (у личных) или ищет его перебором (у настроек мира), а
// эффекты читают настройки каждый кадр. Здесь значение берётся у ядра один раз и
// забывается, как только настройку поменяли.

const MODULE_ID = "burn-living-map";
const cache = new Map();

/** Значение настройки модуля. */
export function opt(key) {
  let value = cache.get(key);
  if (value === undefined) cache.set(key, (value = game.settings.get(MODULE_ID, key)));
  return value;
}

/** Зовётся в конце init: забывать значение раньше, чем `onChange` настройки его прочтёт. */
export function watchSettings() {
  for (const s of game.settings.settings.values()) {
    if (s.namespace !== MODULE_ID) continue;
    const own = s.onChange;
    s.onChange = (...args) => {
      cache.delete(s.key);
      return own?.(...args);
    };
  }
}

// Прочитанное до загрузки мира — умолчания, а не настройки; удалённая настройка onChange не зовёт.
Hooks.once("setup", () => cache.clear());
Hooks.on("deleteSetting", () => cache.clear());
