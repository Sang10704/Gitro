import type { MapId } from '../types/game';

export interface ObstacleBox2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface MapSofaSpec {
  /** Center position of the long sofa on the floor (y = 0). */
  x: number;
  z: number;
  /** Sofa facing yaw (0 = sofa front faces +Z toward table). */
  yaw: number;
  /** Lateral seat offsets along sofa width (3 comfortable seats for 2v2 / spectators). */
  seatOffsets: [number, number, number];
  /** Forward offset from sofa center to seat cushion edge. */
  seatForward: number;
  /** Seat cushion height in meters (where hips rest). */
  seatY: number;
  /** Solid 2D AABB obstacle box so walking avatars slide cleanly around the sofa. */
  obstacle: ObstacleBox2D;
}

export interface MapLightingPreset {
  bgColor: string;
  fogColor: string;
  fogDensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  spotColor: string;
  spotIntensity: number;
  fill1Color: string;
  fill1Intensity: number;
  fill2Color: string;
  fill2Intensity: number;
  exposure: number;
  envBgColor: string;
  envLampColor: [number, number, number];
  envWall1Color: string;
  envWall2Color: string;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  subtitle: string;
  isOutdoor: boolean;
  skyStyle: 'none' | 'daylight' | 'twilight';
  /** Relative GLB path under public/, or null for the procedural Gitro Gallery */
  modelUrl: string | null;
  scale: [number, number, number];
  offset: [number, number, number];
  roomHalfX: number;
  roomHalfZ: number;
  cameraClampX: number;
  cameraClampZ: number;
  cameraFar: number;
  showOverheadLamp: boolean;
  sofa: MapSofaSpec;
  extraObstacles?: ObstacleBox2D[];
  lighting: MapLightingPreset;
}

function makeFrontFacingSofa(x: number, z: number, backWallZ: number): MapSofaSpec {
  // Normalized long vintage sofa dimensions: 2.35m wide (X), ~0.744m deep (Z: -0.372..+0.372), cushion top ~0.42m, facing +Z
  const halfW = 1.24;
  const frontZ = z + 0.42;
  const backZ = Math.min(z - 0.42, backWallZ);
  return {
    x,
    z,
    yaw: 0,
    seatOffsets: [-0.54, 0, 0.54],
    seatForward: 0.14,
    seatY: 0.44,
    obstacle: {
      minX: x - halfW,
      maxX: x + halfW,
      minZ: backZ,
      maxZ: frontZ,
    },
  };
}

export const MAP_DEFINITIONS: Record<MapId, MapDefinition> = {
  club: {
    id: 'club',
    name: 'Gitro Gallery',
    subtitle: 'Phòng tranh bida, đèn đồng và gỗ óc chó',
    isOutdoor: false,
    skyStyle: 'none',
    modelUrl: null,
    scale: [1, 1, 1],
    offset: [0, 0, 0],
    roomHalfX: 4.85,
    roomHalfZ: 3.55,
    cameraClampX: 4.72,
    cameraClampZ: 3.45,
    cameraFar: 45,
    showOverheadLamp: false,
    sofa: makeFrontFacingSofa(0, -3.02, -3.55),
    lighting: {
      bgColor: '#0c0f1a',
      fogColor: '#0c0f1a',
      fogDensity: 0.032,
      hemiSky: '#dce7ff',
      hemiGround: '#3a2419',
      hemiIntensity: 1.15,
      spotColor: '#fff3d6',
      spotIntensity: 14.5,
      fill1Color: '#ffdca8',
      fill1Intensity: 6.5,
      fill2Color: '#a5c4ff',
      fill2Intensity: 5.2,
      exposure: 1.15,
      envBgColor: '#131624',
      envLampColor: [4.5, 4.1, 3.2],
      envWall1Color: '#2b1e17',
      envWall2Color: '#1b263b',
    },
  },
  football: {
    id: 'football',
    name: 'Sân banh',
    subtitle: 'Ngoài trời thoáng rộng giữa sân cỏ',
    isOutdoor: true,
    skyStyle: 'daylight',
    modelUrl: './assets/maps/football.glb',
    scale: [1, 1, 1],
    offset: [0, -0.01, 0],
    roomHalfX: 8.6,
    roomHalfZ: 5.4,
    cameraClampX: 10.4,
    cameraClampZ: 6.8,
    cameraFar: 170,
    showOverheadLamp: false,
    sofa: makeFrontFacingSofa(0, -4.45, -5.15),
    lighting: {
      bgColor: '#7fb3dc',
      fogColor: '#a9cce5',
      fogDensity: 0.0085,
      hemiSky: '#e8f4ff',
      hemiGround: '#355c33',
      hemiIntensity: 1.38,
      spotColor: '#fff6df',
      spotIntensity: 12.2,
      fill1Color: '#ffe3b5',
      fill1Intensity: 5.2,
      fill2Color: '#bfe0ff',
      fill2Intensity: 4.8,
      exposure: 1.03,
      envBgColor: '#6da5d4',
      envLampColor: [3.8, 3.6, 3.2],
      envWall1Color: '#4c7b48',
      envWall2Color: '#8ebee4',
    },
  },
  square: {
    id: 'square',
    name: 'Phòng vuông',
    subtitle: 'Không gian studio vuông rộng sáng dịu',
    isOutdoor: false,
    skyStyle: 'none',
    modelUrl: './assets/maps/square_room.glb',
    scale: [1.35, 1.08, 1.35],
    offset: [0, 0, 0],
    roomHalfX: 4.65,
    roomHalfZ: 4.65,
    cameraClampX: 4.85,
    cameraClampZ: 4.85,
    cameraFar: 55,
    showOverheadLamp: true,
    sofa: makeFrontFacingSofa(0, -4.12, -4.65),
    lighting: {
      bgColor: '#1a1f29',
      fogColor: '#1a1f29',
      fogDensity: 0.018,
      hemiSky: '#eef3ff',
      hemiGround: '#4a433d',
      hemiIntensity: 1.32,
      spotColor: '#fff8ec',
      spotIntensity: 13.4,
      fill1Color: '#fff0d8',
      fill1Intensity: 5.8,
      fill2Color: '#d2e2ff',
      fill2Intensity: 5.4,
      exposure: 1.08,
      envBgColor: '#252b38',
      envLampColor: [4.2, 4.0, 3.6],
      envWall1Color: '#3a3836',
      envWall2Color: '#2b3342',
    },
  },
  modern: {
    id: 'modern',
    name: 'Phòng Modern',
    subtitle: 'Căn hộ hiện đại kính lớn thoáng đãng',
    isOutdoor: false,
    skyStyle: 'twilight',
    modelUrl: './assets/maps/modern_room.glb',
    scale: [0.42, 0.42, 0.42],
    offset: [0, -0.395, 0],
    roomHalfX: 4.75,
    roomHalfZ: 4.05,
    cameraClampX: 5.05,
    cameraClampZ: 4.3,
    cameraFar: 140,
    showOverheadLamp: true,
    sofa: makeFrontFacingSofa(0, -3.60, -4.05),
    extraObstacles: [
      // TV console on -X wall & red-vase side table on +X/-Z corner
      { minX: -6.8, maxX: -3.02, minZ: -3.75, maxZ: 1.05 },
      { minX: 3.3, maxX: 4.2, minZ: -3.55, maxZ: -2.6 },
    ],
    lighting: {
      bgColor: '#1d2b44',
      fogColor: '#253552',
      fogDensity: 0.011,
      hemiSky: '#d9e8ff',
      hemiGround: '#46382f',
      hemiIntensity: 1.28,
      spotColor: '#fff1d4',
      spotIntensity: 13.8,
      fill1Color: '#ffdbb0',
      fill1Intensity: 6.0,
      fill2Color: '#b7d4ff',
      fill2Intensity: 5.2,
      exposure: 1.08,
      envBgColor: '#24344f',
      envLampColor: [4.3, 3.9, 3.2],
      envWall1Color: '#3a3029',
      envWall2Color: '#263a57',
    },
  },
};

export function getMapDefinition(mapId?: MapId | null): MapDefinition {
  if (mapId && mapId in MAP_DEFINITIONS) {
    return MAP_DEFINITIONS[mapId];
  }
  return MAP_DEFINITIONS.club;
}

export interface SofaSeatWorldPose {
  seatIndex: number;
  x: number;
  z: number;
  yaw: number;
  seatY: number;
  standX: number;
  standZ: number;
}

/**
 * Returns the exact world position and facing yaw for seat 0..2 on the map's long sofa,
 * plus a guaranteed collision-free standing point right in front of the seat.
 */
export function getSofaSeatPose(mapId: MapId | undefined, seatIndex: number): SofaSeatWorldPose {
  const def = getMapDefinition(mapId);
  const sofa = def.sofa;
  const idx = Math.max(0, Math.min(sofa.seatOffsets.length - 1, Math.trunc(seatIndex)));
  const lateral = sofa.seatOffsets[idx] ?? 0;
  const cos = Math.cos(sofa.yaw);
  const sin = Math.sin(sofa.yaw);

  // Sofa local +X is right along width; local +Z is forward facing the table
  const x = sofa.x + cos * lateral + sin * sofa.seatForward;
  const z = sofa.z - sin * lateral + cos * sofa.seatForward;
  // Champion local forward is -Z, so facing +Z (same as sofa front) adds Math.PI
  const yaw = sofa.yaw + Math.PI;

  const standForward = Math.max(0.92, sofa.seatForward + 1.04);
  const standX = sofa.x + cos * lateral + sin * standForward;
  const standZ = sofa.z - sin * lateral + cos * standForward;

  return {
    seatIndex: idx,
    x,
    z,
    yaw,
    seatY: sofa.seatY,
    standX,
    standZ,
  };
}

/**
 * Distance from a player position to the nearest point along the front of the sofa.
 */
export function distanceToSofa(mapId: MapId | undefined, x: number, z: number): number {
  const { obstacle } = getMapDefinition(mapId).sofa;
  const cx = Math.max(obstacle.minX, Math.min(obstacle.maxX, x));
  const cz = Math.max(obstacle.minZ, Math.min(obstacle.maxZ, z));
  return Math.hypot(x - cx, z - cz);
}

/**
 * Picks the closest unoccupied seat slot (0..2) on the map's sofa.
 */
export function pickNearestFreeSofaSeat(
  mapId: MapId | undefined,
  x: number,
  z: number,
  occupiedSeats: ReadonlySet<number>
): number {
  const def = getMapDefinition(mapId);
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < def.sofa.seatOffsets.length; i++) {
    if (occupiedSeats.has(i)) continue;
    const pose = getSofaSeatPose(def.id, i);
    const d = Math.hypot(pose.x - x, pose.z - z);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}
