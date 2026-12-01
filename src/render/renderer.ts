// GPU renderer. Every shape on screen (tower, enemies, projectiles, range
// ring) is one "instance" of the same quad, drawn in a single WebGL2 draw
// call. The fragment shader cuts each quad into its shape with signed
// distance functions, so edges stay crisp at any zoom with no textures.

const VERT = `#version 300 es
layout(location=0) in vec2 a_corner;
layout(location=1) in vec4 a_inst;   // x, y, size, rotation
layout(location=2) in vec4 a_color;  // rgba (normalized bytes)
layout(location=3) in float a_shape;
uniform vec2 u_center;   // world-to-screen offset in pixels
uniform float u_scale;   // pixels per world unit
uniform vec2 u_viewport; // canvas size in pixels
out vec2 v_local;
out vec4 v_color;
flat out int v_shape;
void main() {
  float c = cos(a_inst.w), s = sin(a_inst.w);
  vec2 local = a_corner;
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 px = u_center + (a_inst.xy + rotated * a_inst.z) * u_scale;
  vec2 clip = px / u_viewport * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_local = local;
  v_color = a_color;
  v_shape = int(a_shape + 0.5);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_local;
in vec4 v_color;
flat in int v_shape;
out vec4 o_color;

float sdBox(vec2 p, float b) {
  vec2 d = abs(p) - vec2(b);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float sdTri(vec2 p, float r) {
  const float k = 1.7320508;
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
  p.x -= clamp(p.x, -2.0 * r, 0.0);
  return -length(p) * sign(p.y);
}
float sdHex(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}

void main() {
  vec2 p = v_local;
  float d;
  if (v_shape == 0) d = length(p) - 0.95;
  else if (v_shape == 1) d = sdBox(p, 0.8);
  else if (v_shape == 2) d = sdTri(vec2(-p.y, p.x), 0.85); // points along +x
  else if (v_shape == 3) d = sdHex(p, 0.85);
  else {
    float w = fwidth(length(p)) * 1.2;
    d = abs(length(p) - 0.98) - w;
  }
  float aa = fwidth(d);
  float a = clamp(0.5 - d / aa, 0.0, 1.0) * v_color.a;
  if (a <= 0.0) discard;
  o_color = vec4(v_color.rgb * a, a);
}`;

const FLOATS_PER_INSTANCE = 6; // x, y, size, rot, color(u32), shape
const BYTES_PER_INSTANCE = FLOATS_PER_INSTANCE * 4;

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private instanceBuffer: WebGLBuffer;
  private vao: WebGLVertexArrayObject;
  private uCenter: WebGLUniformLocation;
  private uScale: WebGLUniformLocation;
  private uViewport: WebGLUniformLocation;

  private capacity = 0;
  private f32 = new Float32Array(0);
  private u32 = new Uint32Array(0);
  count = 0;

  /** Camera, in device pixels. */
  centerX = 0;
  centerY = 0;
  scale = 1;
  width = 1;
  height = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;

    this.program = link(gl, VERT, FRAG);
    this.uCenter = gl.getUniformLocation(this.program, 'u_center')!;
    this.uScale = gl.getUniformLocation(this.program, 'u_scale')!;
    this.uViewport = gl.getUniformLocation(this.program, 'u_viewport')!;

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);

    const quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instanceBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, BYTES_PER_INSTANCE, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, BYTES_PER_INSTANCE, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, BYTES_PER_INSTANCE, 20);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    this.ensure(4096);
  }

  private ensure(n: number) {
    if (n <= this.capacity) return;
    let cap = Math.max(this.capacity, 4096);
    while (cap < n) cap *= 2;
    const buf = new ArrayBuffer(cap * BYTES_PER_INSTANCE);
    const f32 = new Float32Array(buf);
    f32.set(this.f32.subarray(0, this.count * FLOATS_PER_INSTANCE));
    this.f32 = f32;
    this.u32 = new Uint32Array(buf);
    this.capacity = cap;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, buf.byteLength, gl.DYNAMIC_DRAW);
  }

  /** Match the canvas to its on-screen size at full device resolution. */
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(this.canvas.clientWidth * dpr);
    const h = Math.round(this.canvas.clientHeight * dpr);
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.width = w;
    this.height = h;
  }

  begin() {
    this.count = 0;
  }

  /** color is 0xRRGGBB, alpha 0..1 */
  push(x: number, y: number, size: number, rot: number, color: number, alpha: number, shape: number) {
    if (this.count >= this.capacity) this.ensure(this.count + 1);
    const o = this.count * FLOATS_PER_INSTANCE;
    const f = this.f32;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = size;
    f[o + 3] = rot;
    // Bytes are read in memory order (little endian): R, G, B, A.
    const r = (color >> 16) & 255;
    const g = (color >> 8) & 255;
    const b = color & 255;
    const a = Math.round(alpha * 255);
    this.u32[o + 4] = (a << 24) | (b << 16) | (g << 8) | r;
    f[o + 5] = shape;
    this.count++;
  }

  end(background: number) {
    const gl = this.gl;
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(((background >> 16) & 255) / 255, ((background >> 8) & 255) / 255, (background & 255) / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.count === 0) return;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.program);
    gl.uniform2f(this.uCenter, this.centerX, this.centerY);
    gl.uniform1f(this.uScale, this.scale);
    gl.uniform2f(this.uViewport, this.width, this.height);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.f32, 0, this.count * FLOATS_PER_INSTANCE);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.bindVertexArray(null);
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader error');
  return sh;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error');
  return p;
}
