import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Isolate device-tier caching and persisted choices between simulated clients.
const bundle = await build({
  entryPoints: ['src/perf/GraphicsSettings.ts'],
  bundle: true, write: false, format: 'iife', globalName: 'gfx',
});
function client(cores, memory, mobile, saved) {
  const context = {
    window: { innerWidth: mobile ? 390 : 1920 },
    navigator: { hardwareConcurrency: cores, deviceMemory: memory, userAgent: mobile ? 'Android' : 'Desktop' },
    localStorage: { getItem: () => JSON.stringify(saved) },
  };
  runInNewContext(bundle.outputFiles[0].text, context);
  return context.gfx;
}

for (const [cores, memory, mobile, expected] of [
  [2, 2, true, 60], [8, 3, true, 60], [8, 6, true, 80], [4, 4, false, 80], [12, 16, false, 80],
]) {
  const gfx = client(cores, memory, mobile);
  const initial = gfx.loadGraphicsSettings();
  assert.equal(initial.preset, 'auto');
  assert.equal(initial.renderScale, expected);
  assert.equal(initial.bloom, false);
  assert.equal(gfx.graphicsPixelRatio(initial, 1), expected / 100);
  const auto = new gfx.AutoGraphics();
  assert.equal(auto.sample(initial, 60, 30, false), undefined);
  const fast = auto.sample(initial, 60, 8);
  if (mobile || cores < 8) assert.equal(fast, undefined);
  else {
    assert.equal(fast.bloom, true);
    assert.equal(auto.sample(fast, 37, 3).bloom, false);
  }
  if (initial.shadows) {
    assert.equal(auto.sample(initial, 18, .7), undefined);
    assert.equal(auto.sample(initial, 18, 2).shadows, false);
    assert.equal(auto.sample(initial, 60, 30), undefined);
  }
}
for (const preset of ['low','medium','high','ultra','custom']) {
  const gfx = client(2, 2, true, { preset, neon: true });
  const saved = gfx.loadGraphicsSettings();
  assert.equal(saved.preset, preset);
  assert.equal(saved.neon, true);
  assert.equal(new gfx.AutoGraphics().sample(saved, 18, 10), undefined);
}
console.log('Graphics defaults, promotion, throttling and manual choices OK');

const mobile = client(8, 6, true);
assert.equal(mobile.graphicsPixelRatio(mobile.getGraphicsPresetSettings('ultra'), 3), 3);
assert.equal(mobile.graphicsPixelRatio(mobile.getGraphicsPresetSettings('ultra'), 2), 2);
assert.equal(client(8, 6, true, {preset:'custom', maxDpr:2.5}).loadGraphicsSettings().maxDpr, 2.5);
