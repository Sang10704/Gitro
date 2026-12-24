import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildPointerCue, setPointerExtension } from './assets/PointerCue';

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? 'full';
const folded = params.get('pose') === 'folded';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeef2f3);
const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = env;

const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(0.9, 2.2, 0.2);
scene.add(key);
const rim = new THREE.DirectionalLight(0xcbeeff, 1.4);
rim.position.set(-1.4, 1.0, 1.4);
scene.add(rim);
scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb2bd, 0.75));

const cue = buildPointerCue(env);
scene.add(cue);
if (folded) setPointerExtension(cue, 0);

const yaw = view === 'full' ? -0.58 : folded ? -0.32 : -0.42;
cue.rotation.y = yaw;

const camera = new THREE.PerspectiveCamera(24, innerWidth / innerHeight, 0.01, 30);
camera.up.set(0, 0, -1);

function localToScreenPlane(x: number, y: number, z: number) {
  return new THREE.Vector3(x, y, z).applyEuler(cue.rotation);
}

if (view === 'hand' || view === 'macro') {
  const target = localToScreenPlane(view === 'macro' ? -0.02 : -0.022, 0, view === 'macro' ? 0.055 : 0.075);
  const dist = view === 'macro' ? 0.4 : 0.62;
  camera.position.set(target.x, dist, target.z);
  camera.lookAt(target);
} else {
  cue.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(cue);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  camera.position.set(center.x, 6, center.z);
  camera.lookAt(center);
  const fitH = (size.z * 0.5 + 0.055) / Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  const fitW = (size.x * 0.5 + 0.055) / (Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * camera.aspect);
  camera.position.y = Math.max(fitH, fitW);
  camera.lookAt(center);
}

const label = document.querySelector<HTMLElement>('.label');
if (label) {
  const titles: Record<string, string> = { full: 'Cơ bàn tay rút gọn', hand: 'Đầu cơ · cận cảnh', macro: 'Đầu cơ · chi tiết', folded: 'Trạng thái thu gọn · 0,40 m' };
  label.querySelector('h1')!.textContent = titles[folded && view !== 'hand' && view !== 'macro' ? 'folded' : view] ?? titles.full;
  label.querySelector('p')!.textContent = folded
    ? 'Bốn ống inox lồng vào tay cầm · tổng dài 0,40 m'
    : 'Bản mẫu 3D · ở trạng thái sẵn sàng đánh dài 1,475 m';
}

let frames = 0;
function render() {
  renderer.render(scene, camera);
  if (++frames === 3) document.body.dataset.ready = '1';
  requestAnimationFrame(render);
}
render();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
