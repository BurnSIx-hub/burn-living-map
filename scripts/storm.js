// Погода на слух и гроза. Дождь шумит, в грозу гуще, в метель воет ветер; громкость идёт за силой
// погоды. Под крышей и потолком дождь слышен глухо, в области «без погоды» — не слышен.
//
// Молнии бывают в погоде «Гроза»: вспышка на всю сцену, а через полсекунды — шесть секунд гром;
// чем он дальше, тем тише и глуше. Когда ударит, решает общее время игры, поэтому у всех за
// столом вспышки совпадают без рассылки. В доме вспышка едва заметна. При включённом в Foundry
// режиме для светочувствительных вспышек нет, гром остаётся.

import { Bed, ears } from "./ambience.js";
import { cellar } from "./clouds.js";
import { paintRooms, skyOver } from "./weather.js";
import { opt, weatherPower } from "./settings.js";

const MODULE_ID = "burn-living-map";
const DIR = `modules/${MODULE_ID}/sounds/weather/`;
const STORM = "rainStorm";
/** Запись погоды и её громкость при полной силе. */
const FALLS = {
  rain: { file: "rain.mp3", loud: 0.35 },
  [STORM]: { file: "rain-heavy.mp3", loud: 0.6 },
  blizzard: { file: "blizzard.mp3", loud: 0.5 }
};
const NEAR = ["thunder-near1.mp3", "thunder-near2.mp3", "thunder-near3.mp3"], FAR = ["thunder-far1.mp3", "thunder-far2.mp3", "thunder-far3.mp3"];

/** Каково на слух: громкость, срез верхов в герцах и сколько видно вспышки. */
const HEARD = {
  open: { gain: 1, tone: 20000, flash: 1 },
  roof: { gain: 0.55, tone: 650, flash: 0.1 },
  cellar: { gain: 0.25, tone: 260, flash: 0 },
  calm: { gain: 0, tone: 650, flash: 0.1 }
};

/** Молния бывает раз в столько секунд или пропускает очередь: `ODDS` — шанс при слабой и полной грозе. */
const TURN = 6, ODDS = [0.07, 0.32];
/** Через сколько секунд гром: у самой близкой и самой далёкой. */
const DELAY = [0.5, 6];
/** Сколько длится вспышка. */
const FLASH = 0.9;

let bed = null, kind = null;
let here = HEARD.open;
let mesh = null, rooms = null, ticking = false, struck = -1;
const thunders = new Set();

const sounding = () => opt("enabled") && opt("weatherSound");
const flashing = () => opt("enabled") && opt("lightning") && !canvas.photosensitiveMode;

/* ------------------------------ Шум ------------------------------ */

/** Где слушатель: лучшее из мест, где стоят его токены. */
function listen() {
  if (!canvas.ready || !FALLS[canvas.scene.weather]) return;
  const at = ears();
  here = cellar() ? HEARD.cellar : at.map((p) => HEARD[skyOver(p)]).sort((a, b) => b.gain - a.gain)[0] ?? { ...HEARD.open, gain: 0 };
  if (!bed) return;
  bed.dull(here.tone);
  bed.set(FALLS[kind].loud * weatherPower() * here.gain, 700);
}

export function rebuildStorm() {
  const w = canvas.ready ? canvas.scene.weather : null, want = sounding() && FALLS[w] ? w : null;
  if (want && game.audio.locked) game.audio.pending.push(() => rebuildStorm());
  else if (kind !== want) {
    bed?.stop(1500);
    kind = want;
    bed = want ? new Bed({ file: `weather/${FALLS[want].file}`, gain: 1 }) : null;
  }
  listen();
  const storm = w === STORM && opt("enabled") && (opt("weatherSound") || opt("lightning"));
  if (storm && !ticking) {
    canvas.app.ticker.add(tick);
    ticking = true;
    struck = Math.floor(now() / TURN);
  } else if (!storm) hush();
}

/** Гроза кончилась или сцена ушла: ни молний, ни грома, что ещё в пути. */
function hush() {
  if (ticking) canvas.app?.ticker.remove(tick);
  ticking = false;
  for (const id of thunders) clearTimeout(id);
  thunders.clear();
  if (mesh && !mesh.destroyed) mesh.destroy();
  rooms?.destroy(true);
  mesh = rooms = null;
}

/* ------------------------------ Молния ------------------------------ */

const now = () => game.time.serverTime / 1000;

/** Случайное число, одно у всех игроков: от сцены, очереди и того, что выбираем. */
function dice(turn, what) {
  let h = 2166136261;
  for (const ch of `${canvas.scene.id}:${turn}:${what}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Молния этой очереди: `{ at, far }` — когда и насколько далеко (0–1); не ударила — `null`. */
export function strikeOf(turn, power = weatherPower()) {
  if (!(power > 0) || dice(turn, "hit") > ODDS[0] + (ODDS[1] - ODDS[0]) * power) return null;
  return { at: (turn + dice(turn, "when") * 0.8) * TURN, far: dice(turn, "far") };
}

function tick() {
  if (!canvas.ready) return;
  const t = now(), turn = Math.floor(t / TURN);
  let glow = 0;
  for (const k of [turn - 1, turn]) {
    const bolt = strikeOf(k), age = bolt ? t - bolt.at : -1;
    if (age < 0) continue;
    if (k > struck) {
      struck = k;
      if (flashing() && age < FLASH) rooms = paintRooms(rooms);
      // Вкладка спала и проснулась: старый гром не догоняем.
      if (age < 1) thunder(bolt, k, age);
    }
    if (age < FLASH) glow = Math.max(glow, (1 - 0.6 * bolt.far) * (Math.exp(-9 * age) + (age > 0.16 ? 0.75 * Math.exp(-6 * (age - 0.16)) : 0)));
  }
  light(flashing() ? glow * here.flash : 0);
}

function thunder({ far }, turn, late) {
  if (!sounding()) return;
  const id = setTimeout(async () => {
    thunders.delete(id);
    if (!here.gain && here !== HEARD.calm || game.audio.locked) return;
    const files = far < 0.45 ? NEAR : FAR, file = files[Math.floor(dice(turn, "voice") * files.length)];
    const sound = new foundry.audio.Sound(DIR + file, { context: game.audio.environment });
    try {
      await sound.load();
    } catch {
      return;
    }
    if (sound.failed || !canvas.ready) return;
    const tone = Math.min(here.tone * 1.3, 9000 * (1 - far) ** 2 + 500);
    sound.effects = [new BiquadFilterNode(sound.context, { type: "lowpass", frequency: tone })];
    sound.play({ volume: (0.95 - 0.65 * far) * Math.max(here.gain, 0.4) });
  }, Math.max(0, DELAY[0] + (DELAY[1] - DELAY[0]) * far - late) * 1000);
  thunders.add(id);
}

/* ------------------------------ Вспышка ------------------------------ */

const VERT = `
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform vec2 screenDimensions;
uniform vec4 uBounds;
varying vec2 vAt, vRoom;
void main() {
  vRoom = (aVertexPosition - uBounds.xy) / uBounds.zw;
  vec3 s = translationMatrix * vec3(aVertexPosition, 1.0);
  vAt = s.xy / screenDimensions;
  gl_Position = vec4((projectionMatrix * s).xy, 0.0, 1.0);
}`;

// Молния освещает саму карту: к кадру прибавляется карта без ночи, а не белая пелена.
const FRAG = `
precision highp float;
varying vec2 vAt, vRoom;
uniform sampler2D uPicture, uDepth, uRooms;
uniform float uGlow, uUseDepth, uHasRooms;
void main() {
  float g = uGlow;
  // Под крышей, что растворилась над токеном, вспышки не видно.
  if (uUseDepth > 0.5) g *= 1.0 - 0.9 * step(0.5 / 255.0, texture2D(uDepth, vAt).b);
  // Как и в комнате, где потолок держит погоду, а крыша не нарисована.
  if (uHasRooms > 0.5 && vRoom == clamp(vRoom, 0.0, 1.0)) g *= 1.0 - 0.9 * texture2D(uRooms, vRoom).r;
  vec3 c = texture2D(uPicture, vAt).rgb;
  gl_FragColor = vec4((c * vec3(0.80, 0.90, 1.10) + vec3(0.02, 0.025, 0.04)) * g, 0.0);
}`;

function light(glow) {
  if (glow < 0.01) {
    if (mesh) mesh.visible = false;
    return;
  }
  if (!mesh || mesh.destroyed) {
    const r = canvas.dimensions.rect;
    const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([r.left, r.top, r.right, r.top, r.right, r.bottom, r.left, r.bottom]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    mesh = new PIXI.Mesh(geometry, PIXI.Shader.from(VERT, FRAG, {
      uPicture: canvas.primary.renderTexture, uDepth: PIXI.Texture.EMPTY, uUseDepth: 0, uGlow: 0, screenDimensions: canvas.screenDimensions,
      uRooms: PIXI.Texture.EMPTY, uHasRooms: 0, uBounds: new Float32Array([canvas.dimensions.sceneX, canvas.dimensions.sceneY, canvas.dimensions.sceneWidth, canvas.dimensions.sceneHeight])
    }));
    mesh.name = `${MODULE_ID}.lightning`;
    mesh.eventMode = "none";
    mesh.blendMode = PIXI.BLEND_MODES.ADD;
    canvas.environment.addChild(mesh);
  }
  const u = mesh.shader.uniforms, depth = canvas.masks?.depth?.renderTexture, dark = canvas.environment.darknessLevel ?? 0;
  mesh.visible = true;
  u.screenDimensions = canvas.screenDimensions;
  u.uPicture = canvas.primary.renderTexture;
  u.uUseDepth = depth ? 1 : 0;
  if (depth) u.uDepth = depth;
  u.uHasRooms = rooms ? 1 : 0;
  u.uRooms = rooms ?? PIXI.Texture.EMPTY;
  // Днём сцена и так светлая: полная вспышка выбелила бы её.
  u.uGlow = Math.min(1, glow) * (0.4 + 0.5 * dark) * Math.min(1, opt("strength"));
}

/* ------------------------------ Настройки и хуки ------------------------------ */

export function registerStorm() {
  for (const key of ["weatherSound", "lightning"]) {
    game.settings.register(MODULE_ID, key, {
      name: `BLM.Setting.${key}`, hint: `BLM.Setting.${key}Hint`,
      scope: "client", config: true, type: Boolean, default: true,
      onChange: () => rebuildStorm()
    });
  }
  Hooks.on("canvasReady", rebuildStorm);
  Hooks.on("canvasTearDown", () => {
    hush();
    bed?.stop();
    bed = kind = null;
  });
  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas.scene && ("weather" in changes || "weatherPower" in (changes.flags?.[MODULE_ID] ?? {}))) rebuildStorm();
  });
  Hooks.on("soundsRefresh", listen);
  Hooks.on("canvasPan", foundry.utils.throttle(listen, 200));
}
