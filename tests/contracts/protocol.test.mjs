import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from '../helpers/fakes.mjs';
import { checkEnvelope, MessageOutbox } from '../../.test-build/src/adapters/uni/bridge.js';

const block = (over = {}) => ({
  blockId: 'a',
  typeId: 'brick-1x1',
  colorId: 'cream',
  x: 0,
  y: 0,
  z: 0,
  rotationQuarterTurns: 0,
  ...over,
});

const groundBlock = (over = {}) => block({ blockId: 'a', x: 0, y: 0, z: 0, ...over });

function workWith(blocks, workId = 'w', workRev = 0) {
  return {
    workId,
    name: '作品 1',
    createdAt: '2026-12-07',
    updatedAt: '2026-12-07',
    schemaVersion: 1,
    catalogVersion: 1,
    anchorConvention: 'first-cell-center-v1',
    board: { width: 32, depth: 32, height: 16, capacity: 300 },
    workRev,
    blocks,
  };
}

test('重复请求与丢确认仍只产生一条历史，查询返回确切旧结果', async () => {
  const h = await makeHarness([workWith([])]);
  const req = h.request('w', { kind: 'add', after: groundBlock() });
  const first = await h.works.execute(req);
  assert.equal(first.status, 'accepted');
  assert.equal(first.workRev, 1);

  const retry = await h.works.execute(req);
  assert.deepEqual(retry, first);
  assert.deepEqual(await h.native.query(h.lease, 'w', req.requestId), first);
  assert.equal(h.works.state('w').history.commands.length, 1);
  assert.equal(h.works.state('w').document.workRev, 1);
});

test('同 operationId 异负载返回 RequestConflict，不增历史也不改修订', async () => {
  const h = await makeHarness([workWith([])]);
  const req = h.request('w', { kind: 'add', after: groundBlock() });
  const first = await h.works.execute(req);
  assert.equal(first.status, 'accepted');

  const conflicting = {
    ...req,
    intent: { kind: 'add', after: groundBlock({ x: 5, z: 5 }) },
  };
  const result = await h.works.execute(conflicting);
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'RequestConflict');
  assert.equal(h.works.state('w').history.commands.length, 1);
  assert.equal(h.works.state('w').document.workRev, 1);
  assert.deepEqual(await h.native.query(h.lease, 'w', req.requestId), first);
});

test('旧 authority 被 Work 拒绝；旧 view/mode/协议/作品/修订由信封核对拒绝', async () => {
  const h = await makeHarness([workWith([])]);
  const base = { ...h.envelope('w'), expectedWorkRev: 0 };
  const expected = {
    protocolVersion: 1,
    processSessionId: h.lease.processSessionId,
    authorityEpoch: h.lease.authorityEpoch,
    viewEpoch: 1,
    modeEpoch: 1,
    workId: 'w',
    expectedWorkRev: 0,
  };
  assert.equal(checkEnvelope(base, expected), null);
  assert.equal(checkEnvelope({ ...base, protocolVersion: 2 }, expected), 'StaleSession');
  assert.equal(checkEnvelope({ ...base, processSessionId: 'p9' }, expected), 'StaleSession');
  assert.equal(checkEnvelope({ ...base, authorityEpoch: 9 }, expected), 'StaleSession');
  assert.equal(checkEnvelope({ ...base, viewEpoch: 9 }, expected), 'StaleView');
  assert.equal(checkEnvelope({ ...base, modeEpoch: 9 }, expected), 'StaleMode');
  assert.equal(checkEnvelope({ ...base, workId: 'other' }, expected), 'StaleView');
  assert.equal(checkEnvelope({ ...base, expectedWorkRev: 1 }, expected), 'StaleRevision');

  const stale = await h.works.execute(
    h.request('w', { kind: 'add', after: groundBlock() }, { authorityEpoch: 9 })
  );
  assert.equal(stale.status, 'rejected');
  assert.equal(stale.reason, 'StaleSession');
  assert.equal(h.works.state('w').document.workRev, 0);
  assert.equal(h.works.state('w').history.commands.length, 0);
});

test('operationSeq 高水位拒绝旧序号，新序号按新操作执行', async () => {
  const h = await makeHarness([workWith([])]);
  const first = await h.works.execute(h.request('w', { kind: 'add', after: groundBlock() }));
  assert.equal(first.status, 'accepted');

  const replayed = await h.works.execute(
    h.request('w', { kind: 'add', after: groundBlock({ blockId: 'b', x: 1 }) }, { operationSeq: 1 })
  );
  assert.equal(replayed.status, 'rejected');
  assert.equal(replayed.reason, 'StaleOperation');
  assert.equal(h.works.state('w').history.commands.length, 1);

  const fresh = await h.works.execute(
    h.request('w', { kind: 'add', after: groundBlock({ blockId: 'b', x: 1 }) })
  );
  assert.equal(fresh.status, 'accepted');
  assert.equal(h.works.state('w').history.commands.length, 2);
});

test('迟到结果只更新对应作品，不串改当前作品', async () => {
  const h = await makeHarness([workWith([], 'a'), workWith([], 'b')]);
  await h.works.execute(h.request('a', { kind: 'add', after: groundBlock({ blockId: 'a1' }) }));
  const beforeB = h.works.state('b');

  const late = await h.works.execute(
    h.request('b', { kind: 'add', after: groundBlock({ blockId: 'b1' }) }, { expectedWorkRev: 7 })
  );
  assert.equal(late.status, 'rejected');
  assert.equal(late.reason, 'StaleRevision');
  assert.equal(h.works.state('b').document.workRev, beforeB.document.workRev);
  assert.equal(h.works.state('b').history.commands.length, 0);
  assert.equal(h.works.state('a').document.workRev, 1);
  assert.equal(h.works.state('a').history.commands.length, 1);
});

test('同进程重建后可用新租约查询旧 requestId，旧租约查询过期', async () => {
  const h = await makeHarness([workWith([])]);
  const req = h.request('w', { kind: 'add', after: groundBlock() });
  const first = await h.works.execute(req);
  assert.equal(first.status, 'accepted');
  const oldLease = h.lease;

  h.native.rebuildSameProcess();
  assert.deepEqual(await h.native.query(h.lease, 'w', req.requestId), first);
  assert.equal(await h.native.query(oldLease, 'w', req.requestId), 'expired');
});

test('相同对象两次发送仍按 messageSeq 产生两条消息', () => {
  const outbox = new MessageOutbox();
  const received = [];
  const unsubscribe = outbox.subscribe((message) => received.push(message));
  const payload = { workId: 'w', document: workWith([groundBlock()]) };

  const first = outbox.send('open-snapshot', payload);
  const second = outbox.send('open-snapshot', payload);

  assert.equal(received.length, 2);
  assert.deepEqual(received.map((message) => message.messageSeq), [1, 2]);
  assert.equal(received[0].payload, payload);
  assert.equal(received[1].payload, payload);
  assert.notEqual(first, second);

  unsubscribe();
  outbox.send('open-snapshot', payload);
  assert.equal(received.length, 2);
});
