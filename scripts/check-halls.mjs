import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const { halls, move, radius, capacity, rackAt, rackApproach } =
    await server.ssrLoadModule('/src/halls/layout.ts');
  assert.equal(halls.length, 3);
  assert.equal(capacity, 12);
  for (const h of halls) {
    assert.equal(h.tables.length, 4);
    assert.ok(h.slots.length >= capacity);
    assert.equal(h.stools.length, 5);
    const safe = ({ x, z }) =>
      Math.abs(x) <= h.width / 2 - radius - 0.19 &&
      Math.abs(z) <= h.depth / 2 - radius - 0.19 &&
      h.blocks.every(
        (b) =>
          Math.hypot(Math.max(0, Math.abs(x - b.x) - b.rx), Math.max(0, Math.abs(z - b.z) - b.rz)) >=
          radius - 1e-7,
      );
    for (const [i, p] of h.slots.entries()) {
      assert(safe(p), h.name + ' slot ' + i);
      for (const q of h.slots.slice(i + 1)) assert(Math.hypot(p.x - q.x, p.z - q.z) >= 2 * radius);
    }
    const origin = h.slots[12];
    const seen = new Set(['0,0']),
      queue = [[0, 0]],
      points = [];
    for (const [i, j] of queue) {
      const p = { x: origin.x + i * 0.18, z: origin.z + j * 0.18 };
      points.push(p);
      for (const [a, b] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const key = [i + a, j + b].join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const q = { x: p.x + a * 0.18, z: p.z + b * 0.18 };
        if (safe(q)) queue.push([i + a, j + b]);
      }
    }
    const approaches = h.seats.map((p) => rackApproach(rackAt(h, p)));
    for (const p of approaches) assert(safe(p), h.name + ' blocked rack');
    for (const p of [...approaches, ...h.slots, ...h.stools.map((s) => ({ x: s.x, z: s.z + 1 }))])
      assert(
        points.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 0.17),
        h.name + ' inaccessible ' + JSON.stringify(p),
      );
    for (const t of h.tables) {
      const p = move(h, { x: t.x, z: t.z + t.rz + 1 }, 0, -5);
      assert(p.z >= t.z + t.rz + radius - 1e-6);
    }
    console.log(h.name, 'OK');
  }
} finally {
  await server.close();
}
