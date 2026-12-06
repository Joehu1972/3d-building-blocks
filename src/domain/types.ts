export type Quarter = 0 | 1 | 2 | 3;

export type Vec3 = readonly [number, number, number];

export type Transform = Readonly<{
  x: number;
  y: number;
  z: number;
  rotationQuarterTurns: Quarter;
}>;

export type BlockRecord = Transform &
  Readonly<{
    blockId: string;
    typeId: string;
    colorId: string;
  }>;

export type BoardSpec = Readonly<{
  width: number;
  depth: number;
  height: number;
  capacity: number;
}>;

export const ANCHOR_CONVENTION = 'first-cell-center-v1' as const;

export type WorkDocument = Readonly<{
  workId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
  catalogVersion: number;
  anchorConvention: 'first-cell-center-v1';
  board: BoardSpec;
  workRev: number;
  blocks: readonly BlockRecord[];
}>;

export type ResumePrefs = Readonly<{
  camera: { target: Vec3; azimuth: number; elevation: number; distance: number };
  material: { typeId: string; colorId: string; rotationQuarterTurns: Quarter };
  mode: 'place' | 'edit' | 'observe';
  selectedBlockId: string | null;
  tray: { category: string; page: number };
}>;

export type ShapeDefinition = Readonly<{
  typeId: string;
  size: Vec3;
  vertices: readonly Vec3[];
  faces: readonly (readonly number[])[];
  bottom: readonly Vec3[];
  top: readonly Vec3[];
  renderAssetKey: string;
}>;

export interface Clock {
  now(): number;
  set(delayMs: number, run: () => void): unknown;
  clear(id: unknown): void;
}
