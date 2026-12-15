import { hurricaneMesh } from './stormMesh';
import vertexSource from './storm.vert?raw';
import fragmentSource from './storm.frag?raw';

export function stormRenderer(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) return;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  };
  compile(gl.VERTEX_SHADER, vertexSource);
  compile(gl.FRAGMENT_SHADER, fragmentSource);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (import.meta.env.DEV) console.warn(gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return;
  }
  const vao = gl.createVertexArray();
  const vertex = gl.createBuffer(),
    index = gl.createBuffer();
  function dispose() {
    gl.bindVertexArray(null);
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vertex);
    gl.deleteBuffer(index);
    gl.useProgram(null);
    gl.deleteProgram(program);
  }
  if (!vao || !vertex || !index) {
    dispose();
    return;
  }
  const { vertices, indices, solidCount } = hurricaneMesh();
  const count = indices.length;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  for (const [location, size, offset] of [
    [0, 3, 0],
    [1, 3, 3],
    [2, 4, 6],
  ]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 40, offset * 4);
  }
  gl.useProgram(program);
  const lineWidth = gl.getUniformLocation(program, 'lineWidth');
  const scale = gl.getUniformLocation(program, 'scale');
  const camera = gl.getUniformLocation(program, 'camera');
  const time = gl.getUniformLocation(program, 'time');
  const unfold = gl.getUniformLocation(program, 'unfold');
  gl.enable(gl.DEPTH_TEST);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  function draw(t: number, x: number, y: number, still = false) {
    const w = gl.drawingBufferWidth,
      h = gl.drawingBufferHeight;
    const zoom = Math.min(w / 160, h / 145);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(lineWidth, Math.max(2.2 / zoom, 0.56));
    gl.uniform2f(scale, (2 * zoom) / w, (-2 * zoom) / h);
    const phase = still ? 1 : Math.min(1, t / 2.15);
    const open = phase * phase * (3 - 2 * phase);
    gl.uniform1f(unfold, open);
    gl.uniform3f(
      camera,
      open * (-0.49 + 0.18 * t + x * 0.29),
      open * (0.96 + 0.09 * Math.sin(t * 0.31) + y * 0.14),
      open * (-0.21 + x * 0.08 + 0.036 * Math.sin(t * 0.47)),
    );
    gl.uniform1f(time, t);
    gl.drawElements(gl.TRIANGLES, solidCount, gl.UNSIGNED_INT, 0);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.drawElements(gl.TRIANGLES, count - solidCount, gl.UNSIGNED_INT, solidCount * 4);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }
  return { draw, dispose };
}
