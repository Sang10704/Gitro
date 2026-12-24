import * as T from 'three';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import type { CueId } from '../types/game';
import { rackAt, type Rack, type Hall, type Point } from './layout';

export interface RackInventory {
  equipped(): CueId;
  owns(id: CueId): boolean;
  equip(id: CueId): Promise<string>;
}
const collections: Record<string, CueId[]> = {
  hongvan: ['katana', 'mastercrimson', 'goldpearl'],
  lamdien: ['flux', 'diamondice', 'carbon'],
  moccang: ['dongson', 'angler', 'goldpearl'],
};

// Bake one transparent front view for all distant racks. Only the closest
// rack needs the original meshes and materials, which belong to AssetLoader.
export function createRackDisplay(
  h: Hall,
  scene: T.Scene,
  assets: LoadedGameAssets,
  renderer: T.WebGLRenderer,
) {
  const racks = h.seats.map((s) => rackAt(h, s));
  const target = new T.WebGLRenderTarget(256, 768, { samples: 2 });
  const geo = new T.PlaneGeometry(0.56, 1.68);
  const mat = new T.MeshBasicMaterial({ map: target.texture, transparent: true, depthWrite: false });
  const views = racks.map((p) => {
    const mesh = new T.Mesh(geo, mat);
    mesh.rotation.y = p.yaw;
    mesh.position.set(p.x, 1.29, p.z);
    scene.add(mesh);
    return mesh;
  });
  const detailed = new T.Group();
  const studio = new T.Scene();
  const camera = new T.OrthographicCamera(-0.28, 0.28, 0.84, -0.84, 0.01, 4);
  camera.position.z = 2;
  for (const light of scene.children) if (light instanceof T.Light) studio.add(light.clone());
  let current: CueId | undefined;
  function show(id: CueId) {
    if (current === id) return;
    const [left, right] = collections[h.id].filter((c) => c !== id);
    detailed.clear();
    [left, id, right].forEach((key, i) => {
      const cue = assets.cueTemplates[key].clone();
      cue.rotation.set(Math.PI / 2, 0, key === 'phonglon' ? 0 : Math.PI / 2);
      cue.scale.set(1.45, 1.45, 1);
      cue.position.set((i - 1) * 0.177, 0.724, i === 1 ? 0.038 : 0);
      detailed.add(cue);
    });
    detailed.position.set(0, 0, 0);
    detailed.rotation.set(0, 0, 0);
    studio.add(detailed);
    const prev = renderer.getRenderTarget(),
      color = renderer.getClearColor(new T.Color()),
      alpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0, 0);
      renderer.render(studio, camera);
    } finally {
      renderer.setRenderTarget(prev);
      renderer.setClearColor(color, alpha);
      scene.add(detailed);
    }
    current = id;
  }
  function update(pos: Point, id: CueId, preview?: Rack) {
    show(id);
    let nearest = preview,
      dist = 2.8;
    if (!preview)
      for (const rack of racks) {
        const d = Math.hypot(rack.x - pos.x, rack.z - pos.z);
        if (d < dist) {
          nearest = rack;
          dist = d;
        }
      }
    detailed.visible = !!nearest;
    if (nearest) {
      detailed.position.set(nearest.x, 1.29, nearest.z);
      detailed.rotation.y = nearest.yaw;
    }
    views.forEach((mesh, i) => (mesh.visible = racks[i] !== nearest));
    return dist < 1.84 ? nearest : undefined;
  }
  return {
    racks,
    update,
    dispose() {
      target.dispose();
      geo.dispose();
      mat.dispose();
      detailed.clear();
      studio.clear();
    },
  };
}
