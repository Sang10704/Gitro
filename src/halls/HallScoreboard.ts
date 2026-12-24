import * as T from 'three';
import type { ScoreboardSpot } from './layout';
import type { HallTableSummary } from '../types/hall';
import { getLocale, onLocaleChange, t } from '../i18n';

const MODE_LABELS: Record<string, string> = {
  pool8: '8 BI',
  pool9: '9 BI',
  libre: 'LÍP',
  carom3c: '3 BĂNG',
};

export interface HallScoreboardHandle {
  tableIndex: number;
  spot: ScoreboardSpot;
  group: T.Group;
  hitMesh: T.Mesh;
  update: (summary: HallTableSummary, nowMs?: number) => void;
  dispose: () => void;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function createHallScoreboard(
  spot: ScoreboardSpot,
  sharedGeos: { box: T.BufferGeometry; cyl: T.BufferGeometry },
  sharedMats: { frame: T.Material; brass: T.Material },
  sharp = false,
): HallScoreboardHandle {
  const group = new T.Group();
  group.name = `hall-scoreboard-${spot.tableIndex + 1}`;
  group.position.set(spot.x, 0, spot.z);
  group.rotation.y = spot.yaw;

  // Weighted base + upright post + walnut/steel backing frame
  const base = new T.Mesh(sharedGeos.cyl, sharedMats.frame);
  base.scale.set(0.34, 0.036, 0.34);
  base.position.set(0, 0.018, 0);

  const baseTrim = new T.Mesh(sharedGeos.cyl, sharedMats.brass);
  baseTrim.scale.set(0.3, 0.012, 0.3);
  baseTrim.position.set(0, 0.04, 0);

  const post = new T.Mesh(sharedGeos.cyl, sharedMats.frame);
  post.scale.set(0.048, 0.92, 0.048);
  post.position.set(0, 0.48, -0.02);

  const collar = new T.Mesh(sharedGeos.cyl, sharedMats.brass);
  collar.scale.set(0.068, 0.04, 0.068);
  collar.position.set(0, 0.92, -0.02);

  const boardPivot = new T.Group();
  boardPivot.position.set(0, 1.32, 0);
  boardPivot.scale.set(1.13, 1.12, 1);
  boardPivot.rotation.x = -0.11;

  const backing = new T.Mesh(sharedGeos.box, sharedMats.frame);
  backing.scale.set(0.58, 0.72, 0.045);

  const topTrim = new T.Mesh(sharedGeos.box, sharedMats.brass);
  topTrim.scale.set(0.59, 0.016, 0.052);
  topTrim.position.set(0, 0.362, 0.002);

  const botTrim = new T.Mesh(sharedGeos.box, sharedMats.brass);
  botTrim.scale.set(0.59, 0.016, 0.052);
  botTrim.position.set(0, -0.362, 0.002);

  const canvas = document.createElement('canvas');
  const W = 512, H = 640;
  const scale = sharp ? 2 : 1;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = sharp ? 8 : 4;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;

  const screenGeo = new T.PlaneGeometry(0.52, 0.66);
  const screenMat = new T.MeshBasicMaterial({ map: tex, toneMapped: false });
  // Preserve glyph edges at reading distance without disabling distant mipmaps.
  if (sharp) {
    screenMat.onBeforeCompile = shader => {
      const map = T.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', 'texture2D( map, vMapUv, -0.38 )');
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', map);
    };
  }
  const screen = new T.Mesh(screenGeo, screenMat);
  screen.position.set(0, 0, 0.024);
  screen.userData.hallScoreboardTable = spot.tableIndex;

  boardPivot.add(backing, topTrim, botTrim, screen);
  group.add(base, baseTrim, post, collar, boardPivot);

  let lastSig = '';
  let lastSummary: HallTableSummary | null = null;
  let disposed = false;

  const draw = (summary: HallTableSummary, nowMs = Date.now()) => {
    lastSummary = summary;
    const calloutActive = Boolean(summary.calloutText && (summary.calloutUntil || 0) > nowMs);
    const sig = JSON.stringify([
      getLocale(),
      summary.gameMode,
      summary.status,
      summary.spectators,
      summary.activePlayerIndex,
      summary.maxPlayers,
      summary.players.map((p) => [p.name, p.score, p.ready]),
      calloutActive ? summary.calloutText : '',
    ]);
    if (sig === lastSig) return;
    lastSig = sig;



    // Deep billiard club chalkboard surface
    ctx.fillStyle = '#0c1518';
    ctx.fillRect(0, 0, W, H);

    // Subtle inset hairline frame
    ctx.strokeStyle = 'rgba(235, 192, 102, 0.38)';
    ctx.lineWidth = 3;
    roundRect(ctx, 14, 14, W - 28, H - 28, 12);
    ctx.stroke();

    // Header band
    ctx.fillStyle = '#142327';
    roundRect(ctx, 24, 24, W - 48, 86, 8);
    ctx.fill();

    // Accent left vertical bar
    ctx.fillStyle = '#f4d395';
    roundRect(ctx, 24, 24, 10, 86, 4);
    ctx.fill();

    ctx.fillStyle = '#f6eedc';
    ctx.font = '700 50px "Inter", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('BÀN 0{}', summary.index + 1), 50, 68);

    // Mode pill on right
    const modeLabel = t(MODE_LABELS[summary.gameMode] || summary.gameMode.toUpperCase());
    ctx.fillStyle = 'rgba(235, 192, 102, 0.16)';
    roundRect(ctx, W - 180, 42, 142, 48, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(235, 192, 102, 0.58)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#f4d395';
    ctx.font = '700 32px "Inter", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(modeLabel, W - 109, 67, 132);

    // Status strip
    const isPlaying = summary.status === 'playing';
    const isSolo = summary.status === 'solo';
    const isWaiting = summary.status === 'waiting' || isSolo;
    const statusText = isPlaying
      ? summary.spectators > 0
        ? t('ĐANG THI ĐẤU · {} XEM', summary.spectators)
        : t('ĐANG THI ĐẤU')
      : isSolo
      ? t('ĐANG TẬP · 1/2')
      : isWaiting
      ? t('CHỜ ĐỐI THỦ · {}/{}', summary.players.length, summary.maxPlayers)
      : t('BÀN TRỐNG');
    const statusBg = isPlaying
      ? 'rgba(220, 62, 74, 0.20)'
      : isWaiting
      ? 'rgba(235, 192, 102, 0.18)'
      : 'rgba(52, 184, 133, 0.18)';
    const statusFg = isPlaying ? '#fda4af' : isWaiting ? '#fde68a' : '#6ee7b7';

    ctx.fillStyle = statusBg;
    roundRect(ctx, 24, 128, W - 48, 52, 8);
    ctx.fill();
    ctx.fillStyle = statusFg;
    ctx.font = '700 33px "Inter", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(statusText, W / 2, 155, W - 68);

    // Seat cards (2 primary slots, compact support up to 4)
    const seatSlots = Math.max(2, Math.min(4, summary.players.length || 2));
    const rowH = ((calloutActive ? 494 : 552) - 202 - (seatSlots - 1) * 14) / seatSlots;
    const startY = 202;
    for (let i = 0; i < seatSlots; i++) {
      const y = startY + i * (rowH + 14);
      const pl = summary.players[i];
      const activeTurn = isPlaying && summary.activePlayerIndex === i;

      ctx.fillStyle = activeTurn ? 'rgba(235, 192, 102, 0.13)' : 'rgba(255, 255, 255, 0.04)';
      roundRect(ctx, 24, y, W - 48, rowH, 8);
      ctx.fill();
      ctx.strokeStyle = activeTurn ? 'rgba(235, 192, 102, 0.72)' : 'rgba(255, 255, 255, 0.11)';
      ctx.lineWidth = activeTurn ? 2.5 : 1.5;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if (pl) {
        ctx.fillStyle = activeTurn ? '#f4d395' : '#edf4f2';
        ctx.font = seatSlots <= 2 ? '700 39px "Inter", Arial, sans-serif' : '700 32px "Inter", Arial, sans-serif';
        const name = Array.from(pl.name);
        while (name.length && ctx.measureText(name.join('') + '…').width > 321) name.pop();
        const displayName = name.join('') + (name.join('') === pl.name ? '' : '…');
        ctx.fillText(displayName, 44, y + rowH * (seatSlots <= 2 ? 0.42 : 0.5));

        if (seatSlots <= 2) {
          ctx.fillStyle = '#b8cdca';
          ctx.font = '600 26px "Inter", Arial, sans-serif';
          const sub = isPlaying
            ? activeTurn
              ? t('Đang đến lượt')
              : t('Đang chờ lượt')
            : i === 0
            ? t('Chủ bàn')
            : pl.ready
            ? t('Đã sẵn sàng')
            : t('Chờ sẵn sàng');
          ctx.fillText(sub, 44, y + rowH * 0.74);
        }

        ctx.textAlign = 'right';
        ctx.fillStyle = activeTurn ? '#f7d88b' : '#ffffff';
        ctx.font = seatSlots <= 2 ? '800 50px "Inter", Arial, sans-serif' : '800 32px "Inter", Arial, sans-serif';
        ctx.fillText(String(pl.score ?? 0), W - 46, y + rowH * 0.52, 90);
      } else {
        ctx.fillStyle = '#d6e4e2';
        ctx.font = '700 34px "Inter", Arial, sans-serif';
        ctx.fillText(t('Ghế {} · Còn trống', i + 1), 44, y + rowH * 0.5);
      }
    }

    // Optional callout banner
    if (calloutActive && summary.calloutText) {
      ctx.fillStyle = 'rgba(235, 192, 102, 0.22)';
      roundRect(ctx, 24, H - 134, W - 48, 48, 6);
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.font = '700 27px "Inter", Arial, sans-serif';
      ctx.textAlign = 'center';
      const calloutText = t(summary.calloutText);
      const txt =
        calloutText.length > 34
          ? calloutText.slice(0, 33) + '…'
          : calloutText;
      ctx.fillText(txt, W / 2, H - 110, W - 72);
    }

    // Footer interaction line
    ctx.fillStyle = '#c2d4d1';
    ctx.font = '600 28px "Inter", Arial, sans-serif';
    ctx.textAlign = 'center';
    const foot = isPlaying
      ? t('Chạm để xem bàn')
      : isWaiting
      ? t('Chạm để vào đánh')
      : t('Chạm để mở bàn');
    ctx.fillText(foot, W / 2, H - 52);

    tex.needsUpdate = true;
  };

  // Draw initial blank state
  draw({
    index: spot.tableIndex,
    roomCode: '',
    gameMode: 'pool8',
    assistLevel: 'short',
    targetScore: 12,
    chalkEnabled: true,
    status: 'empty',
    players: [],
    maxPlayers: 2,
    spectators: 0,
    activePlayerIndex: 0,
  });

  const unsubscribeLocale = onLocaleChange(() => {
    if (disposed || !lastSummary) return;
    lastSig = '';
    draw(lastSummary);
  });

  return {
    tableIndex: spot.tableIndex,
    spot,
    group,
    hitMesh: screen,
    update: draw,
    dispose() {
      disposed = true;
      unsubscribeLocale();
      screenGeo.dispose();
      screenMat.dispose();
      tex.dispose();
    },
  };
}
