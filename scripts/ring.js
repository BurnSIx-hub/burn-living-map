// Кольцо погоды и времени суток: Мастер жмёт клавишу (по умолчанию Y), кольцо встаёт
// под курсором. Сектор «Время суток» — циферблат 12 часов, стрелку тянут мышью или
// крутят колесом; сектора погоды — шкала силы 0–100 %. Пишется в сцену, поэтому
// у всех игроков одинаково.
//
// Время суток — флаг сцены `hour` и штатная темнота сцены (`environment.darknessLevel`):
// днём 0, ночью 1, на рассвете и закате плавно. Мировое время Foundry не трогаем —
// им распоряжаются календари.
// Погода — штатная погода ядра (`scene.weather`); её сила — флаг `weatherPower`,
// он гасит эффект ядра через uniform `alpha` (есть у всех шейдеров погоды).
// Облака — тени облаков Wild Canvas (флаг `clouds`), ветер — мировая настройка `treeWind`.
//
// Вид: штатные переменные `--control-*` ядра (корень — `placeable-hud`), значки Font
// Awesome ядра, подсказки ядра. Какая половина суток идёт, показывает полоса «неба»
// по краю циферблата: от шва у 12 по часовой стрелке до него же; у 6 — рассвет или закат.
// Формат табло — настройка `timeFormat` этого компьютера: 0 — 24 ч, 1 — 12 ч.

import { opt, saved, weatherPower } from "./settings.js";

const MODULE_ID = "burn-living-map";
const ROOT_ID = "blm-ring";
const loc = (k) => game.i18n.localize(`BLM.Ring.${k}`);
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

/** Сектора по часовой стрелке от верха. `weather` — погода ядра, которую ставит сектор. */
const SECT = [
  { id: "time", icon: "fa-sun-haze" },
  { id: "clear", icon: "fa-sun" },
  { id: "clouds", icon: "fa-cloud" },
  { id: "fog", icon: "fa-smog", weather: ["fog"] },
  { id: "rain", icon: "fa-cloud-rain", weather: ["rain"] },
  { id: "storm", icon: "fa-cloud-bolt", weather: ["rainStorm"] },
  { id: "snow", icon: "fa-snowflake", weather: ["snow", "blizzard"] },
  { id: "wind", icon: "fa-wind" }
];

// Размеры в единицах SVG 600×600, середина — (C, C).
const C = 300, RO = 228, RI = 160, RD = 148, STEP = 45;
/** Шкала силы погоды: дуга от 135° до 405° (снизу слева по часовой до низа справа). */
const A1 = 135, A2 = 405;

/** Цвет неба в час h (0–24): ночь, рассвет, день, закат, сумерки. */
const SKY = [[0, "#1c2547"], [4.5, "#1c2547"], [6, "#d9855a"], [7.5, "#8db6d6"], [12, "#cde2ef"],
  [16.5, "#9fc0d8"], [18, "#e39a52"], [19.5, "#6d4568"], [21, "#1c2547"], [24, "#1c2547"]];
function skyAt(h) {
  for (let i = 1; i < SKY.length; i++) {
    const [h1, c1] = SKY[i - 1], [h2, c2] = SKY[i];
    if (h > h2) continue;
    const t = (h - h1) / (h2 - h1 || 1);
    const a = parseInt(c1.slice(1), 16), b = parseInt(c2.slice(1), 16);
    const mix = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
    return `rgb(${mix(16)},${mix(8)},${mix(0)})`;
  }
  return SKY.at(-1)[1];
}

/** Темнота сцены в час h: 0 днём, 1 ночью, рассвет 5:00–7:30, закат 17:30–20:30. */
function darknessAt(h) {
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  return h < 12 ? 1 - ss(5, 7.5, h) : ss(17.5, 20.5, h);
}

const rad = (d) => d * Math.PI / 180;
const P = (r, a) => [C + r * Math.cos(rad(a)), C + r * Math.sin(rad(a))];
const ang = (i) => -90 + i * STEP;
const clockA = (p) => -90 + p * 30; // p — час на циферблате 0–12
const arcP = (r1, r2, a1, a2) => {
  const [x1, y1] = P(r2, a1), [x2, y2] = P(r2, a2), [x3, y3] = P(r1, a2), [x4, y4] = P(r1, a1), big = a2 - a1 > 180 ? 1 : 0;
  return `M${x1},${y1}A${r2},${r2} 0 ${big} 1 ${x2},${y2}L${x3},${y3}A${r1},${r1} 0 ${big} 0 ${x4},${y4}Z`;
};
const arcLine = (r, a1, a2) => { const [x1, y1] = P(r, a1), [x2, y2] = P(r, a2); return `M${x1},${y1}A${r},${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2},${y2}`; };
/** Стрелка-ланцет: острый кончик у делений, узкий хвост к середине. */
function hand(a) {
  const side = (r, d) => { const [px, py] = P(r, a); return [px + d * Math.cos(rad(a + 90)), py + d * Math.sin(rad(a + 90))]; };
  const tip = P(RD - 13, a), [l1, l2] = side(RD - 34, 7), [r1, r2] = side(RD - 34, -7), [t1, t2] = side(RD - 52, 2.2), [u1, u2] = side(RD - 52, -2.2);
  return `<path class="hand" d="M${tip[0]},${tip[1]}L${l1},${l2}L${t1},${t2}L${u1},${u2}L${r1},${r2}Z"/>`;
}

/* ------------------------------ Сцена: чтение и запись ------------------------------ */

const flag = (k) => canvas.scene?.getFlag(MODULE_ID, k);

/**
 * Час сцены 0–24. Без флага — по темноте: тёмная сцена — полночь, светлая — полдень.
 * Так же и когда темноту после кольца поменяли в другом месте: записанный час ей не отвечает.
 */
function sceneHour() {
  const dark = canvas.scene?.environment?.darknessLevel ?? 0;
  const h = Number(flag("hour") ?? NaN);
  if (Number.isFinite(h) && Math.abs(darknessAt(((h % 24) + 24) % 24) - dark) < 0.05) return ((h % 24) + 24) % 24;
  return dark >= 0.5 ? 0 : 12;
}

/** Ветер в кронах, при котором шкала кольца полная. */
const WIND_FULL = 2.5;

/** Сила погоды сектора в процентах, как она стоит на сцене сейчас. */
function sceneValue(id) {
  const s = SECT.find((q) => q.id === id);
  if (id === "time") return sceneHour();
  if (id === "clouds") return Math.round(Number(flag("clouds") ?? 0) * 100);
  if (id === "wind") return Math.round(saved("treeWind") / WIND_FULL * 100);
  if (s?.weather?.includes(canvas.scene?.weather)) return Math.round(weatherPower() * 100);
  return 0;
}

/** Записать значение сектора в сцену (или в настройку ветра). */
async function commit(id, value, scene = canvas.scene) {
  if (!scene || !game.user.isGM) return;
  const s = SECT.find((q) => q.id === id);
  if (id === "time") {
    // Темнота под замком не сдвинется: час без неё — неправда.
    if (scene.environment?.darknessLock) {
      ui.notifications.warn(loc("DarkLocked"));
      return void ring?.refresh();
    }
    return scene.update({ [`flags.${MODULE_ID}.hour`]: value, "environment.darknessLevel": darknessAt(value) });
  }
  if (id === "clear") {
    return scene.update({ weather: "", [`flags.${MODULE_ID}.clouds`]: 0 });
  }
  if (id === "clouds") return scene.update({ [`flags.${MODULE_ID}.clouds`]: value / 100 });
  // Три знака, а не шаг ползунка: иначе 5 % превращались в 4, а 50 — в 52.
  if (id === "wind") return game.settings.set(MODULE_ID, "treeWind", Math.round(value / 100 * WIND_FULL * 1000) / 1000);
  if (!s?.weather) return;
  if (value <= 0) {
    // Ноль у той погоды, что идёт, — снять её; у другой — ничего не менять.
    if (s.weather.includes(scene.weather)) return scene.update({ weather: "" });
    return;
  }
  const weather = s.weather.includes(scene.weather) ? scene.weather : s.weather[0];
  return scene.update({ weather, [`flags.${MODULE_ID}.weatherPower`]: value / 100 });
}

/** Записи по очереди: вторая сверяется со сценой, где первая уже легла. */
let writing = Promise.resolve();
function write(...args) {
  writing = writing.then(() => commit(...args)).catch((err) => console.warn(`${MODULE_ID} | could not save the ring value`, err));
}

/**
 * Погасить погоду ядра до силы p (0–1). Без p — сила из флага сцены.
 * Шейдер погоды каждый кадр берёт `alpha` из `worldAlpha` своей сетки, поэтому гасим
 * контейнер эффектов слоя погоды — это доходит и до шейдеров, и до частиц.
 */
function applyPower(p = weatherPower()) {
  const box = canvas.weather?.weatherEffects;
  if (box && !box.destroyed) box.alpha = Math.max(0, Math.min(1, p));
}

/* ------------------------------ Кольцо ------------------------------ */

/** Последнее положение курсора на экране: кольцо встаёт под ним. */
const pointer = { x: innerWidth / 2, y: innerHeight / 2 };

class Ring {
  constructor(x, y) {
    this.x = Math.min(Math.max(x, RO + 8), innerWidth - RO - 8);
    this.y = Math.min(Math.max(y, RO + 8), innerHeight - RO - 8);
    this.scene = canvas.scene;
    this.wheelAcc = 0;
    this.mode = "time";
    this.value = sceneValue("time");
    this.drag = null;
    this.wheelTimer = null;
    this.build();
  }

  get format() { return Number(opt("timeFormat")) === 1 ? 12 : 24; }

  build() {
    const root = this.root = document.createElement("div");
    root.id = ROOT_ID;
    root.className = "placeable-hud";
    root.style.setProperty("--x", `${this.x}px`);
    root.style.setProperty("--y", `${this.y}px`);
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><g class="ring">`;
    SECT.forEach((s, i) => { svg += `<path class="sec" data-sector="${s.id}" d="${arcP(RI, RO, ang(i) - STEP / 2 + 1.4, ang(i) + STEP / 2 - 1.4)}"/>`; });
    svg += `</g><circle class="dial" cx="${C}" cy="${C}" r="${RD}"/><g class="dyn"></g></svg>`;
    root.innerHTML = svg;
    const icons = document.createElement("div");
    icons.className = "ring";
    icons.style.cssText = "position:absolute;left:0;top:0";
    SECT.forEach((s, i) => {
      const [px, py] = P((RO + RI) / 2, ang(i));
      const a = rad(ang(i));
      const b = document.createElement("button");
      b.type = "button";
      b.className = `ico fa-solid ${s.icon}`;
      b.dataset.sector = s.id;
      b.dataset.tooltip = loc(`Sector.${s.id}`);
      b.dataset.tooltipClass = "blm-ring-tip";
      // Подсказка — наружу кольца, чтобы не ложилась на циферблат.
      b.dataset.tooltipDirection = Math.sin(a) > 0.3 ? "DOWN" : Math.sin(a) < -0.3 ? "UP" : Math.cos(a) > 0 ? "RIGHT" : "LEFT";
      b.setAttribute("aria-label", loc(`Sector.${s.id}`));
      b.style.left = `${px - C}px`;
      b.style.top = `${py - C}px`;
      icons.append(b);
    });
    this.glyphs = document.createElement("div");
    root.append(icons, this.glyphs);
    // Значок лежит поверх сектора: наведение на значок подсвечивает и сектор.
    for (const b of icons.children) {
      const sec = root.querySelector(`path[data-sector="${b.dataset.sector}"]`);
      b.addEventListener("pointerenter", () => sec.classList.add("hover"));
      b.addEventListener("pointerleave", () => sec.classList.remove("hover"));
    }
    root.addEventListener("click", (e) => this.#onClick(e));
    root.addEventListener("pointerdown", (e) => this.#onDown(e));
    root.addEventListener("pointermove", (e) => this.#onMove(e));
    root.addEventListener("pointerup", (e) => this.#onUp(e));
    root.addEventListener("wheel", (e) => this.#onWheel(e), { passive: false });
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    document.body.append(root);
    this.draw();
  }

  /** Перерисовать циферблат: сектора и значки строятся один раз, меняется середина. */
  draw() {
    const root = this.root;
    root.classList.toggle("dragging", !!this.drag);
    for (const el of root.querySelectorAll("[data-sector]")) el.classList.toggle("active", el.dataset.sector === this.mode);
    const glyphs = [];
    let svg = "";
    if (this.mode === "time") {
      const h24 = ((this.value % 24) + 24) % 24, pm = h24 >= 12, base = pm ? 12 : 0;
      // Полоса неба текущей половины суток: от 12 по часовой стрелке до 12.
      for (let p = 0; p < 12; p += 0.25) svg += `<path d="${arcP(RD - 11, RD - 3, clockA(p) - 0.2, clockA(p + 0.25) + 0.2)}" fill="${skyAt(base + p + 0.125)}"/>`;
      const [sx1, sy1] = P(RD - 1, -90), [sx2, sy2] = P(RD - 13, -90);
      svg += `<line class="seam" x1="${sx1}" y1="${sy1}" x2="${sx2}" y2="${sy2}"/>`;
      for (let p = 0; p < 60; p++) {
        const a = -90 + p * 6, big = p % 5 === 0;
        const [x1, y1] = P(RD - 15, a), [x2, y2] = P(RD - (big ? 25 : 19), a);
        svg += `<line class="tick ${big ? "big" : ""}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      }
      for (let n = 1; n <= 12; n++) { const [tx, ty] = P(RD - 40, clockA(n)); svg += `<text class="num" x="${tx}" y="${ty + 6}">${n}</text>`; }
      glyphs.push([P(RD - 66, 90), pm ? "fa-sunset" : "fa-sunrise"]);
      svg += hand(clockA(h24 % 12));
      const total = Math.round(h24 * 60) % 1440, hh = Math.floor(total / 60), mm = total % 60;
      const shown = this.format === 12 ? ((hh % 12) || 12) : hh;
      svg += `<text class="digits" x="${C}" y="${C + 12}">${String(shown).padStart(2, "0")}:${String(mm).padStart(2, "0")}</text>`;
      if (this.format === 12) svg += `<text class="ampm" x="${C}" y="${C + 42}">${hh >= 12 ? "PM" : "AM"}</text>`;
    } else if (this.mode === "clear") {
      svg += `<text class="sub-t" x="${C}" y="${C + 6}">${esc(loc("Sector.clear"))}</text>`;
      svg += `<text class="sub-t" x="${C}" y="${C + 34}" style="opacity:.6;font-size:14px">${esc(loc("ClearHint"))}</text>`;
      glyphs.push([[C, C - 40], "fa-sun"]);
    } else {
      const v = Math.round(this.value), aP = A1 + (A2 - A1) * v / 100;
      svg += `<path class="track" d="${arcLine(RD - 15, A1, A2)}"/>`;
      if (v > 0) svg += `<path class="fill" d="${arcLine(RD - 15, A1, aP)}"/>`;
      // Подпись шкалы, на которой стоит стрелка, прячем — стрелка её всё равно закрыла бы.
      for (const p of [0, 50, 100]) {
        if (Math.abs(p - v) < 5) continue;
        const [tx, ty] = P(RD - 40, A1 + (A2 - A1) * p / 100);
        svg += `<text class="num" x="${tx}" y="${ty + 6}">${p}</text>`;
      }
      svg += hand(aP);
      const s = SECT.find((q) => q.id === this.mode);
      svg += `<text class="digits" x="${C - 10}" y="${C + 14}">${v}</text><text class="pct" x="${C + 36 + (v >= 100 ? 14 : 0)}" y="${C + 12}">%</text>`
        + `<text class="sub-t" x="${C}" y="${C + 50}">${esc(loc(`Sector.${s.id}`))}</text>`;
      glyphs.push([[C, C + 78], s.icon]);
    }
    root.querySelector(".dyn").innerHTML = svg;
    this.glyphs.innerHTML = glyphs.map(([[gx, gy], ic]) => `<i class="glyph fa-solid ${ic}" style="left:${gx - C}px;top:${gy - C}px"></i>`).join("");
  }

  select(id) {
    if (id === this.mode && id !== "clear") return;
    // «Ясно» снимает погоду и облака: недописанное колесом о них уже ни к чему.
    if (id === "clear" && !["time", "wind"].includes(this.mode)) this.#forget();
    this.flush();
    this.mode = id;
    this.value = sceneValue(id);
    if (id === "clear") write("clear", 0, this.scene);
    this.draw();
  }

  /** Показать то, что на сцене сейчас, — если Мастер сам ничего не крутит. */
  refresh() {
    if (this.drag !== null || this.wheelTimer) return;
    this.value = sceneValue(this.mode);
    this.draw();
  }

  #forget() {
    clearTimeout(this.wheelTimer);
    this.wheelTimer = null;
  }

  /** Значение под курсором по углу от середины кольца. */
  #valueAt(e) {
    const a = Math.atan2(e.clientY - this.y, e.clientX - this.x) * 180 / Math.PI;
    if (this.mode === "time") {
      const p = (((a + 90) % 360) + 360) % 360 / 30;
      // Время идёт непрерывно: стрелка, перешедшая через 12, меняет половину суток.
      const prev = this.value, half = prev >= 12 ? 12 : 0;
      let h = half + p;
      if (h - prev > 6) h -= 12;
      else if (prev - h > 6) h += 12;
      h = ((h % 24) + 24) % 24;
      return Math.round(h * 12) / 12; // шаг 5 минут
    }
    let x = ((a - A1) % 360 + 360) % 360 + A1;
    if (x > A2) x = x - A2 < (A1 + 360 - x) ? A2 : A1; // в просвете снизу — к ближнему концу
    return Math.round((x - A1) / (A2 - A1) * 20) * 5; // шаг 5 %
  }

  #onClick(e) {
    const id = e.target.closest("[data-sector]")?.dataset.sector;
    if (id) this.select(id);
  }

  #onDown(e) {
    if (e.button !== 0 || !e.target.closest(".dial") || this.mode === "clear") return;
    e.preventDefault();
    this.root.setPointerCapture(e.pointerId);
    this.drag = e.pointerId;
    this.#onMove(e);
  }

  #onMove(e) {
    if (this.drag !== e.pointerId) return;
    this.value = this.#valueAt(e);
    if (SECT.find((q) => q.id === this.mode)?.weather?.includes(canvas.scene?.weather)) applyPower(this.value / 100);
    this.draw();
  }

  #onUp(e) {
    if (this.drag !== e.pointerId) return;
    this.drag = null;
    this.draw();
    write(this.mode, this.value, this.scene);
  }

  #onWheel(e) {
    if (this.mode === "clear") return;
    e.preventDefault();
    // Щелчок колеса мыши — около 100 единиц, тачпад шлёт мелкие доли: копим до шага.
    this.wheelAcc += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const steps = Math.trunc(this.wheelAcc / 100) || (Math.abs(this.wheelAcc) >= 50 ? Math.sign(this.wheelAcc) : 0);
    if (!steps) return;
    this.wheelAcc -= steps * 100;
    const dir = -steps;
    if (this.mode === "time") this.value = (((this.value + dir * 0.25) % 24) + 24) % 24;
    else this.value = Math.min(100, Math.max(0, this.value + dir * 5));
    this.draw();
    // Колесо крутят сериями — пишем в сцену, когда серия кончилась.
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => { this.wheelTimer = null; write(this.mode, this.value, this.scene); }, 400);
  }

  /** Дописать в сцену недописанное колесом. */
  flush() {
    if (!this.wheelTimer) return;
    this.#forget();
    write(this.mode, this.value, this.scene);
  }

  close() {
    this.flush();
    // Закрыли, не отпустив стрелку, — примеренная сила погоды уходит вместе с кольцом.
    if (this.drag !== null) applyPower();
    this.root.remove();
  }
}

let ring = null;

export function openRing(x = pointer.x, y = pointer.y) {
  if (!game.user.isGM || !canvas.scene) return;
  closeRing();
  ring = new Ring(x, y);
}

export function closeRing() {
  ring?.close();
  ring = null;
  game.tooltip?.deactivate?.();
}

function toggleRing() {
  if (ring) closeRing();
  else openRing();
}

/** Зовётся в init: настройка формата, клавиша, сила погоды. */
export function registerRing() {
  game.settings.register(MODULE_ID, "timeFormat", {
    name: "BLM.Setting.timeFormat", hint: "BLM.Setting.timeFormatHint",
    // Числа, а не "24"/"12": окно настроек сохраняет списки как числа; 0 — первым в списке.
    scope: "client", config: true, type: Number, default: 0,
    choices: { 0: "BLM.Choice.timeFormat.24", 1: "BLM.Choice.timeFormat.12" },
    onChange: () => ring?.draw()
  });
  game.keybindings.register(MODULE_ID, "ring", {
    name: "BLM.Ring.Key", hint: "BLM.Ring.KeyHint",
    // T — как «время». Ядро на T берёт в цель токен под курсором; нет токена — открываются часы.
    editable: [{ key: "KeyT" }],
    // После ядра: сперва «цель», и только если она не взяла клавишу — часы.
    precedence: CONST.KEYBINDING_PRECEDENCE.DEFERRED,
    restricted: true,
    onDown: () => { toggleRing(); return true; }
  });
  addEventListener("pointermove", (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
  // Закрыть: Esc или щелчок мимо кольца.
  addEventListener("keydown", (e) => {
    if (ring && e.key === "Escape") { e.stopPropagation(); closeRing(); }
  }, { capture: true });
  addEventListener("pointerdown", (e) => {
    if (ring && !ring.root.contains(e.target)) closeRing();
  }, { capture: true });
  // Смена погоды в Foundry 14 перерисовывает весь холст той же сцены — кольцо остаётся;
  // закрывается, только когда на холсте другая сцена.
  Hooks.on("canvasReady", () => {
    applyPower();
    if (ring && ring.scene !== canvas.scene) closeRing();
  });
  // Сила погоды: эффекты ядра строятся сразу после этого хука — гасим их следом.
  Hooks.on("initializeWeatherEffects", () => queueMicrotask(() => applyPower()));
  // Новая погода — новая сила: прежнюю кольцо ставило другой.
  Hooks.on("preUpdateScene", (scene, changes) => {
    if (!changes.weather || changes.weather === scene.weather || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.weatherPower`)) return;
    if (scene.getFlag(MODULE_ID, "weatherPower") !== undefined) foundry.utils.setProperty(changes, `flags.${MODULE_ID}.weatherPower`, 1);
  });
  Hooks.on("updateScene", (scene, changes) => {
    if (scene !== canvas.scene) return;
    if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.weatherPower`)) applyPower();
    // Сцену поменял кто-то другой (или окно сцены) — кольцо показывает новое.
    ring?.refresh();
  });
}
