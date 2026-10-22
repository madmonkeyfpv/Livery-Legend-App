import * as THREE from 'three';
import type { Part } from '../msfs/assemble';
import { drawWatermark } from '../paint/watermark';
import { DEMO_MODE } from '../config';

interface View {
  name: string;
  /** Base direction from the model centre to the camera. */
  dir: THREE.Vector3;
  az: number;
  el: number;
  zoom: number;
}

// MSFS axes: +Z nose, +Y up, +X the aircraft's left.
const FRONT_LEFT = new THREE.Vector3(0.62, 0.22, 0.75).normalize();
const REAR_RIGHT = new THREE.Vector3(-0.62, 0.22, -0.75).normalize();

function studioBackground(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#eef0f2');
  grad.addColorStop(0.6, '#d5d8dc');
  grad.addColorStop(1, '#b9bdc2');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Preview {
  readonly scene = new THREE.Scene();
  private renderer: THREE.WebGLRenderer;
  private overlay: HTMLCanvasElement;
  private model = new THREE.Group();
  private ground: THREE.Mesh;
  private sun: THREE.DirectionalLight;
  private textures = new Map<string, THREE.DataTexture>();
  private center = new THREE.Vector3();
  private radius = 10;
  private views: View[] = [
    { name: 'Front left', dir: FRONT_LEFT, az: 0, el: 0, zoom: 1 },
    { name: 'Rear right', dir: REAR_RIGHT, az: 0, el: 0, zoom: 1 },
  ];
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 5000);
  private pending = false;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'preview-overlay';
    container.appendChild(this.overlay);

    this.scene.background = studioBackground();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 1.6));
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight(0xffffff, 0.6);
    fill.position.set(-1, 0.4, -1);
    this.scene.add(fill);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, color: 0x000000 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.scene.add(this.ground, this.model);

    new ResizeObserver(() => this.requestRender()).observe(container);
    this.attachControls();
  }

  setModel(parts: Part[], sheetKeys: Set<string>, extraTextures: Map<string, THREE.Texture>): void {
    this.model.clear();
    const box = new THREE.Box3();
    const mats = new Map<string, THREE.Material>();
    for (const p of parts) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(p.normals, 3));
      if (p.uvs) g.setAttribute('uv', new THREE.BufferAttribute(p.uvs, 2));
      g.setIndex(new THREE.BufferAttribute(p.indices, 1));
      g.computeBoundingBox();
      box.union(g.boundingBox!);
      const key = (p.texture ?? '').toLowerCase();
      const matKey = `${p.material.index}|${p.source}|${key}`;
      let mat = mats.get(matKey);
      if (!mat) {
        const [r, gg, b, a] = p.material.baseColorFactor;
        let map: THREE.Texture | undefined;
        if (key && sheetKeys.has(key)) map = this.sheetTexture(key);
        else if (key) map = extraTextures.get(key);
        const m = new THREE.MeshStandardMaterial({
          color: new THREE.Color(r, gg, b),
          map: map ?? null,
          roughness: 0.55,
          metalness: 0.05,
          side: p.material.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
          transparent: p.material.alphaMode === 'BLEND',
          opacity: p.material.alphaMode === 'BLEND' ? Math.min(a, 0.6) : 1,
          alphaTest: p.material.alphaMode === 'MASK' ? 0.5 : 0,
        });
        mats.set(matKey, (mat = m));
      }
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = p.nodeName;
      this.model.add(mesh);
    }
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    this.center.copy(sphere.center);
    this.radius = Math.max(0.5, sphere.radius);
    this.sun.position.copy(this.center).add(new THREE.Vector3(0.3, 1, 0.25).multiplyScalar(this.radius * 3));
    this.sun.target.position.copy(this.center);
    this.updateGroundShadow(box);
    this.camera.near = this.radius / 100;
    this.camera.far = this.radius * 50;
    this.requestRender();
  }

  /** Soft contact shadow: the model's top-down silhouette, blurred, on a ground plane. */
  private updateGroundShadow(box: THREE.Box3): void {
    const size = 256;
    const ext = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.65 + 0.5;
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    const cam = new THREE.OrthographicCamera(-ext, ext, ext, -ext, 0.01, box.max.y - box.min.y + 2);
    cam.up.set(0, 0, -1);
    cam.position.set(cx, box.max.y + 1, cz);
    cam.lookAt(cx, box.min.y, cz);
    const rt = new THREE.WebGLRenderTarget(size, size);
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
    const bg = this.scene.background;
    this.scene.background = null;
    this.scene.overrideMaterial = black;
    this.ground.visible = false;
    const clear = this.renderer.getClearAlpha();
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setRenderTarget(rt);
    this.renderer.clear();
    this.renderer.render(this.scene, cam);
    const px = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, clear);
    this.scene.overrideMaterial = null;
    this.scene.background = bg;
    this.ground.visible = true;
    rt.dispose();
    black.dispose();

    let a: Float32Array = new Float32Array(size * size);
    for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3] / 255;
    for (let pass = 0; pass < 3; pass++) a = boxBlur(a, size, 4);
    const out = new Uint8Array(size * size * 4);
    for (let i = 0; i < a.length; i++) out[i * 4 + 3] = Math.min(255, a[i] * 0.55 * 255);
    const tex = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const mat = this.ground.material as THREE.MeshBasicMaterial;
    mat.alphaMap = null;
    mat.map?.dispose();
    mat.map = tex;
    mat.color.set(0xffffff);
    mat.needsUpdate = true;
    this.ground.position.set(cx, box.min.y - 0.01, cz);
    this.ground.scale.set(2 * ext, 2 * ext, 1);
  }

  private sheetTexture(key: string): THREE.DataTexture {
    let t = this.textures.get(key);
    if (!t) {
      t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      this.textures.set(key, t);
    }
    return t;
  }

  /** Replace a sheet's pixels (RGBA, row 0 = top, matching glTF UVs). */
  setSheetPixels(key: string, rgba: Uint8ClampedArray, w: number, h: number): void {
    const old = this.sheetTexture(key);
    const t = new THREE.DataTexture(new Uint8Array(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), w, h, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    this.model.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.map === old) {
        m.map = t;
        m.needsUpdate = true;
      }
    });
    old.dispose();
    this.textures.set(key, t);
    this.requestRender();
  }

  requestRender(): void {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.render();
    });
  }

  private placeCamera(cam: THREE.PerspectiveCamera, v: View, fill: number): void {
    const dir = v.dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), v.az);
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    dir.applyAxisAngle(right, -v.el).normalize();
    const halfFov = THREE.MathUtils.degToRad(cam.fov / 2);
    const fitV = this.radius / Math.sin(halfFov);
    const fitH = this.radius / Math.sin(Math.atan(Math.tan(halfFov) * cam.aspect));
    const dist = (Math.max(fitV, fitH) / fill) * v.zoom;
    cam.position.copy(this.center).addScaledVector(dir, dist);
    cam.lookAt(this.center);
    cam.updateProjectionMatrix();
  }

  render(): void {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const stacked = w / h < 1.4;
    const vw = stacked ? w : w / 2, vh = stacked ? h / 2 : h;
    this.renderer.setScissorTest(true);
    this.views.forEach((v, i) => {
      const x = stacked ? 0 : i * vw, y = stacked ? (1 - i) * vh : 0;
      this.renderer.setViewport(x, y, vw, vh);
      this.renderer.setScissor(x, y, vw, vh);
      this.camera.aspect = vw / vh;
      this.camera.fov = 30;
      this.placeCamera(this.camera, v, 1.05);
      this.renderer.render(this.scene, this.camera);
    });
    this.renderer.setScissorTest(false);
    this.drawOverlay(w, h, stacked);
  }

  private drawOverlay(w: number, h: number, stacked: boolean): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.overlay.width = w * dpr;
    this.overlay.height = h * dpr;
    const ctx = this.overlay.getContext('2d')!;
    // The painted textures already carry the watermark; this lighter overlay covers the rest of the view.
    if (DEMO_MODE) drawWatermark(ctx, w * dpr, h * dpr, 0.5);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(20,24,30,0.65)';
    this.views.forEach((v, i) => {
      const x = stacked ? 10 : i * (w / 2) + 10, y = stacked ? i * (h / 2) + 20 : 20;
      ctx.fillText(v.name, x, y);
    });
  }

  private viewAt(clientX: number, clientY: number): View {
    const r = this.container.getBoundingClientRect();
    const stacked = r.width / r.height < 1.4;
    const second = stacked ? clientY - r.top > r.height / 2 : clientX - r.left > r.width / 2;
    return this.views[second ? 1 : 0];
  }

  private attachControls(): void {
    const el = this.overlay;
    let drag: { v: View; x: number; y: number } | null = null;
    el.addEventListener('pointerdown', (e) => {
      drag = { v: this.viewAt(e.clientX, e.clientY), x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      drag.v.az -= (e.clientX - drag.x) * 0.008;
      drag.v.el = THREE.MathUtils.clamp(drag.v.el + (e.clientY - drag.y) * 0.006, -0.6, 1.2);
      drag.x = e.clientX;
      drag.y = e.clientY;
      this.requestRender();
    });
    el.addEventListener('pointerup', () => (drag = null));
    el.addEventListener('dblclick', (e) => {
      const v = this.viewAt(e.clientX, e.clientY);
      v.az = v.el = 0;
      v.zoom = 1;
      this.requestRender();
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const v = this.viewAt(e.clientX, e.clientY);
        v.zoom = THREE.MathUtils.clamp(v.zoom * (e.deltaY > 0 ? 1.1 : 0.9), 0.25, 3);
        this.requestRender();
      },
      { passive: false },
    );
  }

  /**
   * Render the MSFS livery thumbnail: front three-quarter from the left,
   * slightly above, aircraft small and centred (the in-sim tile crops to
   * about the central 45% of the width), on a soft grey studio backdrop.
   */
  renderThumbnail(width = 1624, height = 584): HTMLCanvasElement {
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1);
    r.setSize(width, height, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    const cam = new THREE.PerspectiveCamera(22, width / height, this.camera.near, this.camera.far);
    // Fit the bounding sphere into ~40% of the width.
    const halfH = Math.atan(Math.tan(THREE.MathUtils.degToRad(11)) * cam.aspect);
    const dist = this.radius / Math.sin(halfH * 0.4);
    const dir = new THREE.Vector3(0.68, 0.2, 0.7).normalize();
    cam.position.copy(this.center).addScaledVector(dir, dist);
    cam.lookAt(this.center);
    r.render(this.scene, cam);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(r.domElement, 0, 0);
    if (DEMO_MODE) drawWatermark(ctx, width, height);
    r.dispose();
    r.forceContextLoss();
    return out;
  }
}

function boxBlur(src: Float32Array, size: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < size; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * size + Math.min(size - 1, Math.max(0, x))];
    for (let x = 0; x < size; x++) {
      tmp[y * size + x] = acc / n;
      acc += src[y * size + Math.min(size - 1, x + r + 1)] - src[y * size + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < size; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(size - 1, Math.max(0, y)) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = acc / n;
      acc += tmp[Math.min(size - 1, y + r + 1) * size + x] - tmp[Math.max(0, y - r) * size + x];
    }
  }
  return out;
}

export function canvasToJpeg(canvas: HTMLCanvasElement, w: number, h: number, quality = 0.9): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error('JPEG encode failed'))),
      'image/jpeg',
      quality,
    ),
  );
}
