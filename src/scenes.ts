// Ordinary three.js scenes: standard materials, lights and animation. Nothing in here knows about paint.
import * as THREE from 'three';
import { TeapotGeometry } from 'three/addons/geometries/TeapotGeometry.js';

export interface LabScene {
  scene: THREE.Scene;
  eye: [number, number, number];
  at: [number, number, number];
  /** How far the camera drifts either way, in radians. 0 means all the way round. */
  swing: number;
  /** Rough size in world units. */
  scale: number;
  tick(t: number): void;
}
type Pair = [number, number];

export const M = (color: number, roughness = 0.8, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, ...o });
export const add = (
  p: THREE.Object3D,
  g: THREE.BufferGeometry,
  m: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = true,
) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = cast;
  o.receiveShadow = true;
  p.add(o);
  return o;
};
export const lathe = (pts: Pair[], n = 48) =>
  new THREE.LatheGeometry(
    pts.map((p) => new THREE.Vector2(...p)),
    n,
  );
export const rng = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;
export function sun(s: THREE.Scene, color: number, k: number, pos: [number, number, number], size: number, far = 60) {
  const l = new THREE.DirectionalLight(color, k);
  l.position.set(...pos);
  l.castShadow = true;
  l.shadow.mapSize.set(2048, 2048);
  Object.assign(l.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 0.1, far });
  l.shadow.bias = -0.0006;
  l.shadow.normalBias = 0.03;
  s.add(l);
  return l;
}

export function tabletop(): LabScene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x2c3a3c);
  s.add(new THREE.HemisphereLight(0x9fc0d8, 0x5a3a22, 0.9));
  sun(s, 0xffe2b0, 4.2, [-4, 5, 3.2], 4, 20);
  const g = new THREE.PlaneGeometry(14, 7, 220, 60),
    a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i),
      y = a.getY(i);
    a.setZ(i, 0.22 * Math.sin(x * 3.1 + Math.sin(y * 0.7) * 0.8) + 0.1 * Math.sin(x * 7.3 + y * 0.5));
  }
  g.computeVertexNormals();
  add(s, g, M(0x2f6d73, 0.9, { side: THREE.DoubleSide }), 0, 2, -2.6);
  add(s, new THREE.CylinderGeometry(3.1, 3.1, 0.16, 90), M(0x8a5230, 0.55), 0, -0.08, 0);
  const c = new THREE.PlaneGeometry(2.6, 2.2, 90, 80),
    b = c.attributes.position;
  for (let i = 0; i < b.count; i++) {
    const x = b.getX(i),
      y = b.getY(i);
    b.setZ(i, 0.03 + 0.05 * Math.max(0, Math.sin(x * 4 + y * 3) * Math.sin(y * 5 - x)));
  }
  c.computeVertexNormals();
  const cl = add(s, c, M(0xf1ead9, 0.95, { side: THREE.DoubleSide }), 0.55, 0, 0.55);
  cl.rotation.set(-Math.PI / 2, 0, 0.3);
  add(s, new TeapotGeometry(0.52, 18), M(0x2a56a8, 0.22, { side: THREE.DoubleSide }), -0.95, 0.53, -0.25).rotation.y =
    0.5;
  add(
    s,
    lathe([
      [0, 0],
      [0.35, 0],
      [0.38, 0.05],
      [0.7, 0.32],
      [0.78, 0.5],
      [0.74, 0.5],
      [0.62, 0.3],
      [0, 0.1],
    ]),
    M(0xd9d2c3, 0.4, { side: THREE.DoubleSide }),
    0.75,
    0.06,
    0.1,
  );
  for (const [x, y, z, col, r] of [
    [0.6, 0.5, 0.1, 0xe8791c, 0.24],
    [0.98, 0.5, 0.22, 0xefa01e, 0.23],
    [0.8, 0.52, -0.18, 0xd8481c, 0.24],
    [0.8, 0.82, 0.06, 0xf0b52a, 0.22],
    [-0.35, 0.25, 0.95, 0xc3202a, 0.24],
    [1.7, 0.26, 0.75, 0x7fa32e, 0.25],
  ])
    add(s, new THREE.SphereGeometry(r, 40, 28), M(col, 0.5), x, y, z);
  const pear = lathe([
    [0, 0],
    [0.16, 0.01],
    [0.27, 0.12],
    [0.29, 0.24],
    [0.22, 0.4],
    [0.13, 0.54],
    [0.09, 0.64],
    [0, 0.68],
  ]);
  add(s, pear, M(0xb9b13a, 0.55), 0.05, 0.06, 1.25).rotation.z = -0.08;
  const p2 = add(s, pear, M(0xc9a13a, 0.55), 0.62, 0.34, 1.35);
  p2.rotation.set(0.3, 0, 1.5);
  add(
    s,
    lathe([
      [0, 0],
      [0.27, 0],
      [0.29, 0.06],
      [0.29, 0.95],
      [0.24, 1.12],
      [0.09, 1.28],
      [0.085, 1.62],
      [0.11, 1.64],
      [0.11, 1.72],
      [0, 1.72],
    ]),
    M(0x1f4a2c, 0.12, { metalness: 0.1 }),
    -0.05,
    0,
    -0.85,
  );
  add(
    s,
    lathe([
      [0, 0],
      [0.2, 0],
      [0.33, 0.3],
      [0.3, 0.62],
      [0.17, 0.86],
      [0.2, 1.02],
    ]),
    M(0xb4502e, 0.7, { side: THREE.DoubleSide }),
    1.75,
    0,
    -0.75,
  );
  const r = rng(7);
  for (let i = 0; i < 9; i++) {
    const h = 0.5 + r() * 0.55,
      t = r() * 6.28,
      q = 0.1 + r() * 0.35,
      tip = new THREE.Vector3(Math.cos(t) * q, 1 + h, Math.sin(t) * q);
    const f = new THREE.Group();
    f.position.set(1.75, 0, -0.75);
    s.add(f);
    add(
      f,
      new THREE.TubeGeometry(
        new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.7, 0), new THREE.Vector3(0, 1.3, 0), tip),
        10,
        0.014,
        6,
      ),
      M(0x4d7a34),
    );
    const col = [0xf3c623, 0xf08a24, 0xf7e9c4][i % 3];
    for (let k = 0; k < 9; k++) {
      const e = add(f, new THREE.SphereGeometry(0.1, 10, 8), M(col));
      e.scale.set(1, 0.22, 0.5);
      const w = (k / 9) * 6.28;
      e.position.copy(tip).add(new THREE.Vector3(Math.cos(w) * 0.11, 0, Math.sin(w) * 0.11));
      e.rotation.y = -w;
    }
    add(f, new THREE.SphereGeometry(0.06, 12, 8), M(0x5b3214), tip.x, tip.y + 0.02, tip.z);
  }
  return { scene: s, eye: [0.6, 2.1, 5.2], at: [0.25, 0.62, 0], swing: 0.7, scale: 5, tick() {} };
}

export function valley(): LabScene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x8fbbe0);
  s.fog = new THREE.Fog(0xb9cfe0, 40, 150);
  s.add(new THREE.HemisphereLight(0xbfdcff, 0x6a7040, 1.1));
  sun(s, 0xffdf9e, 3.6, [-24, 20, 12], 34, 90);
  const n = (x: number, z: number) =>
    Math.sin(x * 0.13) * Math.cos(z * 0.11) +
    0.5 * Math.sin(x * 0.31 + 1.3) * Math.sin(z * 0.27) +
    0.2 * Math.sin(x * 0.8 + z * 0.6);
  const hgt = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    return (
      Math.max(0, r - 11) * 0.16 * (1.1 + n(x, z) * 0.7) +
      n(x, z) * 0.5 -
      Math.max(0, 1 - Math.hypot(x + 2, z - 1) / 9.5) * 2.6 +
      (r > 38 ? (r - 38) * 0.55 * (1 + 0.9 * Math.sin(Math.atan2(z, x) * 9) * Math.cos(Math.atan2(z, x) * 5)) : 0)
    );
  };
  const g = new THREE.PlaneGeometry(170, 170, 260, 260).rotateX(-Math.PI / 2),
    p = g.attributes.position,
    col: number[] = [],
    c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      y = hgt(x, z);
    p.setY(i, y);
    c.set(y < -0.35 ? 0xc9b27a : y > 13 ? 0xe6e8f0 : y > 7 ? 0x7d7a8c : n(x * 2, z * 2) > 0.35 ? 0xc2a83c : 0x6f9440);
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  add(s, g, M(0xffffff, 0.95, { vertexColors: true }), 0, 0, 0, false);
  add(
    s,
    new THREE.CircleGeometry(14, 60).rotateX(-Math.PI / 2),
    M(0x3f7fa6, 0.12, { metalness: 0.25 }),
    -2,
    -0.55,
    1,
    false,
  );
  type Tree = [x: number, y: number, z: number, size: number];
  const r = rng(11),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    pts: Tree[] = [];
  while (pts.length < 330) {
    const a = r() * 6.28,
      d = 9 + r() * 30,
      x = Math.cos(a) * d,
      z = Math.sin(a) * d,
      y = hgt(x, z);
    if (y > -0.1 && y < 6 && n(x + 9, z) > -0.35 && !(d > 12 && Math.hypot(x + 13, z - 15) < 13))
      pts.push([x, y, z, 0.7 + r() * 0.9]);
  }
  const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: Tree[], f: (t: Tree, i: number) => void) => {
    const o = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => {
      f(t, i);
      o.setMatrixAt(i, m4);
      o.setColorAt(i, c);
    });
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    s.add(o);
  };
  const pine = pts.filter((_, i) => i % 3),
    round = pts.filter((_, i) => i % 3 === 0);
  for (const k of [0, 1, 2])
    inst(new THREE.ConeGeometry(0.75 - k * 0.17, 1.3, 9), M(0xffffff, 0.9), pine, ([x, y, z, h], i) => {
      m4.compose(new THREE.Vector3(x, y + (0.9 + k * 0.62) * h, z), q, new THREE.Vector3(h, h, h));
      c.setHSL(0.33 + (i % 7) * 0.008, 0.42, 0.2 + (i % 5) * 0.02);
    });
  inst(new THREE.IcosahedronGeometry(0.95, 2), M(0xffffff, 0.9), round, ([x, y, z, h], i) => {
    m4.compose(new THREE.Vector3(x, y + 1.5 * h, z), q, new THREE.Vector3(h, h * 1.1, h));
    c.setHSL([0.09, 0.13, 0.06, 0.2][i % 4], 0.7, 0.4);
  });
  inst(new THREE.CylinderGeometry(0.1, 0.14, 1.2, 7), M(0xffffff, 0.9), pts, ([x, y, z, h]) => {
    m4.compose(new THREE.Vector3(x, y + 0.5 * h, z), q, new THREE.Vector3(h, h, h));
    c.set(0x5b4030);
  });
  const house = (x: number, z: number, a: number, w: number) => {
    const h = new THREE.Group();
    h.position.set(x, hgt(x, z) - 0.1, z);
    h.rotation.y = a;
    s.add(h);
    add(h, new THREE.BoxGeometry(2.2, 1.4, 1.6), M(w), 0, 0.7, 0);
    const roof = add(h, new THREE.CylinderGeometry(0, 1.65, 1.1, 4, 1).rotateY(Math.PI / 4), M(0xb0442c), 0, 1.92, 0);
    roof.scale.set(1.12, 1, 0.85);
    add(h, new THREE.BoxGeometry(0.3, 0.9, 0.3), M(0x8c6a58), 0.6, 2.1, 0.1);
    add(h, new THREE.BoxGeometry(0.4, 0.75, 0.06), M(0x35506b), 0, 0.4, 0.82);
  };
  house(7.6, -5.4, -0.7, 0xf0e4cc);
  house(10.6, -3.2, -1.1, 0xe7c9a0);
  house(5.6, -8.4, -0.3, 0xf3efe4);
  const clouds: THREE.Group[] = [];
  for (let i = 0; i < 9; i++) {
    const k = new THREE.Group(),
      a = (i / 9) * 6.28;
    k.position.set(Math.cos(a) * 62, 26 + r() * 9, Math.sin(a) * 62);
    for (let j = 0; j < 8; j++) {
      const b = add(
        k,
        new THREE.SphereGeometry(3 + r() * 3, 20, 14),
        M(0xffffff, 1, { emissive: 0x8a93a6, emissiveIntensity: 0.55, fog: false }),
        (r() - 0.5) * 17,
        (r() - 0.5) * 2.5,
        (r() - 0.5) * 9,
        false,
      );
      b.scale.y = 0.6;
    }
    s.add(k);
    clouds.push(k);
  }
  const boat = new THREE.Group();
  s.add(boat);
  const hull = add(
    boat,
    new THREE.SphereGeometry(0.8, 24, 12, 0, 6.3, 1.57, 1.57),
    M(0x7a3a22, 0.7, { side: THREE.DoubleSide }),
    0,
    0.28,
    0,
  );
  hull.scale.set(1.4, 0.55, 0.55);
  add(boat, new THREE.CylinderGeometry(0.03, 0.04, 2.5, 6), M(0x4a3524), 0, 1.4, 0);
  const sh = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.15, 0.1), new THREE.Vector2(0, 2.1)]);
  add(boat, new THREE.ShapeGeometry(sh), M(0xf4ead2, 0.9, { side: THREE.DoubleSide }), 0.06, 0.5, 0);
  return {
    scene: s,
    eye: [-12.5, 4.6, 14],
    at: [2, 1.3, -2],
    swing: 0.32,
    scale: 30,
    tick(t) {
      const a = t * 0.13;
      boat.position.set(-2 + Math.cos(a) * 4.2, -0.55 + 0.04 * Math.sin(t * 1.7), 1 + Math.sin(a) * 4.2);
      boat.rotation.set(0.05 * Math.sin(t * 1.3), -a - Math.PI / 2, 0);
      clouds.forEach((k, i) => {
        const b = (i / 9) * 6.28 + t * 0.006;
        k.position.x = Math.cos(b) * 62;
        k.position.z = Math.sin(b) * 62;
      });
    },
  };
}

export function dancers(): LabScene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x1a1420);
  s.add(new THREE.HemisphereLight(0xc9b4e8, 0x5b3020, 0.85));
  sun(s, 0xffd49a, 3.4, [5, 9, 6], 9, 30);
  const pl = new THREE.PointLight(0x7aa4ff, 60, 30);
  pl.position.set(-6, 4, -2);
  s.add(pl);
  const fl = 16,
    fg = new THREE.InstancedMesh(new THREE.BoxGeometry(0.98, 0.1, 0.98), M(0xffffff, 0.35), fl * fl),
    m = new THREE.Matrix4(),
    c = new THREE.Color();
  for (let i = 0; i < fl * fl; i++) {
    const x = i % fl,
      z = (i / fl) | 0;
    fg.setMatrixAt(i, m.makeTranslation(x - 7.5, -0.05, z - 7.5));
    fg.setColorAt(i, c.set((x + z) % 2 ? 0xb9875a : 0x6b3d2a));
  }
  fg.receiveShadow = true;
  s.add(fg);
  add(
    s,
    new THREE.CylinderGeometry(8.6, 8.6, 9, 80, 1, true),
    M(0x7d2f3a, 0.9, { side: THREE.BackSide }),
    0,
    4.4,
    0,
    false,
  );
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * 6.283,
      x = Math.cos(a) * 7.4,
      z = Math.sin(a) * 7.4;
    add(
      s,
      lathe(
        [
          [0, 0],
          [0.5, 0],
          [0.5, 0.25],
          [0.34, 0.4],
          [0.3, 5.4],
          [0.5, 5.7],
          [0.5, 6],
          [0, 6],
        ],
        24,
      ),
      M(0xe2cfa6, 0.6),
      x,
      0,
      z,
    );
  }
  // banners: real skinned meshes, so bone-driven surfaces are tested too
  const banners: THREE.Bone[][] = [];
  for (let k = 0; k < 5; k++) {
    const g = new THREE.PlaneGeometry(1.3, 4, 10, 40).translate(0, -2, 0),
      pa = g.attributes.position,
      si: number[] = [],
      sw: number[] = [];
    for (let i = 0; i < pa.count; i++) {
      const u = Math.min(4.999, (-pa.getY(i) / 4) * 5),
        b = Math.floor(u);
      si.push(b, b + 1, 0, 0);
      sw.push(1 - u + b, u - b, 0, 0);
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    const bones = Array.from({ length: 6 }, (_, i) => {
      const b = new THREE.Bone();
      b.position.y = i ? -0.8 : 0;
      return b;
    });
    bones.forEach((b, i) => i && bones[i - 1].add(b));
    const o = new THREE.SkinnedMesh(g, M([0xe0b03a, 0x2f7f86, 0xd9d0c0][k % 3], 0.8, { side: THREE.DoubleSide }));
    o.add(bones[0]);
    o.bind(new THREE.Skeleton(bones));
    o.frustumCulled = false;
    o.castShadow = true;
    const a = ((k * 2 + 1) / 10) * 6.283;
    o.position.set(Math.cos(a) * 6.9, 6.2, Math.sin(a) * 6.9);
    o.rotation.y = -a + Math.PI / 2;
    s.add(o);
    banners.push(bones);
  }
  const skin = 0xe2ac84,
    limb = (p: THREE.Object3D, r0: number, r1: number, l: number, mat: THREE.Material) => {
      const g = new THREE.Group();
      p.add(g);
      add(g, new THREE.CapsuleGeometry((r0 + r1) / 2, l, 6, 14), mat, 0, -l / 2, 0);
      return g;
    };
  type Joint = [THREE.Group, THREE.Group];
  function person(dress: number, hair: number, lady: boolean) {
    let skirt: THREE.Mesh | undefined;
    const b = new THREE.Group(),
      sk = M(skin, 0.6),
      cl = M(dress, 0.75, { side: THREE.DoubleSide }),
      hr = M(hair, 0.7);
    add(
      b,
      lathe(
        [
          [0.17, 0.95],
          [0.15, 1.08],
          [0.21, 1.32],
          [0.2, 1.45],
          [0.07, 1.52],
          [0.065, 1.62],
        ],
        28,
      ),
      cl,
    );
    add(b, new THREE.SphereGeometry(0.135, 28, 20), sk, 0, 1.74, 0).scale.y = 1.2;
    add(b, new THREE.SphereGeometry(0.15, 24, 18), hr, 0, 1.79, -0.035);
    if (lady) add(b, new THREE.SphereGeometry(0.08, 18, 12), hr, 0, 1.88, -0.13);
    add(b, new THREE.SphereGeometry(0.022, 8, 6), sk, 0, 1.73, 0.145);
    if (lady) {
      const n = 90,
        pts: Pair[] = [];
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        pts.push([0.15 + 0.62 * Math.pow(u, 1.25), 1.02 - 0.95 * u]);
      }
      const g = lathe(pts, n),
        q = g.attributes.position;
      for (let i = 0; i < q.count; i++) {
        const x = q.getX(i),
          z = q.getZ(i),
          u = (1.02 - q.getY(i)) / 0.95,
          k = 1 + 0.11 * u * Math.sin(Math.atan2(z, x) * 11);
        q.setX(i, x * k);
        q.setZ(i, z * k);
      }
      g.computeVertexNormals();
      skirt = add(b, g, cl);
    }
    const legs = [-1, 1].map((k): Joint => {
      const l = limb(b, 0.09, 0.07, 0.42, lady ? sk : M(0x23222c));
      l.position.set(k * 0.09, 0.92, 0);
      const f = limb(l, 0.065, 0.05, 0.4, lady ? sk : M(0x23222c));
      f.position.y = -0.44;
      return [l, f];
    });
    const arms = [-1, 1].map((k): Joint => {
      const l = limb(b, 0.05, 0.045, 0.24, lady ? sk : cl);
      l.position.set(k * 0.23, 1.4, 0);
      const f = limb(l, 0.042, 0.036, 0.22, sk);
      f.position.y = -0.28;
      return [l, f];
    });
    return Object.assign(b, { legs, arms, skirt });
  }
  const pairs = [
    [0xf0e6ee, 0x8a2f1c, 0x2b3560, 0x2a1a12],
    [0xe0a02c, 0x1c130e, 0x7b1f2c, 0x6a4a2a],
    [0x3f9a8c, 0xc99a4a, 0x2a2a30, 0x15100c],
  ].map(([d1, h1, d2, h2]) => {
    const g = new THREE.Group(),
      w = person(d1, h1, true),
      n = person(d2, h2, false);
    w.position.z = -0.36;
    n.position.z = 0.36;
    n.rotation.y = Math.PI;
    g.add(w, n);
    s.add(g);
    return { g, w, n };
  });
  return {
    scene: s,
    eye: [0.4, 2.1, 6.3],
    at: [0, 1.25, 0],
    swing: 0.5,
    scale: 9,
    tick(t) {
      pairs.forEach(({ g, w, n }, i) => {
        const a = t * 0.28 + i * 2.094,
          R = 2.1;
        g.position.set(Math.cos(a) * R, 0, Math.sin(a) * R);
        g.rotation.y = -t * 1.7 - i;
        const st = t * 3.4 + i;
        g.position.y = 0.035 * Math.abs(Math.sin(st));
        if (w.skirt) w.skirt.rotation.set(0.07 * Math.sin(st), 0, 0.07 * Math.cos(st));
        for (const [p, k] of [
          [w, 1],
          [n, -1],
        ] as const) {
          p.legs.forEach(([l, f], j) => {
            const q = Math.sin(st + j * Math.PI) * k;
            l.rotation.x = -0.3 * q;
            f.rotation.x = 0.35 * Math.max(0, q);
          });
          p.arms.forEach(([l, f], j) => {
            const out = (j ? 1 : -1) * k;
            l.rotation.set(out > 0 ? -0.5 : -1.05, 0, (j ? 1 : -1) * (out > 0 ? 1.35 : 0.5));
            f.rotation.x = -0.45;
          });
        }
      });
      banners.forEach((b, k) =>
        b.forEach((o, i) =>
          o.rotation.set(0.12 * Math.sin(t * 1.3 - i * 0.8 + k), 0, 0.05 * Math.sin(t * 0.9 - i * 0.6 + k)),
        ),
      );
    },
  };
}
