import type { CreateOutcome, DeleteOutcome, LibraryEntry, OpenOutcome } from '../application/library.js';
import type { SaveStatus } from '../application/autosave.js';
import type { WorkEvent } from '../application/works.js';
import type { ResumePrefs } from '../domain/types.js';
import type { EditRequest, EditResult } from '../ports/protocol.js';
import type { Lease, OpenWorkState } from '../ports/session.js';

/**
 * 根页面壳只依赖这一个注入端口；真正装配 Works/Autosave/Library 与
 * block-runtime UTS 会话的原生适配由 T10 运行时在 App 启动后安装。
 *
 * H5/type-check 不直接 import UTS，因此未安装时页面如实显示“本机运行时未连接”，
 * 不伪造作品列表或编辑成功。
 */
export type ShellEditAction = Readonly<{
  kind: 'Recolor' | 'Rotate' | 'Remove' | 'Undo' | 'Redo';
  blockId?: string;
  colorId?: string;
}>;

export type ShellRuntime = Readonly<{
  list(): Promise<readonly LibraryEntry[]>;
  create(): Promise<CreateOutcome>;
  open(workId: string): Promise<OpenOutcome>;
  deleteConfirmed(workId: string, requestId: string): Promise<DeleteOutcome>;
  state(workId: string): OpenWorkState;
  lease(): Lease;
  viewEpoch(): number;
  modeEpoch(workId: string): number;
  updatePrefs(workId: string, patch: Partial<ResumePrefs>): Promise<EditResult>;
  edit(workId: string, action: ShellEditAction): Promise<EditResult>;
  submitSceneRequest(workId: string, request: EditRequest): Promise<EditResult>;
  flush(workId: string): Promise<void>;
  leave(workId: string): Promise<void>;
  subscribe(listener: (event: WorkEvent) => void): () => void;
  subscribeSave(listener: (workId: string, status: SaveStatus) => void): () => void;
}>;

let installed: ShellRuntime | null = null;

export function installShellRuntime(runtime: ShellRuntime | null): void {
  installed = runtime;
}

export function shellRuntime(): ShellRuntime | null {
  return installed;
}
