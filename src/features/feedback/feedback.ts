/**
 * 反馈只订阅“新的 accepted operationId”：
 * - 相同 operationId 重复送达（桥重放/重复回调）只反馈一次；
 * - prefs/noop/取消/rejected 一律无成功反馈；
 * - 静音只去掉声音，视觉结果与预览仍完整；
 * - 减弱动效只关闭非必要运动，不隐藏结果/选中/层标记。
 *
 * 本阶段没有正式音频素材：声音端口为可选占位，正式素材留 T16。
 */

export type AppSettings = Readonly<{
  sound: boolean;
  reduceMotion: boolean;
  /** 默认不震动；首版不主动调用振动。 */
  vibrate: boolean;
}>;

export const DEFAULT_SETTINGS: AppSettings = {
  sound: true,
  reduceMotion: false,
  vibrate: false,
};

export type FeedbackInput =
  | Readonly<{ kind: 'accepted'; operationId: string; result: { status: 'accepted'; workRev?: number } }>
  | Readonly<{ kind: 'prefs'; workId: string; prefsSeq: number }>
  | Readonly<{ kind: 'noop'; operationId?: string }>
  | Readonly<{ kind: 'rejected'; operationId?: string }>;

export type FeedbackEvent = Readonly<{
  kind: 'accepted';
  operationId: string;
  workRev: number;
  /** 本次是否请求声音（静音时为 false，但视觉仍发出）。 */
  sound: boolean;
  /** 是否允许非必要动效。 */
  motion: boolean;
  reduceMotion: boolean;
}>;

export type FeedbackSink = Readonly<{
  /** 无声音环境也必须调用的最小视觉反馈。 */
  visual: (event: FeedbackEvent) => void;
  /** 可选声音端口；正式素材在 T16 接入。 */
  sound?: (operationId: string) => void;
}>;

export type FeedbackOptions = Readonly<{
  sink: FeedbackSink;
  settings?: AppSettings;
}>;

export class Feedback {
  private readonly sink: FeedbackSink;
  private settingsValue: AppSettings;
  private readonly seen = new Set<string>();

  constructor(options: FeedbackOptions) {
    this.sink = options.sink;
    this.settingsValue = options.settings ?? DEFAULT_SETTINGS;
  }

  get settings(): AppSettings {
    return this.settingsValue;
  }

  get seenCount(): number {
    return this.seen.size;
  }

  setSettings(patch: Partial<AppSettings>): AppSettings {
    this.settingsValue = { ...this.settingsValue, ...patch };
    return this.settingsValue;
  }

  /** 返回 true 表示本次确实发出了反馈。 */
  handle(input: FeedbackInput): boolean {
    if (input.kind !== 'accepted') return false;
    const operationId = input.operationId;
    if (this.seen.has(operationId)) return false;
    this.seen.add(operationId);

    const sound = this.settingsValue.sound;
    const reduceMotion = this.settingsValue.reduceMotion;
    const event: FeedbackEvent = {
      kind: 'accepted',
      operationId,
      workRev: typeof input.result.workRev === 'number' ? input.result.workRev : 0,
      sound,
      motion: !reduceMotion,
      reduceMotion,
    };
    // 视觉反馈与静音/减弱动效设置解耦：静音仍保留完整视觉。
    this.sink.visual(event);
    if (sound && this.sink.sound) this.sink.sound(operationId);
    return true;
  }

  reset(): void {
    this.seen.clear();
  }
}

export type SettingsListener = (settings: AppSettings) => void;

/** 应用级声音/减弱动效设置；SettingsPanel 只改这里，不直接碰作品/历史。 */
export class SettingsStore {
  private value: AppSettings = DEFAULT_SETTINGS;
  private readonly listeners = new Set<SettingsListener>();

  get(): AppSettings {
    return this.value;
  }

  set(patch: Partial<AppSettings>): AppSettings {
    this.value = { ...this.value, ...patch };
    for (const listener of [...this.listeners]) listener(this.value);
    return this.value;
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const appSettings = new SettingsStore();
