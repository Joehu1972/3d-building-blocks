import type { ShapeDefinition, Vec3 } from './types.js';

/**
 * 目录版本与文档 schemaVersion 分开演进。锚点/几何变更必须提升版本并迁移，
 * 不得静默重新解释旧存档。
 */
export const CATALOG_VERSION = 1;

export type ColorDefinition = Readonly<{ colorId: string; srgb: string }>;

/**
 * 12 种形状的顺序是稳定契约：渲染、规则、拾取和存档校验共用同一份目录。
 * size 顺序固定为 [宽, 高, 深]。
 */
const BOX_FACES: readonly (readonly number[])[] = [
  [0, 1, 3, 2], // 底面 -y
  [4, 6, 7, 5], // 顶面 +y
  [0, 4, 5, 1], // z 小端 -z
  [2, 3, 7, 6], // z 大端 +z
  [0, 2, 6, 4], // x 小端 -x
  [1, 5, 7, 3], // x 大端 +x
];

function boxVertices(w: number, h: number, d: number): readonly Vec3[] {
  return [
    [-0.5, 0, -0.5],
    [w - 0.5, 0, -0.5],
    [-0.5, 0, d - 0.5],
    [w - 0.5, 0, d - 0.5],
    [-0.5, h, -0.5],
    [w - 0.5, h, -0.5],
    [-0.5, h, d - 0.5],
    [w - 0.5, h, d - 0.5],
  ];
}

/** 底/顶接点使用整数局部格：底 [i,0,j]，顶 [i,h,j]。 */
function contactGrid(w: number, d: number, y: number): readonly Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < w; i += 1) {
    for (let j = 0; j < d; j += 1) {
      points.push([i, y, j]);
    }
  }
  return points;
}

function boxShape(typeId: string, w: number, h: number, d: number): ShapeDefinition {
  return {
    typeId,
    size: [w, h, d],
    vertices: boxVertices(w, h, d),
    faces: BOX_FACES,
    bottom: contactGrid(w, d, 0),
    top: contactGrid(w, d, h),
    renderAssetKey: `block/${typeId}`,
  };
}

/** 屋顶固定沿局部 +z 升高；斜面没有顶接点，所以 top 为空。 */
function roofShape(typeId: string, w: number, d: number): ShapeDefinition {
  const h = 1;
  return {
    typeId,
    size: [w, h, d],
    vertices: [
      [-0.5, 0, -0.5],
      [w - 0.5, 0, -0.5],
      [-0.5, 0, d - 0.5],
      [w - 0.5, 0, d - 0.5],
      [-0.5, h, d - 0.5],
      [w - 0.5, h, d - 0.5],
    ],
    faces: [
      [0, 1, 3, 2],
      [2, 3, 5, 4],
      [0, 2, 4],
      [1, 5, 3],
      [0, 4, 5, 1],
    ],
    bottom: contactGrid(w, d, 0),
    top: [],
    renderAssetKey: `block/${typeId}`,
  };
}

export const CATALOG: readonly ShapeDefinition[] = [
  boxShape('brick-1x1', 1, 1, 1),
  boxShape('brick-1x2', 1, 1, 2),
  boxShape('brick-1x3', 1, 1, 3),
  boxShape('brick-1x4', 1, 1, 4),
  boxShape('brick-2x2', 2, 1, 2),
  boxShape('brick-2x3', 2, 1, 3),
  boxShape('brick-2x4', 2, 1, 4),
  boxShape('tall-1x1', 1, 2, 1),
  boxShape('tall-1x2', 1, 2, 2),
  boxShape('tall-2x2', 2, 2, 2),
  roofShape('roof-1x2', 1, 2),
  roofShape('roof-2x2', 2, 2),
];

export const COLORS: readonly ColorDefinition[] = [
  { colorId: 'cream', srgb: '#FFF2D6' },
  { colorId: 'coral', srgb: '#F47F77' },
  { colorId: 'sun', srgb: '#F4CD58' },
  { colorId: 'apricot', srgb: '#EFA574' },
  { colorId: 'leaf', srgb: '#81AB70' },
  { colorId: 'mint', srgb: '#9ACDB4' },
  { colorId: 'sky', srgb: '#83BBDD' },
  { colorId: 'lilac', srgb: '#B4A0CE' },
];

const SHAPE_INDEX: ReadonlyMap<string, ShapeDefinition> = new Map(
  CATALOG.map((shape) => [shape.typeId, shape])
);

const COLOR_INDEX: ReadonlyMap<string, ColorDefinition> = new Map(
  COLORS.map((color) => [color.colorId, color])
);

export function shapeById(typeId: string): ShapeDefinition | undefined {
  return SHAPE_INDEX.get(typeId);
}

export function colorById(colorId: string): ColorDefinition | undefined {
  return COLOR_INDEX.get(colorId);
}
