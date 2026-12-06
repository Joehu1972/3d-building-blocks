import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSaveHarness, makeDocument } from '../helpers/fakes.mjs';
import { LeaveSaveCoordinator } from '../../.test-build/src/application/lifecycle.js';

const flush = async (h) => h.advance(0);

test('prefs-only 仍保存，旧回执不能盖住新水位', async () => {
  const h = await makeSaveHarness({ workRev: 8, prefsSeq: 2 });
  await h.updatePrefs({ mode: 'observe' }); // prefsSeq = 3，workRev 仍 8
  await h.clock.advance(500);
  assert.equal(h.repo.calls.length, 1);
  assert.equal(h.repo.calls[0].snapshot.document.workRev, 8);
  assert.equal(h.repo.calls[0].snapshot.prefsSeq, 3);
  assert.equal(h.repo.calls[0].snapshot.resumePrefs.mode, 'observe');
  assert.equal(h.status(), 'saving');

  await h.updatePrefs({ mode: 'edit' }); // prefsSeq = 4
  h.repo.resolveNext({ workRev: 8, prefsSeq: 3 });
  await flush(h);
  assert.notEqual(h.status(), 'saved');
  // 旧回执只推进水位，必须继续请求最新状态。
  assert.equal(h.repo.calls.length, 2);
  assert.equal(h.repo.calls[1].snapshot.prefsSeq, 4);

  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.status(), 'saved');
});

test('合法编辑去抖 500ms，连续编辑最长 1s 必须请求最新快照', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.addBlock();
  await h.advance(499);
  assert.equal(h.repo.calls.length, 0);
  await h.advance(1);
  assert.equal(h.repo.calls.length, 1);
  assert.equal(h.repo.calls[0].snapshot.document.workRev, 1);
  h.repo.resolveNext();
  await flush(h);

  const second = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await second.addBlock();
  await second.advance(300);
  await second.addBlock();
  await second.advance(300);
  await second.addBlock();
  await second.advance(300);
  assert.equal(second.repo.calls.length, 0, '去抖被持续编辑不断重置');
  await second.advance(100);
  assert.equal(second.repo.calls.length, 1);
  assert.equal(second.repo.calls[0].snapshot.document.blocks.length, 3);
  assert.equal(second.repo.calls[0].snapshot.document.workRev, 3);
});

test('同作品单 inFlight，期间新请求合并为最新不可变快照', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.addBlock();
  await h.advance(500);
  assert.equal(h.repo.pendingCount(), 1);
  const firstSnapshot = h.repo.calls[0].snapshot;

  await h.addBlock();
  await h.addBlock();
  await h.advance(500);
  // 仍然只有一个写入进行，新的最新状态只排队。
  assert.equal(h.repo.pendingCount(), 1);
  assert.equal(h.repo.calls.length, 1);
  firstSnapshot.document.blocks.push({ blockId: 'tamper' }); // 已验证是克隆快照，不共享可变引用
  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.repo.calls.length, 2);
  assert.equal(h.repo.calls[1].snapshot.document.blocks.length, 3);
  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.status(), 'saved');
});

test('A 保存中切 B：A 回执只推进 A，B 排队保存且水位独立', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  const docB = makeDocument('b', 0);
  h.addWork('b', docB, 0);

  await h.updatePrefsFor('w', { mode: 'observe' });
  await h.advance(500);
  assert.equal(h.repo.calls.length, 1);
  assert.equal(h.repo.calls[0].snapshot.document.workId, 'w');

  await h.updatePrefsFor('b', { mode: 'edit' });
  await h.advance(500);
  assert.equal(h.repo.calls.length, 1, 'B 等待单一写入队列');

  h.repo.resolveNext({ workRev: 0, prefsSeq: 1 });
  await flush(h);
  assert.equal(h.repo.calls.length, 2);
  assert.equal(h.repo.calls[1].snapshot.document.workId, 'b');
  assert.equal(h.status('w'), 'saved');
  assert.notEqual(h.status('b'), 'saved');

  h.repo.resolveNext({ workRev: 0, prefsSeq: 1 });
  await flush(h);
  assert.equal(h.status('w'), 'saved');
  assert.equal(h.status('b'), 'saved');
  // 两个作品各自保留自己的修订/偏好，不因迟到回执互相覆盖。
  assert.equal(h.works.state('w').document.workRev, 0);
  assert.equal(h.works.state('b').document.workRev, 0);
  assert.equal(h.works.state('b').prefsSeq, 1);
});

test('flush 取消去抖并立即请求，等待可靠回执后才返回', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.updatePrefs({ mode: 'observe' });
  const pending = h.autosave.flush('w');
  assert.equal(h.repo.calls.length, 1);
  assert.equal(h.status(), 'saving');
  h.repo.resolveNext();
  await pending;
  assert.equal(h.status(), 'saved');
});

test('保存进行中 flush，回执覆盖当前状态后回到已保存而不是永久停留保存中', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.addBlock();
  await h.advance(500);
  assert.equal(h.repo.pendingCount(), 1);
  assert.equal(h.status(), 'saving');

  const flushing = h.autosave.flush('w');
  await h.advance(0);
  assert.equal(h.repo.pendingCount(), 1, '同作品仍只有一个 inFlight');
  assert.equal(h.autosave.saveState('w').queuedSnapshot !== null, true, 'flush 期间应排队同一快照');

  h.repo.resolveNext();
  await flushing;
  await flush(h);
  assert.equal(h.autosave.saveState('w').queuedSnapshot, null, '回执覆盖后必须清掉排队快照');
  assert.equal(h.status(), 'saved');
});

test('dispose 清理所有定时器，不再请求保存', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.updatePrefs({ mode: 'observe' });
  h.autosave.dispose();
  await h.advance(5000);
  assert.equal(h.repo.calls.length, 0);
});

test('满盘/写入失败显示 unsaved，flush 拒绝；retry 后水位正确', async () => {
  const h = await makeSaveHarness({ workRev: 2, prefsSeq: 1 });
  h.repo.failCommits = 1;
  await assert.rejects(h.autosave.flush('w'));
  assert.equal(h.status(), 'unsaved');

  const pending = h.autosave.retry('w');
  assert.equal(h.repo.calls.length, 2);
  h.repo.resolveNext();
  await pending;
  assert.equal(h.status(), 'saved');
  assert.equal(h.repo.documents.get('w').workRev, 2);
  assert.equal(h.repo.documents.get('w').prefsSeq, 1);
});

test('回执 session/lease 不匹配不标已保存', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.updatePrefs({ mode: 'observe' });
  await h.advance(500);
  h.repo.resolveNext({ processSessionId: 'p-other', authorityEpoch: 9 });
  await flush(h);
  assert.notEqual(h.status(), 'saved');

  // 迟到/旧会话回执不推进水位；显式重试当前权威状态后才可标已保存。
  const pending = h.autosave.retry('w');
  assert.equal(h.repo.calls.length, 2);
  h.repo.resolveNext();
  await pending;
  assert.equal(h.status(), 'saved');
});

test('排队、检查点成功和缩略图完成都不能替代可靠回执', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  assert.equal(h.status(), 'unsaved');
  await h.updatePrefs({ mode: 'observe' });
  // Works 检查点已经成功，但没有可靠提交回执。
  assert.equal(h.works.state('w').prefsSeq, 1);
  assert.notEqual(h.status(), 'saved');
  await h.advance(500);
  assert.equal(h.repo.pendingCount(), 1);
  assert.notEqual(h.status(), 'saved');
});

test('两个作品待存时公平轮转，旧作品不因切新作品丢失', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  h.addWork('b', makeDocument('b', 0), 0);
  await h.updatePrefsFor('w', { mode: 'observe' });
  await h.updatePrefsFor('b', { mode: 'edit' });
  await h.advance(500);
  assert.equal(h.repo.calls.length, 1);
  const first = h.repo.calls[0].snapshot.document.workId;

  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.repo.calls.length, 2);
  const second = h.repo.calls[1].snapshot.document.workId;
  assert.notEqual(first, second);

  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.status('w'), 'saved');
  assert.equal(h.status('b'), 'saved');
});

test('返回/切作品/后台先取消活动事务，再立即请求最新保存', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.updatePrefs({ mode: 'observe' });
  const events = [];
  const coordinator = new LeaveSaveCoordinator({
    cancelActive: () => events.push('cancel'),
    flush: async (workId) => {
      events.push(`flush:${workId}`);
      await h.autosave.flush(workId);
    },
  });

  const pending = coordinator.background('w');
  assert.deepEqual(events, ['cancel', 'flush:w']);
  assert.equal(h.repo.calls.length, 1);
  h.repo.resolveNext();
  await pending;
  assert.equal(h.status(), 'saved');
  assert.deepEqual(events, ['cancel', 'flush:w']);

  // 切作品与返回走同一策略；已保存时 flush 立即返回但不重新取消手势状态。
  await coordinator.switchWork('w');
  assert.deepEqual(events, ['cancel', 'flush:w', 'cancel', 'flush:w']);
});
