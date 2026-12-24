import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as THREE from 'three';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const {
  createTableSpec,
  createInitialBalls,
  cloneBalls,
  applyCueStrike,
  simulateShotHeadless,
  areBallsMoving,
} = await vite.ssrLoadModule('/src/physics/BilliardsPhysics.ts');
const {
  INITIAL_CHALK_CHARGES,
  MAX_CHALK_CHARGES,
  computeMiscueChance,
  createInitialMatchState,
  evaluateShotRules,
  getActiveCueBallId,
  isChalkMechanismEnabled,
  pickRandomChalkRailSpot,
  rollShotChalkMiscue,
} = await vite.ssrLoadModule('/src/rules/GameRules.ts');
const { CUES, CUE_IDS, isAdminAccount } = await vite.ssrLoadModule('/src/types/game.ts');
const {
  CUE_ORIGINAL_PRICES,
  CUE_PRICES,
  buildDefaultShopCatalog,
  getCueRankRequirement,
  normalizeShopCatalog,
} = await vite.ssrLoadModule('/src/types/rank.ts');
const { applyTubeCueFlicker, updateCueEffects, buildProceduralCueTemplates, buildTournamentBalls } =
  await vite.ssrLoadModule('/src/assets/ProceduralCueAndBalls.ts');
const { SoundEngine } = await vite.ssrLoadModule('/src/audio/SoundEngine.ts');
const { getCueRankRequirement: getServerCueRankReq, sanitizeUnlockedCues } =
  await import('../server/rankRules.mjs');
const table = await import('../server/table.mjs');
const {
  DISCORD_ROOM_COOLDOWN_MS,
  DiscordInviteDispatcher,
  buildDiscordInvitePayload,
  parseDiscordWebhookUrl,
} = await import('../server/discordInvite.mjs');
const {orientCue} = await vite.ssrLoadModule('/src/scene/CueStroke.ts');
await vite.close();

function match(gameMode, count) {
  const spec = createTableSpec(gameMode);
  const balls = createInitialBalls(gameMode, spec);
  const state = createInitialMatchState({
    gameMode, matchMode: 'online', p1Champion: 'male', p2Champion: 'female', targetScore: 12,
    seats: Array.from({ length: count }, (_, i) => ({ name: String(i), champion: 'male' })),
  });
  function shoot(firstHitBallId, pottedBallIds = [], hitOrder = []) {
    const before = cloneBalls(balls);
    for (const id of pottedBallIds) balls.find(b => b.id === id).pocketed = true;
    evaluateShotRules(state, balls, {
      firstHitBallId, pottedBallIds, hitOrder, cushionsBeforeSecondBall: 3,
      cueScratched: false, anyRailAfterContact: true,
    }, spec, before);
  }
  return { state, balls, shoot };
}

for (const mode of ['libre', 'carom3c']) {
  const { state, shoot } = match(mode, 3);
  for (let i = 0; i < 6; i++) {
    const cue = i % 2 ? 101 : 0;
    assert.equal(state.activePlayerIndex, i % 3);
    assert.equal(getActiveCueBallId(state), cue);
    const other = cue === 0 ? 101 : 0;
    shoot(other, [], [other, 102]);
    assert.equal(state.players[i % 3].score, Math.floor(i / 3) + 1);
    assert.equal(state.activePlayerIndex, i % 3);
    assert.equal(getActiveCueBallId(state), cue);
    shoot(null);
  }
}

for (const count of [2, 3, 4]) {
  const nine = match('pool9', count);
  nine.shoot(1, [1]);
  assert.equal(nine.state.activePlayerIndex, 0);
  for (let i = 1; i <= count; i++) {
    nine.shoot(2);
    assert.equal(nine.state.activePlayerIndex, i % count);
  }
  const { state, balls, shoot } = match('pool8', count);
  shoot(1, [1]);
  shoot(9, [9]);
  if (count === 2) {
    assert.deepEqual(state.players.map(p => p.poolGroup), ['stripe', 'solid']);
    continue;
  }
  assert.ok(state.players.every(p => p.poolGroup === 'none'));
  assert.equal(state.activePlayerIndex, 0);
  shoot(2);
  assert.equal(state.activePlayerIndex, 1);
  shoot(8, [8]);
  assert.equal(balls.find(b => b.id === 8).pocketed, false);
  assert.equal(state.gameOver, false);
  assert.equal(state.ballInHand, true);
  assert.equal(state.activePlayerIndex, 2);
  for (const b of balls) if (b.id !== 0 && b.id !== 8) b.pocketed = true;
  shoot(8, [8]);
  assert.equal(state.winnerIndex, 2);
}

// 1. 3D Jump-Off-Table Physics: leaps over cushion, drops to room floor (y = radius), rolls to rest, grants next player Ball-In-Hand
for (const mode of ['pool8', 'pool9', 'carom3c']) {
  const spec = createTableSpec(mode);
  const balls = createInitialBalls(mode, spec);
  const state = createInitialMatchState({
    gameMode: mode,
    matchMode: 'online',
    p1Champion: 'male',
    p2Champion: 'female',
    targetScore: 12,
    seats: [
      { name: 'P1', champion: 'male', ready: true },
      { name: 'P2', champion: 'female', ready: true },
    ],
  });
  const cue = balls.find(b => b.id === 0);
  cue.pos.x = 0.15;
  cue.pos.z = spec.halfWidth - 0.14;
  const before = cloneBalls(balls);
  const { balls: afterBalls, outcome } = simulateShotHeadless(
    balls,
    spec,
    {
      cueBallId: 0,
      aimAngle: Math.PI / 2,
      elevationDeg: 46,
      tipOffsetX: 0,
      tipOffsetY: -0.1,
      power: 0.86,
      chalked: true,
      autoChalk: true,
    },
    8
  );
  const afterCue = afterBalls.find(b => b.id === 0);
  assert.equal(outcome.cueJumpedOff, true, `${mode}: cue ball should jump off table`);
  assert.equal(afterCue.offTable, true, `${mode}: cue ball should finish offTable before rule respot`);
  assert.ok(Math.abs(afterCue.pos.y - afterCue.radius) < 1e-3, `${mode}: jumped ball must drop to room floor y=radius`);
  assert.equal(areBallsMoving(afterBalls), false, `${mode}: off-table floor roll must settle cleanly without freezing`);
  assert.ok(outcome.duration < 5.0, `${mode}: off-table floor roll must settle quickly (<5s)`);

  evaluateShotRules(state, afterBalls, outcome, spec, before);
  assert.equal(afterCue.offTable, false, `${mode}: jumped cue ball must be respotted onto table`);
  assert.equal(afterCue.pocketed, false);
  assert.ok(Math.abs(afterCue.pos.y - (spec.bedY + afterCue.radius)) < 1e-4);
  assert.equal(state.activePlayerIndex, 1, `${mode}: turn must pass to next player`);
  assert.equal(state.ballInHand, true, `${mode}: next player must get ball placement`);
  assert.equal(state.phase, 'ballPlacement', `${mode}: phase must enter ballPlacement`);
}

// 2. Airborne ball landing directly on another ball must never chatter-freeze spin indefinitely
{
  const spec = createTableSpec('pool8');
  const balls = createInitialBalls('pool8', spec);
  const cue = balls.find(b => b.id === 0);
  const b1 = balls.find(b => b.id === 1);
  b1.pos.x = 0;
  b1.pos.z = 0;
  cue.pos.x = -0.22;
  cue.pos.z = 0;
  const { balls: settled, outcome } = simulateShotHeadless(
    balls,
    spec,
    {
      cueBallId: 0,
      aimAngle: 0,
      elevationDeg: 38,
      tipOffsetX: 0.4,
      tipOffsetY: -0.25,
      power: 0.68,
      chalked: true,
      autoChalk: true,
    },
    10
  );
  assert.equal(areBallsMoving(settled), false, '3D jump ball-on-ball impact must always settle');
  assert.ok(outcome.duration < 9.5);
}

// 3. Server table.mjs anti-deadlock checks: shot_rejected feedback, busy expiry, request_resync, Carom cueBallId placement
{
  const sentHost = [];
  const sentGuest = [];
  const peers = [
    { id: 'h1', send: pkt => sentHost.push(pkt) },
    { id: 'g1', send: pkt => sentGuest.push(pkt) },
  ];
  const room = {
    code: 'TEST01',
    hostClientId: 'h1',
    hostName: 'Host',
    hostChampion: 'male',
    hostCue: 'bamboo',
    gameMode: 'carom3c',
    maxPlayers: 2,
    assistLevel: 'short',
    targetScore: 12,
    status: 'waiting',
  };
  table.initialize(room);
  table.arrive(room, 'g1');
  table.route(room, 'g1', JSON.stringify({ type: 'guest_pick', name: 'Guest', champion: 'gentleman', cue: 'mop', ready: true }), peers);
  const initBalls = createInitialBalls('carom3c', createTableSpec('carom3c'));
  table.route(
    room,
    'h1',
    JSON.stringify({
      type: 'start_match',
      config: { gameMode: 'carom3c', matchMode: 'online', p1Champion: 'male', p2Champion: 'gentleman', targetScore: 12 },
      balls: initBalls,
    }),
    peers
  );
  assert.equal(room.status, 'playing');
  assert.equal(room.turn, 0);
  assert.equal(room.liveMatch.config.p1Cue, 'bamboo');
  assert.equal(room.liveMatch.config.p2Cue, 'mop');
  const onlineState = createInitialMatchState(room.liveMatch.config);
  assert.equal(onlineState.players[0].cue, 'bamboo');
  assert.equal(onlineState.players[1].champion, 'gentleman');
  assert.equal(onlineState.players[1].cue, 'mop');

  // Out-of-turn Guest take_shot must receive shot_rejected + match_resync rather than silent hang
  sentGuest.length = 0;
  table.route(room, 'g1', JSON.stringify({ type: 'take_shot', shotId: 1, params: { aimAngle: 0, power: 0.5 }, ballsBefore: initBalls }), peers);
  assert.ok(sentGuest.some(p => p.type === 'shot_rejected' && p.turn === 0));
  assert.ok(sentGuest.some(p => p.type === 'match_resync'));

  // Stale room.busy (>14s) must auto-expire and allow valid turn shot
  room.busy = true;
  room.busySince = Date.now() - 15_000;
  sentGuest.length = 0;
  table.route(room, 'h1', JSON.stringify({ type: 'take_shot', shotId: 2, params: { aimAngle: 0, power: 0.5 }, ballsBefore: initBalls }), peers);
  assert.ok(sentGuest.some(p => p.type === 'take_shot'), 'expired busy lock must clear and relay take_shot');
  assert.equal(room.busy, true);

  // Host sync_after_shot hands turn to Guest with ballInHand on Carom yellow ball (id 101)
  table.route(
    room,
    'h1',
    JSON.stringify({
      type: 'sync_after_shot',
      shotId: 2,
      totalTicks: 120,
      balls: initBalls,
      match: { activePlayerIndex: 1, ballInHand: true, phase: 'ballPlacement' },
    }),
    peers
  );
  assert.equal(room.busy, false);
  assert.equal(room.turn, 1);

  // Guest places Carom yellow cue ball (id 101) -> server updates ball 101 & clears ballInHand in liveMatch
  table.route(room, 'g1', JSON.stringify({ type: 'place_cue_ball', x: -0.45, z: 0.22, cueBallId: 101 }), peers);
  const yellow = room.liveMatch.balls.find(b => b.id === 101);
  assert.equal(yellow.pos.x, -0.45);
  assert.equal(yellow.pos.z, 0.22);
  assert.equal(room.liveMatch.match.ballInHand, false);
  assert.equal(room.liveMatch.match.phase, 'aiming');

  // Guest request_resync replies with match_resync and notifies Host
  sentHost.length = 0;
  sentGuest.length = 0;
  table.route(room, 'g1', JSON.stringify({ type: 'request_resync' }), peers);
  assert.ok(sentGuest.some(p => p.type === 'match_resync'));
  assert.ok(sentHost.some(p => p.type === 'request_resync' && p.requesterSeat === 1));

  // A viewer joining mid-game keeps their own equipment and visibility.
  table.arrive(room,'viewer',true);
  for (const showCue of [true,false]) {
    table.route(room,'viewer',JSON.stringify({type:'guest_join',name:'Viewer',champion:'gentleman',cue:'dongson',showCue}),peers);
    table.publish(room,{},peers);
    for(const packets of [sentHost,sentGuest]){
      const spectator=packets.at(-1).spectators[0];
      assert.equal(spectator.cue,'dongson');
      assert.equal(spectator.showCue,showCue);
    }
  }

  room.liveMatch.match.gameOver = true;
  room.liveMatch.match.winnerIndex = 1;
  table.route(room,'h1',JSON.stringify({type:'rematch',config:{...room.liveMatch.config,openingSeat:0},balls:initBalls}),peers);
  assert.equal(room.turn,1);
  for (const packets of [sentHost,sentGuest]) {
    assert.equal(packets.at(-1).type,'rematch');
    const next = createInitialMatchState(packets.at(-1).config);
    assert.equal(next.activePlayerIndex,1);
    assert.match(next.statusBanner,/Guest/);
    assert.equal(next.shotCount,0);
    assert.equal(getActiveCueBallId(next),0);
  }
  const ai = createInitialMatchState({...room.liveMatch.config,matchMode:'ai',openingSeat:1});
  assert.ok(ai.players[ai.activePlayerIndex].isAI);

}

// 4. Procedural 3D Cues (15 models, including Silver-Master Rank cues) & High-Contrast Tournament Ball Set (19 balls)
{
  const dummyEnv = new THREE.Texture();
  const { ballGeometry, ballMaterials } = buildTournamentBalls(dummyEnv);
  assert.ok(ballGeometry.attributes.position.count > 200);
  for (const id of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 100, 101, 102]) {
    assert.ok(ballMaterials.has(id), `missing tournament ball material ${id}`);
  }
  const cueTemplates = buildProceduralCueTemplates(dummyEnv);
  assert.deepEqual(Object.keys(cueTemplates).sort(), [...CUE_IDS].sort());
  assert.equal(CUE_IDS.length, 19);
  assert.equal(CUES.pointer.name, 'Ngọc Chỉ');
  for (const id of CUE_IDS) {
    assert.match(CUES[id].name, /^\S+ \S+$/, id);
    assert.equal(CUES[id].shortName, CUES[id].name, id);
  }
  assert.equal(CUES.classic.name, 'Phong Mộc');
  assert.equal(CUES.carbon.name, 'Hắc Vân');
  assert.equal(CUES.phonglon.name, 'Ngân Thương');
  assert.equal(CUES.dongson.name, 'Yên Trúc');
  assert.equal(CUES.angler.name, 'Hải Triều');
  const steel = cueTemplates.phonglon.clone();
  const fishingCue = cueTemplates.angler.clone();
  for(let i=0;i<36;i++){
    const axis=new THREE.Vector3(Math.sin(i),.05,Math.cos(i)).normalize();
    orientCue(steel.quaternion,axis,'phonglon');
    assert.ok(steel.getWorldDirection(new THREE.Vector3()).distanceTo(axis)<1e-6);
    assert.ok(Math.abs(new THREE.Vector3(1,0,0).applyQuaternion(steel.quaternion).y)<1e-6);
    orientCue(fishingCue.quaternion,axis,'angler');
    assert.ok(fishingCue.getWorldDirection(new THREE.Vector3()).distanceTo(axis)<1e-6);
    const box=new THREE.Box3().setFromObject(fishingCue,true);
    assert.ok(box.min.y>-.028,'Reel below cloth');
  }
  assert.equal(CUES.pvc.name, 'Thủy Quản');
  assert.equal(CUES.bamboo.name, 'Thanh Trúc');
  assert.equal(CUES.mop.name, 'Phất Trần');
  assert.equal(CUES.tube.name, 'Huỳnh Quang');
  assert.equal(CUES.ruler.name, 'Giới Xích');
  assert.equal(CUES.recon.name,'Trinh Sát');
  assert.equal(CUES.flux.name,'Quang Kiếm');
  assert.equal(CUES.katana.name, 'Ảnh Đao');
  assert.equal(CUES.silverbolt.name, 'Ngân Tiễn');
  assert.equal(CUES.goldpearl.name, 'Hoàng Kim');
  assert.equal(CUES.platcrystal.name, 'Thiên Thanh');
  assert.equal(CUES.diamondice.name, 'Lam Ngọc');
  assert.equal(CUES.mastercrimson.name, 'Huyết Long');
  assert.deepEqual(CUE_PRICES, CUE_ORIGINAL_PRICES);
  const defCatalog = buildDefaultShopCatalog();
  assert.equal(defCatalog.champions.banhkha.finalPrice, 1599);
  assert.equal(defCatalog.cues.pvc.finalPrice, 250);
  assert.equal(defCatalog.cues.bamboo.finalPrice, 350);
  assert.equal(defCatalog.cues.tube.finalPrice, 380);
  assert.equal(defCatalog.cues.ruler.finalPrice, 420);
  assert.equal(defCatalog.cues.mop.finalPrice, 450);
  assert.equal(defCatalog.cues.katana.finalPrice, 750);
  assert.equal(defCatalog.cues.recon.finalPrice, 1599);
  assert.equal(defCatalog.cues.phonglon.finalPrice, 1999);
  assert.equal(defCatalog.cues.angler.finalPrice, 1999);
  assert.equal(defCatalog.cues.dongson.finalPrice, 9999);
  assert.equal(defCatalog.cues.flux.finalPrice, 1999);
  for (const rc of ['silverbolt', 'goldpearl', 'platcrystal', 'diamondice', 'mastercrimson']) {
    assert.equal(defCatalog.cues[rc].finalPrice, 0);
  }
  const customCatalog = normalizeShopCatalog({
    cues: {
      pvc: { basePrice: 300, discountPct: 20 },
      silverbolt: { basePrice: 500, discountPct: 10 },
      goldpearl: { basePrice: 999, discountPct: 50 },
      mastercrimson: { basePrice: 2000, discountPct: 0 },
    },
    champions: { banhkha: { basePrice: 1000, discountPct: 25 } },
  });
  assert.equal(customCatalog.cues.pvc.finalPrice, 240);
  assert.equal(customCatalog.cues.silverbolt.finalPrice, 0);
  assert.equal(customCatalog.cues.goldpearl.finalPrice, 0, 'Rank reward cue price must remain 0');
  assert.equal(customCatalog.cues.mastercrimson.finalPrice, 0);
  assert.equal(customCatalog.champions.banhkha.finalPrice, 750);
  assert.equal(getCueRankRequirement('silverbolt')?.minRankPoints, 100);
  assert.equal(getCueRankRequirement('goldpearl')?.minRankPoints, 250);
  assert.equal(getCueRankRequirement('platcrystal')?.minRankPoints, 450);
  assert.equal(getCueRankRequirement('diamondice')?.minRankPoints, 700);
  assert.equal(getCueRankRequirement('mastercrimson')?.minRankPoints, 1000);
  assert.equal(getServerCueRankReq('mastercrimson')?.minRankPoints, 1000);
  assert.equal(sanitizeUnlockedCues([], 'classic', 99).includes('silverbolt'), false);
  assert.deepEqual(
    sanitizeUnlockedCues([], 'classic', 100).filter(c => c !== 'classic'),
    ['silverbolt']
  );
  assert.deepEqual(
    sanitizeUnlockedCues([], 'classic', 250).filter(c => c !== 'classic').sort(),
    ['goldpearl', 'silverbolt']
  );
  assert.deepEqual(
    sanitizeUnlockedCues([], 'classic', 450).filter(c => c !== 'classic').sort(),
    ['goldpearl', 'platcrystal', 'silverbolt']
  );
  assert.deepEqual(
    sanitizeUnlockedCues([], 'classic', 700).filter(c => c !== 'classic').sort(),
    ['diamondice', 'goldpearl', 'platcrystal', 'silverbolt']
  );
  assert.deepEqual(
    sanitizeUnlockedCues([], 'classic', 1000).filter(c => c !== 'classic').sort(),
    ['diamondice', 'goldpearl', 'mastercrimson', 'platcrystal', 'silverbolt']
  );
  applyTubeCueFlicker(cueTemplates.tube, true, 10);
  const tubeGlass = cueTemplates.tube.getObjectByName('tubeGlowGlass');
  assert.ok(tubeGlass && tubeGlass.material, 'tube cue must expose tubeGlowGlass mesh');
  const flickerDipIntensity = tubeGlass.material.emissiveIntensity;
  applyTubeCueFlicker(cueTemplates.tube, false, 10);
  assert.notEqual(flickerDipIntensity, tubeGlass.material.emissiveIntensity);
  for (const id of ['tube','flux','katana','carbon','silverbolt','goldpearl','platcrystal','diamondice','mastercrimson']) {
    const cue = cueTemplates[id].clone();
    updateCueEffects(cue,id,0);
    const halo = cue.getObjectByName('stroke-light');
    const { position, section } = halo.geometry.attributes;
    const { strength, falloff } = halo.material.uniforms;
    const idle = strength.value;
    assert.ok(falloff.value <= .008);
    cue.traverse(o => assert.ok(!o.isSprite, id));
    for (let i = 0; i < position.count; i += 2) {
      assert.ok(position.getZ(i) >= 0 && position.getZ(i) <= 1.47, id);
      assert.equal(position.getZ(i), position.getZ(i+1));
      assert.ok(section.getX(i) > 0 && section.getX(i) <= .022);
      assert.equal(section.getZ(i), -1);
      assert.equal(section.getZ(i+1), 1);
    }
    for (const [load, thrust] of [[.85,0],[0,.7]]) {
      updateCueEffects(cue,id,0,false,load,thrust);
      assert.ok(strength.value > idle && strength.value < 1, id);
      assert.equal(cue.getObjectByName('stroke-light'), halo);
    }
    updateCueEffects(cue,id,400,true);
    assert.equal(halo.visible,false);
  }
  for (const cueId of CUE_IDS) {
    const group = cueTemplates[cueId];
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group,true);
    // The reel and the curved blade are intentionally off-axis. Test the shaft itself.
    const shaft = cueId === 'pointer' ? group.getObjectByName('TelescopicSegment4')
      : cueId === 'angler' ? group.getObjectByName('AnglerShaft')
      : cueId === 'phonglon' ? group.getObjectByName('Brushed steel') : group;
    if (cueId === 'phonglon') {
      const blade = new THREE.Box3().setFromObject(group.getObjectByName('Forged blade'),true);
      assert.ok(blade.max.x > .045 && blade.min.x > -.011, 'Single-sided blade');
      assert.ok(box.min.y > -.016 && box.max.y < .016, 'Steel cue clearance');
    }
    assert.ok(shaft);
    const center = new THREE.Box3().setFromObject(shaft,true).getCenter(new THREE.Vector3());
    assert.ok(Math.abs(box.min.z) < 1e-4, `${cueId} tip must start at z=0 (got ${box.min.z})`);
    if (cueId === 'pointer') {
      assert.ok(Math.abs(box.max.z - 1.4755)<1e-6);
      const pos=group.getObjectByName('PointerHand').geometry.getAttribute('position');
      let nearest=Infinity;
      for(let i=0;i<pos.count;i++)nearest=Math.min(nearest,Math.hypot(pos.getX(i),pos.getY(i),pos.getZ(i)));
      assert.ok(nearest<1e-6,'Contact on index fingertip');
    } else assert.ok(Math.abs(box.max.z - 1.47) < 0.005, `${cueId} butt must reach ~1.47m (got ${box.max.z})`);
    assert.ok(Math.abs(center.x) < 0.002 && Math.abs(center.y) < 0.002, `${cueId} shaft must be centered on +Z axis`);
  }
}

// 5. Admin identity recognition for "Cần Thơ"
assert.equal(isAdminAccount('Cần Thơ'), true);
assert.equal(isAdminAccount('  cần   thơ '), true);
assert.equal(isAdminAccount('Cơ thủ', 'cantho'), true);
assert.equal(isAdminAccount('Người Chơi Thường', 'player01'), false);

// 6. Discord Webhook Security, Zero-Ping Sanitization & Same-Room Anti-Spam Deduplication
{
  assert.equal(parseDiscordWebhookUrl('https://evil.example.com/api/webhooks/123456789012345678/abcdef'), null);
  const mockUrl = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyzABCDEF123456';
  const parsed = parseDiscordWebhookUrl(mockUrl);
  assert.ok(parsed && parsed.tokenHint === '...3456');

  const safePayload = buildDiscordInvitePayload({
    code: 'AB12CD',
    hostName: '@everyone Hacker [click](https://phish.test)',
    roomName: '@here Free Nitro https://evil.test discord.gg/spam',
    gameMode: 'pool8',
    mapId: 'club',
    players: 1,
    maxPlayers: 2,
    hasPassword: false,
    siteUrl: 'https://gitro.gitrohub.workers.dev',
  });
  assert.deepEqual(safePayload.allowed_mentions, { parse: [] });
  const embedStr = JSON.stringify(safePayload.embeds);
  assert.ok(!embedStr.includes('@everyone') && !embedStr.includes('@here') && !embedStr.includes('phish.test') && !embedStr.includes('evil.test'));
  assert.ok(embedStr.includes('https://gitro.gitrohub.workers.dev/?room=AB12CD'));

  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ id: 'msg_987654321' }),
    };
  };

  const disp = new DiscordInviteDispatcher();
  // Disabled toggle must block immediately
  const resDisabled = await disp.dispatchInvite(
    { webhookUrl: mockUrl, enabled: false, uid: 'u1', ipHash: 'ip1', code: 'RM0001', isDuo: false },
    mockFetch
  );
  assert.equal(resDisabled.ok, false);
  assert.equal(resDisabled.reason, 'disabled');
  assert.equal(calls.length, 0);

  // 1st valid invite for RM0001 -> POST ?wait=true
  const res1 = await disp.dispatchInvite(
    { webhookUrl: mockUrl, enabled: true, uid: 'u1', ipHash: 'ip1', code: 'RM0001', isDuo: false },
    mockFetch
  );
  assert.equal(res1.ok, true);
  assert.equal(res1.edited, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');

  // Immediate repeat on same room (even from another uid/ip) -> blocked by 90s room_cooldown
  const resRepeat = await disp.dispatchInvite(
    { webhookUrl: mockUrl, enabled: true, uid: 'u2', ipHash: 'ip2', code: 'RM0001', isDuo: false },
    mockFetch
  );
  assert.equal(resRepeat.ok, false);
  assert.equal(resRepeat.reason, 'room_cooldown');
  assert.equal(calls.length, 1);

  // Same user creating a brand-new room RM0002 5s later -> blocked by 45s user_cooldown
  const resSameUser = await disp.dispatchInvite(
    { webhookUrl: mockUrl, enabled: true, uid: 'u1', ipHash: 'ip1', code: 'RM0002', isDuo: false },
    mockFetch
  );
  assert.equal(resSameUser.ok, false);
  assert.equal(resSameUser.reason, 'user_cooldown');

  // Fast-forward timestamps >90s for RM0001 -> 2nd invite PATCHes existing messageId instead of posting duplicate!
  disp.byRoom.get('room:RM0001').lastSentAt -= DISCORD_ROOM_COOLDOWN_MS + 1000;
  disp.byUser.set('u1', Date.now() - DISCORD_ROOM_COOLDOWN_MS);
  disp.byIp.set('ip1', Date.now() - DISCORD_ROOM_COOLDOWN_MS);
  disp.lastGlobalAt = 0;
  const resPatch = await disp.dispatchInvite(
    { webhookUrl: mockUrl, enabled: true, uid: 'u1', ipHash: 'ip1', code: 'RM0001', isDuo: false },
    mockFetch
  );
  assert.equal(resPatch.ok, true);
  assert.equal(resPatch.edited, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'PATCH');
  assert.ok(calls[1].url.endsWith('/messages/msg_987654321'));

  // 3rd invite on same room RM0001 -> permanently capped at 2 touches (room_max_touches)
  disp.byRoom.get('room:RM0001').lastSentAt -= DISCORD_ROOM_COOLDOWN_MS + 1000;
  disp.byUser.set('u1', Date.now() - DISCORD_ROOM_COOLDOWN_MS);
  disp.byIp.set('ip1', Date.now() - DISCORD_ROOM_COOLDOWN_MS);
  disp.lastGlobalAt = 0;
  const resCap = await disp.dispatchInvite(
    { webhookUrl: mockUrl, enabled: true, uid: 'u1', ipHash: 'ip1', code: 'RM0001', isDuo: false },
    mockFetch
  );
  assert.equal(resCap.ok, false);
  assert.equal(resCap.reason, 'room_max_touches');
}

// 6. SoundEngine AudioContext Background-Resume & Interrupted Recovery
{
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNav = globalThis.navigator;
  const prevAudio = globalThis.Audio;

  const createdContexts = [];
  class MockAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 0;
      this.sampleRate = 48000;
      this.destination = { id: 'dest' };
      this.listeners = new Map();
      this.resumes = 0;
      this.closed = false;
      this.oscStarted = 0;
      createdContexts.push(this);
    }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    emitState(nextState) {
      this.state = nextState;
      for (const fn of this.listeners.get('statechange') || []) fn();
    }
    resume() {
      this.resumes += 1;
      if (this.state !== 'closed' && !this.blockResume) {
        this.state = 'running';
      }
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    }
    createGain() {
      const ctx = this;
      return {
        context: ctx,
        gain: {
          value: 1,
          setValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {
          return this;
        },
        disconnect() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { value: 1000 },
        Q: { value: 1 },
        connect(n) {
          return n;
        },
      };
    }
    createOscillator() {
      const ctx = this;
      return {
        type: 'sine',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(n) {
          return n;
        },
        start() {
          ctx.oscStarted += 1;
        },
        stop() {},
      };
    }
    createBuffer(ch, len, sr) {
      return {
        duration: len / sr,
        getChannelData: () => new Float32Array(len),
      };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect(n) {
          return n;
        },
        start() {},
        stop() {},
      };
    }
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const mockAudioSession = { type: 'ambient' };
  let docHidden = false;
  globalThis.window = {
    AudioContext: MockAudioContext,
    addEventListener(e, fn) {
      if (!winListeners.has(e)) winListeners.set(e, []);
      winListeners.get(e).push(fn);
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  globalThis.document = {
    get hidden() {
      return docHidden;
    },
    addEventListener(e, fn) {
      if (!docListeners.has(e)) docListeners.set(e, []);
      docListeners.get(e).push(fn);
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { audioSession: mockAudioSession },
    configurable: true,
  });
  globalThis.Audio = class MockHtmlAudio {
    constructor() {
      this._vol = 1;
    }
    get volume() {
      return this._vol;
    }
    set volume(v) {
      this._vol = v;
    }
    setAttribute() {}
    addEventListener() {}
    removeAttribute() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  };

  try {
    const sound = new SoundEngine();
    sound.setBgmVolume(0); // BGM muted: visibilitychange MUST still recover AudioContext!
    sound.unlock();
    assert.equal(mockAudioSession.type, 'playback', 'Must select playback AudioSession on iOS Safari');
    assert.equal(createdContexts.length, 1);
    const ctx1 = createdContexts[0];
    ctx1.currentTime = 95.0;
    sound.playUiClick('tap');
    assert.equal(ctx1.oscStarted, 1);

    // Simulate switching away to another app -> iOS enters 'interrupted' state
    docHidden = true;
    for (const fn of docListeners.get('visibilitychange') || []) fn();
    ctx1.blockResume = true;
    ctx1.emitState('interrupted');

    // Simulate returning from other app without BGM active -> handleAppResume fires
    docHidden = false;
    for (const fn of docListeners.get('visibilitychange') || []) fn();
    assert.ok(ctx1.resumes >= 2, 'App resume must attempt AudioContext.resume() even when BGM is off');

    // Next user gesture while wedged in interrupted state must close old AudioContext, rebuild new one, & reset click/clack cooldowns
    sound.unlock();
    assert.equal(ctx1.closed, true, 'Wedged AudioContext must be closed on rebuild');
    assert.equal(createdContexts.length, 2, 'Fresh AudioContext must be built cleanly on user gesture');
    const ctx2 = createdContexts[1];
    ctx2.currentTime = 0.05; // Clock resets to 0 on fresh AudioContext!
    sound.playUiClick('confirm');
    assert.ok(ctx2.oscStarted >= 1, 'SFX cooldowns must reset cleanly so new AudioContext plays immediately');
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
    globalThis.Audio = prevAudio;
  }
}

// 9. Chalk Mechanism (Ranked forced ON, Casual toggleable, AI ON, Practice OFF, pocket-safe rail spots, 3 safe charges & miscue physics)
{
  assert.equal(INITIAL_CHALK_CHARGES, 3);
  assert.equal(MAX_CHALK_CHARGES, 3);
  assert.equal(isChalkMechanismEnabled({ matchMode: 'online', isRanked: true, autoChalk: true }), true, 'Ranked must force chalk ON');
  assert.equal(isChalkMechanismEnabled({ matchMode: 'online', isRanked: false, autoChalk: false }), true, 'Casual default chalk ON');
  assert.equal(isChalkMechanismEnabled({ matchMode: 'online', isRanked: false, autoChalk: true }), false, 'Casual host can toggle chalk OFF');
  assert.equal(isChalkMechanismEnabled({ matchMode: 'ai', isRanked: false, autoChalk: false }), true, 'AI matches must enable miscues');
  assert.equal(isChalkMechanismEnabled({ matchMode: 'practice', isRanked: false, autoChalk: false }), false, 'Practice must force chalk OFF');

  const poolSpec = createTableSpec('pool8');
  let prevSpot = null;
  for (let i = 0; i < 200; i++) {
    const spot = pickRandomChalkRailSpot('pool8', prevSpot);
    for (const p of poolSpec.pockets) {
      const px = p.pos ? p.pos.x : p.x;
      const pz = p.pos ? p.pos.z : p.z;
      const dist = Math.hypot(spot.x - px, spot.z - pz);
      assert.ok(dist >= 0.20, `Chalk spot (${spot.x.toFixed(3)}, ${spot.z.toFixed(3)}) too close to pocket (${dist.toFixed(3)}m < 0.20m)`);
    }
    if (prevSpot) {
      const hop = Math.hypot(spot.x - prevSpot.x, spot.z - prevSpot.z);
      assert.ok(hop >= 0.55, `Relocated chalk must move >= 0.55m away from previous spot (got ${hop.toFixed(3)}m)`);
    }
    prevSpot = spot;
  }
  const caromSpot = pickRandomChalkRailSpot('carom3c');
  assert.ok(Math.abs(caromSpot.x) <= 1.59 && Math.abs(caromSpot.z) <= 0.80, 'Carom chalk spot must stay on wooden rails');

  assert.equal(computeMiscueChance(3, 0, 0.7, 0.7), 0, 'Safe charges > 0 must give 0% miscue');
  assert.equal(computeMiscueChance(1, 2, 0.7, 0.7), 0, 'Even last safe charge must give 0% miscue');
  const c0 = computeMiscueChance(0, 0, 0, 0);
  const c1 = computeMiscueChance(0, 1, 0, 0);
  const c2 = computeMiscueChance(0, 2, 0, 0);
  const c3 = computeMiscueChance(0, 3, 0, 0);
  assert.ok(c0 >= 0.27 && c1 > c0 && c2 > c1 && c3 > c2, `Miscue chance must escalate with consecutive unchalked shots: ${c0}, ${c1}, ${c2}, ${c3}`);

  const rankedCfg = {
    gameMode: 'pool8',
    matchMode: 'online',
    isRanked: true,
    p1Champion: 'male',
    p2Champion: 'female',
    p1Name: 'A',
    p2Name: 'B',
    assistLevel: 'short',
    targetScore: 15,
    aiDifficulty: 'medium',
    strokeStyle: 'pullRelease',
    autoChalk: true, // Even if autoChalk=true passed, Ranked forces chalk ON
  };
  const ai = createInitialMatchState({...rankedCfg,isRanked:false,matchMode:'ai'});
  assert.ok(ai.chalkSpot && !ai.autoChalk);
  for (const seat of [0,1]) {
    assert.equal(rollShotChalkMiscue(ai,seat,.4,.3,()=>0).miscued,false);
    ai.players[seat].chalkCharges=0;
    assert.equal(rollShotChalkMiscue(ai,seat,.4,.3,()=>0).miscued,true);
  }
  const ms = createInitialMatchState(rankedCfg);
  assert.equal(ms.players[0].chalkCharges, 3);
  assert.equal(ms.players[1].chalkCharges, 3);
  assert.ok(ms.chalkSpot, 'Ranked match must spawn initial chalkSpot');

  const testBalls = createInitialBalls('pool8', poolSpec);
  const shootLegalP0 = (potId) => {
    const before = cloneBalls(testBalls);
    testBalls.find((b) => b.id === potId).pocketed = true;
    evaluateShotRules(
      ms,
      testBalls,
      {
        firstHitBallId: potId,
        pottedBallIds: [potId],
        hitOrder: [potId],
        cushionsBeforeSecondBall: 0,
        cueScratched: false,
        anyRailAfterContact: true,
      },
      poolSpec,
      before
    );
  };
  // 3 consecutive legal pots by Player 0 drain charges 3 -> 2 -> 1 -> 0, then 4th shot increments noChalkStreak to 1
  shootLegalP0(1);
  assert.equal(ms.players[0].chalkCharges, 2);
  assert.equal(ms.players[0].noChalkStreak, 0);
  shootLegalP0(2);
  assert.equal(ms.players[0].chalkCharges, 1);
  shootLegalP0(3);
  assert.equal(ms.players[0].chalkCharges, 0);
  assert.equal(ms.players[0].noChalkStreak, 0);
  shootLegalP0(4);
  assert.equal(ms.players[0].chalkCharges, 0);
  assert.equal(ms.players[0].noChalkStreak, 1);

  // Forced miscue roll & physics deflection check
  const roll = rollShotChalkMiscue(ms, 0, 0.4, 0.3, () => 0.01);
  assert.equal(roll.miscued, true);
  assert.ok(roll.miscuePowerScale >= 0.22 && roll.miscuePowerScale <= 0.44);
  assert.ok(Math.abs(roll.miscueYawDelta) > 0.14);

  const baseShot = {
    cueBallId: 0,
    aimAngle: 0,
    elevationDeg: 5,
    tipOffsetX: 0.4,
    tipOffsetY: 0.3,
    power: 0.8,
    chalked: true,
    autoChalk: false,
  };
  const normalBalls = createInitialBalls('pool8', poolSpec);
  const miscueBalls = createInitialBalls('pool8', poolSpec);
  applyCueStrike(normalBalls, poolSpec, baseShot);
  applyCueStrike(miscueBalls, poolSpec, { ...baseShot, ...roll });
  const vNorm = Math.hypot(normalBalls[0].vel.x, normalBalls[0].vel.z);
  const vMisc = Math.hypot(miscueBalls[0].vel.x, miscueBalls[0].vel.z);
  assert.ok(vMisc < vNorm * 0.5, `Miscue speed (${vMisc.toFixed(2)}) must drop below 50% of normal speed (${vNorm.toFixed(2)})`);
  assert.ok(Math.abs(miscueBalls[0].vel.z) > 0.05, 'Miscue yaw deflection must push cue ball off-line (vel.z != 0)');
}

// A lobby toggle must affect only its sender and survive the next table snapshot.
{
  const { initialize, arrive, route, publish } = await import('../server/table.mjs');
  const room = {hostClientId:'a',hostCue:'tube',gameMode:'pool8',maxPlayers:2,status:'waiting'};
  initialize(room);
  arrive(room,'b');
  assert.equal(room.chalkEnabled,true);
  const peers = ['a','b'].map(id=>({id,send(msg){this.msg=msg;}}));
  for (const [seat,peer] of peers.entries()) for (const visible of [false,true]) {
    assert.equal(route(room,peer.id,JSON.stringify({type:'lobby_cue',visible}),peers),true);
    publish(room,{},peers);
    for (const viewer of peers) {
      assert.equal(viewer.msg.seats[seat].showCue,visible);
      assert.equal(viewer.msg.seats[1-seat].showCue,true);
      assert.equal(viewer.msg.seats[0].cue,'tube');
    }
  }
}

// 9. Free-play / Casual / Room / Hall coin reward rules & anti-abuse verification
{
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { COIN_REWARDS, CASUAL_PAIR_MAX_REWARDS } = await import('../server/rankRules.mjs');
  assert.equal(COIN_REWARDS.rank.win, 50);
  assert.equal(COIN_REWARDS.online.win, 35);
  assert.equal(COIN_REWARDS.online.loss, 15);
  assert.equal(COIN_REWARDS.online.forfeit, 0);
  assert.equal(COIN_REWARDS.ai.win, 15);
  assert.equal(COIN_REWARDS.ai.loss, 5);
  assert.equal(CASUAL_PAIR_MAX_REWARDS, 10);

  // Isolated temp GITRO_DATA_DIR so we never touch D:\Gitro\data\users.json
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitro-coin-qa-'));
  fs.writeFileSync(
    path.join(tmpDir, 'users.json'),
    JSON.stringify({
      users: [
        { id: 'u_qa_a', username: 'qa_a', displayName: 'QA A', authProvider: 'local', coins: 100, rankPoints: 0, matchesPlayed: 0, wins: 0, highRun: 0, unlockedChampions: ['male', 'female'] },
        { id: 'u_qa_b', username: 'qa_b', displayName: 'QA B', authProvider: 'local', coins: 100, rankPoints: 0, matchesPlayed: 0, wins: 0, highRun: 0, unlockedChampions: ['male', 'female'] },
      ],
    }),
    'utf8'
  );
  const prevDataDir = process.env.GITRO_DATA_DIR;
  process.env.GITRO_DATA_DIR = tmpDir;
  try {
    const store = await import(`../server/profileStore.mjs?coinqa=${Date.now()}`);
    // 9a. Short match (< 8s AND < 3 shots) must be rejected (anti-farm)
    const tooShort = store.settleCasualMatch({
      matchKey: 'qa_short_1',
      gameMode: 'pool8',
      durationMs: 3000,
      shotCount: 1,
      outcomes: [
        { userId: 'u_qa_a', seat: 0, won: true },
        { userId: 'u_qa_b', seat: 1, won: false },
      ],
    });
    assert.equal(tooShort.ok, false, 'Under-8s <3 shots match must not award coins');

    // 9b. Fast legitimate match (< 8s BUT >= 3 shots) awards +35 win / +15 loss
    const fastValid = store.settleCasualMatch({
      matchKey: 'qa_fast_valid',
      gameMode: 'pool9',
      durationMs: 6500,
      shotCount: 3,
      outcomes: [
        { userId: 'u_qa_a', seat: 0, won: true, highRun: 3 },
        { userId: 'u_qa_b', seat: 1, won: false, highRun: 1 },
      ],
    });
    assert.equal(fastValid.ok, true);
    assert.equal(fastValid.results[0].coinsDelta, 35);
    assert.equal(fastValid.results[0].coins, 135);
    assert.equal(fastValid.results[1].coinsDelta, 15);
    assert.equal(fastValid.results[1].coins, 115);

    // 9c. Forfeit win in Room / Hall: winner gets +35 Xu, quitter gets 0 Xu!
    const forfeitRes = store.settleCasualMatch({
      matchKey: 'h_hongvan_t0_m1',
      gameMode: 'pool8',
      durationMs: 14_000,
      shotCount: 2,
      outcomes: [
        { userId: 'u_qa_a', seat: 0, won: true, forfeit: false },
        { userId: 'u_qa_b', seat: 1, won: false, forfeit: true },
      ],
    });
    assert.equal(forfeitRes.ok, true);
    assert.equal(forfeitRes.results[0].coinsDelta, 35);
    assert.equal(forfeitRes.results[0].coins, 170);
    assert.equal(forfeitRes.results[1].coinsDelta, 0, 'Quitter must receive 0 coins on forfeit');
    assert.equal(forfeitRes.results[1].coins, 115);

    // 9d. Duplicate matchKey idempotency check (must not double-award!)
    const dupRes = store.settleCasualMatch({
      matchKey: 'h_hongvan_t0_m1',
      gameMode: 'pool8',
      durationMs: 14_000,
      shotCount: 2,
      outcomes: [
        { userId: 'u_qa_a', seat: 0, won: true },
        { userId: 'u_qa_b', seat: 1, won: false },
      ],
    });
    assert.equal(dupRes.alreadySettled, true);

    // 9e. Logged-in winner vs Guest opponent (only 1 authenticated outcome) -> still awards +35 Xu!
    const vsGuest = store.settleCasualMatch({
      matchKey: 'h_lamdien_t2_guest',
      gameMode: 'carom3c',
      durationMs: 25_000,
      shotCount: 5,
      outcomes: [{ userId: 'u_qa_a', seat: 0, won: true, highRun: 4 }],
    });
    assert.equal(vsGuest.ok, true);
    assert.equal(vsGuest.results[0].coinsDelta, 35);
    assert.equal(vsGuest.results[0].coins, 205);

    // 9f. Same-pair casual reward cap triggers cleanly AFTER 10 matches in 4h (2 already recorded above: 9b + 9c)
    for (let k = 3; k <= CASUAL_PAIR_MAX_REWARDS; k++) {
      const r = store.settleCasualMatch({
        matchKey: `qa_pair_${k}`,
        gameMode: 'pool8',
        durationMs: 15_000,
        shotCount: 4,
        outcomes: [
          { userId: 'u_qa_a', seat: 0, won: true },
          { userId: 'u_qa_b', seat: 1, won: false },
        ],
      });
      assert.equal(r.pairCapped, false, `Match #${k} should still award coins`);
      assert.equal(r.results[0].coinsDelta, 35);
    }
    const capped11 = store.settleCasualMatch({
      matchKey: 'qa_pair_11',
      gameMode: 'pool8',
      durationMs: 15_000,
      shotCount: 4,
      outcomes: [
        { userId: 'u_qa_a', seat: 0, won: true },
        { userId: 'u_qa_b', seat: 1, won: false },
      ],
    });
    assert.equal(capped11.pairCapped, true, '11th match between same pair in 4h must be pair-capped');
    assert.equal(capped11.results[0].coinsDelta, 0);
  } finally {
    if (prevDataDir === undefined) delete process.env.GITRO_DATA_DIR;
    else process.env.GITRO_DATA_DIR = prevDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
console.log('Passed pool group, free-for-all, seat rotation, carom cue, 3D jump-off-table, anti-deadlock, chalk mechanism, coin settlement & Admin identity tests.');
