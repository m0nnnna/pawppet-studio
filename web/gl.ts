import { backToFront, type Drawn } from "../src/model/deform.ts";
import type { Model } from "../src/model/format.ts";
import { roomAround } from "../src/model/room.ts";

const VERTEX = `#version 300 es
in vec2 at; in vec2 uv; uniform vec2 size, corner; uniform float up; out vec2 where;
void main() { where = uv; vec2 p = (at + corner) / size * 2.0 - 1.0; gl_Position = vec4(p.x, p.y * up, 0, 1); }`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 where; uniform sampler2D own, first, mask, second; uniform vec2 amounts; uniform float opacity; uniform bool clipped; uniform vec2 pixels; out vec4 color;
void main() {
  color = texture(own, where) * (1.0 - amounts.x - amounts.y) + texture(first, where) * amounts.x + texture(second, where) * amounts.y;
  color *= opacity;
  if (clipped) color *= texture(mask, gl_FragCoord.xy / pixels).a;
}`;

export type Images = Map<string, ImageBitmap>;
export type Renderer = {
  draw(drawn: Drawn[]): void;
  /** The same character in other clothes. Only pictures that are not on the graphics card yet are sent there, or he would stand still for a moment. */
  change(model: Model, images: Images): void;
  dispose(): void;
};

/** Draws the model like `src/studio/render.ts`, but on the graphics card. Colours are premultiplied throughout. */
export function createRenderer(canvas: HTMLCanvasElement, model: Model, images: Images): Renderer {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error("This browser cannot draw the model, because WebGL 2 is turned off.");
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.bindAttribLocation(program, 0, "at");
  gl.bindAttribLocation(program, 1, "uv");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Could not set up drawing: ${gl.getProgramInfoLog(program)}`);
  gl.useProgram(program);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = { size: at("size"), corner: at("corner"), up: at("up"), amounts: at("amounts"), clipped: at("clipped"), opacity: at("opacity"), pixels: at("pixels") };
  for (const [unit, name] of ["own", "first", "mask", "second"].entries()) gl.uniform1i(at(name), unit);
  let corner: [number, number] = [0, 0];
  const settle = (model: Model) => {
    const room = roomAround(model);
    corner = [room.left, room.top];
    gl.uniform2f(uniforms.size, room.width, room.height);
    gl.uniform2f(uniforms.corner, room.left, room.top);
  };
  settle(model);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const smooth = (min: number) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const send = (image: ImageBitmap) => {
    gl.activeTexture(gl.TEXTURE0);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    smooth(gl.LINEAR_MIPMAP_LINEAR);
    return texture;
  };
  let sent = new Map([...images.values()].map((image) => [image, send(image)] as const));
  const named = (images: Images) => new Map([...images].map(([id, image]) => [id, sent.get(image)!] as const));
  let textures = named(images);
  const shapes = (model: Model) => new Map(model.parts.map((part) => {
    const vao = gl.createVertexArray(), moving = gl.createBuffer(), fixed = [gl.createBuffer(), gl.createBuffer()];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, moving);
    gl.bufferData(gl.ARRAY_BUFFER, part.mesh.vertices.length * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, fixed[0]);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(part.mesh.uvs), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fixed[1]);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(part.mesh.triangles), gl.STATIC_DRAW);
    return [part.id, { part, vao, buffers: [moving, ...fixed], moving, count: part.mesh.triangles.length }] as const;
  }));
  let parts = shapes(model);
  const drop = () => { for (const { vao, buffers } of parts.values()) { gl.deleteVertexArray(vao); for (const b of buffers) gl.deleteBuffer(b); } };

  // What a clipped part may show through: the other part's shape, drawn on its own.
  const mask = gl.createTexture(), offscreen = gl.createFramebuffer();
  let sized = "";
  const fit = () => {
    if (sized === `${canvas.width}x${canvas.height}`) return;
    sized = `${canvas.width}x${canvas.height}`;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    smooth(gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, offscreen);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mask, 0);
  };
  const show = ({ id, opacity, turns = [] }: Drawn, plain: boolean) => {
    const { vao, count } = parts.get(id)!, own = textures.get(id)!;
    const [first, second] = [0, 1].map((i) => {
      const texture = !plain && turns[i] && textures.get(`${id}@${turns[i].side}`);
      return texture ? { texture, amount: turns[i].amount } : { texture: own, amount: 0 };
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, own);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, first.texture);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, second.texture);
    gl.uniform2f(uniforms.amounts, first.amount, second.amount);
    gl.uniform1f(uniforms.opacity, plain ? 1 : opacity);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
  };

  return {
    draw(drawn) {
      if (!canvas.width || !canvas.height) return;
      // Models share the canvas, so another one may have been set up since.
      gl.useProgram(program);
      fit();
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.pixels, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      const byId = new Map(drawn.map((d) => [d.id, d]));
      const cutTo = new Set(drawn.map((d) => d.opacity && parts.get(d.id)!.part.clipTo));
      for (const d of drawn) {
        if (!d.opacity && !cutTo.has(d.id)) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, parts.get(d.id)!.moving);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, d.vertices);
      }
      const screen = () => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.uniform1f(uniforms.up, -1); // the canvas counts down, WebGL counts up
      };
      screen();
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const d of backToFront(drawn)) {
        if (!d.opacity) continue;
        const { clipTo, shade } = parts.get(d.id)!.part, shape = byId.get(clipTo ?? "");
        // A shadow shows where the hair above it is, moved a little. All of that hair makes one shape, so that no lock darkens it twice.
        const shapes = shade ? shade.of.flatMap((id) => byId.get(id) ?? []).filter((s) => s.opacity) : shape ? [shape] : [];
        if (shade && !shapes.length) continue;
        if (shapes.length) {
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, null); // it cannot be read while it is being drawn
          gl.bindFramebuffer(gl.FRAMEBUFFER, offscreen);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.uniform1i(uniforms.clipped, 0);
          if (shade) gl.uniform2f(uniforms.corner, corner[0] + shade.by[0], corner[1] + shade.by[1]);
          for (const one of shapes) show(one, true);
          if (shade) gl.uniform2f(uniforms.corner, ...corner);
          screen();
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, mask);
        }
        gl.uniform1i(uniforms.clipped, shapes.length ? 1 : 0);
        show(d, false);
      }
    },
    change(model, images) {
      gl.useProgram(program);
      settle(model);
      const wanted = new Set(images.values()), before = sent;
      sent = new Map([...wanted].map((image) => [image, before.get(image) ?? send(image)] as const));
      for (const [image, texture] of before) if (!wanted.has(image)) gl.deleteTexture(texture);
      textures = named(images);
      drop();
      parts = shapes(model);
    },
    dispose() {
      for (const t of sent.values()) gl.deleteTexture(t);
      drop();
      gl.deleteTexture(mask);
      gl.deleteFramebuffer(offscreen);
      gl.deleteProgram(program);
    },
  };
}
