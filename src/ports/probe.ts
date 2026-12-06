/**
 * T02 原生探针契约（逻辑侧 TypeScript 镜像）。
 *
 * 与 `src/uni_modules/block-runtime/utssdk/interface.uts` 同名同义：
 * `NativeProbe` 字段顺序固定；`ProbePort` 是逻辑侧调用原生插件的四种原语。
 * UTS 的真实回调/Promise 形态、插件编译与真机行为尚未取证，见
 * `docs/validation/native-spike.md`。本文件不得被当作“原生已可用”的证据。
 */
export type NativeProbe = Readonly<{
  processSessionId: string;
  authorityEpoch: number;
  hostPid: number;
  filesDirAvailable: boolean;
  durableWriteReadOk: boolean;
}>;

export type ProbeWriteResult = Readonly<{
  sha256: string;
  synced: boolean;
  replaced: boolean;
}>;

export type ProbePort = Readonly<{
  acquireProbe(): Promise<NativeProbe>;
  putMemoryProbe(key: string, value: string): Promise<void>;
  getMemoryProbe(key: string): Promise<string | null>;
  writeReadProbe(payload: string): Promise<ProbeWriteResult>;
}>;
