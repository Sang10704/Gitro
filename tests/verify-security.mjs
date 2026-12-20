import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function openWs(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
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

function waitForWsMessage(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', onMsg);
      reject(new Error(`Timed out waiting for WS packet (${timeoutMs}ms)`));
    }, timeoutMs);
    function onMsg(ev) {
      let data;
      try {
        data = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (predicate(data)) {
        clearTimeout(timer);
        ws.removeEventListener('message', onMsg);
        resolve(data);
      }
    }
    ws.addEventListener('message', onMsg);
  });
}

function solveChallenge(prefix, difficulty) {
  const diff = Math.max(8, Math.min(20, Math.trunc(Number(difficulty) || 12)));
  const fullBytes = Math.floor(diff / 8);
  const remBits = diff % 8;
  const mask = remBits > 0 ? (0xff << (8 - remBits)) & 0xff : 0;
  for (let n = 0; n < 300_000; n++) {
    const nonce = n.toString(36);
    const digest = crypto.createHash('sha256').update(`${prefix}:${nonce}`).digest();
    let ok = true;
    for (let i = 0; i < fullBytes; i++) {
      if (digest[i] !== 0) {
        ok = false;
        break;
      }
    }
    if (ok && remBits > 0 && (digest[fullBytes] & mask) !== 0) ok = false;
    if (ok) return nonce;
  }
  throw new Error('Failed to solve PoW');
}

async function registerAtIp(baseHttp, ip, payload) {
  const chRes = await fetch(`${baseHttp}/api/auth/challenge`, {
    headers: { 'CF-Connecting-IP': ip },
  });
  if (!chRes.ok) {
    return { res: chRes, json: await chRes.json().catch(() => ({})) };
  }
  const ch = await chRes.json();
  const challengeNonce = solveChallenge(ch.prefix, ch.difficulty);
  const regRes = await fetch(`${baseHttp}/api/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
    },
    body: JSON.stringify({
      ...payload,
      challengeToken: ch.challengeToken,
      challengeNonce,
    }),
  });
  return { res: regRes, json: await regRes.json().catch(() => ({})), ch };
}

async function getTicket(baseHttp, token, ip) {
  const res = await fetch(`${baseHttp}/api/auth/ws-ticket`, {
    headers: { Authorization: `Bearer ${token}`, 'CF-Connecting-IP': ip },
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  return j.wsTicket || '';
}

async function runHttpSecuritySuite() {
  console.log('--- [1/2] Testing Node Server Anti-Buff, PoW, IP Ban, Concurrent Caps & Bulk Purge ---');
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gitro-sec-'));
  const PORT = 8795;
  const BASE_HTTP = `http://127.0.0.1:${PORT}`;
  const BASE_WS = `ws://127.0.0.1:${PORT}`;

  const proc = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      TRUST_PROXY: '1',
      GITRO_DATA_DIR: tmpData,
      AUTH_SECRET: 'test_sec_secret_0123456789abcdef',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${BASE_HTTP}/api/health`);
        if (r.ok) {
          up = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(up, 'Node test server failed to start');

    // 1. PoW Enforcement & Single-Use Replay Protection
    const noPowRes = await fetch(`${BASE_HTTP}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({ username: 'nopowbot', displayName: 'NoPow', password: 'password123' }),
    });
    assert.equal(noPowRes.status, 400, 'Registration without PoW challenge must return 400');

    const first = await registerAtIp(BASE_HTTP, '203.0.113.11', {
      username: 'rb0_clone1',
      displayName: 'rb0_clone1',
      password: 'password123',
    });
    assert.equal(first.res.status, 200, `First PoW reg must succeed, got ${first.res.status}: ${first.json.error}`);
    const replayNonce = solveChallenge(first.ch.prefix, first.ch.difficulty);
    const replayRes = await fetch(`${BASE_HTTP}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.11' },
      body: JSON.stringify({
        username: 'rb0_replay',
        displayName: 'rb0_replay',
        password: 'password123',
        challengeToken: first.ch.challengeToken,
        challengeNonce: replayNonce,
      }),
    });
    assert.equal(replayRes.status, 400, 'Replayed PoW challengeToken must be rejected with 400');
    console.log('[PASS] Registration PoW challenge enforced & single-use replay blocked');

    // 2. Same-IP Registration Rate Limit (max 3 per non-loopback IP in 15m)
    const r2 = await registerAtIp(BASE_HTTP, '203.0.113.11', {
      username: 'rb0_clone2',
      displayName: 'rb0_clone2',
      password: 'password123',
    });
    assert.equal(r2.res.status, 200);
    const r3 = await registerAtIp(BASE_HTTP, '203.0.113.11', {
      username: 'rb0_clone3',
      displayName: 'rb0_clone3',
      password: 'password123',
    });
    assert.equal(r3.res.status, 200);
    const r4 = await registerAtIp(BASE_HTTP, '203.0.113.11', {
      username: 'rb0_clone4',
      displayName: 'rb0_clone4',
      password: 'password123',
    });
    assert.equal(r4.res.status, 429, '4th account from same IP must hit 429 rate limit');
    console.log('[PASS] Same-IP bulk account creation capped at 3 -> 4th blocked with 429');

    // 3. Concurrent Online Account Cap per IP (= 2 accounts) & Socket Cap (= 4 sockets)
    const u1 = first.json;
    const u2 = r2.json;
    const u3 = r3.json;
    const t1 = await getTicket(BASE_HTTP, u1.sessionToken, '198.51.100.10');
    const t2 = await getTicket(BASE_HTTP, u2.sessionToken, '198.51.100.10');
    const t3 = await getTicket(BASE_HTTP, u3.sessionToken, '198.51.100.10');

    const ws1 = await openWs(`${BASE_WS}/ws/lobby?cid=c1&wsTicket=${encodeURIComponent(t1)}`, {
      'CF-Connecting-IP': '198.51.100.10',
    });
    const ws2 = await openWs(`${BASE_WS}/ws/lobby?cid=c2&wsTicket=${encodeURIComponent(t2)}`, {
      'CF-Connecting-IP': '198.51.100.10',
    });
    await new Promise((r) => setTimeout(r, 80));

    // 3rd distinct authenticated account from same IP must receive account_revoked & close
    const ws3 = await openWs(`${BASE_WS}/ws/lobby?cid=c3&wsTicket=${encodeURIComponent(t3)}`, {
      'CF-Connecting-IP': '198.51.100.10',
    });
    const revokeOrClose = await Promise.race([
      waitForWsMessage(ws3.ws, (m) => m.__sys === 'account_revoked', 2500),
      new Promise((res) => setTimeout(() => res({ timeout: true }), 2500)),
    ]);
    assert.equal(revokeOrClose.__sys, 'account_revoked', '3rd concurrent account on same IP must be rejected');

    // Extra anonymous sockets hitting 4 total -> 5th rejected cleanly
    const wsAnon3 = await openWs(`${BASE_WS}/ws/lobby?cid=a3`, { 'CF-Connecting-IP': '198.51.100.10' });
    const wsAnon4 = await openWs(`${BASE_WS}/ws/lobby?cid=a4`, { 'CF-Connecting-IP': '198.51.100.10' });
    let fifthRejected = false;
    try {
      await openWs(`${BASE_WS}/ws/lobby?cid=a5`, { 'CF-Connecting-IP': '198.51.100.10' });
    } catch {
      fifthRejected = true;
    }
    assert.equal(fifthRejected, true, '5th concurrent WS from same non-loopback IP must fail handshake with 429');
    wsAnon3.ws.close();
    wsAnon4.ws.close();
    console.log('[PASS] Concurrent IP account cap (2 accounts) & socket cap (4 sockets) enforced');

    // 4. Same-IP Rank Queue Anti Self-Snipe & Cross-IP Matching
    let matchedSameIp = false;
    ws1.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.__sys === 'rank_match_found') matchedSameIp = true;
    });
    ws1.ws.send(JSON.stringify({ __sys: 'rank_queue_join', mode: '1v1', cid: 'c1' }));
    ws2.ws.send(JSON.stringify({ __sys: 'rank_queue_join', mode: '1v1', cid: 'c2' }));
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(matchedSameIp, false, 'Two accounts on same IP must NEVER be matched together in Rank 1v1');

    // External legitimate account from another IP matches with ws1 immediately
    const ext = await registerAtIp(BASE_HTTP, '198.51.100.99', {
      username: 'rk0_external',
      displayName: 'rk0_external',
      password: 'password123',
    });
    assert.equal(ext.res.status, 200);
    const tExt = await getTicket(BASE_HTTP, ext.json.sessionToken, '198.51.100.99');
    const wsExt = await openWs(`${BASE_WS}/ws/lobby?cid=cext&wsTicket=${encodeURIComponent(tExt)}`, {
      'CF-Connecting-IP': '198.51.100.99',
    });
    const matchOnExt = waitForWsMessage(wsExt.ws, (m) => m.__sys === 'rank_match_found', 3000);
    const matchOnU1 = waitForWsMessage(ws1.ws, (m) => m.__sys === 'rank_match_found', 3000);
    wsExt.ws.send(JSON.stringify({ __sys: 'rank_queue_join', mode: '1v1', cid: 'cext' }));
    const [m1, mExt] = await Promise.all([matchOnU1, matchOnExt]);
    assert.equal(m1.code, mExt.code, 'Cross-IP opponent must match u1 cleanly');
    console.log('[PASS] Same-IP Rank self-sniping blocked; cross-IP match formed cleanly');

    // 5. Token Version Logout Revocation + Table Shot/Early-Abort Anti-Buff
    const logoutRes = await fetch(`${BASE_HTTP}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u2.sessionToken}`, 'CF-Connecting-IP': '198.51.100.10' },
    });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await fetch(`${BASE_HTTP}/api/auth/session`, {
      headers: { Authorization: `Bearer ${u2.sessionToken}`, 'CF-Connecting-IP': '198.51.100.10' },
    });
    const afterLogoutJson = await afterLogout.json();
    assert.equal(afterLogoutJson.authenticated, false, 'Old bearer token must be revoked after logout');

    // Host fakes shotCount=99 and gameOver=true with 0 server shots -> earlyAborted = true -> 0 RP gained
    const rHost = await openWs(
      `${BASE_WS}/ws?room=${m1.code}&role=host&cid=c1&wsTicket=${encodeURIComponent(t1)}`,
      { 'CF-Connecting-IP': '198.51.100.10' }
    );
    const rGuest = await openWs(
      `${BASE_WS}/ws?room=${m1.code}&role=guest&cid=cext&wsTicket=${encodeURIComponent(tExt)}`,
      { 'CF-Connecting-IP': '198.51.100.99' }
    );
    const bothReady = waitForWsMessage(
      rHost.ws,
      (m) => m.type === 'table_state' && m.seats?.[0]?.ready && m.seats?.[1]?.ready,
      3000
    );
    rHost.ws.send(JSON.stringify({ type: 'guest_pick', champion: 'braum', ready: true }));
    rGuest.ws.send(JSON.stringify({ type: 'guest_pick', champion: 'braum', ready: true }));
    await bothReady;

    const baseBalls = Array.from({ length: 16 }, (_, idx) => ({
      id: idx,
      pos: { x: idx === 0 ? -0.5 : idx * 0.06, y: 0.028575, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      spin: { x: 0, y: 0, z: 0 },
      pocketed: false,
      active: true,
    }));
    const startedP = waitForWsMessage(rGuest.ws, (m) => m.type === 'start_match', 3000);
    rHost.ws.send(
      JSON.stringify({
        type: 'start_match',
        config: {
          gameMode: 'pool8',
          matchMode: 'online',
          p1Champion: 'braum',
          p2Champion: 'braum',
          p1Name: 'rb0_clone1',
          p2Name: 'rk0_external',
          assistLevel: 'short',
          targetScore: 12,
          aiDifficulty: 'medium',
          strokeStyle: 'pullRelease',
          autoChalk: false,
        },
        balls: baseBalls,
      })
    );
    await startedP;

    // 5a. Forged 0-shot sync_after_shot -> server resets shotCount=0, clamps highRun<=14, strips fake gameOver
    const spoofSyncP = waitForWsMessage(rGuest.ws, (m) => m.type === 'sync_after_shot', 3000);
    rHost.ws.send(
      JSON.stringify({
        type: 'sync_after_shot',
        shotId: 1,
        totalTicks: 50,
        balls: baseBalls,
        match: {
          gameMode: 'pool8',
          matchMode: 'online',
          activePlayerIndex: 0,
          turnNumber: 2,
          shotCount: 99,
          ballInHand: false,
          phase: 'gameOver',
          gameOver: true,
          winnerIndex: 0,
          players: [
            { index: 0, name: 'rb0_clone1', champion: 'braum', score: 8, highRun: 99, fouls: 0 },
            { index: 1, name: 'rk0_external', champion: 'braum', score: 0, highRun: 0, fouls: 0 },
          ],
        },
      })
    );
    const spoofRelayed = await spoofSyncP;
    assert.equal(spoofRelayed.match.shotCount, 0, 'Server must override fabricated shotCount back to 0');
    assert.ok(spoofRelayed.match.players[0].highRun <= 14, 'Server must clamp fabricated highRun');
    assert.equal(spoofRelayed.match.gameOver, false, 'Server must strip fabricated 0-shot gameOver');

    // 5b. Real 1-shot early finish (< 3 shots / < 15s) -> Rank settlement flags earlyAborted & grants 0 RP
    const shotRelayedP = waitForWsMessage(rGuest.ws, (m) => m.type === 'take_shot', 3000);
    rHost.ws.send(
      JSON.stringify({
        type: 'take_shot',
        shotId: 1,
        strikeAtMs: Date.now() + 200,
        shooterIndex: 0,
        params: { aimAngle: 0, power: 0.5, tipOffsetX: 0, tipOffsetY: 0, elevationDeg: 4 },
        ballsBefore: baseBalls,
      })
    );
    await shotRelayedP;

    const potted8Balls = structuredClone(baseBalls);
    potted8Balls[8].pocketed = true;
    const settledP = waitForWsMessage(rHost.ws, (m) => m.type === 'rank_settled', 3000);
    rHost.ws.send(
      JSON.stringify({
        type: 'sync_after_shot',
        shotId: 1,
        totalTicks: 80,
        balls: potted8Balls,
        match: {
          gameMode: 'pool8',
          matchMode: 'online',
          activePlayerIndex: 0,
          turnNumber: 2,
          shotCount: 1,
          ballInHand: false,
          phase: 'gameOver',
          gameOver: true,
          winnerIndex: 0,
          players: [
            { index: 0, name: 'rb0_clone1', champion: 'braum', score: 1, highRun: 1, fouls: 0 },
            { index: 1, name: 'rk0_external', champion: 'braum', score: 0, highRun: 0, fouls: 0 },
          ],
        },
      })
    );
    const settledPkt = await settledP;
    assert.equal(settledPkt.earlyAborted, true, '1-shot fast match must be flagged earlyAborted');
    for (const r of settledPkt.results) {
      assert.equal(r.rankDelta, 0, 'Fast 1-shot match must award 0 RP');
    }
    rHost.ws.close();
    rGuest.ws.close();
    ws1.ws.close();
    ws2.ws.close();
    wsExt.ws.close();
    console.log('[PASS] Logout token revocation & server-authoritative 0-shot win-trade rejection verified');

    // 6. Admin Console: Network Tags, Bulk Purge Prefix/Reset/Zero-Clones & IP Ban/Unban
    const adminReg = await registerAtIp(BASE_HTTP, '127.0.0.1', {
      username: 'sang_107',
      displayName: 'Cần Thơ',
      password: 'adminPassword107',
      selectedChampion: 'spiderman',
    });
    assert.equal(adminReg.res.status, 200);
    const adminToken = adminReg.json.sessionToken;

    // Seed rk0 boosted account & boost its rank via admin edit to verify prefix reset
    await fetch(`${BASE_HTTP}/api/admin/users/${encodeURIComponent(ext.json.user.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ rankPoints: 470, rankWins: 20, matchesPlayed: 20, wins: 20 }),
    });

    const ov1 = await (
      await fetch(`${BASE_HTTP}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json();
    const u1Row = ov1.users.find((u) => u.id === u1.user.id);
    assert.ok(u1Row?.networkTag && u1Row.networkTag.startsWith('n_'), 'Admin overview must expose opaque networkTag');
    assert.ok((u1Row.sameNetUsers || 0) >= 2, 'Admin overview must count clones sharing networkTag');

    // Reset Rank by prefix rk0 -> clears boosted 470 RP back to 0
    const resetRes = await fetch(`${BASE_HTTP}/api/admin/purge-suspects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'prefix', action: 'reset_rank', prefix: 'rk0' }),
    });
    const resetJson = await resetRes.json();
    assert.equal(resetJson.ok, true);
    assert.equal(resetJson.affectedCount, 1);

    // Ban IP of rb0 bots -> blocks future challenge, login, register, room create & /ws/lobby
    const banIpRes = await fetch(`${BASE_HTTP}/api/admin/ips/ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ userId: u1.user.id, scope: 'net', banUsers: true, reason: 'Bot farm' }),
    });
    const banIpJson = await banIpRes.json();
    assert.equal(banIpJson.ok, true);
    assert.ok(banIpJson.bannedAccounts >= 1);

    const blockedChallenge = await fetch(`${BASE_HTTP}/api/auth/challenge`, {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    assert.equal(blockedChallenge.status, 403, 'Banned IP must receive 403 from /api/auth/challenge');

    const blockedRoom = await fetch(`${BASE_HTTP}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
      body: JSON.stringify({ name: 'BannedRoom', hostName: 'Bot' }),
    });
    assert.equal(blockedRoom.status, 403, 'Banned IP must receive 403 on POST /api/rooms');

    let wsBanRejected = false;
    try {
      await openWs(`${BASE_WS}/ws/lobby?cid=bannedws`, { 'CF-Connecting-IP': '198.51.100.10' });
    } catch {
      wsBanRejected = true;
    }
    assert.equal(wsBanRejected, true, 'Banned IP must be rejected at /ws/lobby');

    // Unban IP
    const unbanRes = await fetch(`${BASE_HTTP}/api/admin/ips/${encodeURIComponent(banIpJson.netTag)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(unbanRes.status, 200);
    const unbannedChallenge = await fetch(`${BASE_HTTP}/api/auth/challenge`, {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    assert.equal(unbannedChallenge.status, 200, 'Unbanned IP must regain challenge access');

    // Purge prefix rb0 -> deletes bot clones while keeping sang_107 untouched
    const purgeRes = await fetch(`${BASE_HTTP}/api/admin/purge-suspects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'prefix', action: 'delete', prefix: 'rb0' }),
    });
    const purgeJson = await purgeRes.json();
    assert.equal(purgeJson.ok, true);
    assert.equal(purgeJson.affectedCount, 3, 'Must delete all 3 rb0_ bot accounts cleanly');

    const ovFinal = await (
      await fetch(`${BASE_HTTP}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json();
    assert.ok(ovFinal.users.some((u) => u.username === 'sang_107' && u.isAdmin), 'Sole admin must remain safe');
    assert.equal(ovFinal.users.find((u) => u.id === ext.json.user.id)?.rankPoints, 0, 'Reset prefix RP must persist');
    console.log('[PASS] Admin IP ban/unban, bot prefix purge, and rank reset verified');
  } finally {
    proc.kill();
    try {
      fs.rmSync(tmpData, { recursive: true, force: true });
    } catch {}
  }
}

async function runFeederUnitChecks() {
  console.log('--- [2/2] Testing Disposable Feeder Daily Cap & Cooldown in settleRankedMatch ---');
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gitro-feeder-'));
  process.env.GITRO_DATA_DIR = tmpData;
  const store = await import('../server/profileStore.mjs');
  const { isLoopbackIp, normalizeClientIpKey, normalizeClientSubnetKey, maskClientIpHint } = await import(
    '../server/rankRules.mjs'
  );
  assert.equal(isLoopbackIp('127.0.0.1'), true);
  assert.equal(isLoopbackIp('::1'), true);
  assert.equal(isLoopbackIp('203.0.113.5'), false);
  assert.equal(normalizeClientSubnetKey('203.0.113.99'), 's4:203.0.113.0/24');
  assert.equal(normalizeClientIpKey('2001:db8:85a3::8a2e:370:7334'), 'v6:2001:0db8:85a3:0000/64');
  assert.equal(maskClientIpHint('203.0.113.99'), '203.0.x.x');

  // Seed fresh users inside tmpData via JSON file & settle 3 disposable feeder accounts -> 3rd capped
  const now = Date.now();
  const seedUsers = [
    {
      id: 'w_target',
      username: 'target_acc',
      passwordHash: 'x',
      email: '',
      displayName: 'Target',
      selectedChampion: 'braum',
      authProvider: 'local',
      matchesPlayed: 10,
      wins: 10,
      highRun: 5,
      coins: 100,
      rankPoints: 100,
      rankWins: 10,
      rankLosses: 0,
      unlockedChampions: ['braum', 'ekko'],
      lastNetTag: 'n_target',
      lastRankedAt: now - 60_000,
      createdAt: now - 72 * 3600_000,
      updatedAt: now,
    },
    {
      id: 'w_ip2',
      username: 'ip2_winner',
      passwordHash: 'x',
      email: '',
      displayName: 'Ip2Winner',
      selectedChampion: 'braum',
      authProvider: 'local',
      matchesPlayed: 10,
      wins: 5,
      highRun: 4,
      coins: 100,
      rankPoints: 100,
      rankWins: 5,
      rankLosses: 5,
      unlockedChampions: ['braum', 'ekko'],
      lastNetTag: 'n_shared_ip',
      lastRankedAt: now - 60_000,
      createdAt: now - 72 * 3600_000,
      updatedAt: now,
    },
    {
      id: 'l_shared',
      username: 'l_shared',
      passwordHash: 'x',
      email: '',
      displayName: 'LShared',
      selectedChampion: 'braum',
      authProvider: 'local',
      matchesPlayed: 10,
      wins: 5,
      highRun: 4,
      coins: 100,
      rankPoints: 100,
      rankWins: 5,
      rankLosses: 5,
      unlockedChampions: ['braum', 'ekko'],
      lastNetTag: 'n_shared_ip',
      lastRankedAt: now - 60_000,
      createdAt: now - 72 * 3600_000,
      updatedAt: now,
    },
    ...['f1', 'f2', 'f3'].map((id) => ({
      id,
      username: `bot_${id}`,
      passwordHash: 'x',
      email: '',
      displayName: `Bot ${id}`,
      selectedChampion: 'braum',
      authProvider: 'local',
      matchesPlayed: 0,
      wins: 0,
      highRun: 0,
      coins: 100,
      rankPoints: 0,
      rankWins: 0,
      rankLosses: 0,
      unlockedChampions: ['braum', 'ekko'],
      lastNetTag: `n_${id}`,
      createdAt: now - 60_000,
      updatedAt: now,
    })),
  ];
  fs.writeFileSync(path.join(tmpData, 'users.json'), JSON.stringify({ _migrations: { strictRankOnlyV2: now }, users: seedUsers }));

  const origNow = Date.now;
  let fakeNow = now;
  Date.now = () => fakeNow;
  try {
    // Match 1 against feeder f1 -> awards RP
    const s1 = store.settleRankedMatch({
      matchKey: 'feeder_m1',
      earlyAborted: false,
      outcomes: [
        { userId: 'w_target', seat: 0, won: true, highRun: 3, ipHash: 'n_target' },
        { userId: 'f1', seat: 1, won: false, highRun: 1, ipHash: 'n_f1' },
      ],
    });
    assert.ok((s1.results.find((r) => r.userId === 'w_target')?.rankDelta || 0) > 0, '1st feeder settles');

    // Immediately (<20s cooldown) -> capped
    const sCool = store.settleRankedMatch({
      matchKey: 'feeder_cooldown',
      earlyAborted: false,
      outcomes: [
        { userId: 'w_target', seat: 0, won: true, highRun: 2, ipHash: 'n_target' },
        { userId: 'f2', seat: 1, won: false, highRun: 1, ipHash: 'n_f2' },
      ],
    });
    assert.equal(sCool.pairCapped, true, 'Back-to-back ranked match within 20s cooldown must be capped');
    assert.equal(sCool.results.find((r) => r.userId === 'w_target')?.rankDelta, 0);

    // Advance 25s: Match 2 against feeder f2 -> awards RP (reaches daily cap 2)
    fakeNow += 25_000;
    const s2 = store.settleRankedMatch({
      matchKey: 'feeder_m2',
      earlyAborted: false,
      outcomes: [
        { userId: 'w_target', seat: 0, won: true, highRun: 3, ipHash: 'n_target' },
        { userId: 'f2', seat: 1, won: false, highRun: 1, ipHash: 'n_f2' },
      ],
    });
    assert.ok((s2.results.find((r) => r.userId === 'w_target')?.rankDelta || 0) > 0, '2nd feeder settles up to daily cap');

    // Advance 25s: Match 3 against NEW disposable feeder f3 -> BLOCKED by RANK_FEEDER_DAILY_CAP (2)
    fakeNow += 25_000;
    const s3 = store.settleRankedMatch({
      matchKey: 'feeder_m3',
      earlyAborted: false,
      outcomes: [
        { userId: 'w_target', seat: 0, won: true, highRun: 3, ipHash: 'n_target' },
        { userId: 'f3', seat: 1, won: false, highRun: 1, ipHash: 'n_f3' },
      ],
    });
    assert.equal(s3.pairCapped, true, '3rd disposable feeder in 24h must be capped by RANK_FEEDER_DAILY_CAP');
    assert.equal(s3.results.find((r) => r.userId === 'w_target')?.rankDelta, 0);

    // Same non-loopback IP cap: 1st match settles, 2nd on same IP capped
    const ip1 = store.settleRankedMatch({
      matchKey: 'same_ip_1',
      earlyAborted: false,
      outcomes: [
        { userId: 'w_ip2', seat: 0, won: true, highRun: 2, ipHash: 'n_shared_ip' },
        { userId: 'l_shared', seat: 1, won: false, highRun: 1, ipHash: 'n_shared_ip' },
      ],
    });
    assert.ok((ip1.results.find((r) => r.userId === 'w_ip2')?.rankDelta || 0) > 0, '1st same-IP match settles');
    fakeNow += 25_000;
    const ip2 = store.settleRankedMatch({
      matchKey: 'same_ip_2',
      earlyAborted: false,
      outcomes: [
        { userId: 'w_ip2', seat: 0, won: true, highRun: 2, ipHash: 'n_shared_ip' },
        { userId: 'l_shared', seat: 1, won: false, highRun: 1, ipHash: 'n_shared_ip' },
      ],
    });
    assert.equal(ip2.pairCapped, true, '2nd same-IP match within 4h must be capped');
    assert.equal(ip2.results.find((r) => r.userId === 'w_ip2')?.rankDelta, 0);
  } finally {
    Date.now = origNow;
  }
  console.log('[PASS] Cooldown, subnet normalization, same-IP cap & 24h feeder cap verified');
  try {
    fs.rmSync(tmpData, { recursive: true, force: true });
  } catch {}
}

await runHttpSecuritySuite();
await runFeederUnitChecks();
console.log('ALL SECURITY & ANTI-BUFF REGRESSION SUITES PASSED!');
