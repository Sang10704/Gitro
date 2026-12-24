// Server-only Discord Incoming Webhook dispatcher for World Room Invites.
// Enforces Zero-Trust URL validation, zero-ping (allowed_mentions: none),
// 1-message-per-room deduplication (PATCH in-place), and multi-tier rate limits.

const DISCORD_WEBHOOK_REGEX =
  /^https:\/\/(?:ptb\.|canary\.)?discord\.com\/api\/webhooks\/(\d{15,24})\/([A-Za-z0-9_-]{30,120})$/;

const MODE_LABELS = {
  pool8: '8 bi',
  pool9: '9 bi',
  libre: 'Phăng / Líp',
  carom3c: '3 băng',
};

const MAP_NAMES = {
  club: 'Gitro Gallery',
  football: 'Vân Đảo',
  square: 'Bích Hải',
  modern: 'Thiên Đài',
  intersection: 'Ngã Tư',
};

export const DISCORD_ROOM_COOLDOWN_MS = 90_000; // 90s per room
export const DISCORD_USER_COOLDOWN_MS = 45_000; // 45s per account
export const DISCORD_IP_COOLDOWN_MS = 45_000;   // 45s per IP hash
export const DISCORD_GLOBAL_MIN_GAP_MS = 3_000; // max 1 req / 3s globally
export const DISCORD_GLOBAL_PER_MIN = 10;       // max 10 req / 60s globally
export const DISCORD_MAX_TOUCHES_PER_ROOM = 2;  // 1 initial POST + at most 1 PATCH update
export const DISCORD_HALL_SESSION_TTL_MS = 20 * 60_000;    // 20 min per hall message before posting fresh
export const DISCORD_HALL_PATCH_COOLDOWN_MS = 35_000;      // 35s min gap between in-place PATCH updates
export const DISCORD_HALL_VISITOR_COOLDOWN_MS = 3 * 60_000; // 3 min per visitor per hall

export function parseDiscordWebhookUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  const match = DISCORD_WEBHOOK_REGEX.exec(trimmed);
  if (!match) return null;
  return {
    url: trimmed,
    id: match[1],
    tokenHint: `...${match[2].slice(-4)}`,
  };
}

export function getDiscordWebhookStatus(rawUrl, enabled = true) {
  const parsed = parseDiscordWebhookUrl(rawUrl);
  return {
    configured: Boolean(parsed),
    enabled: Boolean(enabled),
    hint: parsed ? parsed.tokenHint : '',
  };
}

export function sanitizeDiscordText(raw, fallback = 'Bàn Gitro', maxLen = 42) {
  const cleaned = String(raw ?? '')
    .normalize('NFC')
    // Strip control & invisible chars
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
    // Strip URLs & discord invites to prevent phishing
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/(?:discord\.gg|discordapp\.com\/invite)\/\S+/gi, '')
    // Neutralize @mentions and Markdown formatting chars
    .replace(/[@`[\]()<>|\\*_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function buildCanonicalSiteOrigin(rawSiteUrl) {
  const fallback = 'https://gitro.gitrohub.workers.dev';
  const trimmed = String(rawSiteUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return fallback;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback;
    return u.origin;
  } catch {
    return fallback;
  }
}

export function buildDiscordInvitePayload(invite) {
  const isDuo = Boolean(invite.isDuo);
  const code = String(invite.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const hostName = sanitizeDiscordText(invite.hostName, 'Cơ thủ', 22);
  const roomName = sanitizeDiscordText(
    invite.roomName,
    isDuo ? 'Tổ đội Đấu Rank 2v2' : `Bàn #${code}`,
    42
  );
  const modeLabel = isDuo ? 'Đấu Rank 2v2 (8 bi)' : MODE_LABELS[invite.gameMode] || '8 bi';
  const mapLabel = !isDuo && invite.mapId && MAP_NAMES[invite.mapId] ? ` · ${MAP_NAMES[invite.mapId]}` : '';
  const players = Math.max(1, Math.trunc(Number(invite.players) || 1));
  const maxPlayers = Math.max(2, Math.trunc(Number(invite.maxPlayers) || 2));
  const accessLabel = isDuo
    ? 'Tổ đội mở'
    : invite.hasPassword
    ? 'Có mật khẩu'
    : 'Vào tự do';
  const origin = buildCanonicalSiteOrigin(invite.siteUrl);
  const joinUrl = isDuo
    ? `${origin}/?duo=${encodeURIComponent(code)}`
    : `${origin}/?room=${encodeURIComponent(code)}`;

  return {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        color: isDuo ? 0x38bdf8 : 0xd5ac68,
        title: isDuo ? `Tìm đồng đội Rank 2v2 · #${code}` : `${roomName} · #${code}`,
        url: joinUrl,
        description: `[Bấm vào đây để vào ${isDuo ? 'tổ đội' : 'bàn'} #${code}](${joinUrl})`,
        fields: [
          { name: isDuo ? 'Trưởng nhóm' : 'Chủ bàn', value: hostName, inline: true },
          { name: 'Thể thức', value: `${modeLabel}${mapLabel}`, inline: true },
          { name: 'Trạng thái', value: `${players}/${maxPlayers} chỗ · ${accessLabel}`, inline: true },
        ],
        footer: {
          text: 'Gitro 3D Billiards · Lời mời từ Kênh thế giới',
        },
        timestamp: new Date(invite.ts || Date.now()).toISOString(),
      },
    ],
  };
}

export function buildDiscordHallJoinPayload(info) {
  const hallName = sanitizeDiscordText(info.hallName, 'Sảnh Gitro', 36);
  const players = Math.max(1, Math.trunc(Number(info.players) || 1));
  const maxPlayers = Math.max(players, Math.trunc(Number(info.maxPlayers) || 12));
  const activeTables = Math.max(0, Math.min(4, Math.trunc(Number(info.activeTables) || 0)));
  const seen = new Set();
  const recentNames = [];
  for (const raw of Array.isArray(info.recentNames) ? info.recentNames : []) {
    const clean = sanitizeDiscordText(raw, 'Cơ thủ', 22);
    if (!seen.has(clean)) {
      seen.add(clean);
      recentNames.push(clean);
      if (recentNames.length >= 4) break;
    }
  }
  const latestName = recentNames[0] || sanitizeDiscordText(info.visitorName, 'Cơ thủ', 22);
  const recentText = recentNames.join(', ');

  return {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        color: 0x34d399,
        title: `${hallName} đang có người chơi`,
        description: `${latestName} vừa vào ${hallName}.`,
        fields: [
          { name: 'Sĩ số', value: `${players}/${maxPlayers} người`, inline: true },
          { name: 'Bàn hoạt động', value: `${activeTables}/4 bàn`, inline: true },
          ...(recentText ? [{ name: 'Vừa vào', value: recentText, inline: false }] : []),
        ],
        footer: {
          text: 'Gitro 3D Billiards · Thông báo Sảnh',
        },
        timestamp: new Date(info.ts || Date.now()).toISOString(),
      },
    ],
  };
}

export class DiscordInviteDispatcher {
  constructor() {
    /** @type {Map<string, { messageId: string; lastSentAt: number; touches: number }>} */
    this.byRoom = new Map();
    /** @type {Map<string, { messageId: string; createdAt: number; lastSentAt: number; recentNames: string[] }>} */
    this.byHall = new Map();
    /** @type {Map<string, number>} */
    this.byHallVisitor = new Map();
    /** @type {Map<string, number>} */
    this.byUser = new Map();
    /** @type {Map<string, number>} */
    this.byIp = new Map();
    /** @type {number[]} */
    this.recentGlobalTs = [];
    this.lastGlobalAt = 0;
    this.backoffUntil = 0;
  }

  prune(now = Date.now()) {
    if (this.byRoom.size > 300) {
      for (const [k, rec] of this.byRoom) {
        if (now - rec.lastSentAt > 30 * 60_000) this.byRoom.delete(k);
      }
    }
    if (this.byHall.size > 20) {
      for (const [k, rec] of this.byHall) {
        if (now - rec.lastSentAt > 60 * 60_000) this.byHall.delete(k);
      }
    }
    if (this.byHallVisitor.size > 400) {
      for (const [k, ts] of this.byHallVisitor) {
        if (now - ts > 15 * 60_000) this.byHallVisitor.delete(k);
      }
    }
    if (this.byUser.size > 400) {
      for (const [k, ts] of this.byUser) {
        if (now - ts > 10 * 60_000) this.byUser.delete(k);
      }
    }
    if (this.byIp.size > 400) {
      for (const [k, ts] of this.byIp) {
        if (now - ts > 10 * 60_000) this.byIp.delete(k);
      }
    }
    while (this.recentGlobalTs.length > 0 && now - this.recentGlobalTs[0] > 60_000) {
      this.recentGlobalTs.shift();
    }
  }

  clearHall(hallId) {
    const key = String(hallId || '').trim();
    if (!key) return;
    this.byHall.delete(key);
  }

  clearRoom(code, isDuo = false) {
    const roomKey = `${isDuo ? 'duo' : 'room'}:${String(code || '').toUpperCase()}`;
    this.byRoom.delete(roomKey);
  }

  /**
   * Evaluates rate limits synchronously and reserves the slot before network I/O
   * so concurrent bursts from the same room/user/IP can never race past the gate.
   */
  tryAcquireSlot({ webhookUrl, enabled, uid, ipHash, code, isDuo }, now = Date.now()) {
    if (!enabled) return { ok: false, reason: 'disabled' };
    const parsed = parseDiscordWebhookUrl(webhookUrl);
    if (!parsed) return { ok: false, reason: 'unconfigured' };
    if (!uid || !code) return { ok: false, reason: 'unverified_caller' };
    if (now < this.backoffUntil) return { ok: false, reason: 'discord_backoff' };

    this.prune(now);
    const roomKey = `${isDuo ? 'duo' : 'room'}:${String(code).toUpperCase()}`;
    const roomRec = this.byRoom.get(roomKey);
    if (roomRec) {
      if (roomRec.touches >= DISCORD_MAX_TOUCHES_PER_ROOM) {
        return { ok: false, reason: 'room_max_touches' };
      }
      if (now - roomRec.lastSentAt < DISCORD_ROOM_COOLDOWN_MS) {
        return { ok: false, reason: 'room_cooldown' };
      }
    }

    const lastUser = this.byUser.get(uid) || 0;
    if (now - lastUser < DISCORD_USER_COOLDOWN_MS) {
      return { ok: false, reason: 'user_cooldown' };
    }

    if (ipHash && ipHash !== 'loopback') {
      const lastIp = this.byIp.get(ipHash) || 0;
      if (now - lastIp < DISCORD_IP_COOLDOWN_MS) {
        return { ok: false, reason: 'ip_cooldown' };
      }
    }

    if (now - this.lastGlobalAt < DISCORD_GLOBAL_MIN_GAP_MS) {
      return { ok: false, reason: 'global_gap' };
    }
    if (this.recentGlobalTs.length >= DISCORD_GLOBAL_PER_MIN) {
      return { ok: false, reason: 'global_minute_cap' };
    }

    // Reserve timestamps immediately to block concurrent duplicate calls
    const nextTouches = (roomRec?.touches || 0) + 1;
    const existingMessageId = roomRec?.messageId || '';
    this.byRoom.set(roomKey, {
      messageId: existingMessageId,
      lastSentAt: now,
      touches: nextTouches,
    });
    this.byUser.set(uid, now);
    if (ipHash && ipHash !== 'loopback') {
      this.byIp.set(ipHash, now);
    }
    this.lastGlobalAt = now;
    this.recentGlobalTs.push(now);

    return {
      ok: true,
      webhookUrl: parsed.url,
      roomKey,
      existingMessageId,
    };
  }

  /**
   * Sends (or edits in-place if the room already posted once) the invite embed on Discord.
   */
  async dispatchInvite(params, fetchImpl = globalThis.fetch) {
    const now = Date.now();
    const gate = this.tryAcquireSlot(params, now);
    if (!gate.ok) return gate;

    const payload = buildDiscordInvitePayload({ ...params, ts: now });
    const isPatch = Boolean(gate.existingMessageId);
    const targetUrl = isPatch
      ? `${gate.webhookUrl}/messages/${encodeURIComponent(gate.existingMessageId)}`
      : `${gate.webhookUrl}?wait=true`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetchImpl(targetUrl, {
        method: isPatch ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });

      if (res.status === 429) {
        let retryMs = 15_000;
        const hdr = Number(res.headers?.get?.('retry-after'));
        if (Number.isFinite(hdr) && hdr > 0) {
          retryMs = hdr > 100 ? hdr : Math.ceil(hdr * 1000);
        }
        this.backoffUntil = Date.now() + Math.min(120_000, Math.max(5_000, retryMs));
        return { ok: false, reason: 'rate_limited_429' };
      }

      if (isPatch && res.status === 404) {
        // Original Discord message was deleted by a moderator; do not repost to avoid spam
        return { ok: false, reason: 'original_deleted' };
      }

      if (!res.ok) {
        return { ok: false, reason: `http_${res.status}` };
      }

      const data = await res.json().catch(() => null);
      if (data && typeof data.id === 'string' && data.id) {
        const rec = this.byRoom.get(gate.roomKey);
        if (rec) rec.messageId = data.id;
      }
      return { ok: true, edited: isPatch, messageId: data?.id || gate.existingMessageId || '' };
    } catch {
      return { ok: false, reason: 'network_error' };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Posts 1 embed per hall session and PATCHes it in-place as more players join.
   * No links are included; zero-ping allowed_mentions enforced.
   */
  async dispatchHallJoin(params, fetchImpl = globalThis.fetch) {
    const now = Date.now();
    if (!params?.enabled) return { ok: false, reason: 'disabled' };
    const parsed = parseDiscordWebhookUrl(params.webhookUrl);
    if (!parsed) return { ok: false, reason: 'unconfigured' };
    const hallId = String(params.hallId || '').trim();
    const visitorKey = String(params.visitorKey || '').trim();
    if (!hallId || !visitorKey) return { ok: false, reason: 'invalid_params' };
    if (now < this.backoffUntil) return { ok: false, reason: 'discord_backoff' };

    this.prune(now);
    const visitorCacheKey = `${hallId}:${visitorKey}`;
    const lastVisit = this.byHallVisitor.get(visitorCacheKey) || 0;
    if (now - lastVisit < DISCORD_HALL_VISITOR_COOLDOWN_MS) {
      return { ok: false, reason: 'visitor_cooldown' };
    }

    const existing = this.byHall.get(hallId);
    const activeSession =
      existing && existing.messageId && now - existing.createdAt < DISCORD_HALL_SESSION_TTL_MS;
    if (activeSession && now - existing.lastSentAt < DISCORD_HALL_PATCH_COOLDOWN_MS) {
      return { ok: false, reason: 'hall_patch_cooldown' };
    }

    if (now - this.lastGlobalAt < DISCORD_GLOBAL_MIN_GAP_MS) {
      return { ok: false, reason: 'global_gap' };
    }
    if (this.recentGlobalTs.length >= DISCORD_GLOBAL_PER_MIN) {
      return { ok: false, reason: 'global_minute_cap' };
    }

    const cleanVisitorName = sanitizeDiscordText(params.visitorName, 'Cơ thủ', 22);
    const prevNames = activeSession ? existing.recentNames : [];
    const recentNames = [cleanVisitorName, ...prevNames.filter((n) => n !== cleanVisitorName)].slice(0, 4);
    const isPatch = Boolean(activeSession);
    const existingMessageId = isPatch ? existing.messageId : '';

    // Reserve slots synchronously to prevent burst races
    this.byHallVisitor.set(visitorCacheKey, now);
    this.byHall.set(hallId, {
      messageId: existingMessageId,
      createdAt: isPatch ? existing.createdAt : now,
      lastSentAt: now,
      recentNames,
    });
    this.lastGlobalAt = now;
    this.recentGlobalTs.push(now);

    const payload = buildDiscordHallJoinPayload({
      hallName: params.hallName,
      players: params.players,
      maxPlayers: params.maxPlayers,
      activeTables: params.activeTables,
      recentNames,
      visitorName: cleanVisitorName,
      ts: now,
    });

    const targetUrl = isPatch
      ? `${parsed.url}/messages/${encodeURIComponent(existingMessageId)}`
      : `${parsed.url}?wait=true`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetchImpl(targetUrl, {
        method: isPatch ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });

      if (res.status === 429) {
        let retryMs = 15_000;
        const hdr = Number(res.headers?.get?.('retry-after'));
        if (Number.isFinite(hdr) && hdr > 0) {
          retryMs = hdr > 100 ? hdr : Math.ceil(hdr * 1000);
        }
        this.backoffUntil = Date.now() + Math.min(120_000, Math.max(5_000, retryMs));
        return { ok: false, reason: 'rate_limited_429' };
      }

      if (isPatch && res.status === 404) {
        this.byHall.delete(hallId);
        return { ok: false, reason: 'original_deleted' };
      }

      if (!res.ok) {
        return { ok: false, reason: `http_${res.status}` };
      }

      const data = await res.json().catch(() => null);
      if (data && typeof data.id === 'string' && data.id) {
        const rec = this.byHall.get(hallId);
        if (rec) rec.messageId = data.id;
      }
      return { ok: true, edited: isPatch, messageId: data?.id || existingMessageId || '' };
    } catch {
      return { ok: false, reason: 'network_error' };
    } finally {
      clearTimeout(timer);
    }
  }
}
