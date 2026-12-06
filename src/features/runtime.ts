import type { CreateOutcome, DeleteOutcome, LibraryEntry, OpenOutcome } from '../application/library.js';
import type { SaveStatus } from '../application/autosave.js';
import type { WorkEvent } from '../application/works.js';
import type { ResumePrefs } from '../domain/types.js';
import type { EditRequest, EditResult } from '../ports/protocol.js';
import type { Lease, OpenWorkState } from '../ports/session.js';
import type { SessionBackendDescriptor } from './session-backend.js';

/**
 * 根页面壳只依赖这一个注入端口；真正装配 Works/Autosave/Library 与
 * block-runtime UTS 会话的适配在 `runtime-assembly.ts` 中完成，并由应用启动层安装。
 *
 * H5/type-check 不直接 import UTS；没有原生插件时装配内存 Session，
 * 但 `describe()` 必须如实返回降级状态，页面不能把它显示成原生 G0 通过。
 */
export type RuntimeStorageKind = 'native' | 'memory' | 'unavailable';

/** 存储状态的唯一文案来源：装配层与启动层都用它，避免“显示原生、实际内存”。 */
export function storageKindLabel(kind: RuntimeStorageKind): string {
  if (kind === 'native') return '原生双代文件';
  if (kind === 'memory') return '内存（降级，非原生 G0）';
  return '存储不可用';
}

export type RuntimeStatus = Readonly<{
  session: SessionBackendDescriptor;
  storage: RuntimeStorageKind;
  /** 与 `storage` 对应的可展示文案（原生双代文件 / 内存降级 / 不可用）。 */
  storageLabel: string;
  ready: boolean;
  error: string | null;
}>;
export type ShellEditAction = Readonly<{
  kind: 'Recolor' | 'Rotate' | 'Remove' | 'Undo' | 'Redo';
  blockId?: string;
  colorId?: string;
}>;

export type ShellRuntime = Readonly<{
  /** 当前装配状态：原生/内存 Session 与存储后端，必须在 UI 上区分。 */
  describe(): RuntimeStatus;
  /** 逻辑运行时初始化（Works.acquire）完成；失败时 reject 且状态带 error。 */
  whenReady(): Promise<void>;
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
