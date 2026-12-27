// Viewer for student pages and comparison: point cloud, generalised model, deviation,
// section planes along x, y and z (one slider drives the selected axes) and a two-point measuring tool.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { fetchJson, loadStudentCloud, srgb, viewerMaterial } from './cloud';
import { buildModel, setModelOpacity, type ModelJson } from './model';

export type ColorMode = 'height' | 'flat' | 'deviation' | 'rgb';
export interface MeasureResult { a: THREE.Vector3; b: THREE.Vector3; d: number }

export class Viewer {
  el: HTMLElement;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.05, 300);
  controls: OrbitControls;
  points: THREE.Points | null = null;
  model: THREE.Group | null = null;
  mesh: THREE.Object3D | null = null;
  clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e4);
  clipX = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e4);
  clipY = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4);
  // every plane removes what lies beyond it, so several axes together keep one corner box (like a section box)
  clips = [this.clipX, this.clipY, this.clip];
  axes = { x: false, y: false, z: true };
  bounds = new THREE.Box3();
  onCamera: (() => void) | null = null;
  onStart: (() => void) | null = null;
  active = true;
  private bed: THREE.LineSegments | null = null;
  private lit = false;
  private auto = false;
  private lastUser = -1e9;
  private sweep: { from: number; to: number | null; t0: number; ms: number } | null = null;
  private syncing = false;
  private raf = 0;
  private measuring = false;
  private pending: THREE.Vector3 | null = null;
  private marks: { line: THREE.Line; label: HTMLElement; mid: THREE.Vector3 }[] = [];
  private onMeasure: ((r: MeasureResult) => void) | null = null;
  private fmt: (m: number) => string = (m) => `${m.toFixed(2)} m`;
  private down = { x: 0, y: 0 };
  private ro: ResizeObserver;

  constructor(el: HTMLElement) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x0c0d0e, 1);
    this.renderer.localClippingEnabled = true;
    el.appendChild(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => { if (!this.syncing && this.onCamera) this.onCamera(); });
    this.controls.addEventListener('start', () => { this.pauseAuto(); this.onStart?.(); });
    this.controls.autoRotateSpeed = 0.8;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    const cvs = this.renderer.domElement;
    cvs.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    cvs.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5) this.pick(e);
    });
    this.loop();
  }

  private loop = () => { this.raf = requestAnimationFrame(this.loop); this.tick(); };
  // stop drawing while the window is off screen (several viewers can share a page)
  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    cancelAnimationFrame(this.raf);
    if (on) this.loop();
  }

  // move the viewer with its labels into a new container (the page is rendered again after a language switch)
  attach(el: HTMLElement) {
    this.el = el;
    el.appendChild(this.renderer.domElement);
    for (const m of this.marks) el.appendChild(m.label);
    this.ro.disconnect();
    this.ro.observe(el);
    this.resize();
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.points) (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = h * this.renderer.getPixelRatio() * 0.5;
  }

  hasRgb() { return !!this.points?.geometry.userData.rgb; }

  async loadCloud(path: string, count: number) {
    const g = await loadStudentCloud(path, count);
    const bb = g.boundingBox!;
    const mat = viewerMaterial(bb.min.z, bb.max.z);
    mat.clippingPlanes = this.clips;
    this.points = new THREE.Points(g, mat);
    this.scene.add(this.points);
    this.bounds.union(bb);
    this.resize();
  }

  // Put the cloud into the frame of its model: rotation about the vertical axis, then a shift, in metres.
  // Display only: distances and deviations stay the same.
  placeCloud(rzDeg: number, t: number[]) {
    if (!this.points) return;
    this.points.rotation.z = THREE.MathUtils.degToRad(rzDeg);
    this.points.position.set(t[0], t[1], t[2]);
    this.points.updateMatrixWorld(true);
    this.bounds.setFromObject(this.points, true);
  }

  // swap the point cloud for another one of the same student, together with that cloud's generalised model
  async replaceCloud(path: string, count: number, modelPath: string | null) {
    if (this.points) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
      (this.points.material as THREE.Material).dispose();
      this.points = null;
    }
    if (this.model) { this.scene.remove(this.model); this.disposeObject(this.model); this.model = null; }
    this.clearMeasures();
    this.bounds.makeEmpty();
    await this.loadCloud(path, count);
    if (modelPath) await this.loadModel(modelPath);
    this.fit();
  }

  async loadModel(path: string) {
    const json = await fetchJson<ModelJson>(path);
    this.model = buildModel(json, this.clips);
    this.scene.add(this.model);
    const bb = new THREE.Box3().setFromObject(this.model);
    this.bounds.union(bb);
  }

  // slow turntable until the visitor takes over; resumes after 8 s without input
  setAutoRotate(on: boolean) { this.auto = on; this.controls.autoRotate = on && !this.measuring; }
  pauseAuto() { this.lastUser = performance.now(); this.controls.autoRotate = false; }

  // the section plane rises from the floor to t (0..1 of the height range) on load
  sweepSection(t: number | null, ms = 1600) {
    if (this.bounds.isEmpty() || this.axes.x || this.axes.y || !this.axes.z) { this.setSection(t); return; }
    this.sweepZ(t === null ? null : this.bounds.min.z + t * (this.bounds.max.z - this.bounds.min.z), ms);
  }
  sweepZ(z: number | null, ms = 1600) {
    if (this.bounds.isEmpty()) { this.setSectionZ(z); return; }
    this.clipX.constant = 1e4; this.clipY.constant = 1e4;
    this.sweep = { from: this.bounds.min.z, to: z, t0: performance.now(), ms };
  }

  // Textured scan mesh or student model (GLB, Y up by spec) shown unlit so baked colours read as captured.
  async loadMesh(path: string, onProgress?: (f: number) => void) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(path, (e) => { if (onProgress && e.total) onProgress(e.loaded / e.total); });
    if (this.mesh) { this.scene.remove(this.mesh); this.disposeObject(this.mesh); }
    const root = gltf.scene;
    root.rotation.x = Math.PI / 2; // glTF Y up -> site Z up
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const src = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
      m.material = new THREE.MeshBasicMaterial({
        map: src?.map ?? null, color: src?.map ? 0xffffff : (src?.color ?? new THREE.Color('#8A8D8F')),
        vertexColors: !!m.geometry.getAttribute('color'), side: THREE.DoubleSide, clippingPlanes: this.clips,
      });
    });
    // put the lowest point on z = 0 like the clouds and models
    const bb = new THREE.Box3().setFromObject(root);
    if (this.bounds.isEmpty()) { root.position.z -= bb.min.z; root.updateMatrixWorld(true); }
    this.mesh = root;
    this.scene.add(root);
    this.bounds.union(new THREE.Box3().setFromObject(root));
  }

  // Print model: GLB in millimetres on the print bed, nodes "model" and "supports". Lit, so that the faces can be
  // told apart; supports in the signal colour. The bed is a grid with 10 mm squares.
  async loadPrint(path: string) {
    const gltf = await new GLTFLoader().loadAsync(path);
    const first = !this.mesh;
    if (this.mesh) { this.scene.remove(this.mesh); this.disposeObject(this.mesh); }
    if (this.bed) { this.scene.remove(this.bed); this.disposeObject(this.bed); }
    if (!this.lit) {
      const sun = new THREE.DirectionalLight(0xffffff, 2.2);
      sun.position.set(-0.6, 0.9, 0.8); // travels with the camera
      this.camera.add(sun);
      this.scene.add(this.camera, new THREE.HemisphereLight(0xffffff, 0x4a4c4e, 1.5));
      this.lit = true;
    }
    const root = gltf.scene;
    root.rotation.x = Math.PI / 2; // glTF Y up -> site Z up
    const parts: THREE.Mesh[] = [];
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
    for (const m of parts) {
      const sup = m.name === 'supports';
      m.material = new THREE.MeshStandardMaterial({ color: sup ? '#FF5A1F' : '#D3D6D0', flatShading: true, side: THREE.DoubleSide, roughness: 0.95, metalness: 0, polygonOffset: !sup, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      if (!sup && (m.geometry.index?.count ?? 0) < 60000) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 20), new THREE.LineBasicMaterial({ color: '#232527' })));
    }
    root.updateMatrixWorld(true);
    this.mesh = root;
    this.scene.add(root);
    this.bounds.setFromObject(root);
    const nx = Math.ceil((this.bounds.max.x + 10) / 10) * 10, ny = Math.ceil((this.bounds.max.y + 10) / 10) * 10;
    const g: number[] = [];
    for (let x = -nx; x <= nx; x += 10) g.push(x, -ny, 0, x, ny, 0);
    for (let y = -ny; y <= ny; y += 10) g.push(-nx, y, 0, nx, y, 0);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g, 3));
    this.bed = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#2E3032' }));
    this.scene.add(this.bed);
    if (first) this.fit();
  }
  setSupportsVisible(on: boolean) { this.mesh?.traverse((o) => { if (o.name === 'supports') o.visible = on; }); }
  setLayerVisible(name: string, on: boolean) { const L = this.model?.userData.layers?.get(name); if (L) L.g.visible = on; }
  hasLayer(name: string) { return !!this.model?.userData.layers?.has(name); }

  setMeshVisible(on: boolean) { if (this.mesh) this.mesh.visible = on; }
  private disposeObject(o: THREE.Object3D) {
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh && !(c as THREE.LineSegments).isLineSegments) return;
      m.geometry.dispose();
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.map?.dispose(); mat.dispose();
    });
  }

  setCloudVisible(on: boolean) { if (this.points) this.points.visible = on; }
  setModelVisible(on: boolean, surf = 0.5) { if (this.model) setModelOpacity(this.model, on ? surf : 0, on ? 0.95 : 0); }

  setColor(mode: ColorMode, hex = '#FF5A1F') {
    if (!this.points) return;
    const u = (this.points.material as THREE.ShaderMaterial).uniforms;
    u.uMode.value = mode === 'height' ? 0 : mode === 'flat' ? 1 : mode === 'deviation' ? 2 : 3;
    u.uColor.value = srgb(hex);
  }

  // which axes the section slider moves; none selected = no section
  setSectionAxes(a: { x: boolean; y: boolean; z: boolean }) {
    this.axes = { ...a };
  }
  // t in 0..1 of each selected axis range; null switches the section off
  setSection(t: number | null) {
    this.sweep = null;
    const b = this.bounds, on = t !== null && !b.isEmpty();
    const at = (k: 'x' | 'y' | 'z') => (on && this.axes[k] ? b.min[k] + t! * (b.max[k] - b.min[k]) : 1e4);
    this.clipX.constant = at('x');
    this.clipY.constant = at('y');
    this.clip.constant = at('z');
  }
  setSectionZ(z: number | null) {
    this.sweep = null;
    this.clipX.constant = 1e4; this.clipY.constant = 1e4;
    this.clip.constant = z === null ? 1e4 : z;
  }
  sectionHeight() { return this.clip.constant > 1e3 ? null : this.clip.constant; }
  // current cut position per axis in model metres, null where that axis does not cut
  sectionInfo() {
    const v = (p: THREE.Plane) => (p.constant > 1e3 ? null : p.constant);
    return { x: v(this.clipX), y: v(this.clipY), z: v(this.clip) };
  }

  fit() {
    if (this.bounds.isEmpty()) return;
    const c = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3()).length();
    this.controls.target.copy(c);
    this.camera.position.set(c.x + size * 0.5, c.y - size * 0.66, c.z + size * 0.5);
    this.camera.near = size / 200; this.camera.far = size * 20;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  // like fit(), but the distance is taken from the corners of the bounding box, so nothing is cut off at the window edge
  frame() {
    if (this.bounds.isEmpty()) return;
    const c = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3()).length();
    const back = new THREE.Vector3(0.5, -0.66, 0.5).normalize();
    const right = new THREE.Vector3(0, 0, 1).cross(back).normalize();
    const up = back.clone().cross(right);
    const ty = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), tx = ty * this.camera.aspect;
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(i & 1 ? this.bounds.max.x : this.bounds.min.x, i & 2 ? this.bounds.max.y : this.bounds.min.y, i & 4 ? this.bounds.max.z : this.bounds.min.z).sub(c);
      dist = Math.max(dist, v.dot(back) + Math.max(Math.abs(v.dot(right)) / tx, Math.abs(v.dot(up)) / ty));
    }
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(back, dist * 1.06);
    this.camera.near = size / 200; this.camera.far = size * 20;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  // Move the cloud and its model together so the plan centre of the model (or of the cloud when there is
  // no model) sits on the origin; the floor stays at z = 0. Used where captures share one camera.
  // Display only: nothing in the data changes, distances and deviations stay the same.
  centreXY() {
    const ref = this.model ? new THREE.Box3().setFromObject(this.model) : this.bounds.clone();
    if (ref.isEmpty()) return;
    const c = ref.getCenter(new THREE.Vector3());
    const d = new THREE.Vector3(-c.x, -c.y, 0);
    for (const o of [this.points, this.model, this.mesh]) if (o) { o.position.add(d); o.updateMatrixWorld(true); }
    this.bounds.translate(d);
  }

  copyCameraFrom(other: Viewer) {
    this.syncing = true;
    this.camera.position.copy(other.camera.position);
    this.controls.target.copy(other.controls.target);
    this.camera.updateMatrixWorld();
    this.controls.update();
    this.syncing = false;
  }

  setMeasure(on: boolean, cb?: (r: MeasureResult) => void, fmt?: (m: number) => string) {
    this.measuring = on;
    this.pending = null;
    if (cb) this.onMeasure = cb;
    if (fmt) this.fmt = fmt;
    this.el.style.cursor = on ? 'crosshair' : '';
    this.controls.autoRotate = this.auto && !on;
  }
  clearMeasures() {
    for (const m of this.marks) { this.scene.remove(m.line); m.label.remove(); }
    this.marks = [];
    this.pending = null;
  }
  refreshLabels(fmt: (m: number) => string) {
    this.fmt = fmt;
    for (const m of this.marks) m.label.textContent = fmt(Number(m.label.dataset.d));
  }

  private pick(e: PointerEvent) {
    if (!this.measuring) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.params.Points = { threshold: 0.03 };
    ray.setFromCamera(ndc, this.camera);
    const targets: THREE.Object3D[] = [];
    if (this.points?.visible) targets.push(this.points);
    if (this.model?.visible) this.model.traverse((c) => { if ((c as THREE.Mesh).isMesh) targets.push(c); });
    if (this.mesh?.visible) this.mesh.traverse((c) => { if ((c as THREE.Mesh).isMesh) targets.push(c); });
    const hits = ray.intersectObjects(targets, false).filter((h) => this.clips.every((p) => p.distanceToPoint(h.point) >= 0));
    if (!hits.length) return;
    const p = hits[0].point.clone();
    if (!this.pending) { this.pending = p; return; }
    const a = this.pending, b = p, d = a.distanceTo(b);
    this.pending = null;
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#FF5A1F', depthTest: false }));
    line.renderOrder = 10;
    this.scene.add(line);
    const label = document.createElement('div');
    label.className = 'mlabel';
    label.dataset.d = String(d);
    label.textContent = this.fmt(d);
    this.el.appendChild(label);
    this.marks.push({ line, label, mid: a.clone().add(b).multiplyScalar(0.5) });
    this.onMeasure?.({ a, b, d });
  }

  private tick() {
    if (this.sweep) {
      const k = Math.min(1, (performance.now() - this.sweep.t0) / this.sweep.ms);
      const e = 1 - Math.pow(1 - k, 3);
      const top = this.sweep.to ?? this.bounds.max.z + 0.05;
      this.clip.constant = this.sweep.from + (top - this.sweep.from) * e;
      if (k >= 1) { this.clip.constant = this.sweep.to ?? 1e4; this.sweep = null; }
    }
    if (this.auto && !this.measuring && !this.controls.autoRotate && performance.now() - this.lastUser > 8000) this.controls.autoRotate = true;
    this.controls.update();
    const w = this.el.clientWidth, h = this.el.clientHeight;
    for (const m of this.marks) {
      const v = m.mid.clone().project(this.camera);
      m.label.style.left = `${((v.x + 1) / 2) * w}px`;
      m.label.style.top = `${((1 - v.y) / 2) * h}px`;
      m.label.style.display = v.z < 1 ? '' : 'none';
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
