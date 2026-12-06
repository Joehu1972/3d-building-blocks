import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACQUIRE_RADIUS,
  RETAIN_RADIUS,
  canRelease,
  resolveCandidate,
} from '../../.test-build/src/adapters/render/candidates.js';

const BOARD = { width: 32, depth: 32, height: 16, capacity: 300 };
const EPOCHS = { viewEpoch: 1, modeEpoch: 1, cameraEpoch: 1, layoutEpoch: 1 };
const MATERIAL = { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 };

function makeDocument(blocks, workRev = 1, workId = 'w') {
  return {
    workId,
    name: '作品 1',
    createdAt: '2026-12-07',
    updatedAt: '2026-12-07',
    schemaVersion: 1,
    catalogVersion: 1,
    anchorConvention: 'first-cell-center-v1',
    board: BOARD,
    workRev,
    blocks,
  };
}

function makeBlock(over = {}) {
  return {
    blockId: 'a',
    typeId: 'brick-1x1',
    colorId: 'cream',
    x: 2,
    y: 0,
    z: 2,
    rotationQuarterTurns: 0,
    ...over,
  };
}

function makeHit(over = {}) {
  return {
    surfaceId: 'ground',
    kind: 'ground',
    blockId: null,
    world: [2.5, 0, 2.5],
    level: 0,
    visible: true,
    ...over,
  };
}

// 逻辑单位：1 世界格 = 10 逻辑单位，便于精确构造 32/48 滞回边界。
const project = (world) => ({ x: world[0] * 10, y: world[2] * 10 });

function resolve(overrides = {}) {
  return resolveCandidate({
    document: makeDocument([]),
    material: MATERIAL,
    hits: [makeHit()],
    q: { x: 25, y: 25 },
    epochs: EPOCHS,
    previous: null,
    project,
    newBlockId: 'n1',
    operationId: 'op-1',
    ...overrides,
  });
}

test('canRelease四断言:未呈现/无已呈现/p或q入UI/身份不同都不得释放', () => {
  const tokenA = resolve();
  assert.equal(tokenA.status, 'valid');
  const tokenB = { ...tokenA, candidateId: 'cand-other', after: { ...tokenA.after, x: 3 } };

  assert.equal(canRelease(tokenB, tokenA, true, true), false);
  assert.equal(canRelease(tokenA, null, true, true), false);
  assert.equal(canRelease(tokenA, tokenA, false, true), false);
  assert.equal(canRelease(tokenA, tokenA, true, true), true);
  // q 不在场景同样不得提交
  assert.equal(canRelease(tokenA, tokenA, true, false), false);
});

test('同after但workRev改变不得释放，invalid候选不得释放', () => {
  const tokenA = resolve();
  const bumpedRev = { ...tokenA, workRev: tokenA.workRev + 1 };
  assert.equal(canRelease(bumpedRev, tokenA, true, true), false);
  assert.equal(canRelease(tokenA, bumpedRev, true, true), false);
  assert.equal(canRelease({ ...tokenA, status: 'invalid' }, tokenA, true, true), false);
  assert.equal(canRelease(tokenA, { ...tokenA, status: 'invalid' }, true, true), false);
});

test('最近可见斜面/侧面阻挡隐藏top，不得穿透候选', () => {
  const hiddenTop = makeHit({
    surfaceId: 'top:a',
    kind: 'top',
    blockId: 'a',
    world: [2.5, 1, 2.5],
    level: 1,
    visible: false,
  });
  assert.equal(
    resolve({
      hits: [
        makeHit({ surfaceId: 'slope:r', kind: 'slope', blockId: 'r', world: [2.5, 0.5, 2.5], level: 1 }),
        hiddenTop,
      ],
    }),
    null
  );
  assert.equal(
    resolve({
      hits: [
        makeHit({ surfaceId: 'side:a', kind: 'side', blockId: 'a', world: [3, 0.5, 2.5] }),
        hiddenTop,
      ],
    }),
    null
  );
  // 可见面本身是 side/slope 时没有候选，不能先过滤它再去拿后面的 top
  assert.equal(resolve({ hits: [makeHit({ kind: 'side', surfaceId: 'side:a', blockId: 'a' })] }), null);
  assert.equal(resolve({ hits: [] }), null);
});

test('原点轮廓返回noop候选，且自身顶面不作为移动支撑', () => {
  const block = makeBlock({ blockId: 'm' });
  const document = makeDocument([block]);
  const origin = resolveCandidate({
    document,
    material: MATERIAL,
    hits: [
      makeHit({ surfaceId: 'origin:m', kind: 'origin', blockId: 'm', world: [2.5, 0, 2.5], level: 0 }),
    ],
    q: { x: 25, y: 25 },
    epochs: EPOCHS,
    previous: null,
    excludeBlockId: 'm',
    project,
  });
  assert.equal(origin.status, 'noop');
  assert.deepEqual(origin.after, block);
  assert.equal(origin.contacts.length, 0);
  assert.equal(origin.surfaceId, 'origin:m');

  const selfTop = resolveCandidate({
    document,
    material: MATERIAL,
    hits: [
      makeHit({ surfaceId: 'top:m', kind: 'top', blockId: 'm', world: [2.5, 1, 2.5], level: 1 }),
    ],
    q: { x: 25, y: 25 },
    epochs: EPOCHS,
    previous: null,
    excludeBlockId: 'm',
    project,
  });
  assert.equal(selfTop, null);
});

test('原层距离40逻辑单位保留、49释放', () => {
  const document = makeDocument([]);
  const first = resolveCandidate({
    document,
    material: MATERIAL,
    hits: [makeHit()],
    q: { x: 25, y: 25 },
    epochs: EPOCHS,
    previous: null,
    project,
    newBlockId: 'n1',
  });
  assert.equal(first.after.x, 2);
  assert.equal(RETAIN_RADIUS, 48);
  assert.equal(ACQUIRE_RADIUS, 32);

  // 指针离开原锚 40 逻辑单位，但仍命中原地面层：保留原锚与候选身份。
  const retained = resolveCandidate({
    document,
    material: MATERIAL,
    hits: [makeHit({ world: [6.5, 0, 2.5] })],
    q: { x: 65, y: 25 },
    epochs: EPOCHS,
    previous: first,
    project,
    newBlockId: 'n1',
  });
  assert.equal(retained.candidateId, first.candidateId);
  assert.equal(retained.after.x, 2);

  // 49 逻辑单位：旧锁释放，按新位置重新取得候选。
  const released = resolveCandidate({
    document,
    material: MATERIAL,
    hits: [makeHit({ world: [7.4, 0, 2.5] })],
    q: { x: 74, y: 25 },
    epochs: EPOCHS,
    previous: first,
    project,
    newBlockId: 'n1',
  });
  assert.notEqual(released.candidateId, first.candidateId);
  assert.equal(released.after.x, 7);
});

test('进入明确新top立即换层，旧地面候选不压新表面', () => {
  const first = resolveCandidate({
    document: makeDocument([]),
    material: MATERIAL,
    hits: [makeHit()],
    q: { x: 25, y: 25 },
    epochs: EPOCHS,
    previous: null,
    project,
    newBlockId: 'n1',
  });
  const documentWithBlock = makeDocument([makeBlock({ blockId: 'a', x: 2, y: 0, z: 2 })]);
  const onTop = resolveCandidate({
    document: documentWithBlock,
    material: MATERIAL,
    hits: [
      makeHit({
        surfaceId: 'top:a',
        kind: 'top',
        blockId: 'a',
        world: [2.5, 1, 2.5],
        level: 1,
      }),
    ],
    q: { x: 25, y: 25 },
    epochs: EPOCHS,
    previous: first,
    project,
    newBlockId: 'n1',
  });
  assert.equal(onTop.surfaceId, 'top:a');
  assert.equal(onTop.level, 1);
  assert.equal(onTop.after.y, 1);
  assert.equal(onTop.status, 'valid');
  assert.notEqual(onTop.candidateId, first.candidateId);
});

test('epochs变化清锁：camera/layout/mode/view任一变化不再复用旧候选', () => {
  const first = resolve();
  for (const patch of [
    { cameraEpoch: 2 },
    { layoutEpoch: 2 },
    { modeEpoch: 2 },
    { viewEpoch: 2 },
  ]) {
    const next = resolveCandidate({
      document: makeDocument([]),
      material: MATERIAL,
      hits: [makeHit({ world: [6.5, 0, 2.5] })],
      q: { x: 65, y: 25 },
      epochs: { ...EPOCHS, ...patch },
      previous: first,
      project,
      newBlockId: 'n1',
    });
    // 40 逻辑单位本可保留，但代次变化必须清锁并重新取得（新锚点）。
    assert.equal(next.after.x, 6);
    assert.notEqual(next.candidateId, first.candidateId);
  }
});

test('candidateId由稳定token字段确定，不受时钟/随机影响', () => {
  const a1 = resolve();
  const a2 = resolve();
  assert.deepEqual(a1, a2);
  assert.equal(a1.candidateId, a2.candidateId);

  const otherBlockId = resolve({ newBlockId: 'n2' });
  assert.notEqual(otherBlockId.candidateId, a1.candidateId);

  const otherEpoch = resolve({ epochs: { ...EPOCHS, cameraEpoch: 2 } });
  assert.notEqual(otherEpoch.candidateId, a1.candidateId);

  const realNow = Date.now;
  const realRandom = Math.random;
  Date.now = () => 1;
  Math.random = () => 0.5;
  try {
    const a3 = resolve();
    assert.deepEqual(a3, a1);
  } finally {
    Date.now = realNow;
    Math.random = realRandom;
  }
});

test('同距离按x,y,z,quarter固定顺序稳定排序', () => {
  const tie = () => ({ x: 0, y: 0 });
  const picked = resolveCandidate({
    document: makeDocument([]),
    material: { typeId: 'brick-1x2', colorId: 'cream', rotationQuarterTurns: 0 },
    hits: [makeHit({ world: [5.5, 0, 5.5] })],
    q: { x: 0, y: 0 },
    epochs: EPOCHS,
    previous: null,
    project: tie,
    newBlockId: 'n1',
  });
  // bottom 两个接点反推锚点 (5,0,5) 与 (5,0,4)；同距离取 z 更小者。
  assert.equal(picked.after.x, 5);
  assert.equal(picked.after.y, 0);
  assert.equal(picked.after.z, 4);
});

test('被占用位置返回invalid候选（用于无效叉），不得释放提交', () => {
  const document = makeDocument([makeBlock({ blockId: 'a' })]);
  const blocked = resolve({ document });
  assert.equal(blocked.status, 'invalid');
  assert.equal(blocked.contacts.length, 0);
  assert.equal(canRelease(blocked, blocked, true, true), false);
});

test('移动候选保留原ID/类型/颜色/朝向，只在合法空地给出valid', () => {
  const block = makeBlock({
    blockId: 'm',
    typeId: 'brick-1x2',
    colorId: 'coral',
    rotationQuarterTurns: 1,
  });
  const document = makeDocument([makeBlock({ blockId: 'a', x: 8, y: 0, z: 8 }), block]);
  const moved = resolveCandidate({
    document,
    material: MATERIAL,
    hits: [makeHit({ world: [5.5, 0, 5.5] })],
    q: { x: 55, y: 55 },
    epochs: EPOCHS,
    previous: null,
    excludeBlockId: 'm',
    project,
  });
  assert.equal(moved.status, 'valid');
  assert.equal(moved.after.blockId, 'm');
  assert.equal(moved.after.typeId, 'brick-1x2');
  assert.equal(moved.after.colorId, 'coral');
  assert.equal(moved.after.rotationQuarterTurns, 1);
  assert.ok(moved.contacts.length >= 1);
});
