import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FakeRepository,
  makeDocument,
  makeSaveHarness,
  defaultPrefs,
} from '../helpers/fakes.mjs';

test('create 可靠提交初始代后再打开，空文档/默认偏好/无历史/ID 唯一', async () => {
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0, autoResolve: true });
  const outcome = await h.library.create();
  assert.equal(outcome.status, 'created');
  const { document, resumePrefs, prefsSeq } = outcome.state;
  assert.notEqual(document.workId, 'w');
  assert.equal(document.blocks.length, 0);
  assert.equal(document.workRev, 0);
  assert.equal(document.schemaVersion, 1);
  assert.deepEqual(document.board, { width: 32, depth: 32, height: 16, capacity: 300 });
  assert.ok(document.name.length > 0);
  assert.equal(prefsSeq, 0);
  assert.deepEqual(resumePrefs, defaultPrefs());
  assert.equal(outcome.state.history.commands.length, 0);
  assert.equal(h.works.isOpen(document.workId), true);

  const createCalls = h.repo.calls.filter((call) => call.saveId.startsWith('create-'));
  assert.equal(createCalls.length, 1);
  assert.equal(createCalls[0].snapshot.document.workId, document.workId);
  assert.equal((await h.repo.load(document.workId)).status, 'ok');
});

test('open 从磁盘代恢复文档与偏好，历史为空并清理悬空选中引用', async () => {
  const doc = makeDocument('w', 5, { blocks: [] });
  const document = { ...doc, name: '已存作品' };
  const repository = new FakeRepository({ documents: [document], prefsSeq: 4, prefs: { mode: 'edit', selectedBlockId: 'missing-block' } });
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0, repository });
  h.works.close('w');

  const outcome = await h.library.open('w');
  assert.equal(outcome.status, 'ok');
  assert.equal(outcome.state.document.workRev, 5);
  assert.equal(outcome.state.document.name, '已存作品');
  assert.equal(outcome.state.prefsSeq, 4);
  assert.equal(outcome.state.resumePrefs.mode, 'edit');
  assert.equal(outcome.state.resumePrefs.selectedBlockId, null);
  assert.equal(outcome.state.history.commands.length, 0);
});

test('open 已打开作品返回内存权威，不重读磁盘；fallback 保留已找回修订', async () => {
  const doc = makeDocument('w', 0);
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0 });
  const again = await h.library.open('w');
  assert.equal(again.status, 'ok');
  assert.equal(again.state, h.works.state('w'));

  const fallbackRepo = new FakeRepository({ documents: [doc] });
  fallbackRepo.loadResults.set('w', {
    status: 'fallback',
    generation: {
      schemaVersion: 1,
      catalogVersion: 1,
      workId: 'w',
      storageSeq: 6,
      workRev: 6,
      prefsSeq: 1,
      payload: { document: makeDocument('w', 6), resumePrefs: defaultPrefs(), prefsSeq: 1 },
      checksum: 'fake',
    },
  });
  const h2 = await makeSaveHarness({ workRev: 0, prefsSeq: 0, repository: fallbackRepo });
  h2.works.close('w');
  const outcome = await h2.library.open('w');
  assert.equal(outcome.status, 'fallback');
  assert.equal(outcome.state.document.workRev, 6);
});

test('open 对 newer/corrupt/deleted 返回占位且不打开作品', async () => {
  for (const status of ['newer', 'corrupt', 'deleted', 'delete-marker-error']) {
    const repository = new FakeRepository({ documents: [] });
    repository.loadResults.set('w', { status, workId: 'w' });
    const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0, repository });
    h.works.close('w');
    const outcome = await h.library.open('w');
    assert.equal(outcome.status, status);
    assert.equal(h.works.isOpen('w'), false);
  }
});

test('list 从仓储列出作品，为异常状态保留占位并隐藏已删除', async () => {
  const repository = new FakeRepository({ documents: [makeDocument('ok1', 3)] });
  repository.loadResults.set('new1', { status: 'newer', workId: 'new1' });
  repository.loadResults.set('bad1', { status: 'corrupt', workId: 'bad1' });
  repository.loadResults.set('marker1', { status: 'delete-marker-error', workId: 'marker1' });
  repository.deleted.add('gone');
  const h = await makeSaveHarness({ workRev: 0, prefsSeq: 0, repository });
  const entries = await h.library.list();
  const byId = new Map(entries.map((entry) => [entry.workId, entry]));
  assert.equal(byId.get('ok1').status, 'ok');
  assert.equal(byId.get('ok1').name, makeDocument('ok1', 3).name);
  assert.equal(byId.get('new1').status, 'newer');
  assert.equal(byId.get('bad1').status, 'corrupt');
  assert.equal(byId.get('marker1').status, 'delete-marker-error');
  for (const id of ['new1', 'bad1', 'marker1']) assert.ok(byId.get(id).name.length > 0);
  assert.equal(byId.has('gone'), false);
});

test('deleteConfirmed 成功后关闭作品、清历史与缩略图、列表不再出现', async () => {
  let removed = null;
  const h = await makeSaveHarness({
    workRev: 0,
    prefsSeq: 0,
    autoResolve: true,
    thumbnails: {
      async put() {},
      async removeWork(workId) {
        removed = workId;
      },
    },
  });
  const created = await h.library.create();
  const id = created.state.document.workId;
  const outcome = await h.library.deleteConfirmed(id, 'del-create');
  assert.equal(outcome.status, 'deleted');
  assert.equal(removed, id);
  assert.equal(h.works.isOpen(id), false);
  assert.equal((await h.repo.load(id)).status, 'deleted');
  const entries = await h.library.list();
  assert.equal(entries.some((entry) => entry.workId === id), false);
});

test('已删除作品 ID 不在新建时复用', async () => {
  const ids = ['fixed', 'fixed', 'fixed2'];
  let index = 0;
  const h = await makeSaveHarness({
    workRev: 0,
    prefsSeq: 0,
    autoResolve: true,
    newId: () => ids[Math.min(index++, ids.length - 1)],
  });
  const first = await h.library.create();
  assert.equal(first.state.document.workId, 'fixed');
  await h.library.deleteConfirmed('fixed', 'del-fixed');
  const second = await h.library.create();
  assert.notEqual(second.state.document.workId, 'fixed');
  assert.equal(second.state.document.workId, 'fixed2');
});
