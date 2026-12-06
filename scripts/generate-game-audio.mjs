import { mkdir, writeFile } from 'node:fs/promises';

/**
 * T16 本地音效生成器（可重复）：不依赖任何远程素材或音频库。
 * - place.wav：160ms 轻柔落位音（120–200ms 区间内）；
 * - companion.wav：约 280ms 伙伴反应双音（<1s）。
 * 修改本脚本后重新运行即可再生成同字节文件（固定采样率/包络）。
 */
const SAMPLE_RATE = 22050;

function envelope(t, duration, attack = 0.012, release = 0.06) {
  if (t < attack) return t / attack;
  const remaining = duration - t;
  if (remaining < release) return Math.max(0, remaining / release);
  return 1;
}

function tone(frequency, t) {
  return Math.sin(2 * Math.PI * frequency * t);
}

function renderWav(durationSeconds, sampleAt) {
  const total = Math.round(SAMPLE_RATE * durationSeconds);
  const data = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    const value = Math.max(-1, Math.min(1, sampleAt(t, durationSeconds)));
    data.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const placeDuration = 0.16;
const place = renderWav(placeDuration, (t, duration) => {
  const glide = 620 + (880 - 620) * (t / duration);
  return 0.32 * envelope(t, duration) * tone(glide, t);
});

const companionDuration = 0.28;
const companion = renderWav(companionDuration, (t) => {
  const first = t < 0.1 ? 0.22 * envelope(t, 0.12, 0.008, 0.04) * tone(523.25, t) : 0;
  const secondStart = t >= 0.12 ? t - 0.12 : -1;
  const second =
    secondStart >= 0 && secondStart < 0.14
      ? 0.2 * envelope(secondStart, 0.14, 0.008, 0.05) * tone(783.99, secondStart)
      : 0;
  return first + second;
});

await mkdir('src/static/game/audio', { recursive: true });
await writeFile('src/static/game/audio/place.wav', place);
await writeFile('src/static/game/audio/companion.wav', companion);
console.log(`[game-audio] place.wav ${place.length} bytes, companion.wav ${companion.length} bytes`);
