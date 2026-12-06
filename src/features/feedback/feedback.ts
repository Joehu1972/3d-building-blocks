/**
 * 反馈只订阅“新的 accepted operationId”：
 * - 相同 operationId 重复送达（桥重放/重复回调）只反馈一次；
 * - prefs/noop/取消/rejected 一律无成功反馈；
 * - 静音只去掉声音，视觉结果与预览仍完整；
 * - 减弱动效只关闭非必要运动，不隐藏结果/选中/层标记；
 * - 低质量只影响装饰/阴影/分辨率，不影响预览、结果、层标记与触点。
 *
 * T16 接入本地自制音效：落位音效 120–200ms，伙伴反应 <1s，
 * 连续 accepted 之间留最小间隙才再次触发伙伴反应。
 */

export type QualityLevel = 'high' | 'low';

export type AppSettings = Readonly<{
  sound: boolean;
  reduceMotion: boolean;
  /** 默认不震动；首版不主动调用振动。 */
  vibrate: boolean;
  /** 低质量只减装饰/阴影/渲染分辨率，不减规则/触点/轮廓。 */
  quality: QualityLevel;
}>;

export const DEFAULT_SETTINGS: AppSettings = {
  sound: true,
  reduceMotion: false,
  vibrate: false,
  quality: 'high',
};

/** 落位音效时长区间（毫秒）；assets.test.mjs 会解析 WAV 验证。 */
export const PLACE_SOUND_MIN_MS = 120;
export const PLACE_SOUND_MAX_MS = 200;
/** 实际播放的落位音效时长；位于 120–200ms 区间内。 */
export const PLACE_SOUND_DURATION_MS = 160;
/** 伙伴反应必须在 1s 内出现。 */
export const COMPANION_REACTION_MAX_MS = 1000;
/** 连续 accepted 编辑的最小间隙；间隙内不重复触发伙伴反应。 */
export const COMPANION_GAP_MS = 350;
/** 伙伴反应的延迟（视觉/音效），仍远小于 1s。 */
export const COMPANION_DELAY_MS = 220;

export type FeedbackPlan = Readonly<{
  sound: boolean;
  /** 静音时仍为 true：视觉反馈与声音开关解耦。 */
  visual: true;
  motion: boolean;
  bounce: boolean;
  preview: boolean;
  resultMarker: boolean;
  layerMarker: boolean;
  companion: boolean;
  companionDelayMs: number;
  soundDurationMs: number;
  /** 非必要动画；reduceMotion 时为空数组。 */
  animations: readonly string[];
  quality: QualityLevel;
}>;

/**
 * 纯反馈计划：决定一次 accepted 编辑播放什么、保留什么。
 * 不读写作品/历史，也不判断操作是否真的被接受（由 Works/桥保证）。
 */
export function planFeedback(
  settings: AppSettings,
  lastAcceptedAt: number | null,
  now: number
): FeedbackPlan {
  const reduceMotion = settings.reduceMotion === true;
  const quality: QualityLevel = settings.quality === 'low' ? 'low' : 'high';
  const safeNow = Number.isFinite(now) ? now : 0;
  const gapOk =
    lastAcceptedAt === null ||
    !Number.isFinite(lastAcceptedAt) ||
    safeNow - lastAcceptedAt >= COMPANION_GAP_MS;
  return {
    sound: settings.sound === true,
    visual: true,
    motion: !reduceMotion,
    bounce: !reduceMotion,
    preview: true,
    resultMarker: true,
    layerMarker: true,
    companion: gapOk,
    companionDelayMs: Math.min(COMPANION_DELAY_MS, COMPANION_REACTION_MAX_MS - 1),
    soundDurationMs: PLACE_SOUND_DURATION_MS,
    animations: reduceMotion ? [] : ['place-settle', 'companion-bounce'],
    quality,
  };
}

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
  companion: boolean;
  companionDelayMs: number;
  soundDurationMs: number;
  preview: boolean;
  resultMarker: boolean;
  layerMarker: boolean;
  bounce: boolean;
  animations: readonly string[];
  quality: QualityLevel;
}>;

export type FeedbackSink = Readonly<{
  /** 无声音环境也必须调用的最小视觉反馈。 */
  visual: (event: FeedbackEvent) => void;
  /** 本地音效端口；正式素材为 src/static/game/audio 下的自制 WAV。 */
  sound?: (operationId: string, plan: FeedbackPlan) => void;
}>;

export type FeedbackOptions = Readonly<{
  sink: FeedbackSink;
  settings?: AppSettings;
  /** 可注入时钟，仅用于伙伴反应间隙判定；不影响作品修订。 */
  now?: () => number;
}>;

export class Feedback {
  private readonly sink: FeedbackSink;
  private settingsValue: AppSettings;
  private readonly seen = new Set<string>();
  private lastAcceptedAt: number | null = null;
  private readonly now: () => number;

  constructor(options: FeedbackOptions) {
    this.sink = options.sink;
    this.settingsValue = options.settings ?? DEFAULT_SETTINGS;
    this.now = options.now ?? (() => Date.now());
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

    const now = this.now();
    const plan = planFeedback(this.settingsValue, this.lastAcceptedAt, now);
    this.lastAcceptedAt = now;
    const event: FeedbackEvent = {
      kind: 'accepted',
      operationId,
      workRev: typeof input.result.workRev === 'number' ? input.result.workRev : 0,
      sound: plan.sound,
      motion: plan.motion,
      reduceMotion: !plan.motion,
      companion: plan.companion,
      companionDelayMs: plan.companionDelayMs,
      soundDurationMs: plan.soundDurationMs,
      preview: plan.preview,
      resultMarker: plan.resultMarker,
      layerMarker: plan.layerMarker,
      bounce: plan.bounce,
      animations: plan.animations,
      quality: plan.quality,
    };
    // 视觉反馈与静音/减弱动效设置解耦：静音仍保留完整视觉。
    this.sink.visual(event);
    if (plan.sound && this.sink.sound) this.sink.sound(operationId, plan);
    return true;
  }

  reset(): void {
    this.seen.clear();
    this.lastAcceptedAt = null;
  }
}

export type SettingsListener = (settings: AppSettings) => void;

/** 应用级声音/减弱动效/质量设置；SettingsPanel 只改这里，不直接碰作品/历史。 */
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
