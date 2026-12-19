import assert from 'node:assert/strict';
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

  // Ensure legacy .dae files are no longer bloated inside public/assets/champions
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
      '.wrangler/test-state',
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
    for (let i = 0; i < 45; i++) {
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
        hostChampion: 'ekko',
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
    guestConn.ws.send(JSON.stringify({ type: 'guest_pick', name: 'MinhGuest', champion: 'nasus', ready: true }));
    await readyTableOnHost;

    // Host starts match
    const startOnGuest = waitForWsMessage(guestConn.ws, (m) => m.type === 'start_match');
    const matchConfig = {
      gameMode: 'pool8',
      matchMode: 'online',
      aiDifficulty: 'medium',
      assistLevel: 'short',
      strokeStyle: 'pullRelease',
      autoChalk: true,
      p1Champion: 'ekko',
      p2Champion: 'nasus',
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
        { index: 0, name: 'SangHost', champion: 'ekko', score: 1, fouls: 0 },
        { index: 1, name: 'MinhGuest', champion: 'nasus', score: 0, fouls: 0 },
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
      (m) => m.type === 'table_state' && m.spectators?.[0]?.name === 'AnKhanGia' && m.spectators?.[0]?.champion === 'spiderman'
    );
    specConn.ws.send(JSON.stringify({ type: 'guest_join', name: 'AnKhanGia', champion: 'spiderman' }));
    await specNamedOnHost;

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

    // 8. Real-time Online Presence Tracking: unique uid deduplication + coalesced inMatch state push
    const pTabA1 = await openWs(`${BASE_WS}/ws/lobby?cid=tabA1&uid=user_alpha&inMatch=0`);
    const pTabA2 = await openWs(`${BASE_WS}/ws/lobby?cid=tabA2&uid=user_alpha&inMatch=0`);
    const pTabB = await openWs(`${BASE_WS}/ws/lobby?cid=tabB1&uid=user_beta&inMatch=1`);
    await new Promise((r) => setTimeout(r, 120));

    const healthRes = await fetch(`${BASE_HTTP}/api/health`);
    const healthJson = await healthRes.json();
    // lobby.ws (1 anon) + user_alpha (deduped across 2 tabs = 1) + user_beta (1, inMatch=1) => online=3, inMatch=1
    assert.equal(healthJson.online, 3, `Expected 3 unique online users (2 tabs of user_alpha deduped), got ${healthJson.online}`);
    assert.equal(healthJson.inMatch, 1, `Expected 1 user in match, got ${healthJson.inMatch}`);

    const presencePushPromise = waitForWsMessage(
      lobby.ws,
      (m) => m.__sys === 'presence' && m.online === 3 && m.inMatch === 2,
      5000
    );
    pTabA1.ws.send(JSON.stringify({ __sys: 'presence_state', uid: 'user_alpha', inMatch: true }));
    const pushedPresence = await presencePushPromise;
    assert.equal(pushedPresence.online, 3);
    assert.equal(pushedPresence.inMatch, 2);
    pTabA1.ws.close();
    pTabA2.ws.close();
    pTabB.ws.close();
    console.log('[PASS] Live Lobby Presence: multi-tab uid deduplication (4 sockets -> 3 unique) & coalesced inMatch push verified');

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

    // Returning from match to main menu (`inMatch: true -> false`) receives world_chat_history in 1 push (0 HTTP requests)
    const historyOnReturn = waitForWsMessage(
      wcInMatchPlayer.ws,
      (m) => m.__sys === 'world_chat_history' && Array.isArray(m.messages) && m.messages.length >= 2,
      3000
    );
    wcInMatchPlayer.ws.send(JSON.stringify({ __sys: 'presence_state', uid: 'user_wc_c', inMatch: false }));
    const histPkt = await historyOnReturn;
    assert.ok(histPkt.messages.some((m) => m.kind === 'invite' && m.invite?.code === 'INV999'));

    wcMenuSender.ws.close();
    wcMenuWatcher.ws.close();
    wcInMatchPlayer.ws.close();
    console.log('[PASS] World Chat & Room Invites: instant menu relay, 0-packet in-match isolation, anti-spam & history sync verified');

    // 10. Admin "Cần Thơ" Ownership Protection: once registered, no second account can spoof "Cần Thơ"
    const suffix = Date.now().toString(36).slice(-4);
    const adminReg = await fetch(`${BASE_HTTP}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `adm_${suffix}`,
        displayName: 'Cần Thơ',
        password: 'password123',
        selectedChampion: 'spiderman',
      }),
    });
    // Either 200 (newly claimed in local test DB) or 409 (already claimed in persisted local test DB)
    assert.ok(adminReg.status === 200 || adminReg.status === 409);

    const imposterReg = await fetch(`${BASE_HTTP}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `imp_${suffix}`,
        displayName: 'Cần Thơ',
        password: 'password123',
        selectedChampion: 'braum',
      }),
    });
    assert.equal(imposterReg.status, 409, 'Second account attempting to claim Cần Thơ must be rejected with 409');
    console.log('[PASS] Admin Cần Thơ Anti-Spoof Protection: second account prevented from impersonating Cần Thơ');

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
