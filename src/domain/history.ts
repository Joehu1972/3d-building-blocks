import type { EditCommand, HistoryState } from './commands.js';

/** 每作品最多 100 条历史；超出时丢弃最老命令，不改变当前作品。 */
export const HISTORY_LIMIT = 100;

export type HistoryStep = Readonly<{ state: HistoryState; command: EditCommand }>;

export const History = {
  empty(): HistoryState {
    return { commands: [], cursor: 0 };
  },

  /**
   * 先取已应用前缀再 append：新编辑只截断本作品的重做分支。
   * 超过 100 条移除最老项，cursor 指向末尾。
   */
  append(state: HistoryState, command: EditCommand): HistoryState {
    const applied = state.commands.slice(0, state.cursor);
    const commands = [...applied, command];
    const trimmed = commands.length > HISTORY_LIMIT ? commands.slice(commands.length - HISTORY_LIMIT) : commands;
    return { commands: trimmed, cursor: trimmed.length };
  },

  canUndo(state: HistoryState): boolean {
    return state.cursor > 0;
  },

  canRedo(state: HistoryState): boolean {
    return state.cursor < state.commands.length;
  },

  /** 返回需要应用 before 的完整命令，并把游标向前移一格。 */
  undo(state: HistoryState): HistoryStep | null {
    if (state.cursor <= 0) return null;
    return {
      state: { commands: state.commands, cursor: state.cursor - 1 },
      command: state.commands[state.cursor - 1],
    };
  },

  /** 返回需要应用 after 的完整命令，并把游标向后移一格。 */
  redo(state: HistoryState): HistoryStep | null {
    if (state.cursor >= state.commands.length) return null;
    return {
      state: { commands: state.commands, cursor: state.cursor + 1 },
      command: state.commands[state.cursor],
    };
  },
};
