// Interactive 3D views (three.js, vendored in vendor/three). One Stage class does the plumbing
// (camera, orbit controls, hover tooltip, click picking); two scene builders fill it with Relate query results.
import * as THREE from "three";
import { OrbitControls } from "./vendor/three/OrbitControls.js";

export class Stage {
  constructor(host) {
    this.host = host;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 400);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.append(this.renderer.domElement);
    this.tip = Object.assign(document.createElement("div"), { className: "tip", hidden: true });
    host.append(this.tip);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(8, 16, 10);
    this.scene.add(sun);
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.7;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.pickables = [];
    this.ticks = []; // per-frame animations: (seconds) => void
    this.clock = new THREE.Clock();
    this.hovered = null;
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    const dom = this.renderer.domElement;
    let down = null;
    dom.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; this.controls.autoRotate = false; });
    dom.addEventListener("pointerup", (e) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.hovered?.userData.onClick?.();
      down = null;
    });
    dom.addEventListener("pointermove", (e) => this.hover(e));
    dom.addEventListener("pointerleave", () => this.setHover(null));
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!host.offsetParent) return; // hidden tab: do not burn the GPU
      const t = this.clock.getElapsedTime();
      for (const tick of this.ticks) tick(t);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  hover(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    const hit = this.ray.intersectObjects(this.pickables, false)[0]?.object ?? null;
    this.setHover(hit, e.clientX - r.left, e.clientY - r.top);
  }

  setHover(obj, x = 0, y = 0) {
    if (this.hovered && this.hovered !== obj) this.hovered.material.emissiveIntensity = this.hovered.userData.glow ?? 0.15;
    this.hovered = obj;
    this.renderer.domElement.style.cursor = obj?.userData.onClick ? "pointer" : "grab";
    if (!obj) { this.tip.hidden = true; return; }
    obj.material.emissiveIntensity = 0.75;
    this.tip.hidden = false;
    this.tip.textContent = obj.userData.tip;
    this.tip.style.left = `${Math.min(x + 14, this.host.clientWidth - 240)}px`;
    this.tip.style.top = `${y + 14}px`;
  }

  clear() {
    this.setHover(null);
    this.pickables = [];
    this.ticks = [];
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      o.traverse((n) => { n.geometry?.dispose(); n.material?.map?.dispose(); n.material?.dispose(); });
    }
  }

  /** A pickable solid. `data.tip` is the hover text, `data.onClick` an optional click handler. */
  solid(geometry, colour, position, data = {}) {
    const mat = new THREE.MeshStandardMaterial({
      color: colour, emissive: colour, emissiveIntensity: data.glow ?? 0.15, roughness: 0.35, metalness: 0.15,
      transparent: data.opacity !== undefined, opacity: data.opacity ?? 1,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.copy(position);
    mesh.userData = data;
    this.group.add(mesh);
    if (data.tip) this.pickables.push(mesh);
    return mesh;
  }

  line(a, b, colour, opacity = 1, dashed = false) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const mat = dashed
      ? new THREE.LineDashedMaterial({ color: colour, dashSize: 0.5, gapSize: 0.35, transparent: true, opacity })
      : new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity });
    const l = new THREE.Line(geo, mat);
    if (dashed) l.computeLineDistances();
    this.group.add(l);
    return l;
  }

  label(text, position, { size = 1, colour = "#e8f2ec" } = {}) {
    const c = document.createElement("canvas");
    const g = c.getContext("2d");
    g.font = "600 44px system-ui, sans-serif";
    c.width = Math.ceil(g.measureText(text).width) + 24;
    c.height = 72;
    g.font = "600 44px system-ui, sans-serif";
    g.fillStyle = "rgba(8,16,12,.72)";
    g.beginPath(); g.roundRect(0, 8, c.width, 56, 16); g.fill();
    g.fillStyle = colour;
    g.textBaseline = "middle";
    g.fillText(text, 12, 38);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
    s.scale.set((c.width / c.height) * size, size, 1);
    s.position.copy(position);
    this.group.add(s);
    return s;
  }


  /** Drifting sparkles so the scene has depth. */
  sparkles(count, spread, colour = 0x9fb0ff) {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) pos[i] = (Math.random() - 0.5) * spread;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: colour, size: 0.14, transparent: true, opacity: 0.8, depthWrite: false }));
    this.group.add(pts);
    this.ticks.push((t) => { pts.rotation.y = t * 0.02; });
    return pts;
  }

  /** A cricket field: striped outfield, boundary rope, pitch and a set of stumps at each end. */
  field(radius, y = 0) {
    const stripes = 8;
    for (let i = stripes; i >= 1; i--) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry((radius * i) / stripes, 64), new THREE.MeshStandardMaterial({ color: i % 2 ? 0x0f5a52 : 0x0b4a46, roughness: 0.95 }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = y + (stripes - i) * 0.002;
      this.group.add(disc);
    }
    const rope = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.12, 8, 96), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25 }));
    rope.rotation.x = Math.PI / 2;
    rope.position.y = y + 0.1;
    this.group.add(rope);
    const pitch = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.05, radius * 1.0), new THREE.MeshStandardMaterial({ color: 0xd8bd82, roughness: 0.9 }));
    pitch.position.y = y + 0.03;
    this.group.add(pitch);
    for (const end of [-1, 1]) this.stumps(new THREE.Vector3(0, y, end * radius * 0.5));
  }

  stumps(base) {
    const wood = new THREE.MeshStandardMaterial({ color: 0xf4e3b1, roughness: 0.5 });
    for (const dx of [-0.28, 0, 0.28]) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 10), wood);
      s.position.set(base.x + dx, base.y + 0.8, base.z);
      this.group.add(s);
    }
    for (const dx of [-0.14, 0.14]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 8), wood);
      b.rotation.z = Math.PI / 2;
      b.position.set(base.x + dx, base.y + 1.58, base.z);
      this.group.add(b);
    }
  }

  /** A pickable cricket ball: red sphere with a seam, slowly spinning. */
  ball(radius, colour, position, data = {}) {
    const ball = this.solid(new THREE.SphereGeometry(radius, 32, 24), colour, position, data);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.003, radius * 0.045, 8, 48), new THREE.MeshStandardMaterial({ color: 0xfff1d0 }));
    ball.add(seam);
    const phase = Math.random() * 6;
    this.ticks.push((t) => { ball.rotation.y = t * 0.8 + phase; ball.rotation.x = Math.sin(t * 0.5 + phase) * 0.4; });
    return ball;
  }

  /** An expanding ring that draws the eye to a node. */
  pulse(position, colour, size = 1.4) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), new THREE.MeshBasicMaterial({ color: colour, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.copy(position);
    this.group.add(ring);
    this.ticks.push((t) => {
      const k = (t * 0.9) % 1;
      ring.scale.setScalar(size * (1 + k * 1.6));
      ring.material.opacity = 0.9 * (1 - k);
      ring.quaternion.copy(this.camera.quaternion);
    });
  }

  /** Make a node float gently. */
  bob(mesh, amount = 0.25) {
    const y0 = mesh.position.y, phase = Math.random() * 6;
    this.ticks.push((t) => { mesh.position.y = y0 + Math.sin(t * 1.1 + phase) * amount; });
    return mesh;
  }

  view(position, target = new THREE.Vector3()) {
    this.camera.position.copy(position);
    this.controls.target.copy(target);
    this.controls.update();
  }
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** The evidence graph: batter in the centre, the similar batters around him, candidate bowlers on the outside. */
export function drawEvidence(stage, batter, suggestions, selected, onSelect) {
  stage.clear();
  stage.sparkles(260, 60);
  stage.field(24, -6);
  const R = 11;
  const mid = new Map(); // similar batter name -> node position
  const bat = stage.solid(new THREE.IcosahedronGeometry(1.25, 1), 0x2ee6d6, V(0, 0, 0), { glow: 0.5, tip: `${batter}: the batter whose wicket we are asking about` });
  stage.ticks.push((t) => { bat.rotation.y = t * 0.6; bat.rotation.x = t * 0.3; });
  stage.pulse(V(0, 0, 0), 0x2ee6d6, 1.6);
  stage.line(V(0, 0, 0), V(0, -6, 0), 0x2ee6d6, 0.35, true); // beam down to the batter's stumps
  stage.label(batter, V(0, 2.3, 0), { size: 1.15, colour: "#2ee6d6" });

  suggestions.forEach((s, i) => {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / suggestions.length) * 0.55 + 0.9; // keep the bowlers on a shallow dome
    const theta = i * 2.399963; // golden angle
    const dir = V(Math.sin(phi) * Math.cos(theta), (Math.cos(phi) - 0.35) * 0.9, Math.sin(phi) * Math.sin(theta));
    const pos = dir.clone().multiplyScalar(R);
    const on = i === selected;
    const dim = selected !== null && !on;
    const r = 0.55 + Math.min(1, s.score / 8) * 0.7;
    s.evidence.forEach((e, k) => {
      if (!mid.has(e.batter)) {
        const side = V(-dir.z, 0, dir.x).normalize().multiplyScalar((k - 1) * 2.6);
        const p = dir.clone().multiplyScalar(R * 0.5).add(side).add(V(0, (k % 2 ? 1 : -1) * 1.2, 0));
        mid.set(e.batter, p);
        stage.bob(stage.solid(new THREE.OctahedronGeometry(0.6), 0xffc931, p, { glow: 0.25, tip: `${e.batter}: dismissed by ${e.shared} of the same bowlers as ${batter}` }));
        stage.label(e.batter, p.clone().add(V(0, 1, 0)), { size: 0.7, colour: "#ffc931" });
      }
      const mp = mid.get(e.batter);
      stage.line(V(0, 0, 0), mp, 0xffc931, dim ? 0.12 : 0.55);
      stage.line(mp, pos, 0xffc931, dim ? 0.12 : on ? 1 : 0.55);
    });
    if (s.direct) stage.line(V(0, 0, 0), pos, 0x2ee6d6, dim ? 0.1 : 0.7, true);
    const tip = `${i + 1}. ${s.bowler}: ${s.score} per 100 balls, backed by ${s.similarUsed} similar batters.` +
      (s.direct ? ` ${batter} himself: out ${s.direct.out}x in ${s.direct.balls} balls.` : ` ${batter} has barely faced him.`);
    stage.ball(r * (on ? 1.25 : 1), 0xff3b5c, pos, { glow: on ? 0.55 : 0.15, tip, onClick: () => onSelect(i), opacity: dim ? 0.6 : 1 });
    if (on) stage.pulse(pos, 0xff3b5c, r * 1.5);
    stage.label(`${i + 1}. ${s.bowler}`, pos.clone().add(V(0, r + 1, 0)), { size: on ? 1.05 : 0.85, colour: on ? "#ffffff" : "#ff8fa3" });
  });
}

/** Danger bars: a bar per batter/bowler cell. Solid = his own record; ghost with edges = inferred through the graph. */
export function drawBars(stage, plan, league, heatColour) {
  stage.clear();
  const n = plan.rows.length, m = plan.attack.length;
  const dx = 2.3, dz = 1.7;
  const x0 = -((m - 1) * dx) / 2, z0 = -((n - 1) * dz) / 2;
  const height = (v) => 0.3 + Math.max(0, v - league * 0.6) * 2.2;
  plan.rows.forEach((row, i) => {
    stage.label(row.batter, V(x0 - 2.9, 0.2, z0 + i * dz), { size: 0.75 });
    row.cells.forEach((c, j) => {
      const p = V(x0 + j * dx, 0, z0 + i * dz);
      if (c.value === null) {
        stage.solid(new THREE.BoxGeometry(1.5, 0.08, 1.15), 0x1a3a6a, p.clone().setY(0.04), { glow: 0.05, tip: `${row.batter} vs ${c.bowler}: no data` });
        return;
      }
      const h = height(c.value);
      const col = new THREE.Color(heatColour(c.value));
      const inferred = c.source === "graph";
      const geo = new THREE.BoxGeometry(1.5, h, 1.15);
      const tip = inferred
        ? `${row.batter} vs ${c.bowler}: ${c.value.toFixed(1)} per 100 balls, INFERRED by the graph from ${c.inferred.similarUsed} similar batters` +
          (c.direct ? ` (own record only ${c.direct.balls} balls)` : " (never faced him)")
        : `${row.batter} vs ${c.bowler}: ${c.value.toFixed(1)} per 100 balls, own record ${c.direct.out} out in ${c.direct.balls} balls`;
      const bar = stage.solid(geo, col, p.clone().setY(h / 2), { glow: 0.15, tip, opacity: inferred ? 0.5 : undefined });
      if (inferred) {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xffc931 }));
        edges.position.copy(bar.position);
        stage.group.add(edges);
      }
    });
  });
  plan.attack.forEach((a, j) => stage.label(a.bowler, V(x0 + j * dx, 0.2, z0 + (n - 1) * dz + 1.9), { size: 0.75 }));
  const w = m * dx + 1.5, d = n * dz + 1;
  stage.sparkles(220, 70);
  stage.field(Math.max(w, d) * 0.95, -0.12);
  const lg = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: 0xffc931, transparent: true, opacity: 0.12, side: THREE.DoubleSide }));
  lg.rotation.x = -Math.PI / 2;
  lg.position.y = height(league);
  stage.group.add(lg);
  stage.label(`league average ${league.toFixed(2)}`, V(0, height(league) + 0.6, z0 - dz), { size: 0.6, colour: "#ffc931" });
}
