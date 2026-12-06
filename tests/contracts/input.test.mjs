import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRAY_DRAG_OFFSET,
  TRAY_THRESHOLD,
  createInputState,
  reduceInput,
} from '../../.test-build/src/adapters/render/input.js';

const EPOCHS = { viewEpoch: 1, modeEpoch: 1, cameraEpoch: 1, layoutEpoch: 1 };
const MATERIAL = { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 };

function makeBlock(over = {}) {
  return {
    blockId: 'm',
    typeId: 'brick-1x1',
    colorId: 'cream',
    x: 2,
    y: 0,
    z: 2,
    rotationQuarterTurns: 0,
    ...over,
  };
}

function makeToken(over = {}) {
  return {
    candidateId: 'cand-a',
    workId: 'w',
    workRev: 1,
    viewEpoch: 1,
    modeEpoch: 1,
    cameraEpoch: 1,
    layoutEpoch: 1,
    surfaceId: 'ground',
    level: 0,
    after: { blockId: 'n1', typeId: 'brick-1x1', colorId: 'cream', x: 2, y: 0, z: 2, rotationQuarterTurns: 0 },
    contacts: [[2.5, 0, 2.5]],
    status: 'valid',
    ...over,
  };
}

let clock = 0;
function pointer(pointerId, over = {}) {
  clock += 1;
  return {
    pointerId,
    p: { x: 100, y: 100 },
    inScene: true,
    inTray: false,
    time: clock,
    ...over,
  };
}
const down = (id, over = {}) => ({ kind: 'Down', pointer: pointer(id, over) });
const move = (id, over = {}) => ({ kind: 'Move', pointer: pointer(id, over) });
const up = (id, over = {}) => ({ kind: 'Up', pointer: pointer(id, over) });

/**
 * 测试驱动器：按顺序 reduce；在 Up 之前注入一帧合法 Presented（正常路径），
 * 并把同一 token 作为终点候选交给 Up，模拟“已呈现一帧后松手”。
 */
function drive(events, initialMode, options = {}) {
  let current =
    options.state ??
    createInputState(initialMode, {
      workId: 'w',
      epochs: EPOCHS,
      material: MATERIAL,
      selectedBlock: options.selectedBlock ?? null,
    });
  const effects = [];
  const presented = options.presented ?? makeToken();
  for (const event of events) {
    if (event.kind === 'Up' && options.present !== false) {
      const presentedOut = reduceInput(current, { kind: 'Presented', token: presented });
      current = presentedOut.state;
      effects.push(...presentedOut.effects);
    }
    const prepared =
      event.kind === 'Up' && event.candidate === undefined && options.present !== false
        ? { ...event, candidate: options.endToken ?? presented }
        : event;
    const out = reduceInput(current, prepared);
    current = out.state;
    effects.push(...out.effects);
  }
  return { state: current, effects };
}

const submits = (effects) => effects.filter((effect) => effect.kind === 'Submit');
const cancels = (effects) => effects.filter((effect) => effect.kind === 'Cancel');
const cameras = (effects) => effects.filter((effect) => effect.kind === 'Camera');
const previews = (effects) => effects.filter((effect) => effect.kind === 'Preview');

test('取消后的剩余触点不能复活已取消移动', () => {
  const out = drive([down(1), down(2), up(2), move(1), up(1)], 'MoveReady');
  assert.equal(submits(out.effects).length, 0);
  assert.equal(out.state.mode, 'Selected');
  // 第二指触发统一取消，且 Cancel 不是由 Up 模拟。
  assert.equal(cancels(out.effects).length, 1);
  assert.equal(cancels(out.effects)[0].reason, 'SecondPointer');
});

test('0/1提交事件表：无Presented 0次、Presented后正常up 1次、末点不同0次', () => {
  const noPresented = drive([down(1), up(1)], 'MaterialReady', { present: false });
  assert.equal(submits(noPresented.effects).length, 0);
  assert.equal(noPresented.state.mode, 'MaterialReady');

  const normal = drive([down(1), up(1)], 'MaterialReady');
  assert.equal(submits(normal.effects).length, 1);
  assert.equal(normal.state.mode, 'PendingCommit');
  const submit = submits(normal.effects)[0];
  assert.equal(submit.intent.kind, 'add');
  assert.equal(submit.candidate.candidateId, 'cand-a');

  const movedEnd = drive([down(1), up(1)], 'MaterialReady', {
    endToken: makeToken({ candidateId: 'cand-b', after: { ...makeToken().after, x: 3 } }),
  });
  assert.equal(submits(movedEnd.effects).length, 0);
  assert.equal(movedEnd.state.mode, 'MaterialReady');
});

test('拖放固定(0,-48)偏移，p在UI而q在场景不得提交', () => {
  const tray = drive(
    [
      down(1, { inTray: true, inScene: false, p: { x: 100, y: 400 } }),
      move(1, { inTray: true, inScene: false, p: { x: 100, y: 380 } }),
      up(1, { inTray: true, inScene: false, p: { x: 100, y: 380 }, qInScene: true }),
    ],
    'MaterialReady'
  );
  assert.deepEqual(TRAY_DRAG_OFFSET, { x: 0, y: -48 });
  const preview = previews(tray.effects).find((effect) => effect.dragOffset !== null);
  assert.deepEqual(preview.at, { x: 100, y: 332 });
  assert.deepEqual(preview.dragOffset, TRAY_DRAG_OFFSET);
  assert.equal(submits(tray.effects).length, 0);
  assert.equal(tray.state.mode, 'MaterialReady');
});

test('托盘首次位移≥8只判一次：沿滚轴TrayScroll，否则MaterialDrag', () => {
  const scroll = drive(
    [
      down(1, { inTray: true, inScene: false, p: { x: 10, y: 10 } }),
      move(1, { inTray: true, inScene: false, p: { x: 14, y: 12 } }), // 5 < 8，未判定
      move(1, { inTray: true, inScene: false, p: { x: 19, y: 10 } }), // |dx|≥|dy| → 滚动
      move(1, { inTray: true, inScene: false, p: { x: 80, y: 10 } }),
    ],
    'MaterialReady'
  );
  assert.equal(TRAY_THRESHOLD, 8);
  assert.equal(scroll.state.mode, 'TrayScroll');
  assert.equal(previews(scroll.effects).length, 0);

  // 滚动锁后离开托盘/进入场景也不得提交
  const scrollAway = drive(
    [
      down(1, { inTray: true, inScene: false, p: { x: 10, y: 10 } }),
      move(1, { inTray: true, inScene: false, p: { x: 19, y: 10 } }),
      move(1, { inTray: false, inScene: true, p: { x: 100, y: 100 } }),
      up(1, { inTray: false, inScene: true, p: { x: 100, y: 100 } }),
    ],
    'MaterialReady'
  );
  assert.equal(scrollAway.state.mode, 'MaterialReady');
  assert.equal(submits(scrollAway.effects).length, 0);

  const drag = drive(
    [
      down(1, { inTray: true, inScene: false, p: { x: 100, y: 400 } }),
      move(1, { inTray: true, inScene: false, p: { x: 100, y: 391 } }), // |dy|>|dx| → 拖放
      move(1, { inTray: false, inScene: true, p: { x: 100, y: 360 } }),
    ],
    'MaterialReady'
  );
  assert.equal(drag.state.mode, 'MaterialDrag');
  const dragPreviews = previews(drag.effects);
  assert.deepEqual(dragPreviews[dragPreviews.length - 1].at, { x: 100, y: 312 });
});

test('PendingCommit第二次down不提交，已发送编辑由协议结清', () => {
  const first = drive([down(1), up(1)], 'MaterialReady');
  assert.equal(submits(first.effects).length, 1);
  assert.equal(first.state.mode, 'PendingCommit');

  const second = drive([down(1), up(1)], 'MaterialReady', { state: first.state });
  assert.equal(submits(second.effects).length, 0);
  assert.equal(second.state.mode, 'PendingCommit');

  const cancelWhilePending = drive([{ kind: 'Cancel', reason: 'Back' }], 'MaterialReady', {
    state: first.state,
  });
  assert.equal(cancels(cancelWhilePending.effects).length, 0);
  assert.equal(cancelWhilePending.state.mode, 'PendingCommit');

  const settled = reduceInput(first.state, { kind: 'CommitResult', status: 'accepted' });
  assert.equal(settled.state.mode, 'MaterialReady');
  assert.equal(settled.state.pending, null);
});

test('相机按钮先Cancel后Camera，不清作品/历史状态', () => {
  const out = drive(
    [down(1), { kind: 'CameraCommand', action: 'Left45' }],
    'MaterialReady'
  );
  const relevant = out.effects.filter((effect) => effect.kind === 'Cancel' || effect.kind === 'Camera');
  assert.equal(relevant.length, 2);
  assert.equal(relevant[0].kind, 'Cancel');
  assert.equal(relevant[0].reason, 'Camera');
  assert.equal(relevant[1].kind, 'Camera');
  assert.equal(relevant[1].action, 'Left45');
  assert.equal(out.state.workId, 'w');
  assert.equal(out.state.mode, 'WaitAllPointersUp');
});

test('CancelReason每项至少一个来源用例且进入WaitAllPointersUp', () => {
  const cases = [
    ['SecondPointer', [down(1), down(2)]],
    ['PointerCancel', [down(1), { kind: 'Cancel', reason: 'PointerCancel' }]],
    ['LostCapture', [down(1), { kind: 'Cancel', reason: 'LostCapture' }]],
    ['Tool', [down(1), { kind: 'Tool', tool: 'Remove' }]],
    ['Material', [down(1), { kind: 'PickMaterial', material: { typeId: 'brick-1x2', colorId: 'coral', rotationQuarterTurns: 0 } }]],
    ['Mode', [down(1), { kind: 'EnterObserve' }]],
    ['Work', [down(1), { kind: 'SwitchWork', workId: 'w2' }]],
    ['Back', [down(1), { kind: 'Back' }]],
    ['Background', [down(1), { kind: 'Background' }]],
    ['Layout', [down(1), { kind: 'Layout' }]],
    ['Camera', [down(1), { kind: 'CameraCommand', action: 'Island' }]],
  ];
  assert.equal(cases.length, 11);
  for (const [reason, events] of cases) {
    const out = drive(events, 'MaterialReady');
    const found = cancels(out.effects);
    assert.equal(found.length, 1, `reason ${reason} 必须产生一次 Cancel`);
    assert.equal(found[0].reason, reason);
    assert.equal(out.state.mode, 'WaitAllPointersUp', `reason ${reason} 后应等待残留触点抬起`);
  }
});

test('工具先取消预览并提高modeEpoch，之后才执行撤销/改色/旋转/拆除', () => {
  for (const tool of ['Undo', 'Recolor', 'Rotate', 'Remove']) {
    const out = drive([down(1), { kind: 'Tool', tool }], 'MaterialReady');
    assert.equal(cancels(out.effects).length, 1);
    assert.equal(cancels(out.effects)[0].reason, 'Tool');
    assert.ok(out.state.epochs.modeEpoch > 1);
  }
});

test('Selected只能显式拿起/移动，普通点旧块不拖动', () => {
  const selectedBlock = makeBlock();
  const tapped = drive([down(1), move(1, { p: { x: 160, y: 120 } }), up(1)], 'Selected', {
    selectedBlock,
  });
  assert.equal(submits(tapped.effects).length, 0);
  assert.equal(tapped.state.mode, 'Selected');

  const picked = reduceInput(tapped.state, { kind: 'MoveSelected' });
  assert.equal(picked.state.mode, 'MoveReady');
  assert.equal(picked.state.gesture, null);

  const moving = drive(
    [down(1), move(1, { p: { x: 150, y: 140 } }), up(1, { p: { x: 150, y: 140 } })],
    'MoveReady',
    { state: picked.state }
  );
  const moveSubmits = submits(moving.effects);
  assert.equal(moveSubmits.length, 1);
  assert.equal(moveSubmits[0].intent.kind, 'move');
  assert.equal(moveSubmits[0].intent.blockId, 'm');
  assert.equal(moving.state.mode, 'PendingCommit');

  const noop = reduceInput(moving.state, { kind: 'CommitResult', status: 'noop' });
  assert.equal(noop.state.mode, 'Selected');
});

test('Observe单指环绕、双指缩放平移；搭建空白拖不转镜头', () => {
  const orbit = drive([down(1), move(1, { p: { x: 140, y: 90 } }), up(1)], 'Observe');
  const orbitCameras = cameras(orbit.effects);
  assert.equal(orbitCameras[0].action, 'OrbitStart');
  assert.ok(orbitCameras.some((effect) => effect.action === 'Orbit'));
  assert.equal(submits(orbit.effects).length, 0);

  const pinch = drive(
    [down(1), down(2), move(2, { p: { x: 160, y: 120 } }), up(2), up(1)],
    'Observe'
  );
  const pinchCameras = cameras(pinch.effects);
  assert.ok(pinchCameras.some((effect) => effect.action === 'PinchStart'));
  assert.ok(pinchCameras.some((effect) => effect.action === 'Pinch'));
  assert.equal(cancels(pinch.effects).length, 0);

  const build = drive([down(1), move(1, { p: { x: 160, y: 120 } }), up(1)], 'MaterialReady');
  assert.equal(cameras(build.effects).length, 0);
});

test('返回搭建恢复进入前待放或选择状态，不恢复候选/拿起事务', () => {
  const selectedBlock = makeBlock();
  const ready = createInputState('Selected', {
    workId: 'w',
    epochs: EPOCHS,
    material: MATERIAL,
    selectedBlock,
  });
  const observe = reduceInput(ready, { kind: 'EnterObserve' });
  assert.equal(observe.state.mode, 'Observe');
  assert.equal(observe.state.lastPresented, null);

  const back = reduceInput(observe.state, { kind: 'ReturnBuild' });
  assert.equal(back.state.mode, 'Selected');
  assert.equal(back.state.gesture, null);
  assert.equal(back.state.lastPresented, null);

  const building = createInputState('MaterialReady', { workId: 'w', epochs: EPOCHS, material: MATERIAL });
  const observeFromBuild = reduceInput(building, { kind: 'EnterObserve' });
  const backToBuild = reduceInput(observeFromBuild.state, { kind: 'ReturnBuild' });
  assert.equal(backToBuild.state.mode, 'MaterialReady');
});

test('重复Up/兼容click/动画结束不再Submit', () => {
  const first = drive([down(1), up(1)], 'MaterialReady');
  const extra = drive([up(1)], 'MaterialReady', { state: first.state });
  assert.equal(submits(extra.effects).length, 0);
  assert.equal(extra.state.mode, 'PendingCommit');
});
