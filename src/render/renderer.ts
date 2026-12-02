// GPU renderer. Every shape on screen (tower, enemies, projectiles, effects)
// is one "instance" of the same quad. All of them are drawn in two WebGL2
// draw calls: one normal layer and one additive "glow" layer on top. The
// fragment shader cuts each quad into its shape with signed distance
// functions, so edges stay crisp at any size with no textures.

const VERT = `#version 300 es
layout(location=0) in vec2 a_corner;
layout(location=1) in vec4 a_inst;   // x, y, size, rotation
layout(location=2) in vec4 a_color;  // rgba (normalized bytes)
layout(location=3) in vec2 a_extra;  // shape id, aspect (height / width)
uniform vec2 u_center;   // where world (0,0) lands, in pixels
uniform float u_scale;   // pixels per world unit
uniform vec2 u_viewport; // canvas size in pixels
out vec2 v_local;
out vec4 v_color;
flat out int v_shape;
void main() {
  float c = cos(a_inst.w), s = sin(a_inst.w);
  vec2 local = vec2(a_corner.x, a_corner.y * a_extra.y) * a_inst.z;
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 px = u_center + (a_inst.xy + rotated) * u_scale;
  vec2 clip = px / u_viewport * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_local = a_corner;
  v_color = a_color;
  v_shape = int(a_extra.x + 0.5);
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
  int shape = v_shape & 7;
  bool neon = v_shape >= 8;
  vec3 rgb = v_color.rgb;

  if (shape == 5) {
    // Soft round glow.
    float g = max(0.0, 1.0 - length(p));
    float a = g * g * v_color.a;
    o_color = vec4(rgb * a, a);
    return;
  }

  float d;
  if (shape == 0) d = length(p) - 0.95;
  else if (shape == 1) d = sdBox(p, 0.78);
  else if (shape == 2) d = sdTri(vec2(-p.y, p.x), 0.85); // points along +x
  else if (shape == 3) d = sdHex(p, 0.85);
  else if (shape == 4) d = abs(length(p) - 0.98) - fwidth(length(p)) * 1.1;
  else if (shape == 6) d = max(abs(p.x), abs(p.y)) - 1.0;
  else d = abs(length(p) - 0.9) - 0.08;

  float aa = max(fwidth(d), 1e-4);
  float a = clamp(0.5 - d / aa, 0.0, 1.0) * v_color.a;
  if (a <= 0.0) discard;
  if (neon) {
    // Dark inside, bright rim: reads clearly even when shapes overlap.
    float rim = smoothstep(-0.3, -0.06, d);
    rgb = mix(rgb * 0.42, min(rgb * 1.2, vec3(1.0)), rim);
  }
  o_color = vec4(rgb * a, a);
}`;

const FLOATS = 7; // x, y, size, rot, color(u32), shape, aspect
const BYTES = FLOATS * 4;

class Batch {
  private gl: WebGL2RenderingContext;
  readonly vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private capacity = 0;
  private f32 = new Float32Array(0);
  private u32 = new Uint32Array(0);
  count = 0;

  constructor(gl: WebGL2RenderingContext, quad: WebGLBuffer) {
    this.gl = gl;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, BYTES, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, BYTES, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, BYTES, 20);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
    this.grow(8192);
  }

  private grow(n: number) {
    let cap = Math.max(this.capacity, 8192);
    while (cap < n) cap *= 2;
    const buf = new ArrayBuffer(cap * BYTES);
    const f32 = new Float32Array(buf);
    f32.set(this.f32.subarray(0, this.count * FLOATS));
    this.f32 = f32;
    this.u32 = new Uint32Array(buf);
    this.capacity = cap;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, buf.byteLength, gl.DYNAMIC_DRAW);
  }

  push(x: number, y: number, size: number, rot: number, color: number, alpha: number, shape: number, aspect: number) {
    if (this.count >= this.capacity) this.grow(this.count + 1);
    const o = this.count * FLOATS;
    const f = this.f32;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = size;
    f[o + 3] = rot;
    // Bytes are read in memory order (little endian): R, G, B, A.
    const a = alpha >= 1 ? 255 : alpha <= 0 ? 0 : (alpha * 255) | 0;
    this.u32[o + 4] = ((a << 24) | ((color & 0xff) << 16) | (color & 0xff00) | ((color >> 16) & 0xff)) >>> 0;
    f[o + 5] = shape;
    f[o + 6] = aspect;
    this.count++;
  }

  draw() {
    if (this.count === 0) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.f32, 0, this.count * FLOATS);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.bindVertexArray(null);
  }
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private base: Batch;
  private glowBatch: Batch;
  private uCenter: WebGLUniformLocation;
  private uScale: WebGLUniformLocation;
  private uViewport: WebGLUniformLocation;

  /** Camera, in device pixels. */
  centerX = 0;
  centerY = 0;
  scale = 1;
  width = 1;
  height = 1;
  dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      premultipliedAlpha: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;

    this.program = link(gl, VERT, FRAG);
    this.uCenter = gl.getUniformLocation(this.program, 'u_center')!;
    this.uScale = gl.getUniformLocation(this.program, 'u_scale')!;
    this.uViewport = gl.getUniformLocation(this.program, 'u_viewport')!;

    const quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.base = new Batch(gl, quad);
    this.glowBatch = new Batch(gl, quad);
  }

  /** Match the canvas to its on-screen size at full device resolution. */
  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(this.canvas.clientWidth * this.dpr);
    const h = Math.round(this.canvas.clientHeight * this.dpr);
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.width = w;
    this.height = h;
  }

  begin() {
    this.base.count = 0;
    this.glowBatch.count = 0;
  }

  get instanceCount(): number {
    return this.base.count + this.glowBatch.count;
  }

  /** Normal layer. color is 0xRRGGBB, alpha 0..1, aspect = height / width. */
  push(x: number, y: number, size: number, rot: number, color: number, alpha: number, shape: number, aspect = 1) {
    this.base.push(x, y, size, rot, color, alpha, shape, aspect);
  }

  /** Additive layer, drawn on top: light adds up where shapes overlap. */
  glow(x: number, y: number, size: number, color: number, alpha: number, shape = 5, rot = 0, aspect = 1) {
    this.glowBatch.push(x, y, size, rot, color, alpha, shape, aspect);
  }

  end() {
    const gl = this.gl;
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.BLEND);
    gl.useProgram(this.program);
    gl.uniform2f(this.uCenter, this.centerX, this.centerY);
    gl.uniform1f(this.uScale, this.scale);
    gl.uniform2f(this.uViewport, this.width, this.height);

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.base.draw();
    gl.blendFunc(gl.ONE, gl.ONE);
    this.glowBatch.draw();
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
