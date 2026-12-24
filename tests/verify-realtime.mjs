import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const requireFromRoot = createRequire(path.join(ROOT_DIR, 'package.json'));
const esbuild = requireFromRoot('esbuild');

async function verifyAssetPipelineAndSkeletonGLB() {
  console.log('--- [1/3] Verifying Stripped xbot_mixamo.glb & Public Asset Hygiene ---');
  const glbPath = path.join(ROOT_DIR, 'public', 'assets', 'mixamo', 'xbot_mixamo.glb');
  const glbStat = fs.statSync(glbPath);
  assert(
    glbStat.size < 1_300_000,
    `xbot_mixamo.glb should be stripped below 1.3MB (got ${glbStat.size} bytes)`
  );

  // Ensure legacy table, room, cue, Wii-ball folders and .dae files are completely purged from public/assets
  for (const legacyDir of ['table_hitman', 'room', 'cue', 'balls_wii']) {
    const legacyPath = path.join(ROOT_DIR, 'public', 'assets', legacyDir);
    assert(!fs.existsSync(legacyPath), `Legacy asset directory must be completely removed: ${legacyDir}`);
  }
  const champsDir = path.join(ROOT_DIR, 'public', 'assets', 'champions');
  for (const sub of fs.readdirSync(champsDir)) {
    const fullSub = path.join(champsDir, sub);
    if (!fs.statSync(fullSub).isDirectory()) continue;
    for (const f of fs.readdirSync(fullSub)) {
      assert(!f.toLowerCase().endsWith('.dae'), `Unused DAE file still in public/assets: ${f}`);
    }
  }

  const loaderUrl = pathToFileURL(
    path.join(ROOT_DIR, 'node_modules', 'three', 'examples', 'jsm', 'loaders', 'GLTFLoader.js')
  ).href;
  const { GLTFLoader } = await import(loaderUrl);
  const buf = fs.readFileSync(glbPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

  const parsed = await new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.parse(ab, '', resolve, reject);
  });

  let skeletonNodes = 0;
  parsed.scene.traverse((n) => {
    if (n.name && /mixamorig|hips|spine|neck|head|arm|hand|leg|foot|toe|shoulder/i.test(n.name)) {
      skeletonNodes += 1;
    }
  });
  assert(skeletonNodes >= 65, `Expected >= 65 skeleton nodes, got ${skeletonNodes}`);
  assert.equal(parsed.animations.length, 7, 'Expected all 7 Mixamo base animation clips');
  console.log(
    `[PASS] Stripped xbot_mixamo.glb (${Math.round(glbStat.size / 1024)} KB): ${skeletonNodes} skeleton nodes & 7 animation clips verified`
  );
}

async function verifyPhysicsDeterminism() {
  console.log('--- [2/3] Verifying 240Hz Fixed-Timestep Physics Determinism & Rewind Reconciliation ---');
  const bundled = await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, 'src', 'physics', 'BilliardsPhysics.ts')],
    bundle: true,
    format: 'esm',
    write: false,
  });
  const code = bundled.outputFiles[0].text;
  const modUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  const phys = await import(modUrl);

  const spec = phys.createTableSpec('pool8');
  const breakShot = {
    cueBallId: 0,
    aimAngle: 0.018,
    elevationDeg: 12,
    tipOffsetX: 0.42,
    tipOffsetY: -0.55,
    power: 0.96,
    chalked: true,
    autoChalk: true,
  };

  function runAccumulatorLoop(dtGenerator) {
    const balls = phys.createInitialBalls('pool8', spec);
    const { miscued } = phys.applyCueStrike(balls, spec, breakShot);
    const recorder = new phys.ShotRecorder(0, miscued);
    const history = new Map();
    let accum = 0;
    let tick = 0;
    let frame = 0;

    while (phys.areBallsMoving(balls) && tick < 4000) {
      const frameDt = dtGenerator(frame++);
      accum = Math.min(0.05, accum + frameDt);
      while (accum >= phys.FIXED_PHYSICS_DT) {
        accum -= phys.FIXED_PHYSICS_DT;
        phys.stepPhysicsSubstep(balls, spec, recorder);
        tick += 1;
        if (tick <= 300 || tick % 50 === 0) {
          history.set(
            tick,
            balls.map((b) => ({ id: b.id, x: b.pos.x, y: b.pos.y, z: b.pos.z, pocketed: b.pocketed }))
          );
        }
        if (!phys.areBallsMoving(balls)) {
          accum = 0;
          break;
        }
      }
    }
    return { balls, tick, history };
  }

  const run60Hz = runAccumulatorLoop(() => 1 / 60);
  const run144Hz = runAccumulatorLoop(() => 1 / 144);
  const runJitter = runAccumulatorLoop((f) => 0.007 + ((f * 73) % 29) * 0.001);

  assert.equal(run60Hz.tick, run144Hz.tick, '60Hz and 144Hz must settle on the exact same tick');
  assert.equal(run60Hz.tick, runJitter.tick, '60Hz and jittered mobile FPS must settle on the exact same tick');

  for (const checkTick of [50, 100, 150, 200, 250]) {
    const h60 = run60Hz.history.get(checkTick);
    const h144 = run144Hz.history.get(checkTick);
    const hJit = runJitter.history.get(checkTick);
    let maxMidDiff = 0;
    for (let i = 0; i < h60.length; i++) {
      maxMidDiff = Math.max(
        maxMidDiff,
        Math.hypot(h60[i].x - h144[i].x, h60[i].z - h144[i].z),
        Math.hypot(h60[i].x - hJit[i].x, h60[i].z - hJit[i].z)
      );
    }
    assert.equal(maxMidDiff, 0, `Mid-flight tick ${checkTick} drift must be 0m`);
  }

  // Test Same-Tick Rewind + Fast-Forward under 112ms (27 ticks) simulated latency
  const hostBalls = phys.createInitialBalls('pool8', spec);
  phys.applyCueStrike(hostBalls, spec, breakShot);
  phys.stepPhysicsFixedTicks(hostBalls, spec, 65);
  const r5 = (v) => Math.round(v * 100000) / 100000;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const packetAt65 = hostBalls.map((b) => [
    b.id,
    r5(b.pos.x),
    r5(b.pos.y),
    r5(b.pos.z),
    r5(b.vel.x),
    r5(b.vel.y),
    r5(b.vel.z),
    r3(b.omega.x),
    r3(b.omega.y),
    r3(b.omega.z),
    r5(b.quat.x),
    r5(b.quat.y),
    r5(b.quat.z),
    r5(b.quat.w),
    (b.pocketed ? 1 : 0) | (b.inAir ? 2 : 0) | ((Math.max(-1, b.pocketIndex) + 1) << 2),
  ]);
  phys.stepPhysicsFixedTicks(hostBalls, spec, 27);

  const guestBalls = phys.createInitialBalls('pool8', spec);
  for (const tup of packetAt65) {
    const b = guestBalls.find((x) => x.id === tup[0]);
    b.pos.x = tup[1];
    b.pos.y = tup[2];
    b.pos.z = tup[3];
    b.vel.x = tup[4];
    b.vel.y = tup[5];
    b.vel.z = tup[6];
    b.omega.x = tup[7];
    b.omega.y = tup[8];
    b.omega.z = tup[9];
    b.quat.x = tup[10];
    b.quat.y = tup[11];
    b.quat.z = tup[12];
    b.quat.w = tup[13];
    b.pocketed = (tup[14] & 1) !== 0;
    b.inAir = (tup[14] & 2) !== 0;
    b.pocketIndex = b.pocketed ? Math.max(0, (tup[14] >> 2) - 1) : -1;
  }
  phys.stepPhysicsFixedTicks(guestBalls, spec, 27);

  let maxRewindErr = 0;
  for (let i = 0; i < hostBalls.length; i++) {
    maxRewindErr = Math.max(
      maxRewindErr,
      Math.hypot(hostBalls[i].pos.x - guestBalls[i].pos.x, hostBalls[i].pos.z - guestBalls[i].pos.z)
    );
  }
  assert(maxRewindErr < 0.0005, `Rewind + 27-tick fast-forward error ${maxRewindErr} must be < 0.5mm`);
  console.log(
    `[PASS] 240Hz Determinism: 60Hz / 144Hz / Jittered settled at tick ${run60Hz.tick} (drift = 0.000000m); 112ms rewind error = ${(maxRewindErr * 1000).toFixed(4)}mm`
  );
  return { initialBalls: phys.createInitialBalls('pool8', spec) };
}

function waitForWsMessage(ws, predicate, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for WS message (${timeoutMs}ms)`));
    }, timeoutMs);
    const onMsg = (ev) => {
      try {
        const data = JSON.parse(String(ev.data));
        if (predicate(data)) {
          cleanup();
          resolve(data);
        }
      } catch {
        // ignore
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener('message', onMsg);
    };
    ws.addEventListener('message', onMsg);
  });
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.addEventListener('message', (ev) => {
      try {
        messages.push(JSON.parse(String(ev.data)));
      } catch {
        // ignore
      }
    });
    ws.addEventListener('open', () => resolve({ ws, messages }), { once: true });
    ws.addEventListener('error', (e) => reject(e), { once: true });
  });
}

async function verifyDurableObjectsSecurityAndResync(initialBalls) {
  console.log('--- [3/3] Verifying Sharded DOs, Security Locks, Brute-Force Guard & Live Match Resync ---');
  const fs = await import('node:fs');
  const stateDirName = `.wrangler/test-state-${Date.now()}-${process.pid}`;
  try {
    for (const entry of fs.readdirSync(path.join(ROOT_DIR, '.wrangler'))) {
      if (entry.startsWith('test-state')) {
        try {
          fs.rmSync(path.join(ROOT_DIR, '.wrangler', entry), { recursive: true, force: true });
        } catch {}
      }
    }
  } catch {}
  const PORT = 8793;
  const BASE_HTTP = `http://127.0.0.1:${PORT}`;
  const BASE_WS = `ws://127.0.0.1:${PORT}`;

  const wranglerBin = path.join(ROOT_DIR, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const proc = spawn(
    process.execPath,
    [
      wranglerBin,
      'dev',
      '--local',
      '--port',
      String(PORT),
      '--inspector-port',
      '9339',
      '--persist-to',
      stateDirName,
    ],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let logs = '';
  proc.stdout.on('data', (d) => {
    logs += d.toString();
  });
  proc.stderr.on('data', (d) => {
    logs += d.toString();
  });

  try {
    let healthy = false;
    for (let i = 0; i < 80; i++) {
      try {
        const res = await fetch(`${BASE_HTTP}/api/health`);
        if (res.ok) {
          const json = await res.json();
          assert.equal(json.arch, 'sharded-do-v5');
          healthy = true;
          break;
        }
      } catch {
        // wait
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    if (!healthy) {
      throw new Error(`wrangler dev failed to boot:\n${logs}`);
    }

    // 1. Connect /ws/lobby and verify instant push on password-protected room creation
    const lobby = await openWs(`${BASE_WS}/ws/lobby`);
    let snap = lobby.messages.find((m) => m.__sys === 'lobby_snapshot');
    if (!snap) snap = await waitForWsMessage(lobby.ws, (m) => m.__sys === 'lobby_snapshot');
    assert(Array.isArray(snap.rooms));

    const tCreate0 = performance.now();
    const upsertPromise = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'lobby_upsert' && m.room?.name === 'Ban Thi Dau Pro'
    );
    const createRes = await fetch(`${BASE_HTTP}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidHost001' },
      body: JSON.stringify({
        name: 'Ban Thi Dau Pro',
        hostName: 'SangHost',
        hostChampion: 'female',
        clientId: 'cidHost001',
        gameMode: 'pool8',
        assistLevel: 'short',
        targetScore: 12,
        maxPlayers: 2,
        isPublic: true,
        password: '777',
      }),
    });
    assert.equal(createRes.status, 200);
    const { room: createdRoom } = await createRes.json();
    await upsertPromise;
    console.log(
      `[PASS] /ws/lobby push in ${(performance.now() - tCreate0).toFixed(1)}ms (code=${createdRoom.code})`
    );

    // 2. Verify hostClientId ownership checks (intruder DELETE & heartbeat -> 403)
    const spoofDel = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}`, {
      method: 'DELETE',
      headers: { 'X-Client-Id': 'cidAttacker999' },
    });
    assert.equal(spoofDel.status, 403, 'Unauthorized DELETE must be blocked with 403');

    const spoofHb = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidAttacker999' },
      body: JSON.stringify({ name: 'Hacked' }),
    });
    assert.equal(spoofHb.status, 403, 'Unauthorized heartbeat must be blocked with 403');

    // 3. Verify password brute-force throttle on /verify (5 failures -> 429)
    for (let attempt = 1; attempt <= 5; attempt++) {
      const badRes = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidBrute999' },
        body: JSON.stringify({ password: 'wrong', clientId: 'cidBrute999' }),
      });
      assert.equal(badRes.status, 403);
    }
    const lockedRes = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidBrute999' },
      body: JSON.stringify({ password: '777', clientId: 'cidBrute999' }),
    });
    assert.equal(lockedRes.status, 429, '6th password attempt from throttled client must return 429');
    console.log('[PASS] Security checks: unauthorized DELETE/heartbeat -> 403; password brute-force -> 429');

    // 4. Legitimate Host + Guest join, ready up, and start match
    const hostConn = await openWs(`${BASE_WS}/ws?room=${createdRoom.code}&role=host&cid=cidHost001`);
    const okVerify = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidGuest002' },
      body: JSON.stringify({ password: '777', clientId: 'cidGuest002' }),
    });
    assert.equal(okVerify.status, 200);

    const pairOnHost = waitForWsMessage(hostConn.ws, (m) => m.__sys === 'peer_connected');
    const guestConn = await openWs(`${BASE_WS}/ws?room=${createdRoom.code}&role=guest&cid=cidGuest002`);
    await pairOnHost;

    // Guest marks ready via table.mjs protocol
    const readyTableOnHost = waitForWsMessage(
      hostConn.ws,
      (m) => m.type === 'table_state' && m.seats?.length === 2 && m.seats[1].ready === true
    );
    const readyTableOnGuest = waitForWsMessage(guestConn.ws,m=>m.type==='table_state' && m.seats[1]?.ready);
    guestConn.ws.send(JSON.stringify({ type: 'guest_pick', name: 'MinhGuest', champion: 'banhkha', ready: true }));
    const [hostView,guestView] = await Promise.all([readyTableOnHost,readyTableOnGuest]);
    assert.ok(hostView.seats.every(s=>Number.isFinite(s.idleSinceMs)));
    assert.deepEqual(hostView.seats.map(s=>s.idleSinceMs),guestView.seats.map(s=>s.idleSinceMs));
    const gestures = [hostConn,guestConn].map(c=>waitForWsMessage(c.ws,m=>m.type==='lobby_emote'));
    guestConn.ws.send(JSON.stringify({type:'lobby_emote',emoteId:'wave',senderSeat:0,idleSinceMs:1}));
    const [seen,echo] = await Promise.all(gestures);
    assert.equal(seen.senderSeat,1);
    assert.ok(seen.idleSinceMs>guestView.seats[1].idleSinceMs);
    assert.equal(seen.idleSinceMs,echo.idleSinceMs);

    // Host starts match
    const startOnGuest = waitForWsMessage(guestConn.ws, (m) => m.type === 'start_match');
    const matchConfig = {
      gameMode: 'pool8',
      matchMode: 'online',
      aiDifficulty: 'medium',
      assistLevel: 'short',
      strokeStyle: 'pullRelease',
      autoChalk: true,
      p1Champion: 'female',
      p2Champion: 'banhkha',
      p1Name: 'SangHost',
      p2Name: 'MinhGuest',
      targetScore: 12,
    };
    hostConn.ws.send(JSON.stringify({ type: 'start_match', config: matchConfig, balls: initialBalls }));
    await startOnGuest;

    // 5. Verify 50-packet 25Hz avatar_state burst inside active match
    const BURST = 50;
    const receivedSeqs = [];
    const burstDone = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Burst relay timeout')), 5000);
      guestConn.ws.addEventListener('message', (ev) => {
        const d = JSON.parse(String(ev.data));
        if (d.type === 'avatar_state' && typeof d.state?.seq === 'number') {
          receivedSeqs.push(d.state.seq);
          if (receivedSeqs.length === BURST) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
    });
    const tBurst0 = performance.now();
    for (let s = 1; s <= BURST; s++) {
      hostConn.ws.send(
        JSON.stringify({
          type: 'avatar_state',
          state: {
            x: -1.4 + s * 0.01,
            z: 0.9,
            yaw: 0.5,
            mode: 'aim',
            speed: 0,
            aimAngle: 0.12,
            tipX: 0.2,
            tipY: -0.3,
            elevationDeg: 5,
            pullback: 0.4,
            seq: s,
          },
        })
      );
    }
    await burstDone;
    const burstMs = performance.now() - tBurst0;
    assert.deepEqual(
      receivedSeqs,
      Array.from({ length: BURST }, (_, i) => i + 1),
      'All 50 packets must arrive in strict FIFO order'
    );
    console.log(
      `[PASS] 50-packet 25Hz burst relayed in ${burstMs.toFixed(1)}ms (${(burstMs / BURST).toFixed(2)}ms/pkt)`
    );

    // 6. Verify Shot Clock extension & sync_after_shot liveMatch snapshot -> automatic F5 Guest match_resync
    const extOnGuest = waitForWsMessage(guestConn.ws, (m) => m.type === 'shot_clock_extend' && m.seat === 0);
    hostConn.ws.send(JSON.stringify({ type: 'shot_clock_extend' }));
    await extOnGuest;

    const updatedBalls = structuredClone(initialBalls);
    updatedBalls[0].pos.x = 0.312;
    updatedBalls[0].pos.z = -0.144;
    const mockMatchAfterShot = {
      gameMode: 'pool8',
      matchMode: 'online',
      activePlayerIndex: 1,
      turnNumber: 2,
      shotCount: 1,
      phase: 'aiming',
      players: [
        { index: 0, name: 'SangHost', champion: 'female', score: 1, fouls: 0 },
        { index: 1, name: 'MinhGuest', champion: 'banhkha', score: 0, fouls: 0 },
      ],
    };
    const syncOnGuest = waitForWsMessage(guestConn.ws, (m) => m.type === 'sync_after_shot');
    hostConn.ws.send(
      JSON.stringify({
        type: 'sync_after_shot',
        shotId: 1,
        totalTicks: 420,
        balls: updatedBalls,
        match: mockMatchAfterShot,
      })
    );
    await syncOnGuest;

    // Simulate Guest accidental F5 reload mid-match -> GameRoom DO must immediately push match_resync!
    guestConn.ws.close();
    await new Promise((r) => setTimeout(r, 250));
    const guestReloaded = await openWs(`${BASE_WS}/ws?room=${createdRoom.code}&role=guest&cid=cidGuest002`);
    let autoResync = guestReloaded.messages.find((m) => m.type === 'match_resync');
    if (!autoResync) {
      autoResync = await waitForWsMessage(guestReloaded.ws, (m) => m.type === 'match_resync');
    }
    assert.equal(autoResync.match.activePlayerIndex, 1);
    assert.equal(autoResync.balls[0].pos.x, 0.312);
    console.log('[PASS] Instant mid-match F5 recovery: GameRoom DO pushed live match_resync snapshot automatically');

    // 6b. Verify Spectator Mode: auto-spectate on full/playing room, instant live resync, 3D walk relay, and Zero-Trust shot blocking
    const specVerify = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidSpec003' },
      body: JSON.stringify({ password: '777', clientId: 'cidSpec003' }),
    });
    assert.equal(specVerify.status, 200, 'Full/playing room verify must admit spectator');
    const specVerifyJson = await specVerify.json();
    assert.equal(specVerifyJson.spectate, true, 'Full/playing room must default to spectate=true');

    const specConn = await openWs(`${BASE_WS}/ws?room=${createdRoom.code}&role=spectator&cid=cidSpec003`);
    let specTable = specConn.messages.find((m) => m.type === 'table_state');
    if (!specTable) specTable = await waitForWsMessage(specConn.ws, (m) => m.type === 'table_state');
    assert.equal(specTable.seat, -1);
    assert.equal(specTable.spectator, true);
    assert.equal(specTable.seats.length, 2, 'Spectator must not occupy a player seat');

    let specResync = specConn.messages.find((m) => m.type === 'match_resync');
    if (!specResync) specResync = await waitForWsMessage(specConn.ws, (m) => m.type === 'match_resync');
    assert.equal(specResync.balls[0].pos.x, 0.312, 'Spectator must receive live ball positions immediately');
    assert.equal(specResync.match.activePlayerIndex, 1);

    const specNamedOnHost = waitForWsMessage(
      hostConn.ws,
      (m) => m.type === 'table_state' && m.spectators?.[0]?.name === 'AnKhanGia' && m.spectators?.[0]?.champion === 'gentleman'
    );
    specConn.ws.send(JSON.stringify({ type: 'guest_join', name: 'AnKhanGia', champion: 'gentleman' }));
    await specNamedOnHost;
    const viewers = [hostConn,specConn].map(c=>waitForWsMessage(c.ws,
      m=>m.type==='avatar_state' && m.senderSeat===1));
    const idleSinceMs = Date.now()-13400;
    guestReloaded.ws.send(JSON.stringify({type:'avatar_state',state:{
      mode:'idle',x:1.9,z:.5,yaw:1.3,pitch:-.46,idleSinceMs,
    }}));
    for (const packet of await Promise.all(viewers)) {
      assert.equal(packet.state.pitch,-.46);
      assert.equal(packet.state.idleSinceMs,idleSinceMs);
    }
    console.log('[PASS] Shared idle epochs in lobby and match, gaze relayed to spectator');

    // Spectator can walk freely (avatar_state) and chat, tagged with spectatorId (never senderSeat)
    const specWalkOnHost = waitForWsMessage(
      hostConn.ws,
      (m) => m.type === 'avatar_state' && m.spectatorId === specTable.spectatorId && m.senderSeat === undefined
    );
    specConn.ws.send(
      JSON.stringify({
        type: 'avatar_state',
        senderSeat: 0, // Attempted spoofed seat must be stripped by table.mjs!
        state: {
          x: 0.45,
          z: 1.98,
          yaw: 0,
          mode: 'walk',
          speed: 1.75,
          aimAngle: 0,
          tipX: 0,
          tipY: 0,
          elevationDeg: 5,
          pullback: 0,
        },
      })
    );
    await specWalkOnHost;

    // Spectator attempts forbidden gameplay packets (take_shot, place_cue_ball, return_table) -> must be dropped
    let illegalPacketLeaked = false;
    const leakListener = (ev) => {
      const d = JSON.parse(String(ev.data));
      if (d.type === 'take_shot' || d.type === 'place_cue_ball' || d.type === 'return_table') {
        illegalPacketLeaked = true;
      }
    };
    hostConn.ws.addEventListener('message', leakListener);
    specConn.ws.send(
      JSON.stringify({
        type: 'take_shot',
        shotId: 99,
        strikeAtMs: Date.now() + 100,
        shooterIndex: 1,
        params: { cueBallId: 0, aimAngle: 0, elevationDeg: 5, tipOffsetX: 0, tipOffsetY: 0, power: 0.8, chalked: true, autoChalk: true },
        ballsBefore: updatedBalls,
      })
    );
    specConn.ws.send(JSON.stringify({ type: 'place_cue_ball', x: 0, z: 0 }));
    specConn.ws.send(JSON.stringify({ type: 'return_table' }));

    const specChatOnHost = waitForWsMessage(
      hostConn.ws,
      (m) => m.type === 'chat_ping' && m.sender === 'AnKhanGia (Xem)'
    );
    specConn.ws.send(JSON.stringify({ type: 'chat_ping', text: 'Hay lắm!' }));
    await specChatOnHost;
    hostConn.ws.removeEventListener('message', leakListener);
    assert.equal(illegalPacketLeaked, false, 'Spectator must never be allowed to shoot, place ball, or reset table');

    // Verify 1v1 WebRTC signaling relay (host <-> guest only, never leaked to or spoofable by spectators)
    let rtcLeakedToSpec = false;
    let rtcSpoofedBySpec = false;
    const specRtcListener = (ev) => {
      const d = JSON.parse(String(ev.data));
      if (d.__sys === 'rtc_signal') rtcLeakedToSpec = true;
    };
    const hostRtcSpoofListener = (ev) => {
      const d = JSON.parse(String(ev.data));
      if (d.__sys === 'rtc_signal' && d.gen === 999) rtcSpoofedBySpec = true;
    };
    specConn.ws.addEventListener('message', specRtcListener);
    hostConn.ws.addEventListener('message', hostRtcSpoofListener);

    const offerOnGuest = waitForWsMessage(
      guestReloaded.ws,
      (m) => m.__sys === 'rtc_signal' && m.sigType === 'offer' && m.gen === 1 && m.sdp === 'v=0-mock-offer',
      3000
    );
    hostConn.ws.send(JSON.stringify({ __sys: 'rtc_signal', sigType: 'offer', gen: 1, sdp: 'v=0-mock-offer' }));
    await offerOnGuest;

    const answerOnHost = waitForWsMessage(
      hostConn.ws,
      (m) => m.__sys === 'rtc_signal' && m.sigType === 'answer' && m.gen === 1 && m.sdp === 'v=0-mock-answer',
      3000
    );
    specConn.ws.send(JSON.stringify({ __sys: 'rtc_signal', sigType: 'offer', gen: 999, sdp: 'spoof' }));
    guestReloaded.ws.send(JSON.stringify({ __sys: 'rtc_signal', sigType: 'answer', gen: 1, sdp: 'v=0-mock-answer' }));
    await answerOnHost;
    await new Promise((r) => setTimeout(r, 80));
    specConn.ws.removeEventListener('message', specRtcListener);
    hostConn.ws.removeEventListener('message', hostRtcSpoofListener);
    assert.equal(rtcLeakedToSpec, false, 'WebRTC rtc_signal must never be leaked to spectators');
    assert.equal(rtcSpoofedBySpec, false, 'Spectators must never be able to inject rtc_signal');
    console.log('[PASS] WebRTC P2P Signaling Relay: host<->guest 1v1 relay verified & isolated from spectators');

    // Disconnecting spectator must NOT trigger peer_reconnecting or disturb the match
    let falseReconnectTriggered = false;
    const reconListener = (ev) => {
      const d = JSON.parse(String(ev.data));
      if (d.__sys === 'peer_reconnecting' || d.__sys === 'peer_closed') {
        falseReconnectTriggered = true;
      }
    };
    hostConn.ws.addEventListener('message', reconListener);
    const specLeftTable = waitForWsMessage(
      hostConn.ws,
      (m) => m.type === 'table_state' && Array.isArray(m.spectators) && m.spectators.length === 0
    );
    specConn.ws.close();
    await specLeftTable;
    await new Promise((r) => setTimeout(r, 150));
    hostConn.ws.removeEventListener('message', reconListener);
    assert.equal(falseReconnectTriggered, false, 'Spectator leaving must not interrupt active match');
    console.log('[PASS] Spectator Mode: auto-spectate on full/playing room, live resync, 3D walk relay & Zero-Trust shot blocking');

    // 7. Authorized Host DELETE removes room and pushes lobby_remove
    const removePromise = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'lobby_remove' && m.code === createdRoom.code
    );
    const hostDel = await fetch(`${BASE_HTTP}/api/rooms/${createdRoom.code}`, {
      method: 'DELETE',
      headers: { 'X-Client-Id': 'cidHost001' },
    });
    assert.equal(hostDel.status, 200);
    await removePromise;
    console.log('[PASS] Authorized Host DELETE closed room & pushed instant lobby_remove');

    // 8. Real-time Online Presence Tracking: authenticated wsTicket + unique uid deduplication + spoofed ?uid rejection
    async function solveRegChallengeHttp() {
      const res = await fetch(`${BASE_HTTP}/api/auth/challenge`);
      assert.equal(res.status, 200, `Expected 200 from /api/auth/challenge, got ${res.status}`);
      const ch = await res.json();
      assert.equal(ch.ok, true);
      const diff = Math.max(8, Math.min(20, Math.trunc(Number(ch.difficulty) || 12)));
      const fullBytes = Math.floor(diff / 8);
      const remBits = diff % 8;
      const mask = remBits > 0 ? ((0xff << (8 - remBits)) & 0xff) : 0;
      for (let n = 0; n < 250_000; n++) {
        const nonceStr = n.toString(36);
        const digest = crypto.createHash('sha256').update(`${ch.prefix}:${nonceStr}`).digest();
        let ok = true;
        for (let i = 0; i < fullBytes; i++) {
          if (digest[i] !== 0) {
            ok = false;
            break;
          }
        }
        if (ok && remBits > 0 && (digest[fullBytes] & mask) !== 0) ok = false;
        if (ok) return { challengeToken: ch.challengeToken, challengeNonce: nonceStr };
      }
      throw new Error('Failed to solve reg challenge PoW');
    }
    async function registerWithPow(payload) {
      const pow = await solveRegChallengeHttp();
      return fetch(`${BASE_HTTP}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, ...pow }),
      });
    }
    async function ensureTestUser(username, displayName, champion = 'male') {
      const reg = await registerWithPow({ username, displayName, password: 'password123', selectedChampion: champion });
      const rj = await reg.json().catch(() => ({}));
      if (reg.status === 200 && rj.sessionToken) return rj;
      const login = await fetch(`${BASE_HTTP}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginId: username, password: 'password123' }),
      });
      assert.equal(login.status, 200, `Failed register/login for ${username}: reg=${reg.status} (${rj.error || ''}) login=${login.status}`);
      return await login.json();
    }
    async function getWsTicket(token) {
      const res = await fetch(`${BASE_HTTP}/api/auth/ws-ticket`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const j = await res.json();
      assert.equal(j.authenticated, true);
      assert.ok(j.wsTicket);
      return j.wsTicket;
    }

    const alphaAuth = await ensureTestUser('sec_alpha', 'Alpha Player', 'male');
    const betaAuth = await ensureTestUser('sec_beta', 'Beta Player', 'female');
    assert.ok(alphaAuth.wsTicket && betaAuth.wsTicket, 'login/register must embed initial wsTicket');
    const sessCheckRes = await fetch(`${BASE_HTTP}/api/auth/session`, {
      headers: { Authorization: `Bearer ${alphaAuth.sessionToken}` },
    });
    const sessCheckJson = await sessCheckRes.json();
    assert.ok(sessCheckJson.authenticated && sessCheckJson.wsTicket, '/api/auth/session must embed wsTicket');
    const alphaTicket = alphaAuth.wsTicket;
    const betaTicket = betaAuth.wsTicket;

    // Unauthenticated socket passing spoofed ?uid= must NOT be bound to victim user
    const spoofUidTab = await openWs(`${BASE_WS}/ws/lobby?cid=spoofTab&uid=${encodeURIComponent(alphaAuth.user.id)}&inMatch=1`);
    await new Promise((r) => setTimeout(r, 90));
    const spoofClosed = new Promise((resolve) => spoofUidTab.ws.addEventListener('close', resolve, { once: true }));
    spoofUidTab.ws.close();
    await spoofClosed;
    for (let w = 0; w < 45; w++) {
      const hPre = await (await fetch(`${BASE_HTTP}/api/health`)).json();
      if (hPre.online === 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    const pTabA1 = await openWs(`${BASE_WS}/ws/lobby?cid=tabA1&wsTicket=${encodeURIComponent(alphaTicket)}&inMatch=0`);
    const pTabA2 = await openWs(`${BASE_WS}/ws/lobby?cid=tabA2&wsTicket=${encodeURIComponent(alphaTicket)}&inMatch=0`);
    const pTabB = await openWs(`${BASE_WS}/ws/lobby?cid=tabB1&wsTicket=${encodeURIComponent(betaTicket)}&inMatch=1`);
    let healthJson = { online: 0, inMatch: 0 };
    for (let w = 0; w < 45; w++) {
      healthJson = await (await fetch(`${BASE_HTTP}/api/health`)).json();
      if (healthJson.online === 3 && healthJson.inMatch === 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    // lobby.ws (1 anon) + sec_alpha (deduped across 2 tabs = 1) + sec_beta (1, inMatch=1) => online=3, inMatch=1
    assert.equal(healthJson.online, 3, `Expected 3 unique online users (2 tabs of sec_alpha deduped), got ${healthJson.online}`);
    assert.equal(healthJson.inMatch, 1, `Expected 1 user in match, got ${healthJson.inMatch}`);

    const presencePushPromise = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'presence' && m.online === 3 && m.inMatch === 2,
      5000
    );
    pTabA1.ws.send(JSON.stringify({ __sys: 'presence_state', uid: betaAuth.user.id, inMatch: true }));
    const pushedPresence = await presencePushPromise;
    assert.equal(pushedPresence.online, 3);
    assert.equal(pushedPresence.inMatch, 2);
    pTabA1.ws.close();
    pTabA2.ws.close();
    pTabB.ws.close();
    // Verify rapid reconnect with identical cid replaces cleanly without phantom online inflation
    const cidBefore = await openWs(`${BASE_WS}/ws/lobby?cid=sameCid1`);
    const cidAfter = await openWs(`${BASE_WS}/ws/lobby?cid=sameCid1`);
    await new Promise((r) => setTimeout(r, 120));
    const afterReplaceHealth = await (await fetch(`${BASE_HTTP}/api/health`)).json();
    assert.equal(afterReplaceHealth.lobbyWatchers, 2, 'Replaced same-cid socket must leave exactly 2 open lobby watchers (lobby.ws + cidAfter)');
    cidBefore.ws.close();
    cidAfter.ws.close();
    console.log('[PASS] Live Lobby Presence: wsTicket embed/auth, same-cid replace, multi-tab uid dedupe & spoofed uid isolation verified');

    // 9. World Chat & World Room Invites: real-time menu delivery, strict inMatch isolation & anti-spam cooldowns
    const wcMenuSender = await openWs(`${BASE_WS}/ws/lobby?cid=wcSender&uid=user_wc_a&inMatch=0`);
    const wcMenuWatcher = await openWs(`${BASE_WS}/ws/lobby?cid=wcWatcher&uid=user_wc_b&inMatch=0`);
    const wcInMatchPlayer = await openWs(`${BASE_WS}/ws/lobby?cid=wcInMatch&uid=user_wc_c&inMatch=1`);
    await new Promise((r) => setTimeout(r, 80));

    let inMatchLeakedWorldMsg = false;
    wcInMatchPlayer.ws.addEventListener('message', (ev) => {
      const d = JSON.parse(String(ev.data));
      if (d.__sys === 'world_chat') inMatchLeakedWorldMsg = true;
    });

    const chatRecvOnWatcher = waitForWsMessage(
      wcMenuWatcher.ws,
      (m) => m.__sys === 'world_chat' && m.message?.kind === 'chat' && m.message?.text === 'Giao lưu 3 băng anh em!',
      3000
    );
    const chatEchoOnSender = waitForWsMessage(
      wcMenuSender.ws,
      (m) => m.__sys === 'world_chat' && m.self === true && m.message?.kind === 'chat',
      3000
    );
    wcMenuSender.ws.send(
      JSON.stringify({ __sys: 'world_chat_send', sender: 'Sang', text: 'Giao lưu 3 băng anh em!' })
    );
    const [watcherChatPkt] = await Promise.all([chatRecvOnWatcher, chatEchoOnSender]);
    assert.equal(Boolean(watcherChatPkt.self), false, 'Other menu watcher must receive self=false');

    // Immediate spam (<1.5s) must be throttled with world_notice and NOT broadcast
    const spamNotice = waitForWsMessage(wcMenuSender.ws, (m) => m.__sys === 'world_notice', 2500);
    wcMenuSender.ws.send(JSON.stringify({ __sys: 'world_chat_send', sender: 'Sang', text: 'Spam 2' }));
    await spamNotice;

    // World Room Invite when creating room: delivered to non-table watcher, suppressed from in-match player
    const invRecvOnWatcher = waitForWsMessage(
      wcMenuWatcher.ws,
      (m) => m.__sys === 'world_chat' && m.message?.kind === 'invite' && m.message?.invite?.code === 'INV999',
      3000
    );
    const invSelfEcho = waitForWsMessage(
      wcMenuSender.ws,
      (m) => m.__sys === 'world_chat' && m.self === true && m.message?.kind === 'invite',
      3000
    );
    wcMenuSender.ws.send(
      JSON.stringify({
        __sys: 'world_invite_send',
        code: 'INV999',
        roomName: 'Bàn Cao Thủ',
        hostName: 'Sang',
        gameMode: 'carom3c',
        players: 1,
        maxPlayers: 2,
        hasPassword: false,
      })
    );
    const [watcherInvPkt] = await Promise.all([invRecvOnWatcher, invSelfEcho]);
    assert.equal(Boolean(watcherInvPkt.self), false, 'Non-table watcher must receive invite popup trigger');
    assert.equal(watcherInvPkt.message.invite.roomName, 'Bàn Cao Thủ');

    // Duplicate world invite (<12s) must be rate-limited
    const invCooldownNotice = waitForWsMessage(wcMenuSender.ws, (m) => m.__sys === 'world_notice', 2500);
    wcMenuSender.ws.send(
      JSON.stringify({
        __sys: 'world_invite_send',
        code: 'INV999',
        roomName: 'Bàn Cao Thủ',
        hostName: 'Sang',
        gameMode: 'carom3c',
        players: 1,
        maxPlayers: 2,
        hasPassword: false,
      })
    );
    await invCooldownNotice;

    await new Promise((r) => setTimeout(r, 120));
    assert.equal(inMatchLeakedWorldMsg, false, 'Active in-match players must NEVER receive world_chat or world_invite packets');

    // Megaphone broadcast (Loa lớn): delivered to non-match watcher with rankPoints & megaphone flag,
    // blocked from in-match player, and enforced with 5-minute cooldown!
    const megaRecvOnWatcher = waitForWsMessage(
      wcMenuWatcher.ws,
      (m) =>
        m.__sys === 'world_chat' &&
        m.megaphone === true &&
        m.message?.kind === 'megaphone' &&
        m.message?.text === 'Loa lớn tìm đối 3 băng!',
      3000
    );
    const megaSelfEcho = waitForWsMessage(
      wcMenuSender.ws,
      (m) => m.__sys === 'world_chat' && m.self === true && m.megaphone === true && m.message?.kind === 'megaphone',
      3000
    );
    wcMenuSender.ws.send(
      JSON.stringify({ __sys: 'world_megaphone_send', sender: 'Sang', text: 'Loa lớn tìm đối 3 băng!', rankPoints: 9999 })
    );
    const [watcherMegaPkt] = await Promise.all([megaRecvOnWatcher, megaSelfEcho]);
    assert.equal(watcherMegaPkt.message.rankPoints, 0, 'Unauthenticated/unverified megaphone sender must default to 0 RP');
    assert.equal(typeof watcherChatPkt.message.seq, 'number', 'Persisted world chat message must carry SQLite seq cursor');

    const megaCooldownNotice = waitForWsMessage(
      wcMenuSender.ws,
      (m) => m.__sys === 'world_notice' && typeof m.megaphoneRetryAt === 'number' && m.megaphoneRetryAt > Date.now() + 240_000,
      2500
    );
    wcMenuSender.ws.send(
      JSON.stringify({ __sys: 'world_megaphone_send', sender: 'Sang', text: 'Loa spam' })
    );
    await megaCooldownNotice;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(inMatchLeakedWorldMsg, false, 'Active in-match players must NEVER receive megaphone broadcasts');

    // Verify SQLite permanent archival stores ONLY world chat/megaphone (never invites) and supports cursor pagination
    const wcPage1Res = await fetch(`${BASE_HTTP}/api/world-chat?limit=2`);
    assert.equal(wcPage1Res.status, 200);
    const wcPage1 = await wcPage1Res.json();
    assert.equal(wcPage1.ok, true);
    assert(wcPage1.messages.some((m) => m.id === watcherMegaPkt.message.id), 'Megaphone must be archived in SQLite');
    assert(!wcPage1.messages.some((m) => m.kind === 'invite'), 'Ephemeral room invites must NEVER be persisted in SQLite');
    const wcOlderRes = await fetch(`${BASE_HTTP}/api/world-chat?before=${watcherMegaPkt.message.seq}&limit=5`);
    const wcOlder = await wcOlderRes.json();
    assert.equal(wcOlder.ok, true);
    assert(wcOlder.messages.some((m) => m.id === watcherChatPkt.message.id), 'Cursor pagination before=<seq> must fetch prior world chat messages');

    // Returning from match to main menu (`inMatch: true -> false`) receives world_chat_history in 1 push (0 HTTP requests)
    const historyOnReturn = waitForWsMessage(
      wcInMatchPlayer.ws,
      (m) => m.__sys === 'world_chat_history' && Array.isArray(m.messages) && m.messages.length >= 2,
      3000
    );
    wcInMatchPlayer.ws.send(JSON.stringify({ __sys: 'presence_state', uid: 'user_wc_c', inMatch: false }));
    const histPkt = await historyOnReturn;
    assert.ok(histPkt.messages.some((m) => m.kind === 'invite' && m.invite?.code === 'INV999'));

    // Fresh /ws/lobby connect automatically receives persisted world chat messages cleanly
    const wcFreshReconnect = await openWs(`${BASE_WS}/ws/lobby?uid=user_wc_fresh`);
    let freshSnap = wcFreshReconnect.messages.find((m) => m.__sys === 'lobby_snapshot');
    if (!freshSnap) freshSnap = await waitForWsMessage(wcFreshReconnect.ws, (m) => m.__sys === 'lobby_snapshot');
    assert.ok(freshSnap.worldChat.some((m) => m.id === watcherChatPkt.message.id), 'Fresh lobby connect must receive persisted world chat history');
    wcFreshReconnect.ws.close();

    wcMenuSender.ws.close();
    wcMenuWatcher.ws.close();
    wcInMatchPlayer.ws.close();
    console.log('[PASS] World Chat & Room Invites: instant menu relay, 0-packet in-match isolation, anti-spam & history sync verified');

    // 10. Sole Admin ("Cần Thơ" / @sang_107) Ownership, Online Visibility & Account Management
    const suffix = Date.now().toString(36).slice(-4);
    const imposterReg = await registerWithPow({
      username: `imp_${suffix}`,
      displayName: 'Cần Thơ',
      password: 'password123',
      selectedChampion: 'male',
    });
    assert.equal(imposterReg.status, 409, 'Non-sang_107 account attempting to claim Cần Thơ must be rejected with 409');

    // Create a normal player account
    const playerUsername = `ply_${suffix}`;
    const playerRegRes = await registerWithPow({
      username: playerUsername,
      displayName: `Player ${suffix}`,
      password: 'password123',
      selectedChampion: 'female',
    });
    assert.equal(playerRegRes.status, 200);
    const playerRegJson = await playerRegRes.json();
    assert.equal(playerRegJson.user.isAdmin, false, 'Regular player must not be admin');

    // Non-admin must receive 403 on /api/admin/overview and 409 trying to rename to Cần Thơ
    const nonAdminOverview = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${playerRegJson.sessionToken}` },
    });
    assert.equal(nonAdminOverview.status, 403, 'Non-admin must receive 403 on /api/admin/overview');

    const spoofRename = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${playerRegJson.sessionToken}`,
      },
      body: JSON.stringify({ displayName: 'Cần Thơ' }),
    });
    assert.equal(spoofRename.status, 409, 'Non-sang_107 account must be blocked from renaming to Cần Thơ');

    // Register or login sole admin sang_107 (Cần Thơ)
    let adminToken = '';
    let adminId = '';
    const soleReg = await registerWithPow({
      username: 'sang_107',
      displayName: 'Cần Thơ',
      password: 'adminPassword107',
      selectedChampion: 'gentleman',
    });
    if (soleReg.status === 200) {
      const j = await soleReg.json();
      adminToken = j.sessionToken;
      adminId = j.user.id;
      assert.equal(j.user.isAdmin, true, 'sang_107 must have isAdmin=true');
    } else {
      const soleLogin = await fetch(`${BASE_HTTP}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginId: 'sang_107', password: 'adminPassword107' }),
      });
      assert.equal(soleLogin.status, 200, 'Sole admin sang_107 login must succeed in test DB');
      const j = await soleLogin.json();
      adminToken = j.sessionToken;
      adminId = j.user.id;
      assert.equal(j.user.isAdmin, true, 'sang_107 must have isAdmin=true');
    }

    // Player connects to /ws/lobby via verified wsTicket -> Admin overview shows online & inMatch + auditLogs
    const playerTicket = await getWsTicket(playerRegJson.sessionToken);
    const playerLobby = await openWs(`${BASE_WS}/ws/lobby?cid=plyTab1&wsTicket=${encodeURIComponent(playerTicket)}&inMatch=1`);
    await new Promise((r) => setTimeout(r, 80));

    const overviewRes = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewJson = await overviewRes.json();
    assert.ok(Array.isArray(overviewJson.auditLogs), 'Admin overview must expose auditLogs array');
    const foundPlayer = overviewJson.users.find((u) => u.id === playerRegJson.user.id);
    assert.ok(foundPlayer, 'Admin overview must list registered player');
    assert.equal(foundPlayer.online, true, 'Admin overview must show player as online');
    assert.equal(foundPlayer.inMatch, true, 'Admin overview must show player as inMatch');
    assert.equal(foundPlayer.tabs, 1);

    // Admin bans player -> live WS receives account_revoked & login returns 403
    const revokedPromise = waitForWsMessage(
      playerLobby.ws,
      (m) => m.__sys === 'account_revoked',
      3000
    );
    const banRes = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(playerRegJson.user.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        displayName: `Renamed ${suffix}`,
        matchesPlayed: 10,
        wins: 7,
        highRun: 12,
        isBanned: true,
        banReason: 'Vi phạm thử nghiệm',
      }),
    });
    assert.equal(banRes.status, 200);
    await revokedPromise;

    const bannedLogin = await fetch(`${BASE_HTTP}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: playerUsername, password: 'password123' }),
    });
    assert.equal(bannedLogin.status, 403, 'Banned user must be rejected with 403 on login');

    // Admin unbans & resets password -> player logs in with new password
    const unbanRes = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(playerRegJson.user.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isBanned: false, newPassword: 'newPass456' }),
    });
    assert.equal(unbanRes.status, 200);
    const newPassLogin = await fetch(`${BASE_HTTP}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: playerUsername, password: 'newPass456' }),
    });
    assert.equal(newPassLogin.status, 200, 'Unbanned user must log in with admin-reset password');

    // Admin cannot ban or delete sole admin self (sang_107)
    const selfDel = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(adminId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(selfDel.status, 400, 'Sole admin must not be deletable');

    // Clean up temporary test player via Admin DELETE
    const delPlayer = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(playerRegJson.user.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delPlayer.status, 200);
    playerLobby.ws.close();
    console.log('[PASS] Sole Admin (Cần Thơ / @sang_107): strict auth, live online visibility, edit/ban/revoke/reset/delete verified');

    // 11. Anti-Zombie Room Safety: instant solo-waiting hide on abrupt disconnect, Admin force-close & active sweep
    const z1Upsert = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'lobby_upsert' && m.room?.name === 'Solo Waiting Drop Test',
      3000
    );
    const z1Res = await fetch(`${BASE_HTTP}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidZombie1' },
      body: JSON.stringify({
        name: 'Solo Waiting Drop Test',
        hostName: 'SoloHost',
        hostChampion: 'female',
        clientId: 'cidZombie1',
        gameMode: 'pool8',
        assistLevel: 'short',
        targetScore: 12,
        maxPlayers: 2,
        isPublic: true,
      }),
    });
    assert.equal(z1Res.status, 200);
    const { room: z1Room } = await z1Res.json();
    await z1Upsert;

    const z1HostWs = await openWs(`${BASE_WS}/ws?room=${z1Room.code}&role=host&cid=cidZombie1`);
    await new Promise((r) => setTimeout(r, 80));
    const z1Removed = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'lobby_remove' && m.code === z1Room.code,
      2500
    );
    // Abrupt host socket close (no DELETE / no leave frame) -> solo 1/2 room must vanish from lobby immediately!
    z1HostWs.ws.close();
    await z1Removed;

    // Create a second active public room to test Admin force-close & active sweep
    const z2Upsert = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'lobby_upsert' && m.room?.name === 'Admin Kill Switch Test',
      3000
    );
    const z2Res = await fetch(`${BASE_HTTP}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidZombie2' },
      body: JSON.stringify({
        name: 'Admin Kill Switch Test',
        hostName: 'KillHost',
        hostChampion: 'banhkha',
        clientId: 'cidZombie2',
        gameMode: 'pool8',
        assistLevel: 'short',
        targetScore: 12,
        maxPlayers: 2,
        isPublic: true,
      }),
    });
    assert.equal(z2Res.status, 200);
    const { room: z2Room } = await z2Res.json();
    await z2Upsert;
    const z2HostWs = await openWs(`${BASE_WS}/ws?room=${z2Room.code}&role=host&cid=cidZombie2`);
    await new Promise((r) => setTimeout(r, 80));

    // Unauthenticated force-close must be rejected with 401
    const unauthKill = await fetch(`${BASE_HTTP}/api/admin/rooms/${z2Room.code}`, {
      method: 'DELETE',
    });
    assert.equal(unauthKill.status, 401, 'Unauthenticated admin room delete must return 401');

    // Admin active sweep preserves healthy room with connected host & no-op heartbeat skips duplicate lobby_upsert broadcast
    let duplicateUpsertCount = 0;
    const dupListener = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.__sys === 'lobby_upsert' && m.room?.code === z2Room.code) duplicateUpsertCount += 1;
    };
    lobby.ws.addEventListener('message', dupListener);
    const noopHb = await fetch(`${BASE_HTTP}/api/rooms/${z2Room.code}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidZombie2' },
      body: JSON.stringify({ clientId: 'cidZombie2', name: 'Admin Kill Switch Test', status: 'waiting' }),
    });
    assert.equal(noopHb.status, 200);
    await new Promise((r) => setTimeout(r, 100));
    lobby.ws.removeEventListener('message', dupListener);
    assert.equal(duplicateUpsertCount, 0, 'Unchanged keepalive heartbeat must NOT broadcast redundant lobby_upsert');

    const sweepRes = await fetch(`${BASE_HTTP}/api/admin/rooms/sweep`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sweepRes.status, 200);
    const sweepJson = await sweepRes.json();
    assert.equal(sweepJson.ok, true);
    assert(sweepJson.checked >= 1 && sweepJson.remaining >= 1, 'Sweep must preserve healthy connected room');

    // Admin force-close immediately closes DO, notifies host with peer_closed, removes from lobby & returns 404
    const z2ClosedOnHost = waitForWsMessage(
      z2HostWs.ws,
      (m) => m.__sys === 'peer_closed' && m.roomClosed === true,
      3000
    );
    const z2RemovedFromLobby = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'lobby_remove' && m.code === z2Room.code,
      3000
    );
    const adminKill = await fetch(`${BASE_HTTP}/api/admin/rooms/${z2Room.code}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminKill.status, 200);
    await Promise.all([z2ClosedOnHost, z2RemovedFromLobby]);

    const deadCheck = await fetch(`${BASE_HTTP}/api/rooms/${z2Room.code}`);
    assert.equal(deadCheck.status, 404, 'Force-closed room must return 404 immediately');
    z2HostWs.ws.close();
    console.log('[PASS] Anti-Zombie Room Safety: instant solo-host hide, Admin sweep & force-close kill switch verified');

    // 12. Security Hardening, Anti-Buff Rank Policy, Two-Tab Leaderboard & Table Anti-Cheat
    // 12a. Strict CORS rejection & security headers + /internal/* block
    const evilCors = await fetch(`${BASE_HTTP}/api/auth/session`, {
      headers: { Origin: 'https://evil-buff.example' },
    });
    assert.notEqual(evilCors.headers.get('access-control-allow-origin'), 'https://evil-buff.example', 'Untrusted Origin must not receive ACAO');
    assert.equal(evilCors.headers.get('x-frame-options'), 'DENY', 'X-Frame-Options must be DENY');
    const internalBlock = await fetch(`${BASE_HTTP}/internal/ranked-upsert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(internalBlock.status, 403, 'External callers must be blocked from /internal/*');

    // 12b. Block unverified online/ranked claims on /api/profile/match-result & prevent AI RP buffing
    const onlineSpoof = await fetch(`${BASE_HTTP}/api/profile/match-result`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAuth.sessionToken}`,
      },
      body: JSON.stringify({
        matchKey: `spoof_${Date.now()}`,
        matchMode: 'online',
        gameMode: 'pool8',
        won: true,
        isRanked: true,
        highRun: 99,
      }),
    });
    assert.equal(onlineSpoof.status, 403, '/api/profile/match-result must reject online/ranked submissions with 403');

    const aiWin = await fetch(`${BASE_HTTP}/api/profile/match-result`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAuth.sessionToken}`,
      },
      body: JSON.stringify({
        matchKey: `ai_win_${Date.now()}`,
        matchMode: 'ai',
        gameMode: 'pool8',
        won: true,
        highRun: 99,
      }),
    });
    assert.equal(aiWin.status, 200);
    const aiWinJson = await aiWin.json();
    assert.equal(aiWinJson.user.rankPoints, 0, 'Winning AI must NEVER award rankPoints');
    assert.equal(aiWinJson.user.rankWins, 0, 'Winning AI must NEVER increment rankWins');
    assert.ok(aiWinJson.user.highRun <= 25, 'AI highRun must be capped at AI_MAX_HIGHRUN_CLAIM');

    // 12c. Admin Rank/Coin moderation + non-admin 403 + Audit log + Two-Tab Leaderboard without PII
    const nonAdminEdit = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(alphaAuth.user.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${betaAuth.sessionToken}`,
      },
      body: JSON.stringify({ rankPoints: 900 }),
    });
    assert.equal(nonAdminEdit.status, 403, 'Non-admin must receive 403 on admin edit');

    const adminGrantRes = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(alphaAuth.user.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ coins: 650, rankPoints: 340, rankWins: 4, rankLosses: 1 }),
    });
    assert.equal(adminGrantRes.status, 200);
    const adminGrantJson = await adminGrantRes.json();
    assert.equal(adminGrantJson.user.rankPoints, 340);
    assert.equal(adminGrantJson.user.coins, 650);
    assert.ok(
      Array.isArray(adminGrantJson.user.unlockedCues) &&
        adminGrantJson.user.unlockedCues.includes('silverbolt') &&
        adminGrantJson.user.unlockedCues.includes('goldpearl') &&
        !adminGrantJson.user.unlockedCues.includes('platcrystal'),
      '340 RP (Gold tier) must unlock silverbolt & goldpearl but not platcrystal (450 RP)'
    );

    const buyRankCueRes = await fetch(`${BASE_HTTP}/api/shop/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${betaAuth.sessionToken}`,
      },
      body: JSON.stringify({ cueId: 'mastercrimson', equip: true }),
    });
    assert.equal(buyRankCueRes.status, 400, 'Rank-exclusive cue cannot be purchased with coins');

    const buyTubeCueRes = await fetch(`${BASE_HTTP}/api/shop/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAuth.sessionToken}`,
      },
      body: JSON.stringify({ cueId: 'tube', equip: true }),
    });
    assert.equal(buyTubeCueRes.status, 200);
    const buyTubeCueJson = await buyTubeCueRes.json();
    assert.equal(buyTubeCueJson.user.selectedCue, 'tube');
    assert.ok(buyTubeCueJson.user.unlockedCues.includes('tube'));

    const equipLockedRankCue = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAuth.sessionToken}`,
      },
      body: JSON.stringify({ selectedCue: 'platcrystal' }),
    });
    assert.equal(equipLockedRankCue.status, 403, 'Cannot equip Platinum cue while at 340 RP');

    const equipEarnedRankCue = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAuth.sessionToken}`,
      },
      body: JSON.stringify({ selectedCue: 'goldpearl' }),
    });
    assert.equal(equipEarnedRankCue.status, 200, 'Must allow equipping Gold cue earned at 340 RP');

    const lbRes = await fetch(`${BASE_HTTP}/api/leaderboard`, {
      headers: { Authorization: `Bearer ${alphaAuth.sessionToken}` },
    });
    assert.equal(lbRes.status, 200);
    const lbJson = await lbRes.json();
    assert.equal(lbJson.ok, true);
    assert.ok(Array.isArray(lbJson.rankEntries), 'Leaderboard must return rankEntries');
    assert.ok(Array.isArray(lbJson.winsEntries), 'Leaderboard must return winsEntries');
    assert.equal(lbJson.rankMe?.rankPoints, 340);
    for (const row of [...lbJson.rankEntries, ...lbJson.winsEntries]) {
      assert.equal(row.username, undefined, 'Leaderboard entries must never leak username PII');
    }

    const adminResetRes = await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(alphaAuth.user.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ resetRank: true }),
    });
    assert.equal(adminResetRes.status, 200);
    const adminResetJson = await adminResetRes.json();
    assert.equal(adminResetJson.user.rankPoints, 0);
    assert.equal(adminResetJson.user.rankWins, 0);
    assert.equal(adminResetJson.user.rankLosses, 0);

    const overviewAfter = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const overviewAfterJson = await overviewAfter.json();
    assert.ok(
      Array.isArray(overviewAfterJson.auditLogs) && overviewAfterJson.auditLogs.length > 0,
      'Admin actions must be logged in auditLogs'
    );

    // 12d. Room & Table anti-cheat: strip isRanked/preSeats/Cần Thơ + block invalid place_cue_ball & tampered ballsBefore
    const spoofRoomRes = await fetch(`${BASE_HTTP}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'cidSecHost',
        Authorization: `Bearer ${betaAuth.sessionToken}`,
      },
      body: JSON.stringify({
        name: 'Spoofed Ranked Room',
        hostName: 'Cần Thơ',
        hostChampion: 'male',
        hostRankPoints: 9999,
        isRanked: true,
        preSeats: [{ name: 'A', champion: 'male' }],
        clientId: 'cidSecHost',
        gameMode: 'pool8',
        assistLevel: 'short',
        targetScore: 12,
        maxPlayers: 2,
        isPublic: false,
      }),
    });
    assert.equal(spoofRoomRes.status, 200);
    const { room: secRoom } = await spoofRoomRes.json();
    assert.notEqual(secRoom.isRanked, true, 'Client POST /api/rooms must NEVER create isRanked room');
    assert.notEqual(secRoom.hostName, 'Cần Thơ', 'Non-admin room host cannot claim Cần Thơ');

    const secHost = await openWs(`${BASE_WS}/ws?room=${secRoom.code}&role=host&cid=cidSecHost`);
    const secGuest = await openWs(`${BASE_WS}/ws?room=${secRoom.code}&role=guest&cid=cidSecGuest`);
    const pickedTable = waitForWsMessage(
      secHost.ws,
      (m) => m.type === 'table_state' && m.seats?.[1]?.ready === true,
      3000
    );
    secGuest.ws.send(JSON.stringify({
      type: 'guest_pick',
      name: 'Cần Thơ',
      champion: 'female',
      ready: true,
      rankPoints: 9999,
    }));
    const tblAfterPick = await pickedTable;
    assert.notEqual(tblAfterPick.seats[1].name, 'Cần Thơ', 'Guest cannot spoof Cần Thơ');
    assert.notEqual(tblAfterPick.seats[1].rankPoints, 9999, 'Guest cannot spoof rankPoints');
    assert.notEqual(tblAfterPick.seats[1].isAdmin, true, 'Guest cannot acquire isAdmin');

    const startedOnGuest = waitForWsMessage(secGuest.ws, (m) => m.type === 'start_match', 3000);
    secHost.ws.send(JSON.stringify({
      type: 'start_match',
      config: { gameMode: 'pool8', matchMode: 'online', p1Champion: 'male', p2Champion: 'female', p1Name: 'Beta', p2Name: 'Guest', assistLevel: 'short', targetScore: 12, aiDifficulty: 'medium', strokeStyle: 'pullRelease', autoChalk: false },
      balls: initialBalls,
    }));
    await startedOnGuest;

    let rogueRelayed = false;
    secGuest.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === 'place_cue_ball' || m.type === 'take_shot') rogueRelayed = true;
    });
    // Cheat 1: place_cue_ball when ballInHand is false (after break placement / invalid state? wait: break shot allows breakPlacementOpen on shotCount=0; verify tampered ballsBefore & post-shot!)
    const tamperedBalls = structuredClone(initialBalls);
    tamperedBalls[1].pos.x += 0.35; // teleport ball #1 illegally!
    secHost.ws.send(JSON.stringify({
      type: 'take_shot',
      shotId: 1,
      strikeAtMs: Date.now() + 200,
      shooterIndex: 0,
      params: { aimAngle: 0, power: 0.4, tipX: 0, tipY: 0, elevationDeg: 5 },
      ballsBefore: tamperedBalls,
    }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(rogueRelayed, false, 'Tampered ballsBefore in take_shot must be rejected');

    // Sync after shot 1 so breakPlacementOpen is false & ballInHand is false -> guest must be blocked from place_cue_ball
    const afterShotBalls = structuredClone(initialBalls);
    const syncWait = waitForWsMessage(secGuest.ws, (m) => m.type === 'sync_after_shot', 3000);
    secHost.ws.send(JSON.stringify({
      type: 'sync_after_shot',
      shotId: 1,
      totalTicks: 100,
      balls: afterShotBalls,
      match: {
        gameMode: 'pool8',
        matchMode: 'online',
        activePlayerIndex: 1,
        turnNumber: 2,
        shotCount: 1,
        ballInHand: false,
        phase: 'aiming',
        players: [
          { index: 0, name: 'Beta', champion: 'male', score: 0, fouls: 0 },
          { index: 1, name: 'Guest', champion: 'female', score: 0, fouls: 0 },
        ],
      },
    }));
    await syncWait;

    let invalidPlaceRelayed = false;
    secHost.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === 'place_cue_ball') invalidPlaceRelayed = true;
    });
    secGuest.ws.send(JSON.stringify({ type: 'place_cue_ball', x: 0.1, z: 0.1 }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(invalidPlaceRelayed, false, 'place_cue_ball when ballInHand=false must be blocked');

    // Shot clock extend can only succeed once per seat per rack
    let extendCount = 0;
    secHost.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === 'shot_clock_extend') extendCount += 1;
    });
    secGuest.ws.send(JSON.stringify({ type: 'shot_clock_extend' }));
    secGuest.ws.send(JSON.stringify({ type: 'shot_clock_extend' }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(extendCount, 1, 'shot_clock_extend must only apply once per seat per rack');

    // Live drag (keepBallInHand: true) on break relays position WITHOUT triggering table_state broadcast spam
    const resetHostTableCount = (() => {
      let count = 0;
      const onHostMsg = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === 'table_state') count += 1;
      };
      return { onHostMsg, get: () => count };
    })();
    const rematchOnGuest = waitForWsMessage(secGuest.ws, (m) => m.type === 'rematch', 3000);
    const rematchTableOnHost = waitForWsMessage(secHost.ws, (m) => m.type === 'table_state', 3000);
    secHost.ws.send(JSON.stringify({
      type: 'rematch',
      config: { gameMode: 'pool8', matchMode: 'online', p1Champion: 'male', p2Champion: 'female', p1Name: 'Beta', p2Name: 'Guest', assistLevel: 'short', targetScore: 12, aiDifficulty: 'medium', strokeStyle: 'pullRelease', autoChalk: false },
      balls: initialBalls,
    }));
    await Promise.all([rematchOnGuest, rematchTableOnHost]);
    secHost.ws.addEventListener('message', resetHostTableCount.onHostMsg);
    const baselineTableCount = resetHostTableCount.get();
    const dragRelayed = waitForWsMessage(secGuest.ws, (m) => m.type === 'place_cue_ball' && m.keepBallInHand === true, 3000);
    secHost.ws.send(JSON.stringify({ type: 'place_cue_ball', x: -0.9, z: 0.15, keepBallInHand: true }));
    await dragRelayed;
    await new Promise((r) => setTimeout(r, 80));
    secHost.ws.removeEventListener('message', resetHostTableCount.onHostMsg);
    assert.equal(resetHostTableCount.get(), baselineTableCount, 'keepBallInHand drag must NOT trigger extra table_state broadcasts');

    // Verify chalk_cue WebSocket sync during active match & chalkEnabled table_settings toggle in waiting room
    const chalkNextSpot = { x: 0.62, z: -0.742 };
    const chalkSyncedToGuest = waitForWsMessage(
      secGuest.ws,
      (m) => m.type === 'chalk_cue' && m.seat === 0 && Math.abs(m.nextSpot?.x - 0.62) < 0.001,
      3000
    );
    secHost.ws.send(JSON.stringify({ type: 'chalk_cue', seat: 0, nextSpot: chalkNextSpot }));
    await chalkSyncedToGuest;

    const returnedToWaiting = waitForWsMessage(secGuest.ws, (m) => m.type === 'return_table', 3000);
    secHost.ws.send(JSON.stringify({ type: 'return_table' }));
    await returnedToWaiting;

    const chalkToggleOnGuest = waitForWsMessage(
      secGuest.ws,
      (m) => m.type === 'table_state' && m.room?.chalkEnabled === false,
      3000
    );
    secHost.ws.send(
      JSON.stringify({
        type: 'table_settings',
        gameMode: 'pool8',
        maxPlayers: 2,
        assistLevel: 'short',
        targetScore: 12,
        chalkEnabled: false,
      })
    );
    await chalkToggleOnGuest;

    // Verify POST /api/profile/discord-reward (+500 Xu once per account ID, anti-repeat across sessions)
    const unauthDiscordRes = await fetch(`${BASE_HTTP}/api/profile/discord-reward`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthDiscordRes.status, 401, 'Unauthenticated Discord reward claim must return 401');

    const discordUserName = `dc_${Date.now().toString(36).slice(-6)}`;
    const dcAuth = await ensureTestUser(discordUserName, 'Discord Tester', 'male');
    const initialDcCoins = dcAuth.user.coins;
    assert.equal(Boolean(dcAuth.user.discordRewardClaimed), false);

    const claim1Res = await fetch(`${BASE_HTTP}/api/profile/discord-reward`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dcAuth.sessionToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(claim1Res.status, 200);
    const claim1Json = await claim1Res.json();
    assert.equal(claim1Json.ok, true);
    assert.equal(claim1Json.alreadyClaimed, false);
    assert.equal(claim1Json.coinsAdded, 500);
    assert.equal(claim1Json.user.coins, initialDcCoins + 500);
    assert.equal(claim1Json.user.discordRewardClaimed, true);

    const claim2Res = await fetch(`${BASE_HTTP}/api/profile/discord-reward`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dcAuth.sessionToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(claim2Res.status, 200);
    const claim2Json = await claim2Res.json();
    assert.equal(claim2Json.ok, true);
    assert.equal(claim2Json.alreadyClaimed, true);
    assert.equal(claim2Json.coinsAdded, 0);
    assert.equal(claim2Json.user.coins, initialDcCoins + 500, 'Second claim must NOT add coins again');
    assert.equal(claim2Json.user.discordRewardClaimed, true);

    const dcSessionReload = await (
      await fetch(`${BASE_HTTP}/api/auth/session`, {
        headers: { Authorization: `Bearer ${dcAuth.sessionToken}` },
      })
    ).json();
    assert.equal(dcSessionReload.user.discordRewardClaimed, true, 'Reloaded session must preserve discordRewardClaimed=true');
    assert.equal(dcSessionReload.user.coins, initialDcCoins + 500);

    // 13. Public Player Card (Zero-PII), Mode Stats, Friends Graph & 1-Click Direct Invite (Password-Bypass Grant)
    const socSuffix = Date.now().toString(36).slice(-5);
    const socA = await ensureTestUser(`soca_${socSuffix}`, 'Cơ Thủ A', 'male');
    const socB = await ensureTestUser(`socb_${socSuffix}`, 'Cơ Thủ B', 'female');

    // Bio sanitization (strips URLs & clamps to 60 chars) + modeStats recording
    const bioSaveRes = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${socA.sessionToken}`,
      },
      body: JSON.stringify({
        displayName: 'Cơ Thủ A',
        bio: 'Chuyên 3 băng https://spam.example.com giao lưu vui vẻ',
      }),
    });
    assert.equal(bioSaveRes.status, 200);
    const bioSaved = await bioSaveRes.json();
    assert.ok(!bioSaved.user.bio.includes('http'), 'URLs in bio must be stripped automatically');

    const mrCaromRes = await fetch(`${BASE_HTTP}/api/profile/match-result`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${socA.sessionToken}`,
      },
      body: JSON.stringify({
        matchKey: `m_carom_${socSuffix}`,
        matchMode: 'ai',
        gameMode: 'carom3c',
        won: true,
        highRun: 7,
        oppName: 'Cơ Thủ Nam (AI)',
      }),
    });
    assert.equal(mrCaromRes.status, 200);
    const mrCaromJson = await mrCaromRes.json();
    assert.equal(mrCaromJson.user.modeStats.carom.matches, 1);
    assert.equal(mrCaromJson.user.modeStats.carom.wins, 1);
    assert.equal(mrCaromJson.user.recentMatches[0].mode, 'carom3c');

    // Public Player Card by @username must return zero PII (no email, coins, ipHint, banReason)
    const pubCardRes = await fetch(`${BASE_HTTP}/api/users/@${socA.user.username}`, {
      headers: { Authorization: `Bearer ${socB.sessionToken}` },
    });
    assert.equal(pubCardRes.status, 200);
    const pubCardJson = await pubCardRes.json();
    assert.equal(pubCardJson.ok, true);
    assert.equal(pubCardJson.profile.id, socA.user.id);
    assert.equal(pubCardJson.profile.email, undefined, 'Public profile must NEVER expose email');
    assert.equal(pubCardJson.profile.coins, undefined, 'Public profile must NEVER expose coins');
    assert.equal(pubCardJson.profile.ipHint, undefined, 'Public profile must NEVER expose ipHint');
    assert.equal(pubCardJson.profile.modeStats.carom.wins, 1);
    assert.equal(pubCardJson.profile.relation, 'none');

    // Connect authenticated lobby sockets for socA & socB to test instant 0-poll WS push
    const ticketARes = await (
      await fetch(`${BASE_HTTP}/api/auth/ws-ticket`, {
        headers: { Authorization: `Bearer ${socA.sessionToken}` },
      })
    ).json();
    const ticketBRes = await (
      await fetch(`${BASE_HTTP}/api/auth/ws-ticket`, {
        headers: { Authorization: `Bearer ${socB.sessionToken}` },
      })
    ).json();
    const lobbySocA = await openWs(`${BASE_WS}/ws/lobby?uid=${socA.user.id}&wsTicket=${ticketARes.wsTicket}`);
    const lobbySocB = await openWs(`${BASE_WS}/ws/lobby?uid=${socB.user.id}&wsTicket=${ticketBRes.wsTicket}`);

    // Search player by @username prefix
    const searchSocRes = await (
      await fetch(`${BASE_HTTP}/api/friends/search?q=@${socA.user.username.slice(0, 6)}`, {
        headers: { Authorization: `Bearer ${socB.sessionToken}` },
      })
    ).json();
    assert.equal(searchSocRes.ok, true);
    assert.ok(searchSocRes.results.some((r) => r.id === socA.user.id), 'Friend search must find @username');

    // socB sends friend request -> socA receives instant friend_event WS frame without polling
    const friendReqPushOnA = waitForWsMessage(
      lobbySocA.ws,
      (m) => m.__sys === 'friend_event' && m.kind === 'request' && m.fromUid === socB.user.id,
      3000
    );
    const reqFriendRes = await (
      await fetch(`${BASE_HTTP}/api/friends/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${socB.sessionToken}`,
        },
        body: JSON.stringify({ targetUid: socA.user.id, action: 'request' }),
      })
    ).json();
    assert.equal(reqFriendRes.ok, true);
    assert.equal(reqFriendRes.relation, 'outgoing_pending');
    await friendReqPushOnA;

    // socA accepts -> socB receives instant friend_event ('accepted')
    const friendAccPushOnB = waitForWsMessage(
      lobbySocB.ws,
      (m) => m.__sys === 'friend_event' && m.kind === 'accepted' && m.fromUid === socA.user.id,
      3000
    );
    const accFriendRes = await (
      await fetch(`${BASE_HTTP}/api/friends/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${socA.sessionToken}`,
        },
        body: JSON.stringify({ targetUid: socB.user.id, action: 'accept' }),
      })
    ).json();
    assert.equal(accFriendRes.ok, true);
    assert.equal(accFriendRes.relation, 'friends');
    await friendAccPushOnB;

    const friendsListA = await (
      await fetch(`${BASE_HTTP}/api/friends`, {
        headers: { Authorization: `Bearer ${socA.sessionToken}` },
      })
    ).json();
    assert.equal(friendsListA.ok, true);
    const friendBEntry = friendsListA.friends.find((f) => f.id === socB.user.id);
    assert.ok(friendBEntry, 'Accepted friend must appear in GET /api/friends');
    assert.equal(friendBEntry.live.state, 'lobby', 'Online lobby friend must resolve live.state=lobby');

    // socA creates a password-protected private room & sends 1-click friend_invite_send to socB -> socB verifies WITHOUT password via X-Invite-Claim: 1
    const privInviteRoom = (
      await (
        await fetch(`${BASE_HTTP}/api/rooms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'cidSocHostA' },
          body: JSON.stringify({
            name: 'Ban Ban Be Kin',
            hostName: 'Cơ Thủ A',
            hostChampion: 'male',
            clientId: 'cidSocHostA',
            gameMode: 'pool9',
            assistLevel: 'short',
            targetScore: 12,
            maxPlayers: 2,
            isPublic: false,
            password: '9911',
          }),
        })
      ).json()
    ).room;

    // Privacy check: friend in private passworded room must NOT leak room code on GET /api/friends before direct invite!
    const hostSocAWs = await openWs(
      `${BASE_WS}/ws?room=${privInviteRoom.code}&role=host&cid=cidSocHostA&wsTicket=${
        (
          await (
            await fetch(`${BASE_HTTP}/api/auth/ws-ticket`, {
              headers: { Authorization: `Bearer ${socA.sessionToken}` },
            })
          ).json()
        ).wsTicket
      }`
    );
    await waitForWsMessage(hostSocAWs.ws, (m) => m.type === 'table_state', 3000);
    await new Promise((r) => setTimeout(r, 80));

    const friendsListB = await (
      await fetch(`${BASE_HTTP}/api/friends`, {
        headers: { Authorization: `Bearer ${socB.sessionToken}` },
      })
    ).json();
    const friendAInPriv = friendsListB.friends.find((f) => f.id === socA.user.id);
    assert.ok(friendAInPriv);
    if (friendAInPriv.live.state === 'in_room' || friendAInPriv.live.state === 'in_match') {
      assert.equal(friendAInPriv.live.privateRoom, true, 'Private/passworded room must set privateRoom=true');
    }
    assert.equal(friendAInPriv.live.room, undefined, 'Private/passworded room code must NEVER leak in passive friend status');

    // Direct 1-click invite grants 90s password-bypass token for socB
    const directInvOnB = waitForWsMessage(
      lobbySocB.ws,
      (m) => m.__sys === 'friend_invite' && m.code === privInviteRoom.code && m.inviteGrant === true,
      3000
    );
    const directAckOnA = waitForWsMessage(
      lobbySocA.ws,
      (m) => m.__sys === 'friend_invite_ack' && m.ok === true,
      3000
    );
    lobbySocA.ws.send(
      JSON.stringify({
        __sys: 'friend_invite_send',
        targetUid: socB.user.id,
        kind: 'room',
        code: privInviteRoom.code,
      })
    );
    await Promise.all([directInvOnB, directAckOnA]);

    const passwordlessClaimVerify = await fetch(`${BASE_HTTP}/api/rooms/${privInviteRoom.code}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'cidSocGuestB',
        'X-Invite-Claim': '1',
        Authorization: `Bearer ${socB.sessionToken}`,
      },
      body: JSON.stringify({ password: '', clientId: 'cidSocGuestB' }),
    });
    assert.equal(passwordlessClaimVerify.status, 200, 'Invited friend claiming X-Invite-Claim: 1 must enter password-protected room in 1 click');

    hostSocAWs.ws.close();
    lobbySocA.ws.close();
    lobbySocB.ws.close();
    await fetch(`${BASE_HTTP}/api/rooms/${privInviteRoom.code}`, {
      method: 'DELETE',
      headers: { 'X-Client-Id': 'cidSocHostA' },
    });
    console.log('[PASS] Stage 1 & Stage 2 Social Suite: Zero-PII Player Card, Mode Stats, WS Friend Graph & 1-Click Password-Bypass Invites verified');

    // Verify Table Cloth Wardrobe Shop Unlock, Zero-Trust Host Room Cloth Mounting & Unowned Spoof Fallback
    const dcToken = claim1Json.sessionToken || dcAuth.sessionToken;
    assert.equal(dcAuth.user.selectedCloth, 'navy');
    assert.deepEqual(dcAuth.user.unlockedCloths, ['navy']);

    // Equipping unowned cloth via PUT /api/profile must return 403
    const illegalEquipRes = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dcToken}`,
      },
      body: JSON.stringify({ selectedCloth: 'gitro_navy' }),
    });
    assert.equal(illegalEquipRes.status, 403, 'Equipping unowned cloth must be rejected with 403');

    // dcAuth currently has 600 Xu (100 initial + 500 Discord reward) -> unlock gitro_navy (580 Xu)
    const unlockClothRes = await fetch(`${BASE_HTTP}/api/shop/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dcToken}`,
      },
      body: JSON.stringify({ clothId: 'gitro_navy', equip: true }),
    });
    assert.equal(unlockClothRes.status, 200);
    const unlockClothJson = await unlockClothRes.json();
    assert.equal(unlockClothJson.ok, true);
    assert.equal(unlockClothJson.user.selectedCloth, 'gitro_navy');
    assert.ok(unlockClothJson.user.unlockedCloths.includes('gitro_navy'));
    assert.equal(unlockClothJson.user.coins, 20);
    const dcToken2 = unlockClothJson.sessionToken || dcToken;

    // Creating a casual room automatically attaches host's equipped cloth ('gitro_navy'),
    // AND rejects spoofed unowned 'gitro_obsidian' back to verified 'gitro_navy'!
    const clothRoomRes = await fetch(`${BASE_HTTP}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'cidClothHost',
        Authorization: `Bearer ${dcToken2}`,
      },
      body: JSON.stringify({
        name: 'Bàn Nỉ Gitro',
        hostName: 'Discord Tester',
        hostChampion: 'male',
        hostCloth: 'gitro_obsidian', // unowned spoof attempt -> must fall back to equipped 'gitro_navy'
        gameMode: 'pool8',
        maxPlayers: 2,
        assistLevel: 'short',
        targetScore: 12,
        isPublic: true,
      }),
    });
    assert.equal(clothRoomRes.status, 200);
    const clothRoomJson = await clothRoomRes.json();
    assert.equal(clothRoomJson.room.clothId, 'gitro_navy', 'Server must enforce verified host owned clothId');
    await fetch(`${BASE_HTTP}/api/rooms/${clothRoomJson.room.code}`, {
      method: 'DELETE',
      headers: { 'X-Client-Id': 'cidClothHost' },
    });
    console.log('[PASS] Table Cloth Shop Unlock, Anti-Spoof Ownership & Automatic Host Room Cloth verified');

    secHost.ws.close();
    secGuest.ws.close();
    await fetch(`${BASE_HTTP}/api/rooms/${secRoom.code}`, {
      method: 'DELETE',
      headers: { 'X-Client-Id': 'cidSecHost' },
    });
    console.log('[PASS] Security, Anti-Buff Rank, Two-Tab Leaderboard, Chalk Sync & Discord +500 Xu Anti-Repeat suites verified');

    // --- Co-Admin, ID-Pinned Role, Duplicate DisplayName Guard, Free 0-Xu Shop, Verified Badge & Live Activity ---
    const coUserReg = await registerWithPow({
      username: 'coadmin_test_u',
      displayName: 'Hoàng Lân Test',
      email: 'coadmin.test@example.com',
      password: 'coPassword123',
      selectedChampion: 'male',
    });
    assert.equal(coUserReg.status, 200, 'Register co-admin test account should succeed');
    const coUserJson = await coUserReg.json();
    const coToken = coUserJson.sessionToken;
    const coId = coUserJson.user.id;
    assert.equal(coUserJson.user.isCoAdmin, false);

    // 1. Strict duplicate displayName rejection on rename (case + extra spacing variant against existing user)
    const dupRenameAdmin = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({ displayName: 'Cần Thơ' }),
    });
    assert.equal(dupRenameAdmin.status, 409, 'Co-Admin rename to Cần Thơ must be rejected with 409');

    const dupRenameExisting = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dcToken}` },
      body: JSON.stringify({ displayName: 'hoàng   lân test' }),
    });
    assert.equal(dupRenameExisting.status, 409, 'Duplicate displayName (case/spacing variant) must return 409');

    // 2. Strict duplicate "Cơ thủ" guard via rename
    const firstCoThu = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dcToken}` },
      body: JSON.stringify({ displayName: 'Cơ thủ' }),
    });
    assert.equal(firstCoThu.status, 200, 'First user claiming Cơ thủ should succeed');
    const dupCoThu = await fetch(`${BASE_HTTP}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({ displayName: 'cơ   thủ' }),
    });
    assert.equal(dupCoThu.status, 409, 'Duplicate default displayName "Cơ thủ" must return 409');

    // 3. Co-Admin promotion by Sole Admin
    const promoteRes = await fetch(`${BASE_HTTP}/api/admin/users/${coId}/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'coadmin' }),
    });
    assert.equal(promoteRes.status, 200, 'Admin promoting user to Co-Admin must return 200');
    const promoted = await promoteRes.json();
    assert.equal(promoted.user.isCoAdmin, true);
    assert.equal(promoted.user.coAdminPerms.view_overview, true);
    assert.equal(promoted.user.coAdminPerms.free_shop, true);
    assert.equal(promoted.user.coAdminPerms.grant_verified, false);

    // 4. Co-Admin can read overview with PII stripped
    const coOverviewRes = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${coToken}` },
    });
    assert.equal(coOverviewRes.status, 200);
    const coOv = await coOverviewRes.json();
    assert.equal(coOv.callerRole, 'coadmin');
    assert.equal(coOv.bannedNetworks.length, 0, 'Co-Admin must not receive banned networks');
    const coSelfRow = coOv.users.find((u) => u.id === coId);
    assert.equal(coSelfRow.email, '', 'Co-Admin overview must strip email PII');
    assert.equal(coSelfRow.ipHint, '', 'Co-Admin overview must strip ipHint PII');

    // 5. Co-Admin MUST get 403 on edit/delete/shop/role/verify(before grant)
    const coEditRes = await fetch(`${BASE_HTTP}/api/admin/users/${coId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({ coins: 99999 }),
    });
    assert.equal(coEditRes.status, 403, 'Co-Admin editing user must be 403');
    const coDelRes = await fetch(`${BASE_HTTP}/api/admin/users/${coId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${coToken}` },
    });
    assert.equal(coDelRes.status, 403, 'Co-Admin deleting user must be 403');
    const coShopRes = await fetch(`${BASE_HTTP}/api/admin/shop`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(coShopRes.status, 403, 'Co-Admin editing shop prices must be 403');
    const coVerifyDenied = await fetch(`${BASE_HTTP}/api/admin/users/${coId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({ verified: true }),
    });
    assert.equal(coVerifyDenied.status, 403, 'Co-Admin without grant_verified must get 403');

    // 6. Co-Admin buys a paid champion (banhkha = 1599 Xu) for 0 Xu
    const coinsBeforeBuy = coUserJson.user.coins;
    const coFreeBuy = await fetch(`${BASE_HTTP}/api/shop/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({ championId: 'banhkha', equip: true }),
    });
    assert.equal(coFreeBuy.status, 200, 'Co-Admin free_shop must unlock paid champion');
    const coBuyJson = await coFreeBuy.json();
    assert.equal(coBuyJson.user.coins, coinsBeforeBuy, 'Co-Admin free_shop must deduct 0 Xu');
    assert.ok(coBuyJson.user.unlockedChampions.includes('banhkha'));

    // 7. Admin grants grant_verified permission -> Co-Admin can verify player
    const grantPermRes = await fetch(`${BASE_HTTP}/api/admin/users/${coId}/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'coadmin', perms: { grant_verified: true } }),
    });
    assert.equal(grantPermRes.status, 200);
    const coVerifyOk = await fetch(`${BASE_HTTP}/api/admin/users/${coId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${coToken}` },
      body: JSON.stringify({ verified: true }),
    });
    assert.equal(coVerifyOk.status, 200);
    assert.equal((await coVerifyOk.json()).user.isVerified, true);

    // 8. Live activity presence, lastAction, dedupe & disconnect persistence in /api/admin/overview
    const actTicketRes = await fetch(`${BASE_HTTP}/api/auth/ws-ticket`, {
      headers: { Authorization: `Bearer ${coToken}` },
    });
    const actTicketJson = await actTicketRes.json();
    const actWs = await openWs(`${BASE_WS}/ws/lobby?cid=cidCoAct&wsTicket=${encodeURIComponent(actTicketJson.wsTicket)}`);
    await waitForWsMessage(actWs.ws, (m) => m.__sys === 'lobby_snapshot', 3000);
    actWs.ws.send(JSON.stringify({
      __sys: 'presence_state',
      inMatch: true,
      activity: { kind: 'ai', gameMode: 'pool8', detail: '8 bi · intersection', lastAction: 'Đấu với AI · 8 bi', since: Date.now() },
    }));
    await new Promise((r) => setTimeout(r, 80));
    actWs.ws.send(JSON.stringify({
      __sys: 'presence_state',
      inMatch: true,
      activity: { kind: 'hall_play', hallId: 'hongvan', tableIndex: 1, detail: 'Hồng Vân · Bàn 02', lastAction: 'Đánh Sảnh Hồng Vân · Bàn 02', since: Date.now() },
    }));
    await new Promise((r) => setTimeout(r, 80));
    actWs.ws.send(JSON.stringify({
      __sys: 'presence_state',
      inMatch: false,
      activity: { kind: 'ranked', detail: 'Tìm trận 1v1', lastAction: 'Tìm trận Rank 1v1', since: Date.now() },
    }));
    await new Promise((r) => setTimeout(r, 80));
    // Duplicate ranked frame with ONLY a different `since` timestamp must be deduped
    actWs.ws.send(JSON.stringify({
      __sys: 'presence_state',
      inMatch: false,
      activity: { kind: 'ranked', detail: 'Tìm trận 1v1', lastAction: 'Tìm trận Rank 1v1', since: Date.now() + 9999 },
    }));
    await new Promise((r) => setTimeout(r, 120));
    const actOvRes = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const actOvJson = await actOvRes.json();
    const liveCoRow = actOvJson.users.find((u) => u.id === coId);
    assert.equal(liveCoRow?.online, true);
    assert.equal(liveCoRow?.activity?.kind, 'ranked');
    assert.equal(liveCoRow?.activity?.lastAction, 'Tìm trận Rank 1v1');
    const coLogs = (actOvJson.activityLogs || []).filter((l) => l.uid === coId);
    assert.equal(coLogs.filter((l) => l.kind === 'ranked' && l.lastAction === 'Tìm trận Rank 1v1').length, 1, 'Duplicate ranked frame with only different since must not duplicate log');
    assert.ok(coLogs.some((l) => l.kind === 'ai'), 'Activity log must capture AI transition');
    assert.ok(coLogs.some((l) => l.kind === 'hall_play'), 'Activity log must capture Hall play transition');
    actWs.ws.close();
    await new Promise((r) => setTimeout(r, 250));
    const actAfterCloseRes = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const actAfterCloseJson = await actAfterCloseRes.json();
    const offlineCoRow = actAfterCloseJson.users.find((u) => u.id === coId);
    assert.equal(offlineCoRow?.online, false, 'Closed lobby socket must mark user offline');
    assert.equal(offlineCoRow?.lastActivity?.kind, 'ranked', 'lastActivity.kind must persist after disconnect');
    assert.equal(offlineCoRow?.lastActivity?.lastAction, 'Tìm trận Rank 1v1', 'lastActivity.lastAction must persist after disconnect');

    // 9. Admin revokes & kicks Co-Admin -> immediate 401/403 loss of access
    const revokeRes = await fetch(`${BASE_HTTP}/api/admin/users/${coId}/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'player', kick: true }),
    });
    assert.equal(revokeRes.status, 200);
    assert.equal((await revokeRes.json()).user.isCoAdmin, false);
    const afterKickOverview = await fetch(`${BASE_HTTP}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${coToken}` },
    });
    assert.ok(afterKickOverview.status === 401 || afterKickOverview.status === 403, 'Kicked Co-Admin must lose access immediately');
    console.log('[PASS] Co-Admin, Duplicate DisplayName Guard, 0-Xu Free Shop, Verified Badge, Live Activity & Kick suites verified');

    hostConn.ws.close();
    guestReloaded.ws.close();
    lobby.ws.close();
  } finally {
    proc.kill();
  }
}

await verifyAssetPipelineAndSkeletonGLB();
const { initialBalls } = await verifyPhysicsDeterminism();
await verifyDurableObjectsSecurityAndResync(initialBalls);
console.log('ALL REAL-TIME & OPTIMIZATION VERIFICATION SUITES PASSED!');
