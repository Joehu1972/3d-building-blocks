import type { HashPort } from '../../ports/repository.js';

/**
 * 逻辑侧 SHA-256（T10 完整性校验注入端口）。
 *
 * 为什么需要纯 JS 实现：`interface.uts` 只暴露可靠的写读/提交原语，没有导出
 * 独立摘要函数；计划要求不能假设逻辑运行时存在浏览器 `crypto.subtle`。
 * 这里的实现只用于 checksum/expectedSha256 的完整性校验（不是安全边界），
 * 且原生 `storageCommitGeneration` 会按 payload 字节复算并读回校验，
 * 因此逻辑侧摘要若有偏差只会让提交失败，不会把坏档标成已保存。
 *
 * 取值优先级：可用 `crypto.subtle` 时优先使用，否则回退到本文件的纯 JS 实现。
 * Node 测试用已知向量与 Node crypto 对拍；真机 UTS 调用面仍未编译/未验证。
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotateRight(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function toHex(words: Uint32Array): string {
  let hex = '';
  for (let i = 0; i < words.length; i += 1) {
    hex += words[i].toString(16).padStart(8, '0');
  }
  return hex;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/** 纯 JS SHA-256；输入任意字节，输出小写 64 位十六进制。 */
export function jsSha256Hex(bytes: Uint8Array): string {
  const bitLength = bytes.length * 8;
  const blocks = ((bytes.length + 8) >> 6) + 1;
  const buffer = new Uint8Array(blocks * 64);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(buffer.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(buffer.length - 4, bitLength >>> 0);

  const state = H0.slice();
  const schedule = new Uint32Array(64);

  for (let offset = 0; offset < buffer.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      schedule[i] = view.getUint32(offset + i * 4);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotateRight(schedule[i - 15], 7) ^ rotateRight(schedule[i - 15], 18) ^ (schedule[i - 15] >>> 3);
      const s1 = rotateRight(schedule[i - 2], 17) ^ rotateRight(schedule[i - 2], 19) ^ (schedule[i - 2] >>> 10);
      schedule[i] = (schedule[i - 16] + s0 + schedule[i - 7] + s1) >>> 0;
    }

    let a = state[0];
    let b = state[1];
    let c = state[2];
    let d = state[3];
    let e = state[4];
    let f = state[5];
    let g = state[6];
    let h = state[7];

    for (let i = 0; i < 64; i += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = (h + sum1 + choose + K[i] + schedule[i]) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sum0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
    state[4] = (state[4] + e) >>> 0;
    state[5] = (state[5] + f) >>> 0;
    state[6] = (state[6] + g) >>> 0;
    state[7] = (state[7] + h) >>> 0;
  }

  return toHex(state);
}

/** 生产注入：有 WebCrypto 用 WebCrypto，否则纯 JS；两条路径输出同一小写十六进制。 */
export function createHashPort(): HashPort {
  const subtle = (globalThis as { crypto?: { subtle?: { digest?: unknown } } }).crypto?.subtle;
  const digest = subtle?.digest;
  if (typeof digest === 'function') {
    const cryptoSubtle = subtle as {
      digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
    };
    return {
      async sha256(bytes: Uint8Array): Promise<string> {
        try {
          const buffer = await cryptoSubtle.digest('SHA-256', bytes);
          return bytesToHex(new Uint8Array(buffer));
        } catch {
          return jsSha256Hex(bytes);
        }
      },
    };
  }
  return {
    async sha256(bytes: Uint8Array): Promise<string> {
      return jsSha256Hex(bytes);
    },
  };
}
