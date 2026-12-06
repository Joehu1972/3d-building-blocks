import type { BoardSpec } from '../../domain/types.js';

/**
 * T16 固定装饰数据（纯模块，不导入 Three/DOM/作品状态）。
 *
 * 约束：所有装饰中心都在 32×32 可搭建边界之外，不占可搭建格、不提供隐形支撑、
 * 不发强制任务；场景层只按这些数据摆放视觉对象，规则/碰撞/存档完全不读取本模块。
 */
export type IslandDecorKind = 'tree' | 'rock' | 'flower' | 'bear';

export type IslandDecor = Readonly<{
  kind: IslandDecorKind;
  x: number;
  z: number;
  /** 仅渲染用的 sRGB 数值；不属于目录颜色，也不进入存档。 */
  color: number;
}>;

const MARGIN = 2.6;

/** 固定装饰位置：四棵树/两块石头/三朵花/一只小熊，全部位于场地外。 */
export function islandDecor(board: BoardSpec): readonly IslandDecor[] {
  return [
    { kind: 'tree', x: -MARGIN, z: -MARGIN, color: 0x6fae6a },
    { kind: 'tree', x: board.width + MARGIN, z: -MARGIN, color: 0x6fae6a },
    { kind: 'tree', x: -MARGIN, z: board.depth + MARGIN, color: 0x6fae6a },
    { kind: 'tree', x: board.width + MARGIN, z: board.depth + MARGIN, color: 0x6fae6a },
    { kind: 'rock', x: board.width + MARGIN, z: board.depth * 0.5, color: 0x949aa2 },
    { kind: 'rock', x: -2.4, z: board.depth * 0.55, color: 0x949aa2 },
    { kind: 'flower', x: -1.6, z: board.depth * 0.32, color: 0xf47f77 },
    { kind: 'flower', x: board.width + 1.7, z: board.depth * 0.72, color: 0xf4cd58 },
    { kind: 'flower', x: board.width * 0.5, z: -1.8, color: 0xb4a0ce },
    { kind: 'bear', x: board.width * 0.5, z: board.depth + MARGIN, color: 0xc9946a },
  ];
}

/**
 * 可搭建格为 x∈[0,width]、z∈[0,depth] 的整数格；装饰中心至少在边界外 0.5 格，
 * 因而不会占据任何可搭建格，也不会被规则误当作支撑。
 */
export function isOutsideBuildable(decor: IslandDecor, board: BoardSpec): boolean {
  return (
    decor.x <= -0.5 ||
    decor.x >= board.width + 0.5 ||
    decor.z <= -0.5 ||
    decor.z >= board.depth + 0.5
  );
}
