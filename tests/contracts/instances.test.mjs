import test from 'node:test';
import assert from 'node:assert/strict';
import { Instances, SceneLifetime } from '../../.test-build/src/adapters/render/instances.js';

const block = (over = {}) => ({
  blockId: 'A',
  typeId: 'brick-1x1',
  colorId: 'cream',
  x: 0,
  y: 0,
  z: 0,
  rotationQuarterTurns: 0,
  ...over,
});

function makeMeshPort() {
  const matrices = new Map();
  const colors = new Map();
  const counts = new Map();
  const allocated = new Map();
  const state = { matrixUpdates: 0, boundsUpdates: 0, releases: 0 };

  return {
    state,
    allocate(typeId, capacity) {
      allocated.set(typeId, capacity);
    },
    setCount(typeId, count) {
      counts.set(typeId, count);
    },
    setMatrix(typeId, slot, record) {
      matrices.set(`${typeId}:${slot}`, { ...record });
      state.matrixUpdates += 1;
    },
    setColor(typeId, slot, srgb) {
      colors.set(`${typeId}:${slot}`, srgb);
    },
    markNeedsUpdate(typeId, bounds) {
      if (bounds) state.boundsUpdates += 1;
    },
    release(typeId) {
      allocated.delete(typeId);
      state.releases += 1;
    },
    matrixAt(typeId, slot) {
      return matrices.get(`${typeId}:${slot}`);
    },
    colorAt(typeId, slot) {
      return colors.get(`${typeId}:${slot}`);
    },
    countOf(typeId) {
      return counts.get(typeId) ?? 0;
    },
    capacityOf(typeId) {
      return allocated.get(typeId);
    },
  };
}

/**
 * 模拟真实 InstancedMesh 扩容：allocate 会用新的（单位矩阵/空颜色）缓冲替换旧缓冲。
 * 用来复现“某一类型超过初始容量后旧实例丢失”的缺陷。
 */
function makeGrowingMeshPort() {
  const matrices = new Map();
  const colors = new Map();
  const counts = new Map();
  const capacities = new Map();

  return {
    allocate(typeId, capacity) {
      capacities.set(typeId, capacity);
      for (const key of [...matrices.keys()]) {
        if (key.startsWith(`${typeId}:`)) matrices.delete(key);
      }
      for (const key of [...colors.keys()]) {
        if (key.startsWith(`${typeId}:`)) colors.delete(key);
      }
    },
    setCount(typeId, count) {
      counts.set(typeId, count);
    },
    setMatrix(typeId, slot, record) {
      matrices.set(`${typeId}:${slot}`, { ...record });
    },
    setColor(typeId, slot, srgb) {
      colors.set(`${typeId}:${slot}`, srgb);
    },
    markNeedsUpdate() {},
    release(typeId) {
      capacities.delete(typeId);
    },
    matrixAt(typeId, slot) {
      return matrices.get(`${typeId}:${slot}`);
    },
    colorAt(typeId, slot) {
      return colors.get(`${typeId}:${slot}`);
    },
    countOf(typeId) {
      return counts.get(typeId) ?? 0;
    },
    capacityOf(typeId) {
      return capacities.get(typeId);
    },
  };
}

function makeLifetimePort() {
  const state = { gpu: 0, loops: 0, listeners: 0 };
  return {
    state,
    startLoop() {
      state.loops += 1;
      return () => {
        state.loops -= 1;
      };
    },
    bindListener() {
      state.listeners += 1;
      return () => {
        state.listeners -= 1;
      };
    },
    allocate() {
      state.gpu += 1;
    },
    release() {
      state.gpu -= 1;
    },
  };
}

test('放A/B/C删除B时用末项补洞并把C搬到slot1，双向映射一致', () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  const a = block({ blockId: 'A' });
  const b = block({ blockId: 'B', x: 1 });
  const c = block({ blockId: 'C', x: 2 });

  assert.deepEqual([instances.put(a), instances.put(b), instances.put(c)], [0, 1, 2]);
  assert.equal(mesh.countOf('brick-1x1'), 3);

  instances.remove('B');
  assert.equal(instances.count('brick-1x1'), 2);
  assert.equal(instances.blockIdAt('brick-1x1', 1), 'C');
  assert.equal(instances.blockIdAt('brick-1x1', 2), null);
  assert.deepEqual(instances.slotOf('C'), { typeId: 'brick-1x1', slot: 1 });
  // 补洞时被搬动的 C 必须同步更新矩阵，而不是保留旧 B 的实例。
  assert.deepEqual(mesh.matrixAt('brick-1x1', 1), c);
  assert.equal(mesh.countOf('brick-1x1'), 2);
  assert.equal(instances.slotOf('B'), null);
});

test('删除中项后再移动C仍更新C的同一slot与矩阵', () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  const a = block({ blockId: 'A' });
  const b = block({ blockId: 'B', x: 1 });
  const c = block({ blockId: 'C', x: 2 });
  instances.put(a);
  instances.put(b);
  instances.put(c);
  instances.remove('B');
  const beforeUpdates = mesh.state.matrixUpdates;

  const movedC = { ...c, x: 5, z: 3 };
  assert.equal(instances.put(movedC), 1);
  assert.equal(mesh.state.matrixUpdates, beforeUpdates + 1);
  assert.deepEqual(mesh.matrixAt('brick-1x1', 1), movedC);
  assert.equal(instances.blockIdForInstance('brick-1x1', 1), 'C');
  assert.equal(instances.blockIdAt('brick-1x1', 1), 'C');
});

test('拾取instanceId经双向映射还原稳定blockId，未知实例返回null', () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  instances.put(block({ blockId: 'stable-a', typeId: 'brick-2x2' }));
  instances.put(block({ blockId: 'stable-b', typeId: 'brick-1x1' }));
  instances.put(block({ blockId: 'stable-c', typeId: 'brick-2x2', x: 2 }));

  assert.equal(instances.blockIdForInstance('brick-2x2', 1), 'stable-c');
  assert.equal(instances.blockIdForInstance('brick-2x2', 2), null);
  assert.equal(instances.blockIdForInstance('brick-1x1', 0), 'stable-b');
  assert.equal(instances.blockIdForInstance('roof-2x2', 0), null);
});

test('type改变不允许绕过命令，抛TypeChangeRequiresCommand', () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  const a = block({ blockId: 'A' });
  instances.put(a);
  assert.throws(
    () => instances.put({ ...a, typeId: 'brick-1x2' }),
    /TypeChangeRequiresCommand/
  );
  assert.equal(instances.slotOf('A').typeId, 'brick-1x1');
});

test('replace按权威文档同步：删除缺失、保留稳定ID、更新移动/颜色', () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  const a = block({ blockId: 'A' });
  const b = block({ blockId: 'B', x: 1 });
  instances.put(a);
  instances.put(b);

  const nextB = { ...b, colorId: 'coral' };
  const c = block({ blockId: 'C', x: 3 });
  instances.replace([nextB, c]);

  assert.equal(instances.slotOf('A'), null);
  assert.deepEqual(instances.slotOf('B'), { typeId: 'brick-1x1', slot: 0 });
  assert.deepEqual(instances.slotOf('C'), { typeId: 'brick-1x1', slot: 1 });
  assert.equal(mesh.colorAt('brick-1x1', 0), '#F47F77');
  assert.equal(instances.count('brick-1x1'), 2);
});

test('实例颜色取目录sRGB并设置needsUpdate与包围体标记', () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  instances.put(block({ blockId: 'A', typeId: 'roof-2x2', colorId: 'sky' }));
  assert.equal(mesh.colorAt('roof-2x2', 0), '#83BBDD');
  assert.ok(mesh.state.boundsUpdates >= 1);
  assert.ok(mesh.state.matrixUpdates >= 1);
});

test('同类型超过初始容量扩容后，既有实例矩阵/颜色被重新写回新缓冲', () => {
  const mesh = makeGrowingMeshPort();
  const instances = new Instances(mesh, { initialCapacity: 2 });
  const a = block({ blockId: 'A', x: 0 });
  const b = block({ blockId: 'B', x: 1, colorId: 'coral' });
  instances.put(a);
  instances.put(b);
  assert.equal(mesh.capacityOf('brick-1x1'), 2);

  const c = block({ blockId: 'C', x: 2, colorId: 'sky' });
  assert.equal(instances.put(c), 2);
  assert.equal(mesh.capacityOf('brick-1x1'), 4, '第 3 个实例应触发 2→4 扩容');
  // 扩容后的新缓冲必须重新包含 A/B 的矩阵与颜色，而不是回落到单位矩阵。
  assert.deepEqual(mesh.matrixAt('brick-1x1', 0), a);
  assert.deepEqual(mesh.matrixAt('brick-1x1', 1), b);
  assert.deepEqual(mesh.matrixAt('brick-1x1', 2), c);
  assert.equal(mesh.colorAt('brick-1x1', 1), '#F47F77');
  assert.equal(mesh.colorAt('brick-1x1', 2), '#83BBDD');
  assert.equal(mesh.countOf('brick-1x1'), 3);
});

test('prepare/activate/suspend/dispose幂等，10轮后循环/监听/GPU计数回基线', async () => {
  const port = makeLifetimePort();
  const lifetime = new SceneLifetime(port);

  for (let round = 0; round < 10; round += 1) {
    await lifetime.prepare();
    await lifetime.prepare();
    assert.equal(port.state.gpu, 1);

    lifetime.activate();
    lifetime.activate();
    assert.equal(port.state.loops, 1);
    assert.equal(port.state.listeners, 1);

    lifetime.suspend();
    assert.equal(port.state.loops, 0);
    lifetime.activate();
    assert.equal(port.state.loops, 1);
    assert.equal(port.state.listeners, 1);

    lifetime.dispose();
    lifetime.dispose();
    assert.equal(port.state.gpu, 0);
    assert.equal(port.state.loops, 0);
    assert.equal(port.state.listeners, 0);
  }
});

test('dispose释放全部类型实例并清空双向映射，可再次prepare', async () => {
  const mesh = makeMeshPort();
  const instances = new Instances(mesh);
  instances.put(block({ blockId: 'A' }));
  instances.put(block({ blockId: 'B', typeId: 'brick-2x2' }));
  instances.dispose();
  assert.equal(mesh.state.releases, 2);
  assert.equal(instances.slotOf('A'), null);
  assert.equal(instances.count('brick-1x1'), 0);

  instances.put(block({ blockId: 'A', x: 4 }));
  assert.deepEqual(instances.slotOf('A'), { typeId: 'brick-1x1', slot: 0 });
});
