import { createHash } from 'node:crypto';
import { Works } from '../../.test-build/src/application/works.js';

function clone(value) {
  return structuredClone(value);
}

/** Node 侧摘要端口：Android 生产实现不使用浏览器 crypto.subtle。 */
export function nodeHashPort() {
  return {
    async sha256(bytes) {
      return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    },
  };
}

/**
 * `block-runtime` UTS 存储原语的 fake 模块（不编译 UTS）。
 * 语义与 app-android/index.uts 对齐：同一作品锁内写临时文件 → 按 payload 复算
 * expectedSha256 → 读回校验 → 原子替换；任一步失败抛错，绝不返回成功。
 * 支持故障注入（单次失败/按原语失败）与“谎报成功但未写文件”反例。
 */
export function makeFakeNativeStorage(options = {}) {
  const lease = options.lease ?? { processSessionId: 'native-1', authorityEpoch: 1 };
  const files = new Map();
  const calls = [];
  const faults = new Set();
  const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
  let failNext = null;
  let skipWriteOnce = false;
  let depth = 0;

  const assertLease = (candidate) => {
    if (
      !candidate ||
      candidate.processSessionId !== lease.processSessionId ||
      candidate.authorityEpoch !== lease.authorityEpoch
    ) {
      throw new Error('StaleSession');
    }
  };

  const commit = (kind, request, tempPath, targetPath) => {
    calls.push([kind, JSON.parse(JSON.stringify(request))]);
    if (faults.has(kind)) throw new Error(`injected ${kind} failure`);
    if (failNext) {
      const reason = failNext;
      failNext = null;
      throw new Error(reason);
    }
    const expected = sha256(request.payload);
    if (expected !== request.expectedSha256) throw new Error('verifyFailed: checksum');
    if (skipWriteOnce) {
      skipWriteOnce = false;
      return { sha256: expected, synced: true, replaced: true };
    }
    depth += 1;
    try {
      files.set(tempPath, request.payload);
      if (files.get(tempPath) !== request.payload) throw new Error('verifyFailed: readback');
      files.set(targetPath, request.payload);
      files.delete(tempPath);
      return { sha256: expected, synced: true, replaced: true };
    } finally {
      depth -= 1;
    }
  };

  const module = {
    lease,
    files,
    calls,
    failNextCommit(reason = 'injected write failure') {
      failNext = reason;
    },
    failAt(kind) {
      faults.add(kind);
    },
    clearFaults() {
      faults.clear();
      failNext = null;
      skipWriteOnce = false;
    },
    skipNextWrite() {
      skipWriteOnce = true;
    },
    storageExists(path) {
      return files.has(path);
    },
    storageReadUtf8(path) {
      const value = files.get(path);
      if (value === undefined) throw new Error(`storageMissing: ${path}`);
      return value;
    },
    storageList(dirPath) {
      const prefix = `${dirPath}/`;
      const found = new Set();
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        found.add(rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : rest);
      }
      return [...found].sort();
    },
    storageRemove(path) {
      files.delete(path);
    },
    storageCommitGeneration(candidateLease, request) {
      assertLease(candidateLease);
      return commit('commitGeneration', request, request.tempPath, request.targetPath);
    },
    storageCommitDeleteMarker(candidateLease, request) {
      assertLease(candidateLease);
      return commit('commitDeleteMarker', request, request.tempPath, request.markerPath);
    },
    storageQueueDepth() {
      return depth;
    },
  };
  return module;
}

export function makeDocument(workId, workRev = 0, over = {}) {
  return {
    workId,
    name: over.name ?? `作品 ${workId}`,
    createdAt: over.createdAt ?? '2026-12-07T00:00:00.000Z',
    updatedAt: over.updatedAt ?? '2026-12-07T00:00:00.000Z',
    schemaVersion: over.schemaVersion ?? 1,
    catalogVersion: over.catalogVersion ?? 1,
    anchorConvention: 'first-cell-center-v1',
    board: over.board ?? { width: 32, depth: 32, height: 16, capacity: 300 },
    workRev,
    blocks: over.blocks ?? [],
  };
}

export function defaultPrefs(over = {}) {
  return {
    camera: over.camera ?? { target: [16, 0, 16], azimuth: 0.8, elevation: 0.6, distance: 40 },
    material: over.material ?? { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 },
    mode: over.mode ?? 'place',
    selectedBlockId: over.selectedBlockId ?? null,
    tray: over.tray ?? { category: 'bricks', page: 0 },
  };
}

export function makeSaveSnapshot(workId, workRev, prefsSeq, over = {}) {
  return {
    document: makeDocument(workId, workRev, over),
    resumePrefs: defaultPrefs(over.prefs ?? {}),
    prefsSeq,
  };
}

/** 生成一份完整、自含 checksum 的代文件字节（Node crypto 注入）。 */
export async function makeGeneration(workId = 'w', workRev = 7, prefsSeq = 2, over = {}) {
  const { sealGeneration, encodeGeneration } = await import(
    '../../.test-build/src/adapters/storage/codec.js'
  );
  const snapshot = makeSaveSnapshot(workId, workRev, prefsSeq, over);
  const draft = {
    schemaVersion: 1,
    catalogVersion: 1,
    workId,
    storageSeq: over.storageSeq ?? workRev,
    workRev,
    prefsSeq,
    payload: snapshot,
  };
  const sealed = await sealGeneration(draft, nodeHashPort());
  return encodeGeneration(sealed, nodeHashPort());
}

/**
 * 内存私有盘 + 参考 Repository 装配，支持按提交阶段注入失败。
 * 路径字符串与 Android 布局一致；文件内容保存字节数组，不做隐式 UTF-8 转换。
 */
export async function makeFileHarness(seed = {}, options = {}) {
  const repoModule = await import('../../.test-build/src/adapters/storage/repository.js');
  const { StorageRepository, generationPath, workDirectory, deleteMarkerPath } = repoModule;
  const catalogIndexPath = `${repoModule.STORAGE_ROOT}/${repoModule.CATALOG_INDEX_CACHE}`;
  const workId = options.workId ?? 'w';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files = new Map();
  const logs = [];
  const faults = new Set();
  const onceFaults = new Set();
  const receipts = [];
  const handles = new Set();
  let diskFull = false;
  let nextHandle = 0;

  const toBytes = (value) => {
    if (value instanceof Uint8Array) return Uint8Array.from(value);
    if (typeof value === 'string') return encoder.encode(value);
    return encoder.encode(JSON.stringify(value));
  };

  const phase = (name) => {
    logs.push(name);
    if (onceFaults.has(name)) {
      onceFaults.delete(name);
      throw new Error(`injected ${name} failure`);
    }
    if (faults.has(name)) throw new Error(`injected ${name} failure`);
  };

  const filesPort = {
    async exists(path) {
      return files.has(path);
    },
    async list(dirPath) {
      const prefix = `${dirPath}/`;
      const found = new Set();
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const name = rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : rest;
        found.add(name);
      }
      return [...found].sort();
    },
    async create(path) {
      phase('create');
      nextHandle += 1;
      const handle = { path, id: nextHandle, closed: false };
      handles.add(handle);
      files.set(path, new Uint8Array(0));
      return handle;
    },
    async write(handle, bytes) {
      phase('write');
      if (diskFull) throw new Error('ENOSPC: no space left on device');
      if (handle.closed) throw new Error('handle closed');
      files.set(handle.path, Uint8Array.from(bytes));
    },
    async fsync(handle) {
      phase('fsync');
      if (handle.closed) throw new Error('handle closed');
    },
    async close(handle) {
      phase('close');
      handle.closed = true;
      handles.delete(handle);
    },
    async readback(path) {
      phase('readback');
      const found = files.get(path);
      if (!found) throw new Error(`ENOENT: ${path}`);
      return Uint8Array.from(found);
    },
    async replace(tempPath, targetPath) {
      phase('replace');
      const found = files.get(tempPath);
      if (!found) throw new Error(`ENOENT: ${tempPath}`);
      files.set(targetPath, found);
      files.delete(tempPath);
    },
    async syncDir(dirPath) {
      phase('dirsync');
      if (!dirPath.endsWith('/works') && !files.has(dirPath) && ![...files.keys()].some((p) => p.startsWith(`${dirPath}/`))) {
        throw new Error(`ENOENT: ${dirPath}`);
      }
    },
    async remove(path) {
      files.delete(path);
    },
    async removeDir(dirPath) {
      for (const path of [...files.keys()]) {
        if (path === dirPath || path.startsWith(`${dirPath}/`)) files.delete(path);
      }
    },
    async recordReceipt(receipt) {
      phase('receipt');
      receipts.push(clone(receipt));
    },
    async writeCache(key, bytes) {
      phase('cache');
      files.set(key, Uint8Array.from(bytes));
    },
  };

  const authority = options.authority ?? { processSessionId: 'p1', authorityEpoch: 1 };
  const hash = options.hash ?? nodeHashPort();
  const repo = new StorageRepository({ files: filesPort, hash, authority });

  const put = (path, value) => {
    if (value === undefined || value === null) return;
    files.set(path, toBytes(value));
  };
  put(generationPath(workId, 'a'), seed.a);
  put(generationPath(workId, 'b'), seed.b);
  put(deleteMarkerPath(workId), seed.marker);
  put(catalogIndexPath, seed.cache);
  for (const [path, value] of Object.entries(seed.files ?? {})) put(path, value);

  const harness = {
    repo,
    files,
    receipts,
    logs,
    authority,
    lease: { ...authority },
    workId,
    paths: {
      work: workDirectory(workId),
      a: generationPath(workId, 'a'),
      b: generationPath(workId, 'b'),
      marker: deleteMarkerPath(workId),
    },
    failAt(name) {
      faults.add(name);
    },
    failOnceAt(name) {
      onceFaults.add(name);
    },
    clearFaults() {
      faults.clear();
      onceFaults.clear();
    },
    setDiskFull(value) {
      diskFull = value;
    },
    bytesAt(path) {
      const found = files.get(path);
      return found ? Uint8Array.from(found) : null;
    },
    textAt(path) {
      const found = files.get(path);
      return found ? decoder.decode(found) : null;
    },
    has(path) {
      return files.has(path);
    },
    writeRaw(path, value) {
      files.set(path, toBytes(value));
    },
    phases() {
      return [...logs];
    },
  };
  return harness;
}

/**
 * 可手动 resolve/拒绝当前写入的 Repository 假实现。
 * 用于验证“已保存”必须来自真实提交凭据，而不是排队/检查点/缩略图回调。
 */
export class FakeRepository {
  constructor(options = {}) {
    this.documents = new Map();
    for (const document of options.documents ?? []) {
      this.documents.set(document.workId, {
        schemaVersion: 1,
        catalogVersion: 1,
        workId: document.workId,
        storageSeq: document.workRev,
        workRev: document.workRev,
        prefsSeq: options.prefsSeq ?? 0,
        payload: {
          document: clone(document),
          resumePrefs: defaultPrefs(options.prefs ?? {}),
          prefsSeq: options.prefsSeq ?? 0,
        },
        checksum: 'fake',
      });
    }
    this.calls = [];
    this.pendingWrites = [];
    this.deletions = [];
    this.pendingDeletes = [];
    this.deleted = new Set();
    this.thumbnails = new Map();
    this.loadResults = new Map(options.loadResults ?? []);
    this.autoResolve = options.autoResolve ?? false;
    this.failCommits = options.failCommits ?? 0;
    this.failDeletes = 0;
    this.deferDelete = false;
    this.storageSeq = options.storageSeq ?? 100;
  }

  async load(workId) {
    const override = this.loadResults.get(workId);
    if (override) return clone(override);
    if (this.deleted.has(workId)) return { status: 'deleted', workId };
    const generation = this.documents.get(workId);
    if (!generation) return { status: 'missing', workId };
    return { status: 'ok', generation: clone(generation) };
  }

  async list() {
    const entries = [];
    const add = (workId, status, name) => {
      if (entries.some((entry) => entry.workId === workId)) return;
      entries.push({ workId, status, name });
    };
    for (const [workId, generation] of this.documents) {
      if (this.deleted.has(workId)) continue;
      const override = this.loadResults.get(workId);
      if (override) {
        add(workId, override.status, '');
        continue;
      }
      add(workId, 'ok', generation.payload.document.name);
    }
    for (const [workId, result] of this.loadResults) {
      if (this.deleted.has(workId)) continue;
      add(workId, result.status, '');
    }
    return entries;
  }

  async commit(lease, snapshot, saveId) {
    this.calls.push({ lease: clone(lease), snapshot: clone(snapshot), saveId });
    if (this.failCommits > 0) {
      this.failCommits -= 1;
      throw new Error('ENOSPC: no space left on device');
    }
    if (this.autoResolve) return this.makeReceipt(lease, snapshot, saveId, {});
    return new Promise((resolve, reject) => {
      this.pendingWrites.push({ lease: clone(lease), snapshot: clone(snapshot), saveId, resolve, reject });
    });
  }

  makeReceipt(lease, snapshot, saveId, overrides) {
    const receipt = {
      workId: snapshot.document.workId,
      saveId,
      processSessionId: overrides.processSessionId ?? lease.processSessionId,
      authorityEpoch: overrides.authorityEpoch ?? lease.authorityEpoch,
      storageSeq: overrides.storageSeq ?? (this.storageSeq += 1),
      workRev: overrides.workRev ?? snapshot.document.workRev,
      prefsSeq: overrides.prefsSeq ?? snapshot.prefsSeq,
    };
    if (receipt.workRev >= snapshot.document.workRev && receipt.prefsSeq >= snapshot.prefsSeq) {
      this.documents.set(snapshot.document.workId, {
        schemaVersion: 1,
        catalogVersion: 1,
        workId: snapshot.document.workId,
        storageSeq: receipt.storageSeq,
        workRev: receipt.workRev,
        prefsSeq: receipt.prefsSeq,
        payload: clone(snapshot),
        checksum: 'fake',
      });
    }
    return receipt;
  }

  resolveNext(overrides = {}) {
    const pending = this.pendingWrites.shift();
    if (!pending) throw new Error('no pending write');
    pending.resolve(this.makeReceipt(pending.lease, pending.snapshot, pending.saveId, overrides));
  }

  rejectNext(reason = 'write failed') {
    const pending = this.pendingWrites.shift();
    if (!pending) throw new Error('no pending write');
    pending.reject(new Error(reason));
  }

  async delete(lease, workId, requestId) {
    this.deletions.push({ lease: clone(lease), workId, requestId });
    if (this.failDeletes > 0) {
      this.failDeletes -= 1;
      throw new Error('delete marker failed');
    }
    if (this.deferDelete) {
      return new Promise((resolve, reject) => {
        this.pendingDeletes.push({ workId, requestId, resolve, reject });
      });
    }
    this.deleted.add(workId);
    this.documents.delete(workId);
  }

  resolveDelete() {
    const pending = this.pendingDeletes.shift();
    if (!pending) throw new Error('no pending delete');
    this.deleted.add(pending.workId);
    this.documents.delete(pending.workId);
    pending.resolve();
  }

  rejectDelete(reason = 'delete marker failed') {
    const pending = this.pendingDeletes.shift();
    if (!pending) throw new Error('no pending delete');
    pending.reject(new Error(reason));
  }

  pendingCount() {
    return this.pendingWrites.length;
  }
}

const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

/**
 * T11 保存/删除测试装配：真实 Works+Autosave+Library，注入可手动结清的 Repository。
 * 初始 native 检查点直接带 workRev/prefsSeq，从而能测“rev 不变 prefs 递增”的水位。
 */
export async function makeSaveHarness(options = {}) {
  const { Autosave } = await import('../../.test-build/src/application/autosave.js');
  const { Library } = await import('../../.test-build/src/application/library.js');
  const workId = options.workId ?? 'w';
  const workRev = options.workRev ?? 0;
  const prefsSeq = options.prefsSeq ?? 0;
  const document = options.document ?? makeDocument(workId, workRev, options);
  const native = options.native ?? new FakeNative();
  native.checkpoints.set(workId, {
    document: clone(document),
    resumePrefs: clone(defaultPrefs(options.prefs ?? {})),
    prefsSeq,
    history: { commands: [], cursor: 0 },
  });
  const repo =
    options.repository ??
    new FakeRepository({ documents: [document], prefsSeq, autoResolve: options.autoResolve ?? false });
  const clock = options.clock ?? fakeClock();
  const works = new Works({ session: native, load: async () => clone(document), clock });
  await works.acquire();
  const autosave = new Autosave({ works, repository: repo, session: native, clock });
  const library = new Library({
    works,
    autosave,
    repository: repo,
    clock,
    session: native,
    newId: options.newId,
    thumbnails: options.thumbnails,
  });

  let requestSeq = 0;
  let operationSeq = 0;
  let blockSeq = 0;

  const envelope = (overrides = {}) => {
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

  const addBlock = async (overrides = {}) => {
    const target = overrides.workId ?? workId;
    operationSeq += 1;
    blockSeq += 1;
    const base = envelope({ ...overrides, workId: target });
    return works.execute({
      ...base,
      operationId: `op-${operationSeq}`,
      operationSeq,
      expectedWorkRev: works.state(target).document.workRev,
      intent: {
        kind: 'add',
        after: {
          blockId: `b${blockSeq}`,
          typeId: 'brick-1x1',
          colorId: 'cream',
          x: Math.min(31, blockSeq - 1),
          y: 0,
          z: 0,
          rotationQuarterTurns: 0,
        },
      },
      candidateId: `cand-${blockSeq}`,
    });
  };

  const updatePrefsFor = async (target, patch, overrides = {}) =>
    works.updatePrefs(envelope({ ...overrides, workId: target }), patch);

  const updatePrefs = async (patch, overrides = {}) =>
    updatePrefsFor(workId, patch, overrides);

  const addWork = (id, document, initialPrefsSeq = 0) => {
    native.checkpoints.set(id, {
      document: clone(document),
      resumePrefs: clone(defaultPrefs()),
      prefsSeq: initialPrefsSeq,
      history: { commands: [], cursor: 0 },
    });
    return works.restore(id, clone(defaultPrefs()), initialPrefsSeq, clone(document));
  };

  return {
    works,
    autosave,
    library,
    repo,
    native,
    clock,
    document,
    workId,
    lease: native.lease,
    envelope,
    addBlock,
    updatePrefs,
    updatePrefsFor,
    addWork,
    status: (id = workId) => autosave.status(id),
    advance: (ms) => clock.advance(ms),
    async settle(maxRounds = 30) {
      for (let round = 0; round < maxRounds; round += 1) {
        await clock.advance(0);
        if (repo.pendingCount() === 0) return;
        repo.resolveNext();
        await flushMicrotasks();
      }
      throw new Error('save queue did not settle');
    },
  };
}

/**
 * 原生会话假实现：内存检查点 + 请求结果索引。
 * 结果索引只按 (processSessionId, workId, requestId) 关联，不按 authorityEpoch，
 * 因此同进程逻辑重建（新租约）仍可按原 requestId 查询旧结果；旧租约查询返回 expired。
 */
export class FakeNative {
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

  currentLease() {
    return this.lease;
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
    return `${this.processSessionId}:${workId}:${requestId}`;
  }

  dropWork(lease, workId) {
    if (lease.processSessionId !== this.processSessionId || lease.authorityEpoch !== this.authorityEpoch) {
      throw new Error('stale lease');
    }
    this.checkpoints.delete(workId);
    for (const key of [...this.results.keys()]) {
      if (key.startsWith(`${this.processSessionId}:${workId}:`)) this.results.delete(key);
    }
  }

  /** 模拟同一原生进程内逻辑运行时重建：保留检查点与结果，只提升权威代次。 */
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

/**
 * 可注入的假时钟：now/set/clear 符合 Clock 端口，advance 触发到期回调并冲刷异步链。
 * 纯规则测试不依赖真实定时器，PendingCommit 的 500ms/2s 策略因此可确定性验证。
 */
export function fakeClock() {
  let now = Date.UTC(2026, 11, 7);
  let nextId = 0;
  const timers = new Map();

  const flush = () => new Promise((resolve) => setImmediate(resolve));

  return {
    now: () => now,
    set: (delayMs, run) => {
      nextId += 1;
      timers.set(nextId, { at: now + Math.max(0, delayMs), run });
      return nextId;
    },
    clear: (id) => {
      timers.delete(id);
    },
    async advance(ms) {
      now += ms;
      for (let guard = 0; guard < 20; guard += 1) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= now);
        if (!due.length) break;
        for (const [id, timer] of due) {
          timers.delete(id);
          timer.run();
        }
        await flush();
      }
      await flush();
      return now;
    },
    pendingTimers: () => timers.size,
  };
}

/**
 * 受控测试设施：先 acquire 并逐个 Works.open，再返回请求构造器与原生假实现。
 * 首次 load 由 documents 克隆并计数，任何测试都不共享可变对象。
 * options.native 允许跨逻辑运行时复用同一个原生进程假实现（同进程/进程重启恢复测试）。
 */
export async function makeHarness(documents, options = {}) {
  const native = options.native ?? new FakeNative();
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
  Object.defineProperty(harness, 'lease', {
    enumerable: true,
    get: () => native.lease,
  });
  Object.defineProperty(harness, 'diskReads', {
    enumerable: true,
    get: () => diskReads,
  });
  return harness;
}
