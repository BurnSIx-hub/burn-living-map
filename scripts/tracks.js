// Следы. За токеном, что идёт по снегу, песку или грязи, остаётся цепочка следов: по ним видно,
// куда он ушёл. По чему он идёт, решает steps.js; снег, что намела погода (weather.js), тоже
// держит след, и виден он там, где снег сейчас лежит.
//
// Каждый игрок собирает следы сам из хода токена, поэтому они есть и у того, кто самого токена
// не видел. Активный Мастер изредка записывает их в сцену (флаг `tracks`) — не картинками, а
// пройденным путём, — и после перезагрузки они на месте. Скрытый токен следит только для Мастера.
//
// След виден лишь там, куда игрок смотрит сейчас: в разведанном, но не видимом месте он выдал бы
// врага на ходу. Старые следы стираются сами, под дождём и в снегопад — намного быстрее.

import { afoot, footing, legTime } from "./steps.js";
import { fallNow, overSnow, skyMask, SNOW_FIELD, snowNow } from "./weather.js";
import { built } from "./compile.js";
import { simTime } from "./clock.js";
import { opt } from "./settings.js";

const MODULE_ID = "burn-living-map";
/** Под кругами на воде (650) и токенами (700). Лежит снег погоды — следы сразу над ним (см. tick). */
const LAYER = 641;
/** На чём остаётся след; `DRIFT` — на снегу, что намела погода, плюс то, что под ним: где снега нет, след на песке и грязи виден. */
const KINDS = { snow: 0, sand: 1, mud: 2 }, DRIFT = 3;
/** На этих поверхностях и под снегом погоды следа нет: снег там не лежит. */
const BARE = ["water", "swamp", "fire"];
/** Шаг, половина длины следа и отступ от середины, в клетках у токена в одну клетку. */
const STRIDE = 0.36, HALF = 0.125, ASIDE = 0.085;
/** Сколько секунд живёт след в сухую погоду и в обычный снег или дождь; метель и гроза быстрее. */
const LIFE = 1800, WASH = 240;
/** Больше стольких следов на сцене не держим: первыми уходят старые. */
const MOST = 2000;
/** Запись в сцену — не раньше, чем через столько мс после хода. */
const SAVE = 15000;

/**
 * Следы одного хода: `{ token, from, level, hidden, size, born, wash, runs }`. `born` и `wash` —
 * показания часов, когда их оставили; `runs` — куски пути по одной поверхности:
 * `{ kind, side, points, times }`, следы на них стоят через шаг; `times` — через сколько секунд до них дошли.
 * @type {object[]}
 */
let walks = [];
/** Где и какой ногой токен кончил прошлый ход: цепочка продолжается, а не начинается заново. */
const feet = new Map();
let mesh = null, ticking = false, saving = null;
/** Сколько смыло с начала: растёт под снегом и дождём. */
let wash = 0;
/** Следы сцен, с которых ушли: id сцены → `{ at, wash, walks }`. */
const left = new Map();

const on = () => opt("enabled") && opt("tracks");
const isGM = () => game.users.activeGM?.isSelf ?? false;

/* ------------------------------ Ход ------------------------------ */

function onMove(doc, movement) {
  const scene = doc.parent;
  if (!scene || scene !== canvas.scene || !canvas.ready || !opt("tracks")) return;
  if (movement.method === "undo") return undo(doc, movement.passed?.waypoints?.at(-1) ?? movement.destination);
  const size = Math.max(doc.width, doc.height), k = Math.max(0.3, size) ** 0.85, g = canvas.grid.size, stride = STRIDE * k * g;
  const center = (p) => [p.x + ((p.width ?? doc.width) * g) / 2, p.y + ((p.height ?? doc.height) * g) / 2];
  const drifts = canvas.scene.weather === "snow" || canvas.scene.weather === "blizzard" || !!snowNow();
  const level = movement.origin.level ?? doc.level ?? null, start = center(movement.origin), last = feet.get(doc.id);
  // Продолжает прежнюю цепочку: первый след — там, где до него дошёл бы прежний шаг.
  const goes = last && Math.hypot(last.x - start[0], last.y - start[1]) < 2;
  let rest = goes ? last.rest : stride / 2, side = goes ? last.side : 1, from = start, at = level, run = null;
  const walk = { token: doc.id, from: { x: movement.origin.x, y: movement.origin.y }, level, hidden: !!doc.hidden, size, runs: [] };
  const walksDone = [walk];
  let time = 0, before = movement.origin;
  for (const wp of movement.passed?.waypoints ?? []) {
    const to = center(wp), len = Math.hypot(to[0] - from[0], to[1] - from[1]), here = wp.level ?? at;
    // Лестница на другой этаж: дальше следы лежат уже там.
    if (here !== at) {
      run = null;
      walksDone.push({ ...walk, level: here, runs: [] });
      at = here;
    }
    const walked = wp.action !== "jump" && afoot(scene, { action: wp.action, elevation: wp.elevation, level: at });
    const lasts = legTime(doc, before, wp) / 1000;
    if (!walked) {
      run = null;
      rest = stride / 2;
    } else {
      let d = rest;
      for (; d <= len; d += stride) {
        const p = [from[0] + (to[0] - from[0]) * d / len, from[1] + (to[1] - from[1]) * d / len];
        walk.turn ??= Math.atan2(to[1] - from[1], to[0] - from[0]);
        const kind = kindAt(scene, p, at, drifts);
        if (kind === null) run = null;
        else {
          if (run?.kind !== kind) walksDone.at(-1).runs.push(run = { kind, side, points: [], times: [] });
          run.points.push(p);
          run.times.push(time + (lasts * d) / len);
        }
        side = -side;
      }
      rest = d - len;
    }
    time += lasts;
    from = to;
    before = wp;
  }
  if (from === start) return;
  feet.set(doc.id, { x: from[0], y: from[1], rest, side });
  const fresh = walksDone.filter((w) => w.runs.length);
  for (const w of fresh) {
    Object.assign(w, { born: simTime(), wash });
    walks.push(w);
  }
  if (!fresh.length) return;
  redraw();
  saveSoon();
}

function kindAt(scene, [x, y], level, drifts) {
  const under = footing(scene, { x, y }, level);
  if (under === "snow") return KINDS.snow;
  // Вода, болото и огонь следа не держат, лава тоже.
  if (drifts && level === (canvas.level?.id ?? level) && !BARE.includes(under)) return DRIFT + (KINDS[under] ?? 0);
  return KINDS[under] ?? null;
}

/** Ход отменён, токен снова в `to`: следы этого хода и следующих за ним убрать. */
function undo(doc, to) {
  feet.delete(doc.id);
  const i = walks.findLastIndex((w) => w.token === doc.id && w.from.x === to.x && w.from.y === to.y);
  if (i < 0) return;
  walks = walks.filter((w, k) => k < i || w.token !== doc.id);
  redraw();
  saveSoon();
}

/* ------------------------------ Память сцены ------------------------------ */

function saveSoon() {
  if (!isGM() || saving) return;
  const scene = canvas.scene;
  saving = setTimeout(() => {
    saving = null;
    if (canvas.scene === scene && canvas.ready) save(scene);
  }, SAVE);
}

const int = (v) => Math.round(v);

function save(scene) {
  forget();
  const now = simTime();
  const list = walks.map((w) => ({
    t: w.token, f: [int(w.from.x), int(w.from.y)], l: w.level, s: w.size, a: int(now - w.born), w: int(wash - w.wash), d: Math.round((w.turn ?? 0) * 100) / 100,
    ...(w.hidden ? { h: 1 } : {}),
    r: w.runs.map((r) => [r.kind, r.side, ...r.points.flat().map(int)])
  }));
  scene.update({ flags: { [MODULE_ID]: { tracks: { at: game.time.serverTime, list } } } }, { render: false, blmTracks: true })
    .catch((err) => console.warn(`${MODULE_ID} | could not save the tracks`, err));
}

/** Пока нас не было, следы старели: столько секунд и столько смыло. */
function restore(scene) {
  const saved = scene.flags?.[MODULE_ID]?.tracks, own = left.get(scene.id);
  const now = simTime(), away = (at) => Math.max(0, (game.time.serverTime - at) / 1000);
  // Свои следы свежее записи, если записи после них не было.
  if (own && !(saved?.at > own.at)) {
    const t = away(own.at), lost = t * fallNow();
    return own.walks.map((w) => ({ ...w, born: now - (own.now - w.born) - t, wash: wash - (own.wash - w.wash) - lost }));
  }
  if (!Array.isArray(saved?.list)) return [];
  const t = away(saved.at), lost = t * fallNow(), out = [];
  for (const w of saved.list) {
    if (!Array.isArray(w?.r)) continue;
    const runs = w.r.map(([kind, side, ...v]) => ({ kind, side, points: Array.from({ length: v.length >> 1 }, (_, i) => [v[2 * i], v[2 * i + 1]]) }));
    out.push({ token: w.t, from: { x: w.f?.[0], y: w.f?.[1] }, level: w.l ?? null, turn: Number(w.d) || 0, hidden: !!w.h, size: Number(w.s) || 1, born: now - w.a - t, wash: wash - w.w - lost, runs });
  }
  return out;
}

/** Стёртое забыть; следов слишком много — забыть и самые старые. */
function forget() {
  const now = simTime();
  walks = walks.filter((w) => now - w.born < LIFE);
  let n = 0, i = walks.length;
  while (i > 0 && (n += walks[i - 1].runs.reduce((sum, r) => sum + r.points.length, 0)) <= MOST) i--;
  if (i) walks.splice(0, i);
}

export async function clearTracks() {
  if (game.user.isGM) await canvas.scene?.unsetFlag(MODULE_ID, "tracks");
}

/* ------------------------------ Рисунок ------------------------------ */

const VERT = `#version 300 es
in vec2 aVertexPosition, aAt, aTurn;
in vec4 aData;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform vec2 screenDimensions;
out vec2 vPos, vAt, vMask;
flat out vec2 vTurn;
flat out vec4 vData;
void main() {
  vPos = aVertexPosition;
  vAt = aAt;
  vTurn = aTurn;
  vData = aData;
  vec3 s = translationMatrix * vec3(aVertexPosition, 1.0);
  vMask = s.xy / screenDimensions;
  gl_Position = vec4((projectionMatrix * s).xy, 0.0, 1.0);
}`;

// Вмятина: стенка, что ближе к свету, в тени, дальняя освещена, вокруг — выдавленный валик.
const FRAG = `#version 300 es
precision highp float;
in vec2 vPos, vAt, vMask;
flat in vec2 vTurn;
flat in vec4 vData; // поверхность (+10 — след скрытого токена), когда оставлен, сколько было смыто, зерно
out vec4 fragColor;
uniform float uNow, uWash, uStrength, uSnow, uSee;
uniform sampler2D uVision;
${SNOW_FIELD}
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
// Подошва и пятка; y — вперёд.
float foot(vec2 p) {
  p.x += 0.07 * sin(p.y * 3.0);
  float sole = (length((p - vec2(0.03, 0.27)) / vec2(0.40, 0.56)) - 1.0) * 0.40;
  float heel = (length((p + vec2(0.0, 0.50)) / vec2(0.31, 0.38)) - 1.0) * 0.31;
  return smin(sole, heel, 0.30);
}
void main() {
  float age = uNow - vData.y;
  if (age < 0.0 || vMask != clamp(vMask, 0.0, 1.0)) discard;
  if (uSee > 0.5 && texture(uVision, vMask).r < 0.5) discard;
  bool veiled = vData.x > 9.5;
  float kind = veiled ? vData.x - 10.0 : vData.x;
  vec2 p = vPos / uGrid;
  float sky = open(p);
  float worn = age / ${LIFE.toFixed(1)} + (uWash - vData.z) / ${WASH.toFixed(1)} * sky;
  float left = 1.0 - smoothstep(0.35, 1.0, worn);
  if (left <= 0.0) discard;
  float rag = noise(p * 26.0 + vData.w) - 0.5;
  // Стирается с краёв: след мельчает и оплывает.
  float d = foot(vAt) + rag * 0.10 + 0.10 * (1.0 - left);
  float e = 0.04;
  vec2 g = vec2(foot(vAt + vec2(e, 0)) - foot(vAt - vec2(e, 0)), foot(vAt + vec2(0, e)) - foot(vAt - vec2(0, e))) / (2.0 * e);
  g = vec2(vTurn.x * g.x - vTurn.y * g.y, vTurn.y * g.x + vTurn.x * g.y);
  float lit = dot(g, normalize(vec2(0.75, 0.65)));
  float in_ = smoothstep(0.05, -0.05, d), wall = in_ * smoothstep(-0.22, 0.0, d), rim = smoothstep(0.17, 0.05, d) * (1.0 - in_);
  // На снегу погоды — только там, где он сейчас лежит, и тем глубже, чем он толще. Где не лежит,
  // виден след на том, что под ним.
  float hold = 1.0;
  if (kind > 2.5) {
    float base = kind - 3.0;
    hold = 0.0;
    if (uSnow > 0.5 && sky > 0.5) {
      vec2 q = mat2(uWind.x, -uWind.y, uWind.y, uWind.x) * p + uSeed;
      hold = smoothstep(0.02, 0.10, depth(q, 4).x + hollow(p) + 0.3 * heap(p) - 0.75 * place(p).g);
    }
    if (base > 0.5 && hold < 0.5) { kind = base; hold = 1.0 - hold; }
    if (hold <= 0.0) discard;
  }
  vec3 dark = vec3(0.30, 0.38, 0.52), light = vec3(0.97, 0.98, 1.0);
  float deep = 0.42;
  if (kind > 0.5 && kind < 1.5) { dark = vec3(0.24, 0.15, 0.07); light = vec3(0.98, 0.90, 0.72); deep = 0.34; }
  if (kind > 1.5 && kind < 2.5) { dark = vec3(0.07, 0.045, 0.02); light = vec3(0.62, 0.55, 0.44); deep = 0.50; }
  float a = deep * in_ + 0.42 * wall * max(0.0, -lit);
  float b = 0.55 * wall * max(0.0, lit) + 0.40 * rim * max(0.0, -lit) + 0.10 * rim;
  vec4 o = vec4(dark * a, a);
  o = vec4(light * b, b) + o * (1.0 - b);
  fragColor = o * left * hold * uStrength * (veiled ? 0.55 : 1.0);
}`;

/** Собрать следы этажа одним мешем: места постоянны, время и смытое — в шейдере. */
function redraw() {
  dropMesh();
  if (!canvas.ready || !canvas.primary || !on()) return;
  forget();
  const g = canvas.grid.size, r = canvas.dimensions.sceneRect, here = canvas.level?.id, pos = [], at = [], turn = [], data = [], index = [];
  for (const w of walks) {
    if (w.level && here && w.level !== here || w.hidden && !game.user.isGM) continue;
    const k = Math.max(0.3, w.size) ** 0.85, half = HALF * k * g, aside = ASIDE * k * g, stride = STRIDE * k * g;
    for (const { kind, side, points, times } of w.runs) {
      let foot = side;
      points.forEach((p, i) => {
        const a = points[i - 1] ?? p, b = points[i + 1] ?? p, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        // Один след на кусок пути: куда шёл, видно по соседнему куску или от начала хода.
        const dir = points.length > 1 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : heading(w, p);
        // Нога чуть гуляет: цепочка не по линейке.
        const seed = Math.abs(Math.sin(p[0] * 12.9898 + p[1] * 78.233) * 43758.5453) % 1, lean = foot * 0.12 + (seed - 0.5) * 0.22;
        const f = [dir[0] * Math.cos(lean) - dir[1] * Math.sin(lean), dir[0] * Math.sin(lean) + dir[1] * Math.cos(lean)], r = [-f[1], f[0]];
        const c = [p[0] - dir[1] * foot * aside + dir[0] * (seed - 0.5) * stride * 0.18, p[1] + dir[0] * foot * aside + dir[1] * (seed - 0.5) * stride * 0.18];
        const n = pos.length / 2, born = w.born + (times ? times[i] + 0.12 : 0);
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          pos.push(c[0] + (r[0] * x + f[0] * y) * half * 1.15, c[1] + (r[1] * x + f[1] * y) * half * 1.15);
          at.push(x * foot * 1.15, y * 1.15);
          turn.push(r[0] * foot, r[1] * foot);
          data.push(kind + (w.hidden ? 10 : 0), born, w.wash, seed * 100);
        }
        index.push(n, n + 1, n + 2, n, n + 2, n + 3);
        foot = -foot;
      });
    }
  }
  if (!index.length) return;
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(pos), 2).addAttribute("aAt", new Float32Array(at), 2)
    .addAttribute("aTurn", new Float32Array(turn), 2).addAttribute("aData", new Float32Array(data), 4).addIndex(new Uint32Array(index));
  mesh = new PIXI.Mesh(geometry, PIXI.Shader.from(VERT, FRAG, {
    uNow: 0, uWash: 0, uStrength: 0, uSnow: 0, uSee: 0, uVision: PIXI.Texture.EMPTY, screenDimensions: canvas.screenDimensions,
    uMask: PIXI.Texture.WHITE, uRelief: PIXI.Texture.EMPTY, uHasRelief: 0, uBounds: new Float32Array([r.x, r.y, r.width, r.height]), uWind: new Float32Array([1, 0]),
    uTime: 0, uGrid: g, uAmount: 0, uGust: 1, uSeed: 0
  }));
  mesh.name = `${MODULE_ID}.tracks`;
  mesh.eventMode = "none";
  mesh.elevation = canvas.level?.elevation.base ?? 0;
  mesh.sortLayer = LAYER;
  mesh.sort = 0;
  mesh.visible = false;
  canvas.primary.addChild(mesh);
  canvas.primary.sortDirty = true;
  if (!ticking) {
    canvas.app.ticker.add(tick);
    ticking = true;
  }
}

function heading(w, p) {
  const i = w.runs.findIndex((r) => r.points[0] === p);
  const a = w.runs[i - 1]?.points.at(-1) ?? p, b = w.runs[i + 1]?.points[0] ?? p, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return l ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [Math.cos(w.turn), Math.sin(w.turn)];
}

function dropMesh() {
  if (mesh && !mesh.destroyed) {
    mesh.geometry.destroy();
    mesh.destroy();
  }
  mesh = null;
}

const SHARED = ["uWind", "uTime", "uAmount", "uGust", "uSeed", "uRelief", "uHasRelief"];

function tick() {
  if (!canvas.ready || !walks.length) {
    canvas.app?.ticker.remove(tick);
    ticking = false;
    return;
  }
  wash += Math.min(canvas.app.ticker.deltaMS / 1000, 0.25) * fallNow();
  if (!mesh || mesh.destroyed) return;
  mesh.visible = built(VERT, FRAG);
  if (!mesh.visible) return;
  const u = mesh.shader.uniforms, snow = snowNow(), sky = skyMask(), under = overSnow();
  // Снег опустился под предметы — и следы с ним.
  const low = under?.sortLayer < LAYER, layer = low ? under.sortLayer : LAYER, sort = low ? under.sort : 0;
  if (mesh.sortLayer !== layer || mesh.sort !== sort) {
    mesh.sortLayer = layer;
    mesh.sort = sort;
    mesh.zIndex = 1;
    canvas.primary.sortDirty = true;
  }
  u.uNow = simTime();
  u.uWash = wash;
  u.uStrength = Math.min(1, opt("strength"));
  u.screenDimensions = canvas.screenDimensions;
  // Мастер без выбранного токена видит всё; кто смотрит чьими-то глазами — только то, что видно сейчас.
  const seen = canvas.masks?.vision?.renderTexture;
  u.uSee = canvas.visibility?.visible && seen ? 1 : 0;
  if (seen) u.uVision = seen;
  u.uSnow = snow ? 1 : 0;
  if (snow) for (const key of SHARED) u[key] = snow[key];
  u.uMask = sky ?? PIXI.Texture.WHITE;
}

export const rebuildTracks = () => redraw();

/* ------------------------------ Настройки и хуки ------------------------------ */

export function registerTracks() {
  game.settings.register(MODULE_ID, "tracks", {
    name: "BLM.Setting.tracks", hint: "BLM.Setting.tracksHint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => redraw()
  });
  Hooks.on("moveToken", onMove);
  Hooks.on("deleteToken", (doc) => feet.delete(doc.id));
  Hooks.on("canvasReady", () => {
    walks = restore(canvas.scene);
    feet.clear();
    redraw();
  });
  Hooks.on("canvasTearDown", () => {
    // Сцену ещё не записали — запишем сейчас: таймер её уже не застанет.
    if (saving) {
      clearTimeout(saving);
      saving = null;
      save(canvas.scene);
    }
    left.set(canvas.scene.id, { at: game.time.serverTime, now: simTime(), wash, walks });
    walks = [];
    dropMesh();
  });
  Hooks.on("updateScene", (scene, changes) => {
    const f = changes.flags?.[MODULE_ID];
    if (!f || !("tracks" in f || "-=tracks" in f) || scene.flags?.[MODULE_ID]?.tracks) return;
    left.delete(scene.id);
    if (scene !== canvas.scene) return;
    walks = [];
    feet.clear();
    redraw();
  });

  // Окно сцены, «Окружение»: стереть следы.
  Hooks.on("renderSceneConfig", (app, element) => {
    const root = element instanceof HTMLElement ? element : element[0];
    const tab = root?.querySelector('.tab[data-tab="environment"]');
    if (!tab || tab.querySelector(`.${MODULE_ID}-tracks`) || !game.user.isGM) return;
    const loc = (k) => game.i18n.localize(`BLM.${k}`), any = !!app.document.flags?.[MODULE_ID]?.tracks?.list?.length;
    const set = document.createElement("fieldset");
    set.className = `${MODULE_ID}-tracks`;
    set.innerHTML = `
      <legend>🔥 ${loc("Tracks.Title")}</legend>
      <div class="form-group">
        <label>${loc("Tracks.Label")}</label>
        <div class="form-fields"><button type="button" ${any ? "" : "disabled"}><i class="fa-solid fa-broom"></i> ${loc("Tracks.Clear")}</button></div>
        <p class="hint">${loc("Tracks.Hint")}</p>
      </div>`;
    const button = set.querySelector("button");
    button.addEventListener("click", async (ev) => {
      ev.preventDefault();
      button.disabled = true;
      await app.document.unsetFlag(MODULE_ID, "tracks");
    });
    tab.append(set);
  });
}
