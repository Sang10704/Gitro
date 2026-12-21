import type { PocketDef } from '../types/game';

// Metres in table space. The mouth gaps are measured along the cushion nose.
export const CORNER_GAP = 0.068;
export const SIDE_GAP = 0.062;
export const LIBRE_CORNER = 0.35;
export const railTopY = (carom: boolean) => (carom ? 0.855 : 0.852);

export const POOL_POCKETS: readonly PocketDef[] = [
  { id: 0, x: -1.292, z: -0.658, radius: 0.068, isCorner: true },
  { id: 1, x: 0.0, z: -0.68, radius: 0.064, isCorner: false },
  { id: 2, x: 1.292, z: -0.658, radius: 0.068, isCorner: true },
  { id: 3, x: -1.292, z: 0.658, radius: 0.068, isCorner: true },
  { id: 4, x: 0.0, z: 0.68, radius: 0.064, isCorner: false },
  { id: 5, x: 1.292, z: 0.658, radius: 0.068, isCorner: true },
];

export const CAROM_OFFSET = 0.182;
