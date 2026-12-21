import { getCueCardThumbnailDataUrl } from '../assets/ProceduralCueAndBalls';
import { CUES, type CueId } from '../types/game';
import { RANK_REWARD_CUES, RANK_TIERS, getRankTier, type RankTierDef, type RankTierId } from '../types/rank';

interface TierPalette {
  ballHi: string;
  ballMid: string;
  ballLo: string;
  ballRim: string;
  flameOuter: string;
  flameMid: string;
  flameCore: string;
  ringFill: string;
  numColor: string;
  sparkColor: string;
  auraColor: string;
  sparkCount: number;
}

const PALETTES: Record<RankTierId, TierPalette> = {
  bronze: {
    ballHi: '#f4b078',
    ballMid: '#b45c2a',
    ballLo: '#4a1f0d',
    ballRim: '#ffcaa0',
    flameOuter: '#9a3412',
    flameMid: '#ea580c',
    flameCore: '#fdba74',
    ringFill: '#fff7ed',
    numColor: '#431407',
    sparkColor: '#fed7aa',
    auraColor: 'rgba(234, 88, 12, 0.34)',
    sparkCount: 0,
  },
  silver: {
    ballHi: '#f8fafc',
    ballMid: '#94a3b8',
    ballLo: '#334155',
    ballRim: '#ffffff',
    flameOuter: '#475569',
    flameMid: '#cbd5e1',
    flameCore: '#ecfeff',
    ringFill: '#ffffff',
    numColor: '#1e293b',
    sparkColor: '#e0f2fe',
    auraColor: 'rgba(203, 213, 225, 0.38)',
    sparkCount: 1,
  },
  gold: {
    ballHi: '#fef08a',
    ballMid: '#eab308',
    ballLo: '#713f12',
    ballRim: '#fef9c3',
    flameOuter: '#c2410c',
    flameMid: '#f59e0b',
    flameCore: '#fef08a',
    ringFill: '#fffbeb',
    numColor: '#451a03',
    sparkColor: '#fef08a',
    auraColor: 'rgba(250, 204, 21, 0.45)',
    sparkCount: 2,
  },
  platinum: {
    ballHi: '#eef2ff',
    ballMid: '#818cf8',
    ballLo: '#312e81',
    ballRim: '#e0e7ff',
    flameOuter: '#4338ca',
    flameMid: '#a5b4fc',
    flameCore: '#ecfeff',
    ringFill: '#f5f3ff',
    numColor: '#1e1b4b',
    sparkColor: '#c7d2fe',
    auraColor: 'rgba(129, 140, 248, 0.48)',
    sparkCount: 2,
  },
  diamond: {
    ballHi: '#a5f3fc',
    ballMid: '#0ea5e9',
    ballLo: '#0c4a6e',
    ballRim: '#e0f2fe',
    flameOuter: '#2563eb',
    flameMid: '#22d3ee',
    flameCore: '#c4b5fd',
    ringFill: '#ecfeff',
    numColor: '#082f49',
    sparkColor: '#a5f3fc',
    auraColor: 'rgba(34, 211, 238, 0.56)',
    sparkCount: 3,
  },
  master: {
    ballHi: '#fda4af',
    ballMid: '#881337',
    ballLo: '#240512',
    ballRim: '#ffe4e6',
    flameOuter: '#be123c',
    flameMid: '#fb7185',
    flameCore: '#fdf2f8',
    ringFill: '#ffe4e6',
    numColor: '#3b0722',
    sparkColor: '#fbcfe8',
    auraColor: 'rgba(244, 63, 94, 0.62)',
    sparkCount: 4,
  },
};

let svgUid = 0;

/**
 * Generates an inline animated SVG Flaming 8-Ball badge matching the tier palette.
 * High-detail vector shading with light GPU-composited flame/spark animations.
 */
export function renderRankBadgeSVG(
  tierOrPoints: RankTierDef | RankTierId | number,
  options?: { size?: number; animated?: boolean; className?: string }
): string {
  const tier: RankTierDef =
    typeof tierOrPoints === 'number'
      ? getRankTier(tierOrPoints)
      : typeof tierOrPoints === 'string'
      ? RANK_TIERS.find((t) => t.id === tierOrPoints) || RANK_TIERS[0]
      : tierOrPoints;

  const p = PALETTES[tier.id];
  const size = options?.size ?? 32;
  const animated = options?.animated !== false;
  const uid = `rb_${tier.id}_${++svgUid}`;

  const sparks =
    p.sparkCount > 0
      ? [
          { cx: 74, cy: 19, r: 3.1, delay: '0s' },
          { cx: 88, cy: 36, r: 2.4, delay: '0.7s' },
          { cx: 19, cy: 28, r: 2.2, delay: '1.3s' },
          { cx: 84, cy: 78, r: 3.4, delay: '0.4s' },
        ]
          .slice(0, p.sparkCount)
          .map(
            (s) =>
              `<path class="rank-spark" style="animation-delay:${s.delay}" d="M${s.cx} ${s.cy - s.r * 1.5} L${s.cx + s.r * 0.45} ${s.cy - s.r * 0.45} L${s.cx + s.r * 1.5} ${s.cy} L${s.cx + s.r * 0.45} ${s.cy + s.r * 0.45} L${s.cx} ${s.cy + s.r * 1.5} L${s.cx - s.r * 0.45} ${s.cy + s.r * 0.45} L${s.cx - s.r * 1.5} ${s.cy} L${s.cx - s.r * 0.45} ${s.cy - s.r * 0.45} Z" fill="${p.sparkColor}"/>`
          )
          .join('')
      : '';

  return `
    <span
      class="rank-badge-wrap is-${tier.id} ${animated ? 'is-animated' : ''} ${options?.className || ''}"
      style="--rank-aura:${p.auraColor};width:${size}px;height:${size}px;"
      aria-label="Hạng ${tier.name}"
    >
      <svg viewBox="0 0 100 100" width="${size}" height="${size}" class="rank-badge-svg" aria-hidden="true">
        <defs>
          <radialGradient id="${uid}_ball" cx="35%" cy="32%" r="68%">
            <stop offset="0%" stop-color="${p.ballHi}"/>
            <stop offset="52%" stop-color="${p.ballMid}"/>
            <stop offset="100%" stop-color="${p.ballLo}"/>
          </radialGradient>
          <linearGradient id="${uid}_flame" x1="18%" y1="92%" x2="88%" y2="8%">
            <stop offset="0%" stop-color="${p.flameOuter}"/>
            <stop offset="52%" stop-color="${p.flameMid}"/>
            <stop offset="100%" stop-color="${p.flameCore}"/>
          </linearGradient>
          <linearGradient id="${uid}_core" x1="25%" y1="88%" x2="82%" y2="14%">
            <stop offset="0%" stop-color="${p.flameMid}" stop-opacity="0.85"/>
            <stop offset="100%" stop-color="#ffffff" stop-opacity="0.92"/>
          </linearGradient>
        </defs>

        <!-- Outer stylized sweeping flame -->
        <g class="rank-flame-outer">
          <path
            d="M36 86 C17 77, 11 54, 21 36 C25 28, 33 23, 39 18 C36 27, 42 30, 49 23 C57 14, 65 11, 74 5 C70 18, 74 23, 84 18 C82 28, 86 35, 92 40 C83 44, 81 51, 86 58 C80 76, 62 91, 36 86 Z"
            fill="url(#${uid}_flame)"
          />
        </g>

        <!-- Inner luminous flame lick -->
        <g class="rank-flame-inner">
          <path
            d="M42 82 C26 73, 21 56, 29 41 C34 33, 41 29, 46 24 C45 31, 51 33, 57 27 C64 20, 68 18, 73 14 C71 23, 75 28, 81 26 C79 34, 82 40, 86 44 C79 49, 77 56, 80 62 C73 76, 58 86, 42 82 Z"
            fill="url(#${uid}_core)"
            opacity="0.72"
          />
        </g>

        <!-- 3D Billiard #8 Ball -->
        <circle cx="46" cy="57" r="28.5" fill="url(#${uid}_ball)" stroke="${p.ballRim}" stroke-opacity="0.55" stroke-width="1.6"/>

        <!-- Specular rim arc -->
        <path
          class="rank-ball-sheen"
          d="M27 45 A22 22 0 0 1 56 34"
          fill="none"
          stroke="#ffffff"
          stroke-linecap="round"
          stroke-width="3.6"
          stroke-opacity="0.68"
        />
        <circle cx="30" cy="40" r="2.2" fill="#ffffff" fill-opacity="0.82"/>

        <!-- Crisp White 8 Medallion -->
        <circle cx="47.5" cy="58" r="12.5" fill="${p.ringFill}" stroke="rgba(0,0,0,0.22)" stroke-width="1.1"/>
        <text
          x="47.5"
          y="63.3"
          text-anchor="middle"
          font-family="system-ui, -apple-system, sans-serif"
          font-weight="900"
          font-size="16"
          fill="${p.numColor}"
        >8</text>

        <!-- Progressive Sparks (Silver -> Master) -->
        ${sparks}
      </svg>
    </span>
  `;
}

export function renderRankPill(points: number, compact = false): string {
  const tier = getRankTier(points);
  const rp = Math.max(0, Math.floor(Number(points) || 0));
  return `
    <span class="rank-pill is-${tier.id} ${compact ? 'is-compact' : ''}" style="--rank-accent:${tier.color};">
      ${renderRankBadgeSVG(tier, { size: compact ? 20 : 24 })}
      <span class="rank-pill-label">${tier.name}</span>
      ${compact ? '' : `<span class="rank-pill-rp">${rp} RP</span>`}
    </span>
  `;
}

export function renderRankShowcaseHTML(currentPoints: number): string {
  const curr = getRankTier(currentPoints);
  const cueByTier = new Map<RankTierId, CueId>();
  for (const [cid, req] of Object.entries(RANK_REWARD_CUES) as Array<[CueId, { tierId: RankTierId }]>) {
    if (req) cueByTier.set(req.tierId, cid);
  }
  return `
    <div class="tier-list" tabindex="0" aria-label="Điểm và phần thưởng theo bậc">
      <table class="club-table tier-table">
        <thead><tr><th>Bậc</th><th>Điểm RP</th><th>Thắng</th><th>Thua</th><th>Cơ thưởng</th></tr></thead>
        <tbody>${RANK_TIERS.map(t => {
          const active = t.id === curr.id;
          const range = Number.isFinite(t.max) ? `${t.min} – ${t.max}` : `${t.min}+`;
          const id = cueByTier.get(t.id);
          return `<tr ${active ? 'class="is-me" aria-current="true"' : ''}>
            <th scope="row"><div class="tier-name">${renderRankBadgeSVG(t, { size: 38, animated: false })}<span>${t.name}${active ? `<small>${currentPoints} RP</small>` : ''}</span></div></th>
            <td>${range}</td><td class="tier-gain">+${t.win}</td><td>${t.loss ? `−${t.loss}` : '0'}</td>
            <td>${id ? `<div class="tier-reward"><img alt="" src="${getCueCardThumbnailDataUrl(id)}"><span>${CUES[id].shortName}</span></div>` : '—'}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </div>`;
}
