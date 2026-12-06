import { Works } from '../../.test-build/src/application/works.js';

function clone(value) {
  return structuredClone(value);
}

class FakeNative {
  constructor() {
    this.generation = 1;
    this.processSessionId = 'p1';
    this.authorityEpoch = 1;
    this.checkpoints = new Map();
    this.results = new Map();
    this.failNextCheckpoint = false;
  }

  get lease() {
    return { processSessionId: this.processSessionId, authorityEpoch: this.authorityEpoch };
  }

  async acquire() {
    return { lease: this.lease, works: [...this.checkpoints.values()].map(clone) };
  }

  async checkpoint(lease, state, request, result) {
    if (
      lease.processSessionId !== this.processSessionId ||
      lease.authorityEpoch !== this.authorityEpoch
    ) {
      throw new Error('stale lease');
    }
    if (this.failNextCheckpoint) {
      this.failNextCheckpoint = false;
      throw new Error('checkpoint failed');
    }
    this.checkpoints.set(state.document.workId, clone(state));
    if (request && typeof request.requestId === 'string') {
      this.results.set(this.resultKey(state.document.workId, request.requestId), clone(result));
    }
  }

  async query(lease, workId, requestId) {
    if (
      lease.processSessionId !== this.processSessionId ||
      lease.authorityEpoch !== this.authorityEpoch
    ) {
      return 'expired';
    }
    const found = this.results.get(this.resultKey(workId, requestId));
    return found === undefined ? 'unknown' : clone(found);
  }

  resultKey(workId, requestId) {
    return `${this.processSessionId}:${this.authorityEpoch}:${workId}:${requestId}`;
  }

  /** 模拟同一原生进程内逻辑运行时重建：保留检查点，只提升权威代次。 */
  rebuildSameProcess() {
    this.authorityEpoch += 1;
    return this.lease;
  }

  /** 模拟宿主进程消失：内存检查点与结果全部消失，换新 processSessionId。 */
  restartProcess() {
    this.generation += 1;
    this.processSessionId = `p${this.generation}`;
    this.authorityEpoch = 1;
    this.checkpoints.clear();
    this.results.clear();
    return this.lease;
  }
}

function fakeClock() {
  let now = Date.UTC(2026, 11, 7);
  return {
    now: () => now,
    set: () => 0,
    clear: () => {},
    advance: (ms) => {
      now += ms;
      return now;
    },
  };
}

/**
 * 受控测试设施：先 acquire 并逐个 Works.open，再返回请求构造器与原生假实现。
 * 首次 load 由 documents 克隆并计数，任何测试都不共享可变对象。
 */
export async function makeHarness(documents, options = {}) {
  const native = new FakeNative();
  const disk = new Map(documents.map((document) => [document.workId, clone(document)]));
  let diskReads = 0;
  const load = async (workId) => {
    diskReads += 1;
    const found = disk.get(workId);
    if (!found) throw new Error(`no disk document for ${workId}`);
    return clone(found);
  };

  const clock = options.clock ?? fakeClock();
  const works = new Works({ session: native, load, clock });
  await works.acquire();
  for (const document of documents) {
    const existing = native.checkpoints.has(document.workId);
    if (!existing) await works.open(document.workId);
  }

  let operationSeq = 0;
  let requestSeq = 0;

  const envelope = (workId, overrides = {}) => {
    requestSeq += 1;
    return {
      protocolVersion: 1,
      processSessionId: native.processSessionId,
      authorityEpoch: native.authorityEpoch,
      viewEpoch: 1,
      workId,
      requestId: `req-${requestSeq}`,
      modeEpoch: 1,
      messageSeq: requestSeq,
      ...overrides,
    };
  };

  const request = (workId, intent, overrides = {}) => {
    operationSeq += 1;
    const base = envelope(workId, overrides);
    return {
      ...base,
      operationId: `op-${requestSeq}`,
      operationSeq,
      expectedWorkRev: works.state(workId).document.workRev,
      intent,
      candidateId: `cand-${requestSeq}`,
      ...overrides,
    };
  };

  const mutation = (workId, overrides = {}) => {
    operationSeq += 1;
    const base = envelope(workId, overrides);
    return {
      ...base,
      operationId: `op-${requestSeq}`,
      operationSeq,
      expectedWorkRev: works.state(workId).document.workRev,
      ...overrides,
    };
  };

  const harness = { works, native, request, mutation, envelope, clock };
  Object.defineProperty(harness, 'diskReads', {
    enumerable: true,
    get: () => diskReads,
  });
  return harness;
}
