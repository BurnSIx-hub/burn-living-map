// Крыши и значки дверей под ними.
//
// Туман Foundry накрывает всё, что не на линии взгляда, крыши тоже: стены дома
// закрывают взгляд с улицы, и крыша соседнего дома остаётся тёмной. Здесь крыша,
// край которой виден токену, дорисовывается в маску видимости целиком — с земли
// видно крышу, а не то, что под ней (токены и двери внутри по-прежнему проверяются
// по настоящей линии взгляда). Крыша, что сейчас растворилась (под ней свой токен),
// не дорисовывается: внутри видно как обычно.
//
// В разведанное крыша не пишется: иначе вместе с ней туман запоминал бы комнаты, где
// никто не был. Помнится сама крыша — пока закрыта и пока разведана улица у её края
// (см. `remember`).
//
// Виден ли край — по тому же полю зрения и свету, что рисует Foundry (см. `spotter`):
// днём под общим светом токен видит всю улицу, а круг его зрения бывает в клетку.
//
// Контур крыши — пометка тайла `outline` (Картограф кладёт её крышам из OSM:
// кольца в долях тайла, двор — `hole`). У повёрнутого дома прямоугольник тайла
// захватывает улицу и чужие дворы: по нему край не виден, а раскрылось бы лишнее.
// Без пометки контур снимается с картинки: прозрачные углы палатки или Г-образной
// крыши с чужой карты — это улица, раскрывать их нельзя (см. `silhouette`).
//
// Значок двери под непрозрачной крышей не показывается никому, и Мастеру тоже:
// на крыше он висел поверх черепицы. Дверь в наружной стене остаётся — её край
// выходит из-под крыши. На слое стен видны все.
//
// Створку двери (картинку анимации) Foundry рисует на высоте переднего плана —
// поверх крыш, и закрытые двери торчали из черепицы. Здесь створка лежит на
// земле, как у самого Foundry открытая: под крышами и кронами, но над полом.
//
// Крыша — тайл с затуханием (`occlusion.modes`) и навесом от света или погоды
// (`restrictions`), как выгружает Картограф; крона дерева (`wind`) — не крыша.
// С Картографа 0.2.33 крыша гаснет не над фишкой, а внутри открытой поверхности
// Foundry 14 (режим SURFACE) — см. `opened`.

import { opt } from "./settings.js";

const MODULE_ID = "burn-living-map";
/** Слой тайлов в основной группе холста. */
const TILES = 500;
/** Край крыши — точки на столько клеток наружу от стены. */
const RIM_OUT = 0.4;

const on = () => opt("enabled");

function isRoof(tile) {
  const d = tile.document;
  if (d.hidden || !tile.mesh || tile.mesh.destroyed) return false;
  if (d.flags?.[MODULE_ID]?.wind) return false;
  // В v14 режимы — Set, раньше — массив.
  const modes = d.occlusion?.modes;
  if (!(modes?.size ?? modes?.length)) return false;
  return !!(d.restrictions?.light || d.restrictions?.weather);
}

/** Крыша чужого модуля, который сам раскрывает её в тумане: второй раз не нужно. */
function handled(tile) {
  const own = tile.document.flags?.["empyrea-api"];
  return !!(own?.roofFogReveal || own?.roof) && !!game.modules.get("empyrea-api")?.active;
}

function roofs() {
  if (!canvas.ready || !canvas.tiles) return [];
  return canvas.tiles.placeables.filter(isRoof);
}

/** Точка по долям (0..1 от левого верхнего угла) — на сцену, с поворотом: доли тайла
 * или его картинки — та бывает отражена, растянута или вписана в тайл не целиком. */
function placer(tile, picture) {
  const d = tile.document, m = tile.mesh;
  const s = d.shape ?? d;
  const w = picture ? m.texture.width * m.scale.x : d.width;
  const h = picture ? m.texture.height * m.scale.y : d.height;
  const [ax, ay] = [s.anchorX ?? 0.5, s.anchorY ?? 0.5];
  const r = (((s.rotation ?? d.rotation) || 0) * Math.PI) / 180;
  const [c, sn] = [Math.cos(r), Math.sin(r)];
  return (u, v) => {
    const x = (u - ax) * w, y = (v - ay) * h;
    return { x: s.x + x * c - y * sn, y: s.y + x * sn + y * c };
  };
}

/** Внутри колец по чётности: двор — снаружи. */
function inRings(rings, p) {
  let c = false;
  for (const { pts } of rings) {
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
  }
  return c;
}

/** Длинная сторона картинки, по которой снимается контур, в точках. */
const TRACE = 192;
/** Контуры картинок в долях: файл → вырезка из него → кольца. У сотни одинаковых крыш он один. */
const traced = new WeakMap();

/**
 * Контур непрозрачной части картинки: кольца в её долях, просветы — `hole`.
 * Тонкое (верёвки палатки) и мелкое (меньше сотой доли крыши) не в счёт.
 */
function silhouette(tex) {
  const base = tex.baseTexture, f = tex.frame;
  const key = `${f.x},${f.y},${f.width},${f.height}`;
  let known = traced.get(base);
  if (!known) traced.set(base, (known = new Map()));
  if (known.has(key)) return known.get(key);
  const scale = Math.min(1, TRACE / (Math.max(tex.width, tex.height) * tex.resolution));
  const a = foundry.canvas.TextureLoader.getTextureAlphaData(tex, scale);
  const rings = a ? trace(a) : [];
  known.set(key, rings);
  return rings;
}

function trace({ width, height, minX, minY, maxX, maxY, data }) {
  const w = maxX - minX, h = maxY - minY, W = w + 2;
  if (w < 1 || h < 1) return [];
  // Порог — половина от самого плотного: у полупрозрачного навеса контур тоже есть, у тени — нет.
  let top = 0;
  for (const v of data) if (v > top) top = v;
  if (!top) return [];
  // Поле с пустой каймой: обходу не нужно следить за краями.
  const solid = new Uint8Array(W * (h + 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x] * 2 >= top) solid[(y + 1) * W + x + 1] = 1;
  // Тонкие хвосты долой: остаётся то, где помещается квадрат 3 на 3 (у края картинки — до края).
  const full = (x, y) => solid[Math.min(h, Math.max(1, y)) * W + Math.min(w, Math.max(1, x))];
  const core = new Uint8Array(solid.length), body = new Uint8Array(solid.length);
  const around = (x, y, test) => {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (test(x + i, y + j)) return true;
    return false;
  };
  for (let y = 1; y <= h; y++) for (let x = 1; x <= w; x++) if (!around(x, y, (i, j) => !full(i, j))) core[y * W + x] = 1;
  for (let y = 1; y <= h; y++) for (let x = 1; x <= w; x++) if (around(x, y, (i, j) => core[j * W + i])) body[y * W + x] = 1;

  // Рёбра между полным и пустым, полное справа: вправо, вниз, влево, вверх.
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const at = (x, y) => body[y * W + x];
  const edge = (x, y, d) => d === 0 ? at(x, y) && !at(x, y - 1) : d === 1 ? at(x - 1, y) && !at(x, y)
    : d === 2 ? at(x - 1, y - 1) && !at(x - 1, y) : at(x, y - 1) && !at(x - 1, y - 1);
  const seen = new Uint8Array(W * (h + 2));
  const rings = [];
  for (let y = 1; y <= h; y++) {
    for (let x = 1; x <= w; x++) {
      // Кольцо замкнуто, значит, где-то идёт вправо: с такого ребра и начинаем.
      if (!edge(x, y, 0) || seen[y * W + x]) continue;
      const pts = [];
      let cx = x, cy = y, d = 0, last = -1;
      do {
        if (d === 0) seen[cy * W + cx] = 1;
        if (d !== last) pts.push([cx, cy]);
        last = d;
        cx += DX[d];
        cy += DY[d];
        // В углу, где клетки сходятся наискось, держаться своей: сперва направо.
        d = [(d + 1) % 4, d, (d + 3) % 4].find((n) => edge(cx, cy, n)) ?? d;
      } while (cx !== x || cy !== y || d !== 0);
      rings.push({ pts, area: areaOf(pts) });
    }
  }
  const least = Math.max(0, ...rings.map((r) => r.area)) / 100;
  return rings.filter((r) => Math.abs(r.area) > least).map((r) => ({
    points: simplify(r.pts).flatMap(([x, y]) => [(x - 1 + minX) / width, (y - 1 + minY) / height]),
    hole: r.area < 0
  })).filter((r) => r.points.length >= 6);
}

/** Площадь со знаком: наружные кольца — с плюсом, просветы — с минусом. */
function areaOf(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return s / 2;
}

/** Кольцо без лесенки точек: лишние ближе `tol` к прямой убраны (Дуглас — Пекер). */
function simplify(pts, tol = 1.1) {
  const off = (p, a) => Math.hypot(p[0] - a[0], p[1] - a[1]);
  const far = (list, a) => list.reduce((m, p, i) => off(p, a) > off(list[m], a) ? i : m, 0);
  // Кольцо режем в двух дальних друг от друга точках: они точно углы.
  const i0 = far(pts, pts[0]), ring = [...pts.slice(i0), ...pts.slice(0, i0 + 1)];
  const mid = far(ring, ring[0]);
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[mid] = 1;
  const jobs = [[0, mid], [mid, ring.length - 1]];
  while (jobs.length) {
    const [a, b] = jobs.pop();
    const [ax, ay] = ring[a], dx = ring[b][0] - ax, dy = ring[b][1] - ay, len = Math.hypot(dx, dy) || 1;
    let best = tol, at = -1;
    for (let i = a + 1; i < b; i++) {
      const dist = Math.abs((ring[i][0] - ax) * dy - (ring[i][1] - ay) * dx) / len;
      if (dist > best) { best = dist; at = i; }
    }
    if (at < 0) continue;
    keep[at] = 1;
    jobs.push([a, at], [at, b]);
  }
  return ring.filter((_p, i) => keep[i]);
}

/** Точки чуть снаружи крыши вдоль каждой стены (и внутрь дворов): видна хоть
 * одна — видна крыша. Шаг — полклетки, но не меньше точки на сторону. */
function rimOf(rings) {
  const g = canvas.grid.size;
  const out = g * RIM_OUT;
  const pts = [];
  for (const { pts: ring } of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1) continue;
      const [nx, ny] = [(b.y - a.y) / len, -(b.x - a.x) / len];
      const steps = Math.max(1, Math.ceil(len / (g / 2)));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const q = { x: p.x + nx * out, y: p.y + ny * out };
        pts.push(inRings(rings, q) ? { x: p.x - nx * out, y: p.y - ny * out } : q);
      }
    }
  }
  return pts;
}

/** Контур крыши на сцене, её край и рамка; считаем заново, только когда тайл
 * сдвинули, повернули, растянули или сменили пометку. */
const shapes = new WeakMap();
function shapeOf(tile) {
  const d = tile.document;
  const s = d.shape ?? d, m = tile.mesh, tex = m.texture;
  const sig = [s.x, s.y, d.width, d.height, s.rotation ?? d.rotation, m.scale.x, m.scale.y, tex?.valid && tex.baseTexture.uid].join(",");
  const own = d.flags?.[MODULE_ID]?.outline;
  const old = shapes.get(tile);
  if (old?.sig === sig && old.own === own) return old;
  let list = Array.isArray(own) ? own.filter((r) => r?.points?.length >= 6) : [];
  const picture = !list.length;
  if (picture && tex?.valid) list = silhouette(tex);
  const at = placer(tile, picture);
  const rings = list.map((r) => {
    const pts = [];
    for (let i = 0; i + 1 < r.points.length; i += 2) pts.push(at(r.points[i], r.points[i + 1]));
    return { pts, hole: !!r.hole };
  });
  // Картинка пуста или ещё не загружена: крыши нет.
  if (!rings.length) {
    const none = { sig, own, rings, rim: [], parts: [], box: new PIXI.Rectangle(), inner: [], last: 0 };
    shapes.set(tile, none);
    return none;
  }
  const all = rings.flatMap((r) => r.pts);
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const pad = canvas.grid.size;
  const box = new PIXI.Rectangle(Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad);
  // Точки под крышей — сеткой по рамке: по ним видно, открыта ли над ней поверхность.
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const inner = [];
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < 5; i++) {
      const q = { x: x0 + ((i + 0.5) / 5) * (x1 - x0), y: y0 + ((j + 0.5) / 5) * (y1 - y0) };
      if (inRings(rings, q)) inner.push(q);
    }
  }
  // Край — вразбивку: хватает одной видной точки, и соседние подряд мало что добавляют.
  const edge = rimOf(rings), n = Math.ceil(edge.length / 8);
  const rim = Array.from({ length: n }, (_, i) => edge.filter((_p, k) => k % n === i)).flat();
  // Что рисовать в маску: каждое внешнее кольцо со своими дворами-дырами.
  const flat = (r) => r.pts.flatMap((p) => [p.x, p.y]);
  const holes = rings.filter((r) => r.hole);
  const parts = rings.filter((r) => !r.hole).map((outer) => ({ outer: flat(outer), holes: holes.filter((h) => inRings([outer], h.pts[0])).map(flat) }));
  const shape = { sig, own, rings, rim, parts, box, inner, last: 0 };
  shapes.set(tile, shape);
  return shape;
}

/** Сколько точек крыши лежит под поверхностью Foundry 14 (область с поведением
 * «поверхность»). Поверхность прячет тайлы с режимом SURFACE на своей высоте и выше. */
function under(tile, s) {
  const sh = shapeOf(tile);
  if (s.elevation > tile.document.elevation || !s.region.bounds.intersects(sh.box)) return 0;
  const tree = s.region.polygonTree;
  let hit = 0;
  for (const q of sh.inner) if (tree.testPoint(q)) hit++;
  return hit;
}

/** Крыша открыта: растаяла над фишкой (`occluded`) или спрятана открытой
 * поверхностью — фишка под ней, а у Мастера ещё мышь над ней или зажат Alt.
 * Открытую крышу в поле зрения не дорисовываем: на её месте комната, а не черепица. */
export const opened = (tile) => !!tile.occluded || uncovered(tile);

/** Тайл спрятан открытой поверхностью. */
export function uncovered(tile) {
  const surface = CONST.OCCLUSION_MODES?.SURFACE ?? 2;
  if (!(tile.mesh.occlusionMode & surface)) return false;
  const open = canvas.masks?.occlusion?.occludedSurfaces;
  if (!open?.size) return false;
  const need = shapeOf(tile).inner.length;
  if (!need) return false;
  let hit = 0;
  for (const s of open) {
    hit += under(tile, s);
    // Больше половины крыши под открытыми поверхностями: соседская задела бы лишь край.
    if (hit * 2 > need) return true;
  }
  return false;
}

/** С полем зрения фишки крыша открывается только над фишкой. По Alt и под мышью
 * (так открывает поверхности ядро) крыша пропадала бы у игрока, а на старых сценах,
 * где туман успел запомнить дома целиком, видна была бы и комната. Мастер без поля
 * зрения открывает крыши как в ядре. */
function keepTokenOpened(open) {
  const removed = [];
  if (!on() || !open.size || !canvas.effects.visionSources.some((s) => s.active)) return removed;
  const tiles = roofs().filter((t) => !handled(t));
  if (!tiles.length) return removed;
  const tokens = canvas.tokens._getOccludableTokens?.() ?? [];
  for (const s of [...open]) {
    if (!tiles.some((t) => under(t, s) * 2 > shapeOf(t).inner.length)) continue;
    const tree = s.region.polygonTree;
    const below = tokens.some((t) => t.document.elevation < s.elevation && t.bounds.intersects(s.region.bounds) && t.document.getOcclusionTestPoints().some((p) => tree.testPoint(p)));
    if (!below && open.delete(s)) removed.push(s);
  }
  return removed;
}

/** Точка сцены под крышей (по контуру, дворы — снаружи). */
function inside(sh, p) {
  return sh.box.contains(p.x, p.y) && inRings(sh.rings, p);
}

/**
 * Видит ли точку земли хоть один из токенов — быстро: `testVisibility` ядра заводит запись на
 * каждую точку, а модули зрения (vision-5e) прогоняют по ней все виды чувств, и так каждый
 * кадр шага. Видно то же, что ядро рисует в маску: круг зрения, а дальше него — освещённое.
 * Проверка — своя на каждую крышу (`box`): лампы, чей свет до неё не достаёт, не спрашиваем.
 */
function spotter(sources) {
  const level = canvas.level, elevation = level?.elevation.base ?? 0;
  const lamps = canvas.effects.lightSources.filter((l) => l.active && l.data.vision);
  const Mode = foundry.canvas.perception.DetectionMode;
  // С другой высоты взгляд упирается ещё и в полы с потолками — это спросить у ядра.
  const blocked = (s, point) => s.origin.elevation !== elevation && Mode._testCollision(s, { point, level }, s.los);
  // Общий свет сцены — тоже источник, но без рамки и с проверкой темноты: его не отсеиваем.
  const sun = canvas.environment.globalLightSource;
  const lights = canvas.effects.lightSources.filter((l) => l.active && l !== sun);
  const frame = (l) => l.shape?.bounds ?? l.shape?.getBounds?.();
  const reaches = (l, box) => frame(l)?.intersects(box) ?? true;
  return (box) => {
    const near = new Set(lights.filter((l) => reaches(l, box)));
    const condition = (l) => l === sun || near.has(l);
    const inLight = (point) => {
      if (!sun.active && !near.some((l) => frame(l)?.contains(point.x, point.y) ?? true)) return false;
      return canvas.effects.testInsideLight(point, { condition });
    };
    const seers = lamps.filter((l) => reaches(l, box));
    return (p) => sees(p, seers, inLight);
  };
  function sees({ x, y }, seers, inLight) {
    const point = { x, y, elevation };
    let lit = null;
    for (const s of sources) {
      if (s.radius > 0 && s.shape.contains(x, y) && !blocked(s, point)) return true;
      if (lit === false || !(s.lightRadius > 0) || !s.light.contains(x, y)) continue;
      lit ??= inLight(point);
      if (lit && !blocked(s, point)) return true;
    }
    return seers.some((l) => l.testPoint(point));
  }
}

/** Виден ли край крыши. Точка, видная в прошлый раз, обычно видна и теперь — с неё и начать. */
function rimSeen(sh, sees) {
  const { rim, last } = sh;
  for (let i = 0; i < rim.length; i++) {
    const k = (last + i) % rim.length;
    if (!sees(rim[k])) continue;
    sh.last = k;
    return true;
  }
  return false;
}

/** Крыша в маску видимости. */
function drawRoof(sight, parts) {
  for (const { outer, holes } of parts) {
    sight.drawPolygon(outer);
    if (!holes.length) continue;
    sight.beginHole();
    for (const h of holes) sight.drawPolygon(h);
    sight.endHole();
  }
}

/** Имя рисунка с крышами, что помнятся в тумане. */
const MEMORY = `${MODULE_ID}.roofs`;

/** Сколько раз менялось разведанное: Foundry снимает его с видеокарты не чаще двух раз в секунду. */
let exploredTimes = 0;

/** Разведана ли улица у края крыши. Да — это надолго: пока туман не сбросят (тогда он новый).
 * Нет — до следующей перемены в разведанном: спрашивать каждый кадр шага долго и незачем. */
function rimKnown(sh) {
  const fog = canvas.fog.sprite;
  if (sh.fog === fog) return true;
  if (sh.unknown === fog && sh.asked === exploredTimes) return false;
  if (sh.rim.some((p) => canvas.fog.isPointExplored(p))) {
    sh.fog = fog;
    return true;
  }
  sh.unknown = fog;
  sh.asked = exploredTimes;
  return false;
}

/**
 * Закрытые крыши у разведанных улиц — в разведанное, но только на экране: в сам туман,
 * который хранит Foundry, они не попадают, и открытая крыша не показывает чужую комнату.
 */
function remember(group = canvas.visibility) {
  const box = group?.explored;
  if (!box || box.destroyed) return;
  let g = box.children.find((c) => c.name === MEMORY);
  if (!g) {
    g = box.addChild(new PIXI.LegacyGraphics());
    g.name = MEMORY;
    g.blendMode = PIXI.BLEND_MODES.MAX_COLOR;
  }
  g.clear();
  if (!on() || !canvas.fog.fogExploration || !canvas.fog.tokenVision) return;
  g.beginFill(0xFF0000);
  for (const tile of roofs()) {
    if (handled(tile) || opened(tile)) continue;
    const sh = shapeOf(tile);
    if (rimKnown(sh)) drawRoof(g, sh.parts);
  }
  g.endFill();
}

function drawSeenRoofs(group) {
  shut = null;
  remember(group);
  // «Предпросмотр» взгляда Foundry показывает, но в разведанное не пишет.
  const sight = group.vision?.sight?.preview;
  if (!sight || !on()) return;
  const sources = [...canvas.effects.visionSources].filter((s) => s.active && !s.isPreview && !s.isBlinded);
  if (!sources.length) return;
  const reach = sources.map((s) => s.los?.bounds ?? s.los?.getBounds?.()).filter(Boolean);
  const eyes = spotter(sources);
  for (const tile of roofs()) {
    if (handled(tile) || opened(tile)) continue;
    const sh = shapeOf(tile);
    // Крыша далеко за линией взгляда всех токенов — край не проверяем.
    if (reach.length && !reach.some((b) => b.intersects(sh.box))) continue;
    if (rimSeen(sh, eyes(sh.box))) drawRoof(sight, sh.parts);
  }
}

/** Закрытые крыши — высота и контур: Foundry спрашивает о каждой двери подряд, список на всех один в кадр. */
let shut = null, shutAt = -1;
function closedRoofs() {
  const now = canvas.app.ticker.lastTime;
  if (!shut || shutAt !== now) {
    shut = roofs().filter((t) => !opened(t)).map((t) => ({ elevation: t.document.elevation, shape: shapeOf(t) }));
    shutAt = now;
  }
  return shut;
}

/** Обе стороны двери (на полклетки от неё) под непрозрачной крышей, что выше её пола. */
function underRoof(wall) {
  const floor = floorOf(wall.document);
  const list = closedRoofs().filter((roof) => roof.elevation > floor);
  if (!list.length) return false;
  const [x, y] = wall.midpoint;
  const ray = wall.toRay();
  const len = Math.hypot(ray.dx, ray.dy) || 1;
  const off = canvas.grid.size / 2;
  const [nx, ny] = [(-ray.dy / len) * off, (ray.dx / len) * off];
  const covered = (p) => list.some((roof) => inside(roof.shape, p));
  return covered({ x: x + nx, y: y + ny }) && covered({ x: x - nx, y: y - ny });
}

// Растворилась крыша или вернулась — маску и значки надо пересчитать.
let lastState = "";
function roofState() {
  if (!on()) return "";
  return roofs().map((t) => (opened(t) ? "1" : "0")).join("");
}
function watchOcclusion() {
  const state = roofState();
  if (state === lastState) return;
  lastState = state;
  canvas.perception.update({ refreshVision: true });
}

/** Поверхности, что `keepTokenOpened` убрал в прошлый раз. */
let removed = [];

/** Поверхности открылись или закрылись (Alt, мышь, фишка) — поле зрения
 * пересчитать в том же проходе: до следующей проверки по таймеру открытая крыша
 * оставалась бы дорисованной в нём, и игрок на миг видел бы дом насквозь. */
function watchSurfaces() {
  const mask = foundry.canvas.layers?.CanvasOcclusionMask?.prototype;
  const base = mask?._updateOccludedSurfaces;
  if (!base) return;
  mask._updateOccludedSurfaces = function (flags, ...rest) {
    // Ядро сравнивает «было — стало»: вернуть убранное нами, иначе каждый раз — новый расчёт света.
    for (const s of removed) this.occludedSurfaces.add(s);
    const out = base.call(this, flags, ...rest);
    try {
      removed = keepTokenOpened(this.occludedSurfaces);
      const state = roofState();
      if (state !== lastState) {
        lastState = state;
        if (flags) flags.refreshVision = true;
      }
    } catch {
      // Проверка по таймеру остаётся.
    }
    return out;
  };
}

/**
 * Пол этажа, к которому принадлежит стена: низ самого нижнего из её уровней.
 * Стена без уровней (или сцена без них) — на земле, 0.
 */
function floorOf(doc) {
  const scene = doc?.parent;
  let floor = Infinity;
  for (const id of doc?.levels ?? []) {
    const e = scene?.levels?.get(id)?.elevation;
    const base = e?.base ?? e?.bottom;
    if (Number.isFinite(base)) floor = Math.min(floor, base);
  }
  return Number.isFinite(floor) ? floor : 0;
}

/**
 * Створка двери — на пол своего этажа, поверх тайлов этой высоты (пол бывает и из них)
 * и под токенами. Раньше всегда на 0: на верхнем этаже створка уходила под его картинку
 * и дверь казалась нарисованной.
 */
function sinkDoor(mesh) {
  if (!on()) return;
  const floor = floorOf(mesh.object?.document);
  mesh.sortLayer = TILES;
  for (const pos of [mesh._closedPosition, mesh._animatedPosition]) {
    if (!pos) continue;
    pos.elevation = floor;
    pos.sort = Infinity;
  }
  mesh.elevation = floor;
  mesh.sort = Infinity;
}

/** Модуль включили или выключили: створки и поле зрения — заново. */
export function rebuildRoofs() {
  if (!canvas.ready) return;
  for (const wall of canvas.walls.placeables) {
    for (const mesh of wall.doorMeshes ?? []) if (!mesh.destroyed) mesh.initialize(wall.document.animation);
  }
  canvas.primary.sortDirty = true;
  shut = null;
  lastState = roofState();
  canvas.perception.update({ refreshVision: true, refreshOcclusion: true });
}

export function registerRoofs() {
  // Положение створки считает `initialize` — и при создании, и при правке стены.
  const DoorMesh = foundry.canvas.containers.DoorMesh;
  const init = DoorMesh?.prototype.initialize;
  if (init) {
    DoorMesh.prototype.initialize = function (...args) {
      const out = init.apply(this, args);
      sinkDoor(this);
      return out;
    };
    // Открытую «опускающуюся» дверь ядро после анимации кладёт на высоту 0 — тоже на пол этажа.
    const refresh = DoorMesh.prototype.refresh;
    DoorMesh.prototype.refresh = function (...args) {
      if (on() && this._animatedPosition?.elevation === 0) this._animatedPosition.elevation = floorOf(this.object?.document);
      return refresh.apply(this, args);
    };
  }

  Hooks.on("visibilityRefresh", drawSeenRoofs);
  Hooks.on("canvasReady", () => { lastState = ""; removed = []; shut = null; exploredTimes++; });
  // Разведали улицу — у неё помнятся и крыши.
  Hooks.once("canvasReady", () => canvas.fog.addEventListener("explored", () => {
    exploredTimes++;
    if (canvas.ready) remember();
  }));
  watchSurfaces();

  const DoorControl = foundry.canvas.containers.DoorControl;
  const base = Object.getOwnPropertyDescriptor(DoorControl.prototype, "isVisible");
  if (base?.get) {
    Object.defineProperty(DoorControl.prototype, "isVisible", {
      configurable: true,
      get() {
        if (!base.get.call(this)) return false;
        if (!on() || canvas.walls?.active) return true;
        try {
          return !underRoof(this.wall);
        } catch {
          return true;
        }
      }
    });
  }

  // Тикер у приложения один на все сцены — вешаем раз.
  let acc = 0;
  Hooks.once("canvasReady", () => {
    canvas.app.ticker.add(() => {
      acc += canvas.app.ticker.deltaMS;
      if (acc < 200) return;
      acc = 0;
      if (canvas.ready) watchOcclusion();
    });
  });
}
