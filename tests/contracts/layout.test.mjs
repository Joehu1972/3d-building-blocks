import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAP,
  MIN_TARGET,
  TABLET_SHORT_SIDE,
  chooseLayout,
} from '../../.test-build/src/features/editor/layout.js';

const INSETS_FULL = { top: 24, right: 24, bottom: 24, left: 24 };

function safeArea(width, height, insets) {
  return {
    x: insets.left,
    y: insets.top,
    width: width - insets.left - insets.right,
    height: height - insets.top - insets.bottom,
  };
}

function assertInside(rect, safe, label) {
  assert.ok(rect.x >= safe.x - 1e-9, `${label}.x 不得进入安全区`);
  assert.ok(rect.y >= safe.y - 1e-9, `${label}.y 不得进入安全区`);
  assert.ok(rect.x + rect.width <= safe.x + safe.width + 1e-9, `${label} 右边界越出安全区`);
  assert.ok(rect.y + rect.height <= safe.y + safe.height + 1e-9, `${label} 下边界越出安全区`);
  assert.ok(rect.width >= MIN_TARGET, `${label} 宽度至少 ${MIN_TARGET}`);
  assert.ok(rect.height >= MIN_TARGET, `${label} 高度至少 ${MIN_TARGET}`);
}

function assertOverlapFree(a, b) {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  assert.ok(overlapX <= 0 || overlapY <= 0, '场景与托盘不得重叠');
}

test('四组尺寸扣安全区后分别命中四布局', () => {
  const cases = [
    {
      width: 1280,
      height: 800,
      insets: INSETS_FULL,
      kind: 'tablet-landscape',
      trayAxis: 'side',
    },
    {
      width: 800,
      height: 1280,
      insets: INSETS_FULL,
      kind: 'tablet-portrait',
      trayAxis: 'bottom',
    },
    {
      width: 390,
      height: 844,
      insets: { top: 47, right: 0, bottom: 34, left: 0 },
      kind: 'phone-portrait',
      trayAxis: 'bottom',
    },
    {
      width: 844,
      height: 390,
      insets: { top: 0, right: 47, bottom: 20, left: 47 },
      kind: 'phone-landscape',
      trayAxis: 'side',
    },
  ];

  for (const entry of cases) {
    const plan = chooseLayout(entry.width, entry.height, entry.insets);
    assert.equal(plan.kind, entry.kind, `${entry.width}x${entry.height} 布局`);
    assert.equal(plan.trayAxis, entry.trayAxis);
    assert.equal(plan.minTarget, MIN_TARGET);
    assert.equal(plan.gap, GAP);
    assert.ok(plan.trayItemSize >= MIN_TARGET);
    assert.ok(plan.sceneRect.width > 0 && plan.sceneRect.height > 0);

    const safe = safeArea(entry.width, entry.height, entry.insets);
    assertInside(plan.sceneRect, safe, 'sceneRect');
    assertInside(plan.trayRect, safe, 'trayRect');
    assertOverlapFree(plan.sceneRect, plan.trayRect);
  }
});

test('断点先扣安全区：原始短边够平板，扣除后仍按手机布局', () => {
  // 原始 800 短边本可命中平板，但上下安全区各 130 后只剩 540。
  const plan = chooseLayout(1280, 800, { top: 130, right: 24, bottom: 130, left: 24 });
  assert.equal(plan.kind, 'phone-landscape');
  assert.ok(plan.shortSide < TABLET_SHORT_SIDE);

  // 竖屏同理：左右安全区扣除后短边小于 600。
  const portrait = chooseLayout(800, 1280, { top: 24, right: 130, bottom: 24, left: 130 });
  assert.equal(portrait.kind, 'phone-portrait');
});

test('手机分页减少可见材料数量，不缩小触点', () => {
  const tablet = chooseLayout(1280, 800, INSETS_FULL);
  const phonePortrait = chooseLayout(390, 844, { top: 47, right: 0, bottom: 34, left: 0 });
  const phoneLandscape = chooseLayout(844, 390, { top: 0, right: 47, bottom: 20, left: 47 });

  for (const phone of [phonePortrait, phoneLandscape]) {
    assert.ok(phone.itemsPerPage > 0);
    assert.ok(phone.itemsPerPage < tablet.itemsPerPage, '手机每页材料应少于平板');
    assert.ok(Math.ceil(12 / phone.itemsPerPage) > 1, '手机材料必须分页');
    assert.equal(phone.minTarget, MIN_TARGET, '分页不能缩小触点');
    assert.equal(phone.trayItemSize, MIN_TARGET);
  }
  assert.equal(Math.ceil(12 / tablet.itemsPerPage), 1, '平板一页展示全部形状');
});

test('横屏托盘在侧边，竖屏托盘在底部', () => {
  const landscape = chooseLayout(1280, 800, INSETS_FULL);
  assert.equal(landscape.trayAxis, 'side');
  assert.ok(landscape.trayRect.x > landscape.sceneRect.x, '侧边托盘位于场景右侧');
  assert.equal(landscape.trayRect.y, landscape.sceneRect.y);

  const portrait = chooseLayout(800, 1280, INSETS_FULL);
  assert.equal(portrait.trayAxis, 'bottom');
  assert.ok(portrait.trayRect.y > portrait.sceneRect.y, '底部托盘位于场景下方');
  assert.equal(portrait.trayRect.x, portrait.sceneRect.x);
});

test('极小可用区域也不产生非法矩形', () => {
  const plan = chooseLayout(80, 60, { top: 24, right: 24, bottom: 24, left: 24 });
  assert.ok(plan.sceneRect.width >= 0);
  assert.ok(plan.sceneRect.height >= 0);
  assert.ok(plan.trayRect.width >= 0);
  assert.ok(plan.trayRect.height >= 0);
  assert.equal(plan.kind, 'phone-landscape');
});
