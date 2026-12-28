// Scenes chosen because they are hard to paint: thin things, see-through things, smoke and strong light. Like scenes.ts,
// they use ordinary three.js materials, and nothing in here knows about paint.
import * as THREE from 'three';
import { M, add, lathe, rng, sun, type LabScene } from './scenes';

type Vec = [number, number, number];
const V = (...p: Vec) => new THREE.Vector3(...p);

/** A picture drawn in code. */
function drawn(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const tiled = (t: THREE.Texture, x: number, y: number) => {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(x, y);
  return t;
};
/** A round bar from one point to another. */
function bar(p: THREE.Object3D, a: Vec, b: Vec, r: number, m: THREE.Material, r1 = r) {
  const d = V(...b).sub(V(...a)),
    o = add(p, new THREE.CylinderGeometry(r1, r, d.length(), 8), m);
  o.position.copy(V(...a)).addScaledVector(d, 0.5);
  o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
  return o;
}
/** Soft round puff, solid in the middle and clear at the rim. */
const puff = (seed: number) =>
  drawn(128, 128, (g) => {
    const r = rng(seed);
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28,
        d = r() * 30,
        x = 64 + Math.cos(a) * d,
        y = 64 + Math.sin(a) * d,
        R = 14 + r() * 18,
        k = g.createRadialGradient(x, y, 0, x, y, R);
      k.addColorStop(0, 'rgba(255,255,255,.3)');
      k.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = k;
      g.fillRect(0, 0, 128, 128);
    }
  });

/** Fine detail: grass, cut-out leaves, a wire fence and a bicycle, in open sun. */
export function garden(): LabScene {
  const s = new THREE.Scene(),
    r = rng(5),
    m4 = new THREE.Matrix4(),
    e = new THREE.Euler(),
    q = new THREE.Quaternion(),
    c = new THREE.Color();
  s.background = new THREE.Color(0xa9cfe6);
  s.fog = new THREE.Fog(0xc4dbe4, 14, 46);
  s.add(new THREE.HemisphereLight(0xcfe6ff, 0x5f7040, 1.2));
  sun(s, 0xffebc0, 3.8, [-6, 8, 5], 9, 30);
  add(s, new THREE.CircleGeometry(40, 48).rotateX(-Math.PI / 2), M(0x5f8038, 0.95));
  add(s, new THREE.PlaneGeometry(2, 30).rotateX(-Math.PI / 2), M(0xcdb58a, 0.95), 0.9, 0.012, 0).rotation.y = 0.28;

  // Grass: one curved blade, many times over.
  const blade = new THREE.PlaneGeometry(0.03, 1, 1, 4).translate(0, 0.5, 0),
    bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    bp.setX(i, bp.getX(i) * (1 - y * 0.9));
    bp.setZ(i, y * y * 0.35);
  }
  blade.computeVertexNormals();
  const grass = new THREE.InstancedMesh(blade, M(0xffffff, 0.8, { side: THREE.DoubleSide }), 9000);
  for (let i = 0; i < grass.count;) {
    const x = (r() - 0.5) * 15,
      z = 4.5 - r() * 11;
    if (Math.abs((x - 0.9) * Math.cos(0.28) - z * Math.sin(0.28)) < 0.95 + r() * 0.2) continue;
    const h = 0.22 + r() * r() * 0.55;
    q.setFromEuler(e.set((r() - 0.5) * 0.5, r() * 6.28, 0));
    grass.setMatrixAt(i, m4.compose(V(x, 0, z), q, V(1, h, h)));
    grass.setColorAt(i++, c.setHSL(0.2 + r() * 0.08, 0.5, 0.26 + r() * 0.16));
  }
  grass.receiveShadow = true;
  grass.frustumCulled = false;
  s.add(grass);

  // Trees of cut-out leaf cards. Each bough sways as a whole.
  const spray = drawn(256, 256, (g) => {
    const r = rng(3);
    g.strokeStyle = '#6b5236';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(128, 256);
    g.quadraticCurveTo(118, 130, 134, 20);
    g.stroke();
    for (let i = 0; i < 26; i++) {
      const y = 236 - i * 8.4,
        k = i % 2 ? 1 : -1;
      g.save();
      g.translate(128 + k * 3, y);
      g.rotate(k * (0.75 + r() * 0.5));
      g.fillStyle = `hsl(${88 + r() * 26},${42 + r() * 18}%,${34 + r() * 20}%)`;
      g.beginPath();
      g.ellipse(0, -34, 11, 34, 0, 0, 7);
      g.fill();
      g.restore();
    }
  });
  const leaf = M(0xffffff, 0.75, { map: spray, alphaTest: 0.5, side: THREE.DoubleSide }),
    bark = M(0x6a5140, 0.95),
    boughs: THREE.Group[] = [];
  for (const [tx, tz, size] of [
    [-3.3, -1.9, 1],
    [4.3, -3.2, 1.25],
  ]) {
    bar(s, [tx, 0, tz], [tx + 0.12, 2.1 * size, tz], 0.13 * size, bark, 0.08 * size);
    for (let b = 0; b < 7; b++) {
      const g = new THREE.Group(),
        a = b * 2.4,
        out = b === 6 ? 0 : 0.75 * size;
      g.position.set(tx + 0.1, 1.7 * size, tz);
      s.add(g);
      const mid = V(Math.cos(a) * out, (0.35 + (b % 3) * 0.35) * size, Math.sin(a) * out);
      bar(g, [0, 0, 0], [mid.x, mid.y, mid.z], 0.04 * size, bark, 0.02);
      const cards = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.62, 0.62), leaf, 34);
      for (let i = 0; i < 34; i++) {
        const d = V(r() - 0.5, r() - 0.5, r() - 0.5)
          .normalize()
          .multiplyScalar((0.35 + r() * 0.35) * size);
        q.setFromEuler(e.set(r() * 6, r() * 6, r() * 6));
        cards.setMatrixAt(i, m4.compose(d.add(mid), q, V(size, size, size)));
      }
      cards.castShadow = cards.receiveShadow = true;
      g.add(cards);
      boughs.push(g);
    }
  }

  // A wire fence.
  const post = M(0xe8e0cc, 0.8),
    wire = M(0x4a4c50, 0.5);
  for (let i = 0; i <= 6; i++) bar(s, [-7 + i * 1.4, 0, -3], [-7 + i * 1.4, 1.15, -3], 0.045, post);
  for (let k = 0; k < 5; k++) bar(s, [-7, 0.22 + k * 0.21, -3], [1.4, 0.22 + k * 0.21, -3], 0.008, wire);
  for (let i = 0; i < 42; i++) bar(s, [-7 + i * 0.2, 0.05, -3], [-7 + i * 0.2, 1.06, -3], 0.006, wire);

  // A bicycle: thin tubes and thinner spokes.
  const bike = new THREE.Group(),
    red = M(0xb8322a, 0.35),
    steel = M(0xd8dce0, 0.3, { metalness: 0.4 }),
    black = M(0x24242a, 0.7),
    wheels: THREE.Group[] = [];
  bike.position.set(-0.75, 0, 0.7);
  bike.rotation.set(0, 0.3, 0);
  s.add(bike);
  for (const x of [-0.78, 0.78]) {
    const w = new THREE.Group();
    w.position.set(x, 0.5, 0);
    bike.add(w);
    add(w, new THREE.TorusGeometry(0.47, 0.024, 10, 60), black);
    add(w, new THREE.TorusGeometry(0.44, 0.012, 8, 60), steel);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * 6.283;
      bar(w, [0, 0, i % 2 ? 0.03 : -0.03], [Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0], 0.0045, steel);
    }
    wheels.push(w);
  }
  const seat: Vec = [-0.3, 1.05, 0],
    pedals: Vec = [-0.08, 0.46, 0],
    head: Vec = [0.52, 1.02, 0];
  for (const [a, b] of [
    [pedals, seat],
    [pedals, head],
    [[-0.27, 0.95, 0], head],
    [[-0.78, 0.5, 0], pedals],
    [
      [-0.78, 0.5, 0],
      [-0.27, 0.95, 0],
    ],
    [
      [0.78, 0.5, 0],
      [0.48, 1.18, 0],
    ],
  ] as [Vec, Vec][])
    bar(bike, a, b, 0.022, red);
  add(bike, new THREE.SphereGeometry(0.13, 20, 12), black, -0.3, 1.09, 0).scale.set(1.2, 0.3, 0.7);
  bar(bike, [0.48, 1.18, -0.26], [0.48, 1.18, 0.26], 0.014, steel);
  add(bike, new THREE.TorusGeometry(0.1, 0.012, 8, 30), steel, ...pedals);

  // Flowers on long stems.
  for (let i = 0; i < 60; i++) {
    const x = 1.9 + r() * 2.6,
      z = 1.6 - r() * 3,
      h = 0.55 + r() * 0.5,
      dx = (r() - 0.5) * 0.2;
    bar(s, [x, 0, z], [x + dx, h, z], 0.008, M(0x4d7a34));
    add(
      s,
      new THREE.IcosahedronGeometry(0.045 + r() * 0.03, 1),
      M([0xd8406a, 0xf2f0e8, 0x7a5ac8, 0xf0b428][i % 4]),
      x + dx,
      h,
      z,
    );
  }
  return {
    scene: s,
    eye: [0.5, 1.5, 5.4],
    at: [-0.1, 0.95, 0],
    swing: 0.4,
    scale: 9,
    tick(t) {
      boughs.forEach((g, i) => g.rotation.set(0.04 * Math.sin(t * 1.1 + i), 0, 0.05 * Math.sin(t * 0.9 + i * 1.7)));
      wheels.forEach((w) => (w.rotation.z = -t * 0.8));
    },
  };
}

/** See-through things: thick glass, thin glass, water, a window, and a fish swimming behind it all. */
export function glass(): LabScene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0xbfd8e6);
  // What the glass reflects: a bright window on one side of a warm room.
  const room = drawn(512, 256, (g) => {
    const k = g.createLinearGradient(0, 0, 0, 256);
    k.addColorStop(0, '#8d8a86');
    k.addColorStop(0.55, '#6d6258');
    k.addColorStop(1, '#4b3626');
    g.fillStyle = k;
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#ffffff';
    for (const [x, y] of [
      [90, 50],
      [130, 50],
      [90, 92],
      [130, 92],
    ])
      g.fillRect(x, y, 35, 37);
  });
  room.mapping = THREE.EquirectangularReflectionMapping;
  s.environment = room;
  s.environmentIntensity = 0.9;
  s.add(new THREE.HemisphereLight(0xdfeaf2, 0x6a4a30, 0.5));
  sun(s, 0xffe8c0, 3.6, [-4, 6, 4], 5, 20);

  // The wall, with a window in it, and hills outside.
  const wall = M(0xc98f5e, 0.95);
  for (const [x, y, w, h] of [
    [-6.4, 1, 8, 9],
    [6.4, 1, 8, 9],
    [0, -1.6, 4.8, 4.4],
    [0, 4.6, 4.8, 1.6],
  ])
    add(s, new THREE.BoxGeometry(w, h, 0.2), wall, x, y, -2.4);
  const frame = M(0xf0ebde, 0.6);
  for (const x of [-2.4, 0, 2.4]) add(s, new THREE.BoxGeometry(0.09, 3.2, 0.14), frame, x, 2.2, -2.3);
  for (const y of [0.62, 2.2, 3.78]) add(s, new THREE.BoxGeometry(4.8, 0.09, 0.14), frame, 0, y, -2.3);
  const pane = M(0xcfe6ee, 0.05, { transparent: true, opacity: 0.18 });
  for (const x of [-1.2, 1.2]) add(s, new THREE.PlaneGeometry(2.4, 3.2), pane, x, 2.2, -2.32, false);
  for (const [x, y, z, R, col] of [
    [-6, -5.5, -16, 8, 0x6f9a52],
    [6, -7, -20, 11, 0x86a86a],
    [0, -11, -30, 16, 0x8fa9b8],
  ])
    add(s, new THREE.SphereGeometry(R, 40, 24), M(col, 0.95), x, y, z, false);

  add(s, new THREE.BoxGeometry(7, 0.16, 3.4), M(0x7a4a2c, 0.5), 0, -0.08, 0);
  const cloth = tiled(
    drawn(128, 128, (g) => {
      g.fillStyle = '#f3eee2';
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = 'rgba(190,48,44,.62)';
      g.fillRect(0, 0, 64, 128);
      g.fillRect(0, 0, 128, 64);
    }),
    9,
    6,
  );
  add(s, new THREE.PlaneGeometry(3.6, 2.4).rotateX(-Math.PI / 2), M(0xffffff, 0.95, { map: cloth }), 0.1, 0.008, 0.2);

  const clear = (color: number, o: THREE.MeshPhysicalMaterialParameters = {}) =>
    new THREE.MeshPhysicalMaterial({ color, roughness: 0.04, transmission: 1, ior: 1.45, thickness: 0.12, ...o });
  // Thick coloured bottle and a clear one, both of the kind that bends what is behind it.
  const bottle: [number, number][] = [
    [0, 0],
    [0.27, 0],
    [0.3, 0.05],
    [0.3, 0.85],
    [0.25, 1.02],
    [0.1, 1.2],
    [0.09, 1.55],
    [0.12, 1.57],
    [0.12, 1.65],
    [0.08, 1.65],
  ];
  add(s, lathe(bottle), clear(0x5fae7c), -1.35, 0, -0.55, false);
  add(s, lathe(bottle), clear(0xeaf4f6), 1.75, 0, -0.75, false).scale.set(0.85, 1.1, 0.85);
  add(
    s,
    lathe([
      [0, 0],
      [0.26, 0],
      [0.26, 0.02],
      [0.03, 0.05],
      [0.025, 0.55],
      [0.1, 0.62],
      [0.27, 0.82],
      [0.3, 1.02],
      [0.25, 1.3],
    ]),
    clear(0xffffff, { side: THREE.DoubleSide, thickness: 0.02 }),
    1.1,
    0,
    0.55,
    false,
  );
  add(
    s,
    lathe([
      [0, 0.63],
      [0.1, 0.65],
      [0.26, 0.83],
      [0.285, 0.98],
      [0, 0.98],
    ]),
    M(0x7a1226, 0.15),
    1.1,
    0,
    0.55,
  );

  // A thin tumbler and a fish bowl, of the simpler kind that is only see-through.
  const thin = M(0xdff0f4, 0.04, { transparent: true, opacity: 0.15, side: THREE.DoubleSide }),
    water = M(0x9fd0dc, 0.05, { transparent: true, opacity: 0.2 });
  add(s, new THREE.CylinderGeometry(0.24, 0.2, 0.75, 40, 1, true), thin, -0.62, 0.375, 0.95, false);
  add(s, new THREE.CylinderGeometry(0.222, 0.195, 0.48, 40), water, -0.62, 0.25, 0.95, false);
  bar(s, [-0.72, 0.03, 0.95], [-0.42, 1.05, 0.9], 0.022, M(0xe0483c, 0.5));
  const bowl = V(0.15, 0.62, -0.2);
  add(s, new THREE.SphereGeometry(0.64, 48, 32, 0, 6.2832, 0.62), thin, bowl.x, bowl.y, bowl.z, false);
  add(s, new THREE.SphereGeometry(0.6, 48, 32, 0, 6.2832, 1.2), water, bowl.x, bowl.y, bowl.z, false);
  add(s, new THREE.CylinderGeometry(0.34, 0.28, 0.08, 30), M(0xd8c49a, 0.95), bowl.x, 0.12, bowl.z);
  const fish = new THREE.Group(),
    gold = M(0xf06a10, 0.6, { emissive: 0xf05a08, emissiveIntensity: 0.35 });
  fish.scale.setScalar(1.35);
  add(fish, new THREE.SphereGeometry(0.13, 24, 16), gold).scale.set(1.35, 0.85, 0.55);
  const tail = add(
    fish,
    new THREE.ConeGeometry(0.11, 0.2, 4).rotateZ(-Math.PI / 2).scale(1, 1, 0.25),
    gold,
    -0.22,
    0,
    0,
  );
  add(fish, new THREE.SphereGeometry(0.018, 8, 6), M(0x111111), 0.12, 0.03, 0.055);
  add(fish, new THREE.SphereGeometry(0.018, 8, 6), M(0x111111), 0.12, 0.03, -0.055);
  s.add(fish);

  add(s, new THREE.SphereGeometry(0.27, 40, 28), M(0xffffff, 0.04, { metalness: 1 }), 0.42, 0.27, 1.05); // a mirror ball
  add(s, new THREE.SphereGeometry(0.23, 40, 28), M(0xe8b41c, 0.5), -1.95, 0.23, 0.45);
  add(s, new THREE.SphereGeometry(0.22, 40, 28), M(0xe0651c, 0.5), -1.75, 0.22, -0.95);
  return {
    scene: s,
    eye: [-0.4, 1.55, 4.9],
    at: [0, 0.8, 0],
    swing: 0.45,
    scale: 6,
    tick(t) {
      const a = t * 0.9;
      fish.position.set(
        bowl.x + Math.cos(a) * 0.3,
        bowl.y - 0.05 + 0.08 * Math.sin(t * 0.7),
        bowl.z + Math.sin(a) * 0.3,
      );
      fish.rotation.y = -a - Math.PI / 2;
      tail.rotation.y = 0.5 * Math.sin(t * 7);
    },
  };
}

/** Smoke, flames and sparks, by night. */
export function campfire(): LabScene {
  const s = new THREE.Scene(),
    r = rng(17);
  s.background = new THREE.Color(0x1c2744);
  s.fog = new THREE.Fog(0x22304e, 9, 34);
  s.add(new THREE.HemisphereLight(0x5a78b8, 0x2a2018, 0.9));
  sun(s, 0x8fa8e8, 0.8, [-6, 8, -4], 9, 30);
  const glow = new THREE.PointLight(0xff8a34, 30, 18, 1.8);
  glow.position.set(0, 0.8, 0);
  glow.castShadow = true;
  glow.shadow.mapSize.set(1024, 1024);
  glow.shadow.normalBias = 0.04;
  s.add(glow);
  add(s, new THREE.CircleGeometry(30, 48).rotateX(-Math.PI / 2), M(0x5a5a3e, 0.98));
  for (let i = 0; i < 26; i++) {
    const a = -0.35 - (i / 26) * 2.5,
      d = 6.5 + r() * 5,
      x = Math.cos(a) * d,
      z = Math.sin(a) * d,
      h = 1.1 + r() * 0.7;
    bar(s, [x, 0, z], [x, h, z], 0.1, M(0x3c2c22, 0.95));
    for (let k = 0; k < 3; k++)
      add(s, new THREE.ConeGeometry((0.95 - k * 0.22) * h, 1.3 * h, 9), M(0x2c4a38, 0.95), x, (1 + k * 0.7) * h, z);
  }
  // Tent
  const tent = add(
    s,
    new THREE.CylinderGeometry(1.15, 1.15, 2.6, 3, 1).rotateX(Math.PI / 2).rotateZ(Math.PI),
    M(0xc8783c, 0.9, { flatShading: true }),
    -2.7,
    0.57,
    -1.7,
  );
  tent.rotation.y = 0.75;
  // Stones, logs, and a pot on three poles
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * 6.283;
    add(
      s,
      new THREE.IcosahedronGeometry(0.15 + r() * 0.06, 1),
      M(0x7c7a78, 0.95),
      Math.cos(a) * 0.72,
      0.08,
      Math.sin(a) * 0.72,
    );
  }
  const wood = M(0x5a3a26, 0.95);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * 6.283;
    bar(
      s,
      [Math.cos(a) * 0.55, 0.05, Math.sin(a) * 0.55],
      [Math.cos(a + 2.8) * 0.1, 0.5, Math.sin(a + 2.8) * 0.1],
      0.06,
      wood,
    );
  }
  for (const [x, z, a] of [
    [2.1, 0.5, 1.1],
    [-1.6, 1.3, -0.6],
  ]) {
    const log = add(s, new THREE.CylinderGeometry(0.24, 0.26, 1.7, 14).rotateZ(Math.PI / 2), wood, x, 0.24, z);
    log.rotation.y = a;
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 6.283 + 0.5;
    bar(s, [Math.cos(a) * 1.05, 0, Math.sin(a) * 1.05], [0, 2, 0], 0.025, wood);
  }
  bar(s, [0, 2, 0], [0, 1.42, 0], 0.008, M(0x909090));
  add(
    s,
    lathe([
      [0, 1.08],
      [0.2, 1.1],
      [0.27, 1.22],
      [0.25, 1.42],
      [0.28, 1.44],
    ]),
    M(0x3a3c42, 0.4, { side: THREE.DoubleSide, metalness: 0.4 }),
  );

  // Flames are light, not surfaces: they only ever add.
  const tongue = drawn(64, 128, (g) => {
    for (const [w, h, col] of [
      [30, 118, 'rgba(255,90,20,.55)'],
      [21, 88, 'rgba(255,160,40,.7)'],
      [12, 56, 'rgba(255,240,170,.9)'],
    ] as [number, number, string][]) {
      g.filter = 'blur(4px)';
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(32, 124 - h);
      g.bezierCurveTo(32 + w * 1.3, 124 - h * 0.45, 32 + w, 124, 32, 124);
      g.bezierCurveTo(32 - w, 124, 32 - w * 1.3, 124 - h * 0.45, 32, 124 - h);
      g.fill();
    }
  });
  const flames = Array.from({ length: 7 }, (_, i) => {
    const o = add(
      s,
      new THREE.PlaneGeometry(0.55, 1.1).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({
        map: tongue,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      }),
      Math.cos(i * 2.4) * 0.16,
      0.12,
      Math.sin(i * 2.4) * 0.16,
      false,
    );
    o.rotation.y = i * 0.9;
    return o;
  });

  // Smoke, half of it flat cards and half of it sprites, as different engines and tools make it.
  const texture = [puff(3), puff(8)],
    smoke = Array.from({ length: 22 }, (_, i) => {
      const o = { map: texture[i % 2], transparent: true, depthWrite: false, color: 0xaab0c0 };
      const p =
        i % 2
          ? new THREE.Sprite(new THREE.SpriteMaterial(o))
          : new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial(o));
      p.renderOrder = 1;
      s.add(p);
      return p;
    });

  const spark = drawn(32, 32, (g) => {
      const k = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      k.addColorStop(0, '#fff');
      k.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = k;
      g.fillRect(0, 0, 32, 32);
    }),
    points = (n: number, color: number, size: number) => {
      const g = new THREE.BufferGeometry().setAttribute(
          'position',
          new THREE.BufferAttribute(new Float32Array(n * 3), 3),
        ),
        o = new THREE.Points(
          g,
          new THREE.PointsMaterial({
            map: spark,
            color,
            size,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false,
          }),
        );
      o.frustumCulled = false;
      s.add(o);
      return g.attributes.position;
    },
    sparks = points(60, 0xffa040, 0.07),
    stars = points(160, 0xdfe8ff, 1.4);
  for (let i = 0; i < stars.count; i++) {
    const a = r() * 6.28,
      y = 0.12 + r() * 0.8,
      k = Math.sqrt(1 - y * y);
    stars.setXYZ(i, Math.cos(a) * k * 200, y * 200, Math.sin(a) * k * 200);
  }
  return {
    scene: s,
    eye: [1, 1.7, 5.6],
    at: [-0.1, 1.15, 0],
    swing: 0.45,
    scale: 8,
    tick(t) {
      glow.intensity = 30 + 5 * Math.sin(t * 9) + 4 * Math.sin(t * 14.3 + 1);
      glow.position.x = 0.05 * Math.sin(t * 7);
      flames.forEach((o, i) => {
        o.scale.set(
          1 + 0.15 * Math.sin(t * 8 + i),
          0.75 + 0.3 * Math.sin(t * 6.3 + i * 2.1) * Math.sin(t * 9.1 + i),
          1,
        );
        o.rotation.z = 0.12 * Math.sin(t * 5 + i * 1.3);
      });
      smoke.forEach((o, i) => {
        const u = (t * 0.16 + i / smoke.length) % 1,
          k = 0.7 + u * 2.1;
        o.position.set(u * u * 1.7 + 0.2 * Math.sin(i * 2.1 + u * 5), 0.95 + u * 3.6, 0.15 * Math.sin(i * 3.7));
        o.scale.set(k, k, k);
        (o.material as THREE.MeshBasicMaterial).opacity = 0.62 * Math.min(1, u * 6) * (1 - u);
      });
      for (let i = 0; i < sparks.count; i++) {
        const u = (t * (0.3 + (i % 7) * 0.05) + i * 0.618) % 1;
        sparks.setXYZ(
          i,
          Math.sin(i * 5.1 + u * 6) * (0.15 + u * 0.5) + u * u * 0.6,
          0.4 + u * 2.8,
          Math.cos(i * 3.3 + u * 5) * (0.15 + u * 0.4),
        );
      }
      sparks.needsUpdate = true;
    },
  };
}

/** Strong light: hard sun through a slatted window into a dark room of patterned surfaces, with a turning fan in its way. */
export function studio(): LabScene {
  const s = new THREE.Scene(),
    r = rng(23);
  s.background = new THREE.Color(0xfff4d8);
  s.add(new THREE.HemisphereLight(0x8fa4c8, 0x4a3424, 0.8));
  sun(s, 0xffe2a8, 9, [-6.4, 5.6, 1.6], 7, 24);
  const brick = drawn(512, 512, (g) => {
      g.fillStyle = '#b9ab98';
      g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 16; y++)
        for (let x = -1; x < 8; x++) {
          g.fillStyle = `hsl(${10 + r() * 12},${36 + r() * 16}%,${32 + r() * 15}%)`;
          g.fillRect(x * 64 + (y % 2) * 32 + 2, y * 32 + 2, 60, 28);
        }
    }),
    planks = drawn(512, 512, (g) => {
      for (let x = 0; x < 8; x++) {
        const l = 34 + r() * 14;
        g.fillStyle = `hsl(28,38%,${l}%)`;
        g.fillRect(x * 64, 0, 64, 512);
        for (let i = 0; i < 9; i++) {
          g.fillStyle = `hsla(26,40%,${l - 10}%,.5)`;
          g.fillRect(x * 64 + r() * 60, 0, 1 + r() * 2, 512);
        }
        g.fillStyle = '#2c1c12';
        g.fillRect(x * 64, 0, 2, 512);
        g.fillRect(x * 64, r() * 512, 64, 3);
      }
    }),
    bricks = M(0xffffff, 0.95, { map: tiled(brick, 2.6, 1.6) });
  add(s, new THREE.BoxGeometry(8, 0.2, 7), M(0xffffff, 0.6, { map: tiled(planks, 2.4, 2) }), 0, -0.1, 0);
  add(s, new THREE.BoxGeometry(8, 4.6, 0.2), bricks, 0, 2.2, -3.4);
  add(s, new THREE.BoxGeometry(0.2, 4.6, 7), bricks, 4, 2.2, 0);
  add(s, new THREE.BoxGeometry(8, 0.2, 7), M(0x6a5a4a, 0.95), 0, 4.5, 0);
  // The sunny wall: solid, but for one tall window with bars.
  const side = M(0xa89078, 0.95),
    bars = M(0x3a332c, 0.7);
  for (const [y, h, z, d] of [
    [0.35, 0.9, 0, 7],
    [4.15, 0.7, 0, 7],
    [2.3, 3.2, -2.75, 1.5],
    [2.3, 3.2, 2.75, 1.5],
  ])
    add(s, new THREE.BoxGeometry(0.2, h, d), side, -4, y, z);
  for (let i = 0; i <= 4; i++) add(s, new THREE.BoxGeometry(0.07, 3.1, 0.07), bars, -4, 2.3, -2 + i);
  for (let i = 1; i < 3; i++) add(s, new THREE.BoxGeometry(0.07, 0.07, 4), bars, -4, 0.8 + i, 0);
  const fan = new THREE.Group();
  fan.position.set(-3.7, 2.9, 0.6);
  s.add(fan);
  for (let i = 0; i < 4; i++) {
    const b = add(fan, new THREE.BoxGeometry(0.03, 0.85, 0.26).translate(0, 0.5, 0), bars);
    b.rotation.x = (i * Math.PI) / 2;
  }

  // Shafts of light in the dust, which only ever add.
  const beam = drawn(8, 128, (g) => {
      const k = g.createLinearGradient(0, 0, 0, 128);
      k.addColorStop(0, 'rgba(255,236,190,.34)');
      k.addColorStop(1, 'rgba(255,236,190,0)');
      g.fillStyle = k;
      g.fillRect(0, 0, 8, 128);
    }),
    shaft = new THREE.MeshBasicMaterial({
      map: beam,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
    fall = V(6.4, -5.6, -1.6).normalize().multiplyScalar(5.2);
  for (let i = 0; i < 4; i++) {
    const g = new THREE.BufferGeometry(),
      z = -1.9 + i,
      p = [V(-3.9, 3.7, z), V(-3.9, 3.7, z + 0.8)],
      f = p.map((a) => a.clone().add(fall));
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [p[0], p[1], f[0], f[1]].flatMap((a) => a.toArray()),
        3,
      ),
    );
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
    g.setIndex([0, 2, 1, 1, 2, 3]);
    add(s, g, shaft, 0, 0, 0, false).receiveShadow = false;
  }

  // An easel with a striped picture, a stool, jars, plaster shapes and a lamp too bright to look at.
  const pine = M(0xb98a54, 0.7),
    easel = new THREE.Group();
  easel.position.set(0.9, 0, -1.1);
  easel.rotation.y = -0.35;
  s.add(easel);
  bar(easel, [-0.6, 0, 0.25], [-0.12, 2.5, -0.15], 0.035, pine);
  bar(easel, [0.6, 0, 0.25], [0.12, 2.5, -0.15], 0.035, pine);
  bar(easel, [0, 0, -0.85], [0, 2.3, -0.15], 0.035, pine);
  const picture = drawn(256, 192, (g) => {
    ['#26406e', '#d8643a', '#f0c860', '#5a8a78', '#e8dcc4'].forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(0, i * 39, 256, 39);
    });
    g.fillStyle = '#fff6da';
    g.beginPath();
    g.arc(180, 58, 26, 0, 7);
    g.fill();
  });
  add(easel, new THREE.BoxGeometry(1.7, 1.25, 0.05), M(0xffffff, 0.8, { map: picture }), 0, 1.55, 0.09).rotation.x =
    -0.15;
  add(easel, new THREE.BoxGeometry(1.3, 0.05, 0.14), pine, 0, 0.88, 0.17);
  const white = M(0xf2ece0, 0.85);
  add(s, new THREE.CylinderGeometry(0.42, 0.42, 0.07, 30), pine, -1.35, 0.78, 0.35);
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + 0.4;
    bar(
      s,
      [-1.35 + Math.cos(a) * 0.42, 0, 0.35 + Math.sin(a) * 0.42],
      [-1.35 + Math.cos(a) * 0.28, 0.76, 0.35 + Math.sin(a) * 0.28],
      0.028,
      pine,
    );
  }
  add(s, new THREE.SphereGeometry(0.3, 40, 28), white, -1.35, 1.11, 0.35);
  add(s, new THREE.ConeGeometry(0.4, 1, 40), white, -0.2, 0.5, 1);
  add(s, new THREE.BoxGeometry(0.62, 0.62, 0.62), white, 2.1, 0.31, 0.5).rotation.y = 0.6;
  for (let i = 0; i < 4; i++)
    add(
      s,
      new THREE.CylinderGeometry(0.09, 0.09, 0.26, 20),
      M([0xc03a2c, 0x2c5aa0, 0xe0a828, 0x3c7a4c][i], 0.4),
      2.75 + (i % 2) * 0.24,
      0.13,
      -0.6 + i * 0.22,
    );
  bar(s, [2.6, 4.4, -1.6], [2.6, 3.1, -1.6], 0.012, bars);
  add(
    s,
    new THREE.SphereGeometry(0.17, 24, 16),
    M(0xffffff, 0.5, { emissive: 0xffb060, emissiveIntensity: 12 }),
    2.6,
    3,
    -1.6,
    false,
  );
  const lamp = new THREE.PointLight(0xffa050, 9, 8);
  lamp.position.set(2.6, 3, -1.6);
  s.add(lamp);
  return {
    scene: s,
    eye: [-1.2, 1.9, 5.4],
    at: [0.25, 1.35, -0.6],
    swing: 0.28,
    scale: 8,
    tick(t) {
      fan.rotation.x = t * 1.3;
    },
  };
}
