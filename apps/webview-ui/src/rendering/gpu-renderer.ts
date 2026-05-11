// ============================================================================
// MirrorBridge — GPU Renderer
// ============================================================================
// High-performance video frame rendering pipeline.
// Primary: WebGPU with importExternalTexture (zero-copy)
// Fallback: WebGL2 texture upload
// ============================================================================

export type RendererType = 'webgpu' | 'webgl' | 'canvas2d';

export interface FrameRenderer {
  readonly type: RendererType;
  initialize(canvas: HTMLCanvasElement): Promise<void>;
  renderFrame(frame: VideoFrame): void;
  destroy(): void;
}

// ─── WebGPU Renderer ────────────────────────────────────────────────────────

export class WebGPURenderer implements FrameRenderer {
  readonly type: RendererType = 'webgpu';
  private device: GPUDevice | null = null;
  private context: GPUCanvasContext | null = null;
  private pipeline: GPURenderPipeline | null = null;
  private sampler: GPUSampler | null = null;
  private bindGroupLayout: GPUBindGroupLayout | null = null;

  async initialize(canvas: HTMLCanvasElement): Promise<void> {
    if (!navigator.gpu) {
      throw new Error('WebGPU not available');
    }

    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      throw new Error('No WebGPU adapter found');
    }

    this.device = await adapter.requestDevice();
    this.context = canvas.getContext('webgpu') as GPUCanvasContext;

    const format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({
      device: this.device,
      format,
      alphaMode: 'premultiplied',
    });

    // Shader for rendering external video texture
    const shaderModule = this.device.createShaderModule({
      label: 'MirrorBridge video shader',
      code: `
        @group(0) @binding(0) var videoSampler: sampler;
        @group(0) @binding(1) var videoTexture: texture_external;

        struct VertexOutput {
          @builtin(position) position: vec4f,
          @location(0) texCoord: vec2f,
        }

        @vertex
        fn vertexMain(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
          // Full-screen triangle strip
          var positions = array<vec2f, 4>(
            vec2f(-1.0, -1.0),
            vec2f( 1.0, -1.0),
            vec2f(-1.0,  1.0),
            vec2f( 1.0,  1.0),
          );

          var texCoords = array<vec2f, 4>(
            vec2f(0.0, 1.0),
            vec2f(1.0, 1.0),
            vec2f(0.0, 0.0),
            vec2f(1.0, 0.0),
          );

          var out: VertexOutput;
          out.position = vec4f(positions[vertexIndex], 0.0, 1.0);
          out.texCoord = texCoords[vertexIndex];
          return out;
        }

        @fragment
        fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
          return textureSampleBaseClampToEdge(videoTexture, videoSampler, input.texCoord);
        }
      `,
    });

    this.sampler = this.device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
    });

    this.bindGroupLayout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, externalTexture: {} },
      ],
    });

    this.pipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({
        bindGroupLayouts: [this.bindGroupLayout],
      }),
      vertex: {
        module: shaderModule,
        entryPoint: 'vertexMain',
      },
      fragment: {
        module: shaderModule,
        entryPoint: 'fragmentMain',
        targets: [{ format }],
      },
      primitive: {
        topology: 'triangle-strip',
        stripIndexFormat: undefined,
      },
    });
  }

  renderFrame(frame: VideoFrame): void {
    if (!this.device || !this.context || !this.pipeline || !this.sampler || !this.bindGroupLayout) {
      frame.close();
      return;
    }

    try {
      // Zero-copy: import video frame directly as GPU texture
      const externalTexture = this.device.importExternalTexture({
        source: frame,
      });

      const bindGroup = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: externalTexture },
        ],
      });

      const commandEncoder = this.device.createCommandEncoder();
      const textureView = this.context.getCurrentTexture().createView();

      const renderPass = commandEncoder.beginRenderPass({
        colorAttachments: [
          {
            view: textureView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });

      renderPass.setPipeline(this.pipeline);
      renderPass.setBindGroup(0, bindGroup);
      renderPass.draw(4);
      renderPass.end();

      this.device.queue.submit([commandEncoder.finish()]);
    } finally {
      frame.close();
    }
  }

  destroy(): void {
    this.device?.destroy();
    this.device = null;
    this.context = null;
    this.pipeline = null;
    this.sampler = null;
    this.bindGroupLayout = null;
  }
}

// ─── WebGL Fallback Renderer ────────────────────────────────────────────────

export class WebGLRenderer implements FrameRenderer {
  readonly type: RendererType = 'webgl';
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;

  async initialize(canvas: HTMLCanvasElement): Promise<void> {
    this.gl = canvas.getContext('webgl2', {
      alpha: false,
      desynchronized: true,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;

    if (!this.gl) {
      throw new Error('WebGL2 not available');
    }

    const gl = this.gl;

    // Vertex shader
    const vsSource = `#version 300 es
      const vec2 positions[4] = vec2[](
        vec2(-1.0, -1.0),
        vec2( 1.0, -1.0),
        vec2(-1.0,  1.0),
        vec2( 1.0,  1.0)
      );
      const vec2 texCoords[4] = vec2[](
        vec2(0.0, 1.0),
        vec2(1.0, 1.0),
        vec2(0.0, 0.0),
        vec2(1.0, 0.0)
      );
      out vec2 vTexCoord;
      void main() {
        gl_Position = vec4(positions[gl_VertexID], 0.0, 1.0);
        vTexCoord = texCoords[gl_VertexID];
      }
    `;

    // Fragment shader
    const fsSource = `#version 300 es
      precision highp float;
      uniform sampler2D uTexture;
      in vec2 vTexCoord;
      out vec4 fragColor;
      void main() {
        fragColor = texture(uTexture, vTexCoord);
      }
    `;

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fsSource);

    this.program = gl.createProgram()!;
    gl.attachShader(this.program, vs);
    gl.attachShader(this.program, fs);
    gl.linkProgram(this.program);

    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      throw new Error('Shader link failed: ' + gl.getProgramInfoLog(this.program));
    }

    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  renderFrame(frame: VideoFrame): void {
    if (!this.gl || !this.program || !this.texture) {
      frame.close();
      return;
    }

    const gl = this.gl;

    try {
      // Upload VideoFrame as texture
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);

      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.useProgram(this.program);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } finally {
      frame.close();
    }
  }

  destroy(): void {
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.program = null;
    this.texture = null;
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error('Shader compile failed: ' + info);
    }
    return shader;
  }
}

// ─── Renderer Factory ───────────────────────────────────────────────────────

export async function createRenderer(canvas: HTMLCanvasElement): Promise<FrameRenderer> {
  // Try WebGPU first
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      const renderer = new WebGPURenderer();
      await renderer.initialize(canvas);
      console.info('[MirrorBridge] Using WebGPU renderer');
      return renderer;
    } catch (err) {
      console.warn('[MirrorBridge] WebGPU init failed, falling back to WebGL:', err);
    }
  }

  // Fall back to WebGL2
  try {
    const renderer = new WebGLRenderer();
    await renderer.initialize(canvas);
    console.info('[MirrorBridge] Using WebGL2 renderer');
    return renderer;
  } catch (err) {
    throw new Error(`No GPU renderer available: ${String(err)}`);
  }
}
