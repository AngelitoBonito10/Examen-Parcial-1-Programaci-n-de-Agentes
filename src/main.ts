/// <reference types="@webgpu/types" />
import "./style.css";
import shaderCode from "./shader.wgsl?raw";
import { mat4 } from "./math";

if (!navigator.gpu) {
  throw new Error("WebGPU not supported");
}

const canvas = document.querySelector("#gfx-main") as HTMLCanvasElement;
if (!canvas) throw new Error("Canvas #gfx-main not found");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) throw new Error("No GPU adapter found");

const device = await adapter.requestDevice();

const context = canvas.getContext("webgpu");
if (!context) throw new Error("Could not get WebGPU context");
const gpuContext: GPUCanvasContext = context;

const format = navigator.gpu.getPreferredCanvasFormat();
let depthTexture: GPUTexture | null = null;

function resize() {
  canvas.width = Math.max(1, Math.floor(window.innerWidth * devicePixelRatio));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * devicePixelRatio));

  gpuContext.configure({
    device,
    format,
    alphaMode: "premultiplied",
  });

  depthTexture?.destroy();
  depthTexture = device.createTexture({
    size: [canvas.width, canvas.height],
    format: "depth24plus",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
  });
}
resize();
window.addEventListener("resize", resize);

/**
 * Vertex format: [x, y, z, u, v]
 * 6 faces × 2 triangles × 3 vertices = 36 vertices
 */
const vertices = new Float32Array([
  // Front (+Z)
  -1, -1,  1, 0, 1,
   1, -1,  1, 1, 1,
   1,  1,  1, 1, 0,
  -1, -1,  1, 0, 1,
   1,  1,  1, 1, 0,
  -1,  1,  1, 0, 0,

  // Back (-Z)
   1, -1, -1, 0, 1,
  -1, -1, -1, 1, 1,
  -1,  1, -1, 1, 0,
   1, -1, -1, 0, 1,
  -1,  1, -1, 1, 0,
   1,  1, -1, 0, 0,

  // Left (-X)
  -1, -1, -1, 0, 1,
  -1, -1,  1, 1, 1,
  -1,  1,  1, 1, 0,
  -1, -1, -1, 0, 1,
  -1,  1,  1, 1, 0,
  -1,  1, -1, 0, 0,

  // Right (+X)
   1, -1,  1, 0, 1,
   1, -1, -1, 1, 1,
   1,  1, -1, 1, 0,
   1, -1,  1, 0, 1,
   1,  1, -1, 1, 0,
   1,  1,  1, 0, 0,

  // Top (+Y)
  -1,  1,  1, 0, 1,
   1,  1,  1, 1, 1,
   1,  1, -1, 1, 0,
  -1,  1,  1, 0, 1,
   1,  1, -1, 1, 0,
  -1,  1, -1, 0, 0,

  // Bottom (-Y)
  -1, -1, -1, 0, 1,
   1, -1, -1, 1, 1,
   1, -1,  1, 1, 0,
  -1, -1, -1, 0, 1,
   1, -1,  1, 1, 0,
  -1, -1,  1, 0, 0,
]);

const vertexCount = vertices.length / 5;

const vertexBuffer = device.createBuffer({
  size: vertices.byteLength,
  usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
});
device.queue.writeBuffer(vertexBuffer, 0, vertices);

const shader = device.createShaderModule({
  label: "Textured Cube Shader",
  code: shaderCode,
});

const pipeline = device.createRenderPipeline({
  label: "Textured Cube Pipeline",
  layout: "auto",
  vertex: {
    module: shader,
    entryPoint: "vs_main",
    buffers: [
      {
        arrayStride: 5 * 4, // x,y,z,u,v
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },     // position
          { shaderLocation: 1, offset: 3 * 4, format: "float32x2" }, // uv
        ],
      },
    ],
  },
  fragment: {
    module: shader,
    entryPoint: "fs_main",
    targets: [{ format }],
  },
  primitive: {
    topology: "triangle-list",
    cullMode: "back",
  },
  depthStencil: {
    format: "depth24plus",
    depthWriteEnabled: true,
    depthCompare: "less",
  },
});

async function loadTextureOrCheckerboard(url: string): Promise<GPUTexture> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

    const blob = await res.blob();
    const image = await createImageBitmap(blob, { colorSpaceConversion: "none" });

    const tex = device.createTexture({
      size: [image.width, image.height, 1],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT, // safe, avoids Dawn validation issues
    });


    device.queue.copyExternalImageToTexture(
      { source: image },
      { texture: tex },
      [image.width, image.height]
    );

    return tex;
  } catch (err) {
    console.warn("Texture load failed, using checkerboard fallback:", err);

    const w = 128;
    const h = 128;
    const data = new Uint8Array(w * h * 4);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const checker = ((x >> 4) & 1) ^ ((y >> 4) & 1);
        const c = checker ? 230 : 35;
        data[i + 0] = c;
        data[i + 1] = c;
        data[i + 2] = c;
        data[i + 3] = 255;
      }
    }

    const tex = device.createTexture({
      size: [w, h, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    // 128 * 4 = 512 (multiple of 256, valid bytesPerRow)
    device.queue.writeTexture(
      { texture: tex },
      data,
      { bytesPerRow: w * 4, rowsPerImage: h },
      [w, h, 1]
    );

    return tex;
  }
}

const sampler = device.createSampler({
  magFilter: "linear",
  minFilter: "linear",
  addressModeU: "repeat",
  addressModeV: "repeat",
});

const textures = await Promise.all([
  loadTextureOrCheckerboard("/textures/crate.png"),
  loadTextureOrCheckerboard("/textures/metal.png"),
  loadTextureOrCheckerboard("/textures/brick.png"),
]);
const bindGroupLayout = pipeline.getBindGroupLayout(0);
const textureViews = textures.map((texture) => texture.createView());

type RotationType = "x" | "y" | "z";

type CubeInstance = {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
  spinSpeed: number;
  rotationType: RotationType;
  textureIndex: 0 | 1 | 2;
  uniformBuffer: GPUBuffer;
  bindGroup: GPUBindGroup;
};

const cubes: CubeInstance[] = [];

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function spawnRandomCube() {
  const fovRad = (60 * Math.PI) / 180;
  const aspect = canvas.width / canvas.height;
  const camZ = 8.0;
  const distance = rand(9, 24);
  const halfHeight = Math.tan(fovRad / 2) * distance * 0.95;
  const halfWidth = halfHeight * aspect;

  const scale = rand(0.55, 1.45);
  const textureIndex = Math.floor(Math.random() * 3) as 0 | 1 | 2;
  const rotationType = (["x", "y", "z"] as const)[Math.floor(Math.random() * 3)];
  const uniformBuffer = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const bindGroup = device.createBindGroup({
    layout: bindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: sampler },
      { binding: 2, resource: textureViews[textureIndex] },
    ],
  });

  cubes.push({
    x: rand(-halfWidth, halfWidth),
    y: rand(-halfHeight, halfHeight),
    z: camZ - distance,
    rx: rand(0, Math.PI * 2),
    ry: rand(0, Math.PI * 2),
    rz: rand(0, Math.PI * 2),
    sx: scale,
    sy: scale,
    sz: scale,
    spinSpeed: (Math.random() < 0.5 ? -1 : 1) * rand(0.9, 2.0),
    rotationType,
    textureIndex,
    uniformBuffer,
    bindGroup,
  });
}

function buildCubeModel(cube: CubeInstance) {
  const T = mat4.translation(cube.x, cube.y, cube.z);
  const S = mat4.scaling(cube.sx, cube.sy, cube.sz);
  const Rx = mat4.rotationX(cube.rx);
  const Ry = mat4.rotationY(cube.ry);
  const Rz = mat4.rotationZ(cube.rz);
  const R = mat4.multiply(Rz, mat4.multiply(Ry, Rx));
  return mat4.multiply(T, mat4.multiply(R, S));
}

window.addEventListener("keydown", (e) => {
  if (!e.repeat) {
    spawnRandomCube();
  }
});
const view = mat4.lookAt([0, 0, 8.0], [0, 0, 0], [0, 1, 0]);

let lastTime = performance.now();

function frame(now: number) {
  const dt = Math.min(0.033, (now - lastTime) / 1000);
  lastTime = now;

  for (const cube of cubes) {
    if (cube.rotationType === "x") cube.rx += cube.spinSpeed * dt;
    if (cube.rotationType === "y") cube.ry += cube.spinSpeed * dt;
    if (cube.rotationType === "z") cube.rz += cube.spinSpeed * dt;
  }

  const aspect = canvas.width / canvas.height;
  const proj = mat4.perspective((60 * Math.PI) / 180, aspect, 0.1, 100.0);
  const vp = mat4.multiply(proj, view);

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: gpuContext.getCurrentTexture().createView(),
        clearValue: { r: 0.06, g: 0.08, b: 0.12, a: 1.0 },
        loadOp: "clear",
        storeOp: "store",
      },
    ],
    depthStencilAttachment: {
      view: depthTexture!.createView(),
      depthClearValue: 1.0,
      depthLoadOp: "clear",
      depthStoreOp: "store",
    },
  });

  pass.setPipeline(pipeline);
  pass.setVertexBuffer(0, vertexBuffer);
  for (const cube of cubes) {
    const model = buildCubeModel(cube);
    const mvp = mat4.multiply(vp, model);
    const mvpUpload = new ArrayBuffer(64);
    new Float32Array(mvpUpload).set(mvp);
    device.queue.writeBuffer(cube.uniformBuffer, 0, mvpUpload);
    pass.setBindGroup(0, cube.bindGroup);
    pass.draw(vertexCount);
  }
  pass.end();

  device.queue.submit([encoder.finish()]);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
