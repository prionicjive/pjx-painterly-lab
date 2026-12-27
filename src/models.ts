// Ready-made models by other people, and any .glb the visitor opens. Like scenes.ts, nothing in here knows about paint.
// Credits and licences for the files are in public/models/CREDITS.md.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { LabScene } from './scenes';

type Vec = [number, number, number];

/** How a model is lit and framed. Every model is scaled so that its longest side is 4 units. */
interface Stage {
  background: number;
  floor: number;
  /** Strength of the soft light from all round. */
  room: number;
  sky: [color: number, ground: number, strength: number];
  sun: [color: number, strength: number, from: Vec];
  /** Extra lamps: colour, strength, position and whether it casts shadows. */
  lamps?: [color: number, strength: number, at: Vec, shadow?: boolean][];
  /** Given the model's height. */
  eye(h: number): Vec;
  at(h: number): Vec;
  swing: number;
  clip?: string;
}

const PLAIN: Stage = {
  background: 0x9fb2bd,
  floor: 0xa98a68,
  room: 0.55,
  sky: [0xcfe2f5, 0x7a6048, 0.9],
  sun: [0xffe6bf, 3.4, [-4, 7, 5]],
  eye: (h) => [2.6, h * 0.75 + 1.1, 5.4],
  at: (h) => [0, h * 0.48, 0],
  swing: 0,
};

export type ModelName = 'portrait' | 'knight' | 'flowers' | 'chess' | 'tokyo' | 'lantern';
export const MODEL_NAMES: Record<ModelName, string> = {
  portrait: 'Portrait',
  knight: 'Knight',
  flowers: 'Flowers',
  chess: 'Chess',
  tokyo: 'Tokyo',
  lantern: 'Lantern',
};
/** Shown on the page: several of the licences ask for it. The full list is in public/models/CREDITS.md. */
export const CREDITS: Record<ModelName, string> = {
  portrait: '“Infinite, 3D Head Scan” by Lee Perry-Smith, CC BY 3.0',
  knight: 'Knight by Kay Lousberg (KayKit), CC0',
  flowers: 'Glass vase by Eric Chadwick, flowers by Rico Cilliers, CC0',
  chess: '“A Beautiful Game” by ASWF, the MaterialX Project and Ed Mackey, CC BY 4.0',
  tokyo: '“Littlest Tokyo” by glenatron, CC BY 4.0',
  lantern: 'Lantern by sbtron and Frank Galligan, CC0',
};
const STAGES: Record<ModelName, Partial<Stage>> = {
  // One strong light from the side, as in a painted portrait.
  portrait: {
    background: 0x2a2320,
    floor: 0x3a2c22,
    room: 0.12,
    sky: [0x8fa0b8, 0x3a2418, 0.35],
    sun: [0xffd9a8, 4.2, [-6, 5, 4]],
    lamps: [[0x7fa4ff, 40, [4, 4, -3]]],
    eye: (h) => [0.7, h * 0.72, 4.1],
    at: (h) => [0, h * 0.62, 0],
    swing: 0.6,
  },
  // Open daylight, always moving.
  knight: { eye: (h) => [1.9, h * 0.72, 5.6], clip: 'Walking_A', swing: 0.7 },
  // Light from behind, through leaves and glass.
  flowers: {
    background: 0xd9d3c0,
    floor: 0xcbb99a,
    room: 0.5,
    sky: [0xe8f0ff, 0x9a8468, 0.6],
    sun: [0xfff0cc, 5, [3, 5, -6]],
    eye: (h) => [1.2, h * 0.7, 6.2],
    swing: 0.5,
  },
  // Low evening sun across many small shapes.
  chess: {
    background: 0x55433c,
    floor: 0x4a3428,
    room: 0.3,
    sky: [0x8c9ac8, 0x5a3a28, 0.5],
    sun: [0xffb870, 5, [-6, 2.4, 1.5]],
    eye: () => [1.9, 1.15, 2.7],
    at: () => [0, 0.2, 0.2],
    swing: 0.6,
  },
  // Noon, and far more detail than the brushes can follow.
  tokyo: {
    background: 0x9cc4dc,
    floor: 0xb8b09c,
    room: 0.7,
    sun: [0xfff4e0, 3.6, [-3, 8, 5]],
    eye: (h) => [3.2, h * 0.75, 4.9],
    at: (h) => [0, h * 0.45, 0],
    clip: 'Take 001',
    swing: 0.6,
  },
  // Night, with one warm lamp.
  lantern: {
    background: 0x141c34,
    floor: 0x4c5260,
    room: 0.04,
    sky: [0x4a62a0, 0x1c1c26, 1.1],
    sun: [0x7f9cff, 0.9, [-5, 7, -3]],
    lamps: [[0xffa040, 22, [1.02, 2.35, 0], true]],
    eye: (h) => [1.4, h * 0.45, 6.4],
    at: (h) => [0.2, h * 0.5, 0],
    swing: 0.6,
  },
};

export class Models {
  private room?: THREE.Texture;
  constructor(private renderer: THREE.WebGLRenderer) {}

  /** A model from public/models, lit its own way. */
  async load(name: ModelName): Promise<LabScene> {
    const r = await fetch(`${import.meta.env.BASE_URL}models/${name}.glb`);
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    return this.place(await this.parse(await r.arrayBuffer()), STAGES[name]);
  }

  /** Any self-contained .glb, in a plain lit room. */
  async open(buf: ArrayBuffer): Promise<LabScene> {
    return this.place(await this.parse(buf));
  }

  private parse(buf: ArrayBuffer): Promise<GLTF> {
    const L = new GLTFLoader();
    L.setMeshoptDecoder(MeshoptDecoder);
    // <img> loading: some hosts block fetch() on blobs
    L.register((p) => {
      p.textureLoader = new THREE.TextureLoader(p.options.manager);
      return { name: 'img-textures' };
    });
    return L.parseAsync(buf, '');
  }

  private place({ scene: root, animations: clips }: GLTF, own: Partial<Stage> = {}): LabScene {
    const stage = { ...PLAIN, ...own },
      s = new THREE.Scene();
    s.background = new THREE.Color(stage.background);
    this.room ||= new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    s.environment = this.room;
    s.environmentIntensity = stage.room;

    const clip = clips.find((c) => c.name === stage.clip) ?? clips[Math.min(1, clips.length - 1)],
      mix = clip && new THREE.AnimationMixer(root);
    mix?.clipAction(clip).play();
    mix?.setTime(0); // measure the first pose, not the bind pose

    root.updateMatrixWorld(true);
    let b = new THREE.Box3().setFromObject(root, true);
    const z = b.getSize(new THREE.Vector3()),
      g = new THREE.Group();
    g.add(root);
    g.scale.setScalar(4 / Math.max(z.x, z.y, z.z));
    g.updateMatrixWorld(true);
    b = new THREE.Box3().setFromObject(g, true);
    const c = b.getCenter(new THREE.Vector3()),
      h = b.max.y - b.min.y;
    g.position.set(-c.x, -b.min.y, -c.z);
    s.add(g);
    root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = o.receiveShadow = true;
        if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
      }
    });

    s.add(new THREE.HemisphereLight(...stage.sky));
    const [color, strength, from] = stage.sun,
      l = new THREE.DirectionalLight(color, strength);
    l.position.set(...from);
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    Object.assign(l.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, far: 25 });
    l.shadow.normalBias = 0.03;
    s.add(l);
    for (const [color, strength, at, shadow] of stage.lamps ?? []) {
      const p = new THREE.PointLight(color, strength, 30);
      p.position.set(...at);
      p.castShadow = !!shadow;
      p.shadow.mapSize.set(1024, 1024);
      p.shadow.normalBias = 0.03;
      s.add(p);
    }
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(30, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: stage.floor, roughness: 0.95 }),
    );
    floor.position.y = -0.01;
    floor.receiveShadow = true;
    s.add(floor);
    return {
      scene: s,
      eye: stage.eye(h),
      at: stage.at(h),
      swing: stage.swing,
      scale: 6,
      tick(t) {
        mix?.setTime(t);
      },
    };
  }
}
