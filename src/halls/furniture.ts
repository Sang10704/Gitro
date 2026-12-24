import * as T from 'three';

// Sculpt a reusable cushion in metres. The back uses an 8 x 8 vertex patch
// around each button, so the folds meet the same points as the button mesh.
export function cushion(back: boolean) {
  const w = 0.67,
    h = back ? 0.64 : 0.177,
    d = back ? 0.18 : 0.683;
  const geo = new T.BoxGeometry(w, h, d, back ? 24 : 12, back ? 24 : 4, back ? 4 : 12);
  const p = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const normals = geo.getAttribute('normal');
  const shade = new T.BufferAttribute(new Float32Array(p.count * 3), 3);
  const v = new T.Vector3(),
    core = new T.Vector3();
  const radius = 0.048;
  const bound = new T.Vector3(w / 2 - radius, h / 2 - radius, d / 2 - radius);
  const low = bound.clone().negate();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Keep grain at a similar scale on narrow edges and broad faces.
    const vertical = back ? Math.abs(normals.getX(i)) : Math.abs(normals.getY(i));
    if (back && vertical) uv.setX(i, 0.38 + uv.getX(i) * 0.26);
    if (!back && !vertical) uv.setY(i, 0.35 + uv.getY(i) * 0.26);
    const x = v.x / w,
      y = back ? v.y / h : v.z / d;
    core.copy(v).clamp(low, bound);
    v.sub(core).setLength(radius).add(core);
    const edge = Math.min(0.5 - Math.abs(x), 0.5 - Math.abs(y));
    const roll = Math.min(1, Math.max(0, edge * 7));
    let ao = 0.52 + 0.48 * roll;
    if (back) {
      if (v.z > 0) {
        const dx = Math.abs(x - Math.round(x * 3) / 3),
          dy = Math.abs(Math.abs(y) - 1 / 6);
        const r2 = dx * dx + dy * dy;
        const dent = Math.exp(-r2 * 242);
        const fold = Math.exp(-Math.abs(dx - dy) * 92 - r2 * 49);
        v.z += roll * (0.025 - 0.039 * dent - 0.012 * fold);
        ao *= 1 - 0.47 * dent - 0.16 * fold;
      }
      v.z -= v.y * 0.104;
      ao *= T.MathUtils.smoothstep(y, -0.49, -0.29) * 0.64 + 0.36;
    } else {
      if (v.y > 0) v.y += 0.026 * roll * (1 - 0.62 * Math.exp(-12 * (x * x + y * y)));
      ao *= 0.4 + 0.6 * T.MathUtils.smoothstep(y, -0.28, -0.035);
    }
    p.setXYZ(i, v.x, v.y, v.z);
    shade.setXYZ(i, ao, ao, ao);
  }
  geo.setAttribute('color', shade);
  geo.computeVertexNormals();
  // Replace the concealed underside or back by a flat cap.
  const hidden = geo.groups[back ? 5 : 3];
  const indices = Array.from(geo.index!.array);
  const first = indices[hidden.start],
    last = first + (back ? 25 * 25 : 13 * 13) - 1;
  const span = back ? 24 : 12;
  indices.splice(
    hidden.start,
    hidden.count,
    first,
    last - span,
    first + span,
    last - span,
    last,
    first + span,
  );
  geo.clearGroups();
  geo.setIndex(indices);
  return geo;
}

// Use a single lengthwise cut on mouldings and wider cuts on panels.
export function planks(horizontal = false) {
  const group = new T.BoxGeometry();
  const uv = group.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i);
    if (horizontal) uv.setXY(i, 0.53 + 0.108 * v, 0.01 + 0.98 * u);
    else uv.setXY(i, 0.006 + u * 0.988, 0.012 + v * 0.976);
  }
  return group;
}
