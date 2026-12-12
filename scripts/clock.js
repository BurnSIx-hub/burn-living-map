// Часы модуля. Время анимации копится из шага кадра тикера (`deltaMS`), а не
// берётся из performance.now(): замедленный тикер замедляет и эффекты, а после
// свёрнутой вкладки или лага картинка не прыгает — PIXI сам ограничивает шаг.
// Для синхронности между игроками есть свои общие часы — см. motion.js.
let sim = 0, app = null;

function advance() {
  sim += canvas.app.ticker.deltaMS / 1000;
}

/** Повесить часы на тикер холста — раньше всех эффектов кадра. */
function attach() {
  if (!canvas.app || canvas.app === app) return;
  app = canvas.app;
  app.ticker.add(advance, null, PIXI.UPDATE_PRIORITY.INTERACTION);
}

/** Время модуля, секунды. */
export function simTime() {
  attach();
  return sim;
}

Hooks.on("canvasReady", attach);
/**
 * Пересборка одна на пачку событий: сорок тайлов одной правкой — один вызов, а не сорок.
 * Ждёт конца текущей обработки, как раньше ждал setTimeout(…, 0).
 */
export function once(fn) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; fn(); }, 0);
  };
}
