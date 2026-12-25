// Картинка пола этажа для шейдеров: вода её преломляет, у лавы светятся её трещины, токен
// в глубокой воде закрыт ею же.

import { floorPicture, isUpper } from "./tiles.js";

/**
 * Картинка пола уровня: текстура фона, как она лежит на сцене (сдвиг, размер, поворот,
 * отражение) и её оттенок. Нет фона (Boundless — см. FloorUnder, сцена без картинки) или не загружен —
 * `uHasMap` 0, шейдер обходится без неё.
 */
export function floorUniforms(level) {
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

/** Видимые куски пола Boundless в квадрате, снизу вверх: пол этажа и то, что видно сквозь него. */
function boundlessPieces(level, left, top, side) {
  const B = globalThis.Boundless, floor = level?.elevation?.base ?? 0;
  if (!B?.active || !canvas.scene?.flags?.boundless?.enabled) return [];
  return [...(B.tilesByKey?.values() ?? [])]
    .filter(({ channel, mesh: m, x0, y0, sizePx }) => x0 < left + side && x0 + sizePx > left && y0 < top + side && y0 + sizePx > top
      && channel !== "fg" && m && !m.destroyed && m.visible && m.texture?.valid && m.elevation <= floor)
    .sort((a, b) => a.mesh.elevation - b.mesh.elevation || a.mesh.sort - b.mesh.sort);
}

/**
 * Пол под одним токеном в сцене Boundless: там картинка карты разрезана на куски, и нужные
 * складываем в свою маленькую. Перерисовываем, когда токен ушёл на полклетки или сменились куски.
 */
export class FloorUnder {
  #key = "";
  #rt = null;

  /** Положить пол под `mesh` в юниформы `u`. Кусков нет (ещё грузятся) — остаётся, что было. */
  update(u, mesh, { x, y }) {
    const step = canvas.grid.size / 2, half = (Math.ceil(Math.hypot(mesh.width, mesh.height) / 2 / step) + 1) * step;
    const left = Math.round(x / step) * step - half, top = Math.round(y / step) * step - half, side = half * 2;
    const under = boundlessPieces(canvas.level, left, top, side);
    if (!under.length) return;
    const key = [left, top, side, ...under.map((e) => `${e.key}:${e.mesh.texture.baseTexture.uid}:${e.mesh.tint}`)].join();
    if (key === this.#key) return;
    this.#key = key;
    const px = Math.min(512, Math.ceil(side)), scale = px / side;
    this.#rt ??= PIXI.RenderTexture.create({ width: px, height: px, scaleMode: PIXI.SCALE_MODES.LINEAR });
    if (this.#rt.width !== px) this.#rt.resize(px, px);
    const all = new PIXI.Container();
    for (const { x0, y0, mesh: m } of under) {
      const s = all.addChild(new PIXI.Sprite(m.texture));
      s.position.set((x0 - left) * scale, (y0 - top) * scale);
      s.width = m.width * scale;
      s.height = m.height * scale;
      s.tint = m.tint;
    }
    canvas.app.renderer.render(all, { renderTexture: this.#rt, clear: true });
    all.destroy({ children: true });
    u.uMap = this.#rt;
    u.uMapMat = new PIXI.Matrix(1 / side, 0, 0, 1 / side, -left / side, -top / side);
    u.uHasMap = 1;
  }

  destroy() {
    this.#rt?.destroy(true);
    this.#rt = null;
  }
}
