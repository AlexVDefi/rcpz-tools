import { THREE } from './three-core';

export type BufferRect = { x: number; y: number; w: number; h: number };

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const FRAG = /* glsl */`
  uniform sampler2D map;
  uniform float gain;
  varying vec2 vUv;
  void main() { gl_FragColor = texture2D(map, vUv) * gain; }
`;

/** Averages many renders of one frame, each from another point on the lens, into a depth of field image. */
export class LensBlur {
  readonly supported: boolean;
  count = 0;
  private frame: THREE.FramebufferTexture | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  private readonly type: THREE.TextureDataType;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly addMat: THREE.ShaderMaterial;
  private readonly showMat: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly from = new THREE.Vector2();

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const ext = renderer.extensions;
    const float = renderer.capabilities.isWebGL2 && ext.has('EXT_color_buffer_float');
    this.supported = float || ext.has('EXT_color_buffer_half_float');
    this.type = float ? THREE.FloatType : THREE.HalfFloatType;
    const base = { vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, toneMapped: false };
    this.addMat = new THREE.ShaderMaterial({
      ...base, uniforms: { map: { value: null }, gain: { value: 1 } }, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    });
    this.showMat = new THREE.ShaderMaterial({ ...base, uniforms: { map: { value: null }, gain: { value: 1 } }, blending: THREE.NoBlending });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.addMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private ensure(w: number, h: number) {
    if (this.sum && this.sum.width === w && this.sum.height === h) return;
    this.frame?.dispose(); this.sum?.dispose();
    this.frame = new THREE.FramebufferTexture(w, h);
    this.sum = new THREE.WebGLRenderTarget(w, h, { type: this.type, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.count = 0;
  }

  reset() { this.count = 0; }

  /** Add what the canvas holds in `rect` (drawing-buffer pixels) to the running sum. */
  add(rect: BufferRect) {
    const r = this.renderer;
    this.ensure(rect.w, rect.h);
    r.copyFramebufferToTexture(this.frame!, this.from.set(rect.x, rect.y));
    r.setRenderTarget(this.sum);
    if (this.count === 0) r.clear();
    this.quad.material = this.addMat;
    this.addMat.uniforms.map.value = this.frame;
    r.render(this.scene, this.cam);
    r.setRenderTarget(null);
    this.count++;
  }

  /** Draw the mean of the sum into the current canvas viewport, replacing what is there. */
  show() {
    if (!this.sum || !this.count) return;
    this.quad.material = this.showMat;
    this.showMat.uniforms.map.value = this.sum.texture;
    this.showMat.uniforms.gain.value = 1 / this.count;
    this.renderer.render(this.scene, this.cam);
  }

  dispose() {
    this.frame?.dispose(); this.sum?.dispose();
    this.addMat.dispose(); this.showMat.dispose(); this.quad.geometry.dispose();
    this.frame = null; this.sum = null;
  }
}
