// Картинка пола этажа для шейдеров: вода её преломляет, у лавы светятся её трещины, токен
// в глубокой воде закрыт ею же.

import { floorPicture, isUpper } from "./tiles.js";

/**
 * Картинка пола уровня: текстура фона, как она лежит на сцене (сдвиг, размер, поворот,
 * отражение) и её оттенок. Нет фона (Boundless, сцена без картинки) или не загружен —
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
