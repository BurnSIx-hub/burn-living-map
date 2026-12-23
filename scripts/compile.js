// Сборка шейдеров в фоне. Большой шейдер (вода, пожар, нора) Windows собирает секунды, а PixiJS
// ждёт сборку на первом же кадре — и игра висла. Собираем такой заранее сами: браузер делает
// это в стороне, а когда PixiJS потом просит то же самое, берёт готовое.
//
// Готовое находится, только если тексты те же буква в букву. Поэтому шейдеры здесь в формате
// 300 es: к старым PixiJS дописывает своё, да ещё и собирает их дважды.

/** Начатые сборки: текст шейдера → программа, готовые — `null`. */
const jobs = new Map();

/** Собран ли шейдер; первый вызов начинает сборку. Не умеет браузер в фоне (Firefox) — сразу «да». */
export function built(vert, frag) {
  if (jobs.get(frag) === null) return true;
  const gl = canvas.app.renderer.gl;
  const ext = gl.getExtension("KHR_parallel_shader_compile");
  if (!ext) return true;
  let program = jobs.get(frag);
  if (!program) {
    program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text.trim());
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    jobs.set(frag, program);
  }
  if (!gl.isContextLost() && !gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR)) return false;
  // Спросить итог нужно: только после этого браузер кладёт готовое к себе в запас.
  gl.getProgramParameter(program, gl.LINK_STATUS);
  gl.deleteProgram(program);
  jobs.set(frag, null);
  return true;
}

/** Видеодрайвер сбросился: начатые сборки пропали вместе с ним, готовые нужны заново. */
export const forgetBuilt = () => jobs.clear();

/** Дождаться всех `[вершинный, фрагментный]`: собираются они разом, а не по очереди. */
export async function allBuilt(list) {
  while (!list.map(([vert, frag]) => built(vert, frag)).every(Boolean)) await new Promise((r) => setTimeout(r, 30));
}
