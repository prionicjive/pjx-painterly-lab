import * as THREE from 'three';
import { Painterly } from 'pjx-painterly';

// An ordinary three.js scene, with nothing in it for the painting.
const renderer = new THREE.WebGLRenderer({ canvas: document.querySelector('canvas')! });
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 2.2, 6);
camera.lookAt(0, 0.9, 0);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db8c9);
const sun = new THREE.DirectionalLight(0xfff0d8, 3.5);
sun.position.set(3, 5, 2);
sun.castShadow = true;
scene.add(sun, new THREE.HemisphereLight(0xbfd8ff, 0x80603c, 1.2));

const add = (geometry: THREE.BufferGeometry, color: number, x: number, y: number, z: number) => {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
};
add(new THREE.CircleGeometry(9, 64).rotateX(-Math.PI / 2), 0x7d8f4e, 0, 0, 0);
add(new THREE.SphereGeometry(0.7, 48, 24), 0xe0a030, -2, 0.7, 0.4);
add(new THREE.ConeGeometry(0.7, 1.7, 48), 0x3f6fa0, 2.1, 0.85, -0.2);
const knot = add(new THREE.TorusKnotGeometry(0.65, 0.22, 160, 24), 0xc2452d, 0, 1.3, 0);

// The painting: one object, and one call in place of renderer.render.
const painterly = new Painterly(renderer, { style: 'Dabs' });

const fit = () => {
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', fit);
fit();

renderer.setAnimationLoop((time) => {
  knot.rotation.y = time / 2000;
  painterly.render(scene, camera);
});
