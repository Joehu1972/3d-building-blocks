import type { BlockRecord, WorkDocument } from './types.js';

/**
 * 一次物理编辑的精确前后差量：保存完整块值，不保存“再转一次”函数，
 * 不把数组下标当身份。before/after 为 null 分别表示新增/删除。
 * operationId 是一次物理操作，committedRev 是它最终提交的 workRev。
 */
export type EditCommand = Readonly<{
  operationId: string;
  workId: string;
  kind: 'add' | 'move' | 'rotate' | 'recolor' | 'remove';
  blockId: string;
  before: BlockRecord | null;
  after: BlockRecord | null;
  committedRev: number;
}>;

/** cursor 表示已应用的命令数：commands[0..cursor-1] 已应用，其余为可重做分支。 */
export type HistoryState = Readonly<{ commands: readonly EditCommand[]; cursor: number }>;

export type ApplyProblem = Readonly<{ status: 'inconsistent'; reason: string }>;

export type ApplyOutcome =
  | Readonly<{ status: 'applied'; blocks: readonly BlockRecord[] }>
  | ApplyProblem;

export function sameBlockRecord(a: BlockRecord | null, b: BlockRecord | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.blockId === b.blockId &&
    a.typeId === b.typeId &&
    a.colorId === b.colorId &&
    a.x === b.x &&
    a.y === b.y &&
    a.z === b.z &&
    a.rotationQuarterTurns === b.rotationQuarterTurns
  );
}

function replaceBlocks(
  blocks: readonly BlockRecord[],
  blockId: string,
  next: BlockRecord | null
): readonly BlockRecord[] {
  if (next === null) return blocks.filter((block) => block.blockId !== blockId);
  if (!blocks.some((block) => block.blockId === blockId)) return [...blocks, next];
  return blocks.map((block) => (block.blockId === blockId ? next : block));
}

/**
 * 撤销应用命令的 before，重做应用命令的 after。
 * 先核对当前块等于期望值（撤销期望 after，重做期望 before），不符返回一致性错误，
 * 不“随手修好”历史。
 */
export function applyEditCommand(
  document: WorkDocument,
  command: EditCommand,
  direction: 'undo' | 'redo'
): ApplyOutcome {
  const expected = direction === 'undo' ? command.after : command.before;
  const next = direction === 'undo' ? command.before : command.after;
  const current = document.blocks.find((block) => block.blockId === command.blockId) ?? null;
  if (!sameBlockRecord(current, expected)) {
    return { status: 'inconsistent', reason: `block ${command.blockId} does not match expected ${direction} state` };
  }
  return { status: 'applied', blocks: replaceBlocks(document.blocks, command.blockId, next) };
}
