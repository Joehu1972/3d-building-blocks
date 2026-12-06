/**
 * 本地音效适配器（T16）：只装载包内自制 WAV，不依赖远端 URL/CDN。
 * 逻辑侧 Feedback 只发“是否声音 + 计划”，播放与清理集中在这里。
 * 真机音频焦点/静音键行为仍需 T17 回归取证；本文件不声称已真机验证。
 */
export type LocalAudioSink = Readonly<{
  playPlace(): void;
  playCompanion(): void;
  dispose(): void;
}>;

type AudioHandle = {
  src: string;
  volume: number;
  play(): void;
  stop(): void;
  seek(position: number): void;
  destroy(): void;
};

const PLACE_SRC = '/static/game/audio/place.wav';
const COMPANION_SRC = '/static/game/audio/companion.wav';

function replay(handle: AudioHandle): void {
  try {
    handle.stop();
  } catch {
    // 部分宿主在未播放时 stop 会抛错，忽略后继续尝试重播。
  }
  try {
    handle.seek(0);
  } catch {
    // 不支持 seek 时依赖 stop/play 重新开始。
  }
  try {
    handle.play();
  } catch {
    // 无音频设备/焦点被占用时不阻塞视觉反馈。
  }
}

export function createLocalAudioSink(): LocalAudioSink {
  const factory = (
    uni as unknown as { createInnerAudioContext?: () => AudioHandle }
  ).createInnerAudioContext;
  if (typeof factory !== 'function') {
    return { playPlace: () => undefined, playCompanion: () => undefined, dispose: () => undefined };
  }

  let place: AudioHandle | null = null;
  let companion: AudioHandle | null = null;
  try {
    place = factory();
    place.src = PLACE_SRC;
    place.volume = 0.45;
    companion = factory();
    companion.src = COMPANION_SRC;
    companion.volume = 0.35;
  } catch {
    place = null;
    companion = null;
  }

  return {
    playPlace: () => {
      if (place) replay(place);
    },
    playCompanion: () => {
      if (companion) replay(companion);
    },
    dispose: () => {
      for (const handle of [place, companion]) {
        if (!handle) continue;
        try {
          handle.stop();
        } catch {
          // 已停止时忽略。
        }
        try {
          handle.destroy();
        } catch {
          // 宿主可能不支持显式销毁。
        }
      }
      place = null;
      companion = null;
    },
  };
}
