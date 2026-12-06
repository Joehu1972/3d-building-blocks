import type { Envelope } from '../../ports/protocol.js';

/**
 * 视图路由拒绝原因：只暴露这四个稳定原因，不把协议/作品失配泄漏成新的字符串。
 * - 协议版本、processSessionId、authorityEpoch 失配：StaleSession
 * - viewEpoch 失配（含迟到结果指向旧作品）：StaleView
 * - modeEpoch 失配：StaleMode
 * - expectedWorkRev 失配：StaleRevision
 */
export type StaleReason = 'StaleSession' | 'StaleView' | 'StaleMode' | 'StaleRevision';

export type BridgeExpectation = Readonly<{
  protocolVersion?: number;
  processSessionId: string;
  authorityEpoch: number;
  viewEpoch: number;
  modeEpoch: number;
  workId: string;
  expectedWorkRev?: number;
}>;

export type RoutableEnvelope = Envelope & Readonly<{ expectedWorkRev?: number }>;

/**
 * 严格顺序核对：protocol/session/authority → view → mode → work → expectedWorkRev。
 * 返回 null 表示可以路由；失配直接拒绝，视图刷新后需新手势，不自动重放旧落点。
 */
export function checkEnvelope(
  envelope: RoutableEnvelope,
  expected: BridgeExpectation
): StaleReason | null {
  if (expected.protocolVersion !== undefined && envelope.protocolVersion !== expected.protocolVersion) {
    return 'StaleSession';
  }
  if (
    envelope.processSessionId !== expected.processSessionId ||
    envelope.authorityEpoch !== expected.authorityEpoch
  ) {
    return 'StaleSession';
  }
  if (envelope.viewEpoch !== expected.viewEpoch) return 'StaleView';
  if (envelope.modeEpoch !== expected.modeEpoch) return 'StaleMode';
  if (envelope.workId !== expected.workId) return 'StaleView';
  if (
    expected.expectedWorkRev !== undefined &&
    envelope.expectedWorkRev !== expected.expectedWorkRev
  ) {
    return 'StaleRevision';
  }
  return null;
}

/** 逻辑侧 → 视图的一条已观察消息；messageSeq 单调递增，相同对象重复发送仍是两条消息。 */
export type OutboundMessage = Readonly<{
  kind: string;
  messageSeq: number;
  workId: string | null;
  payload: unknown;
}>;

export type OutboxListener = (message: OutboundMessage) => void;

/**
 * 受观察出站通道。renderjs/Vue 观察普通对象赋值不保证触发通知，
 * 因此每次发送都构造新消息并递增 messageSeq，绝不复用同一对象。
 */
export class MessageOutbox {
  private sequence = 0;
  private readonly listeners = new Set<OutboxListener>();

  get messageSeq(): number {
    return this.sequence;
  }

  send(kind: string, payload: unknown, workId: string | null = null): OutboundMessage {
    this.sequence += 1;
    const message: OutboundMessage = {
      kind,
      messageSeq: this.sequence,
      workId,
      payload,
    };
    for (const listener of [...this.listeners]) listener(message);
    return message;
  }

  subscribe(listener: OutboxListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.listeners.clear();
  }
}

/** 逻辑侧 → 视图的应用级出站通道；页面/组件通过 subscribe 观察。 */
export const viewOutbox = new MessageOutbox();
