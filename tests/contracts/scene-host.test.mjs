import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('src/adapters/uni/SceneHost.vue', 'utf8');
const renderScript = source.match(/<script module="render" lang="renderjs">([\s\S]*?)<\/script>/)[1];
const component = runInNewContext(renderScript.replace('export default', 'globalThis.component ='));

test('提交结果携带快照时，先更新场景，再结束输入提交状态', () => {
  const calls = [];
  const document = { workId: 'work-1', blocks: [{ blockId: 'block-1' }] };
  const host = {
    api: {
      replace: (value) => calls.push(['replace', value]),
      clearPresented: () => calls.push(['clear']),
      setMoveSource: (value) => calls.push(['move', value]),
    },
    dispatch: (event) => calls.push(['dispatch', event.kind]),
  };
  component.methods.onHostPacket.call(host, { kind: 'commit-result', status: 'accepted', document });
  assert.equal(calls[0][0], 'replace');
  assert.equal(calls[0][1], document);
  assert.equal(calls.at(-1)[1], 'CommitResult');
});

test('激活快照同时应用画质，避免同一轮 Vue 更新丢失激活消息', () => {
  const calls = [];
  const host = {
    api: {
      activate: () => calls.push('activate'),
      setQuality: (quality) => calls.push(quality),
    },
    initInput: () => calls.push('input'),
  };
  component.methods.onHostPacket.call(host, {
    kind: 'activate', document: {}, resumePrefs: {}, quality: 'low',
  });
  assert.deepEqual(calls, ['activate', 'low', 'input']);
});
