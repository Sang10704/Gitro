import * as T from 'three';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

// Keep the scene linear until the final pass. Blur only the bright tail, at
// reduced resolution, so the cloth grain and the aiming guides stay sharp.
const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

export class TableBloom {
  private readonly hdr = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
  private readonly x = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly y = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly size = new T.Vector2();
  private readonly blur = new T.ShaderMaterial({
    vertexShader, depthTest: false, depthWrite: false,
    uniforms: { source: { value: this.hdr.texture }, stepUV: { value: new T.Vector2() }, extract: { value: true } },
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D source;
      uniform vec2 stepUV;
      uniform bool extract;
      vec3 sampleLight(float d) {
        vec3 rgb = texture2D(source, vUv + d*stepUV).rgb;
        if (!extract) return rgb;
        float peak = max(rgb.r, max(rgb.g, rgb.b));
        return rgb / max(peak, 0.001) * smoothstep(2.0, 5.0, peak);
      }
      void main() {
        gl_FragColor = vec4(.227027*sampleLight(0.) +
          .316216*(sampleLight(1.3846)+sampleLight(-1.3846)) +
          .070270*(sampleLight(3.2308)+sampleLight(-3.2308)), 1.);
      }
    `
  });
  private readonly output = new T.ShaderMaterial({
    vertexShader, depthTest: false, depthWrite: false,
    uniforms: { sceneTex: { value: this.hdr.texture }, glow: { value: this.y.texture } },
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D sceneTex, glow;
      void main() {
        #ifdef EDGE_FILTER
          vec3 color = ApplyFXAA(tDiffuse, resolution, vUv).rgb;
        #else
          vec3 color = texture2D(sceneTex, vUv).rgb;
        #endif
        #ifdef GLOW
          color += .195 * texture2D(glow, vUv).rgb;
        #endif
        gl_FragColor = vec4(color, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  private readonly quad = new FullScreenQuad(this.blur);

  // MSAA is fixed at context creation. A driver may ignore the request,
  // or the player may have switched up from Low without reloading.
  static create(renderer: T.WebGLRenderer, ultra: boolean, aa: boolean, bloom: boolean) {
    const gl = renderer.getContext();
    const hdr = renderer.extensions.has('EXT_color_buffer_float');
    const glow = bloom && hdr;
    if (!glow && (!aa || (gl.getContextAttributes()?.antialias && gl.getParameter(gl.SAMPLES) > 0))) return null;
    return new TableBloom(ultra, renderer, aa, glow, hdr);
  }

  private constructor(private ultra: boolean, renderer: T.WebGLRenderer, antialias: boolean,
                      private glow: boolean, hdr: boolean) {
    if (!hdr) this.hdr.texture.type = T.UnsignedByteType;
    if (glow) this.output.defines.GLOW = 1;
    if (antialias) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const samples: Int32Array = gl.getInternalformatParameter(gl.RENDERBUFFER, hdr ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES);
      this.hdr.samples = Array.from(samples).filter(n => n <= 4).sort((a, b) => ultra ? b - a : a - b)[0] ?? 0;
      if (!this.hdr.samples) {
        // Apply FXAA to the scene only. Leave labels and DOM controls crisp.
        const shader = FXAAShader.fragmentShader;
        this.output.fragmentShader = shader.slice(0, shader.lastIndexOf('void main')) +
          this.output.fragmentShader.replace('varying vec2 vUv;', '');
        this.output.defines.EDGE_FILTER = 1;
        this.output.uniforms.tDiffuse = this.output.uniforms.sceneTex;
        this.output.uniforms.resolution = { value: new T.Vector2() };
      }
    }
  }

  render(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera) {
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size);
    this.output.uniforms.resolution?.value.set(1 / w, 1 / h);
    this.hdr.setSize(w, h);
    renderer.setRenderTarget(this.hdr);
    renderer.render(scene, camera);
    if (this.glow) this.renderGlow(renderer, w, h);
    renderer.setRenderTarget(null);
    this.quad.material = this.output;
    this.quad.render(renderer);
  }

  private renderGlow(renderer: T.WebGLRenderer, w: number, h: number) {
    const scale = this.ultra ? 3 : 4;
    const sw = Math.ceil(w / scale), sh = Math.ceil(h / scale);
    this.x.setSize(sw, sh);
    this.y.setSize(sw, sh);
    this.quad.material = this.blur;
    const u = this.blur.uniforms;
    u.source.value = this.hdr.texture;
    u.extract.value = true;
    u.stepUV.value.set(1 / sw, 0);
    renderer.setRenderTarget(this.x);
    this.quad.render(renderer);
    u.source.value = this.x.texture;
    u.extract.value = false;
    u.stepUV.value.set(0, 1 / sh);
    renderer.setRenderTarget(this.y);
    this.quad.render(renderer);
  }

  dispose() {
    this.quad.dispose();
    this.blur.dispose();
    this.output.dispose();
    this.hdr.dispose();
    this.x.dispose();
    this.y.dispose();
  }
}
