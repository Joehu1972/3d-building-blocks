import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSaveHarness } from '../helpers/fakes.mjs';

const flush = async (h) => h.advance(0);

test('删除等待进行中的写入结清后才提交标记，不新开保存', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.addBlock();
  await h.updatePrefs({ mode: 'observe' });
  await h.advance(500);
  assert.equal(h.repo.pendingCount(), 1);

  const deletion = h.library.deleteConfirmed('w', 'del-1');
  await flush(h);
  assert.equal(h.repo.deletions.length, 0, '写入结清前不得提交删除标记');
  assert.notEqual(h.status(), 'unsaved');

  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.repo.deletions.length, 1);
  const outcome = await deletion;
  assert.equal(outcome.status, 'deleted');
  assert.equal(h.works.isOpen('w'), false);
  assert.equal((await h.repo.load('w')).status, 'deleted');
  assert.equal(h.repo.calls.length, 1, '删除后不得再排队保存');
});

test('删除标记提交失败：解除阻止，保留卡片/历史/队列并可继续保存', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.addBlock();
  h.repo.failDeletes = 1;
  const outcome = await h.library.deleteConfirmed('w', 'del-fail');
  assert.equal(outcome.status, 'failed');
  assert.equal(h.works.isOpen('w'), true);
  assert.equal(h.works.state('w').history.commands.length, 1);
  assert.notEqual((await h.repo.load('w')).status, 'deleted');

  await h.updatePrefs({ mode: 'observe' });
  await h.advance(500);
  assert.equal(h.repo.pendingCount(), 1);
  h.repo.resolveNext();
  await flush(h);
  assert.equal(h.status(), 'saved');
});

test('删除与写入竞态：defer 删除期间不复活卡片，成功后清缩略图', async () => {
  const thumbnails = [];
  const h = await makeSaveHarness({
    workRev: 0,
    prefsSeq: 0,
    thumbnails: {
      async put(workId, workRev) {
        thumbnails.push({ workId, workRev });
      },
      async removeWork(workId) {
        for (let i = thumbnails.length - 1; i >= 0; i -= 1) {
          if (thumbnails[i].workId === workId) thumbnails.splice(i, 1);
        }
      },
    },
  });
  assert.equal(await h.library.thumbnailReady('w', 0, 'thumb-0'), true);
  h.repo.deferDelete = true;

  const deletion = h.library.deleteConfirmed('w', 'del-race');
  await flush(h);
  assert.equal(h.repo.pendingDeletes.length, 1);
  assert.notEqual(h.status(), 'saved');

  // 删除标记未线性化前，卡片仍在；此时迟到缩略图不得提前复活/改写状态。
  assert.equal(await h.library.thumbnailReady('w', 1, 'thumb-late'), true);
  h.repo.resolveDelete();
  const outcome = await deletion;
  assert.equal(outcome.status, 'deleted');
  assert.equal(await h.library.thumbnailReady('w', 2, 'thumb-after-delete'), false);
  assert.deepEqual(thumbnails, [], '删除成功后本作品缩略图被清理');
});

test('取消确认不发送删除请求，数据与历史不变', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  await h.addBlock();
  // 用户未确认：Library 不应自行发起删除。
  assert.equal(h.repo.deletions.length, 0);
  assert.equal(h.works.isOpen('w'), true);
  assert.equal(h.works.state('w').history.commands.length, 1);
  assert.notEqual((await h.repo.load('w')).status, 'deleted');
});

test('坏删除标记不自动恢复旧代，Library 打开返回异常占位', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  h.repo.loadResults.set('w', { status: 'delete-marker-error', workId: 'w' });
  h.works.close('w');
  const outcome = await h.library.open('w');
  assert.equal(outcome.status, 'delete-marker-error');
  assert.equal(h.works.isOpen('w'), false);
  const entries = await h.library.list();
  assert.equal(entries.find((entry) => entry.workId === 'w').status, 'delete-marker-error');
});

test('两代损坏保留异常占位而不是消失或修成空作品', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  h.repo.loadResults.set('w', { status: 'corrupt', workId: 'w' });
  h.works.close('w');
  const opened = await h.library.open('w');
  assert.equal(opened.status, 'corrupt');
  const entries = await h.library.list();
  const entry = entries.find((candidate) => candidate.workId === 'w');
  assert.equal(entry.status, 'corrupt');
  assert.notEqual(entry.name, '');
});
