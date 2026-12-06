import type { BlockRecord } from '../../domain/types.js';
import { colorById } from '../../domain/catalog.js';

/**
 * 实例身份映射（纯模块，不导入 Three/DOM）。
 * 渲染适配器注入 mesh 端口；本类只决定 blockId ↔ (typeId, slot) 与颜色/矩阵更新调用。
 */

export type SlotRef = Readonly<{ typeId: string; slot: number }>;

/** 注入的 mesh 端口：真实实现包装 InstancedMesh，测试实现只记录调用。 */
export interface InstanceMeshPort {
  allocate(typeId: string, capacity: number): void;
  setCount(typeId: string, count: number): void;
  setMatrix(typeId: string, slot: number, block: BlockRecord): void;
  setColor(typeId: string, slot: number, srgb: string): void;
  markNeedsUpdate(typeId: string, bounds: boolean): void;
  release(typeId: string): void;
}

export type InstancesOptions = Readonly<{ initialCapacity?: number }>;

const DEFAULT_CAPACITY = 32;

function srgbOf(colorId: string): string {
  const color = colorById(colorId);
  return color ? color.srgb : '#FFF2D6';
}

function nextCapacity(current: number, needed: number): number {
  let capacity = current > 0 ? current : DEFAULT_CAPACITY;
  while (capacity < needed) capacity *= 2;
  return capacity;
}

/**
 * 每类型一个稠密实例数组，slot 连续。删除以末项补洞，并同步更新被搬动块的双向映射。
 * 类型改变必须经过编辑命令；这里不接受同 blockId 换 typeId 的静默重排。
 */
export class Instances {
  private readonly mesh: InstanceMeshPort;
  private readonly initialCapacity: number;
  private readonly slots = new Map<string, string[]>();
  private readonly refs = new Map<string, SlotRef>();
  private readonly records = new Map<string, BlockRecord>();
  private readonly capacities = new Map<string, number>();

  constructor(mesh: InstanceMeshPort, options: InstancesOptions = {}) {
    this.mesh = mesh;
    this.initialCapacity = options.initialCapacity ?? DEFAULT_CAPACITY;
  }

  /** 新增返回新 slot；已存在同类型块原位更新矩阵/颜色并返回原 slot。 */
  put(block: BlockRecord): number {
    const existing = this.refs.get(block.blockId);
    if (existing) {
      if (existing.typeId !== block.typeId) {
        throw new Error(`TypeChangeRequiresCommand: ${block.blockId}`);
      }
      this.records.set(block.blockId, block);
      this.mesh.setMatrix(existing.typeId, existing.slot, block);
      this.mesh.setColor(existing.typeId, existing.slot, srgbOf(block.colorId));
      this.mesh.markNeedsUpdate(existing.typeId, false);
      return existing.slot;
    }

    let list = this.slots.get(block.typeId);
    if (!list) {
      list = [];
      this.slots.set(block.typeId, list);
      this.capacities.set(block.typeId, this.initialCapacity);
      this.mesh.allocate(block.typeId, this.initialCapacity);
    }
    const slot = list.length;
    const capacity = this.capacities.get(block.typeId) ?? this.initialCapacity;
    if (slot >= capacity) {
      const grown = nextCapacity(capacity, slot + 1);
      this.capacities.set(block.typeId, grown);
      this.mesh.allocate(block.typeId, grown);
      // 扩容会重建实例缓冲（新缓冲从单位矩阵/空颜色开始）。必须把已存在的
      // slot 重新写回，否则旧实例会突然全部堆到原点或丢失矩阵/颜色。
      for (let index = 0; index < list.length; index += 1) {
        const existing = this.records.get(list[index]);
        if (!existing) continue;
        this.mesh.setMatrix(block.typeId, index, existing);
        this.mesh.setColor(block.typeId, index, srgbOf(existing.colorId));
      }
      this.mesh.setCount(block.typeId, list.length);
    }

    list.push(block.blockId);
    this.refs.set(block.blockId, { typeId: block.typeId, slot });
    this.records.set(block.blockId, block);
    this.mesh.setMatrix(block.typeId, slot, block);
    this.mesh.setColor(block.typeId, slot, srgbOf(block.colorId));
    this.mesh.setCount(block.typeId, list.length);
    this.mesh.markNeedsUpdate(block.typeId, true);
    return slot;
  }

  /** 删除并补洞：末项搬到被删 slot，双向映射与实例矩阵一起更新。 */
  remove(blockId: string): void {
    const ref = this.refs.get(blockId);
    if (!ref) return;
    const list = this.slots.get(ref.typeId);
    if (!list) return;
    const lastIndex = list.length - 1;
    const lastId = list[lastIndex];

    if (ref.slot !== lastIndex) {
      list[ref.slot] = lastId;
      this.refs.set(lastId, { typeId: ref.typeId, slot: ref.slot });
      const lastRecord = this.records.get(lastId);
      if (lastRecord) {
        this.mesh.setMatrix(ref.typeId, ref.slot, lastRecord);
        this.mesh.setColor(ref.typeId, ref.slot, srgbOf(lastRecord.colorId));
      }
    }
    list.pop();
    this.refs.delete(blockId);
    this.records.delete(blockId);
    this.mesh.setCount(ref.typeId, list.length);
    this.mesh.markNeedsUpdate(ref.typeId, true);
  }

  blockIdAt(typeId: string, slot: number): string | null {
    if (!Number.isInteger(slot) || slot < 0) return null;
    const list = this.slots.get(typeId);
    if (!list || slot >= list.length) return null;
    return list[slot];
  }

  /** 拾取返回的 instanceId 只作槽位，稳定身份必须经此还原。 */
  blockIdForInstance(typeId: string, instanceId: number): string | null {
    return this.blockIdAt(typeId, instanceId);
  }

  slotOf(blockId: string): SlotRef | null {
    const ref = this.refs.get(blockId);
    return ref ? { typeId: ref.typeId, slot: ref.slot } : null;
  }

  count(typeId: string): number {
    return this.slots.get(typeId)?.length ?? 0;
  }

  /** 按权威文档全量对账：删除缺失项、保留稳定 ID、更新移动/颜色。 */
  replace(blocks: readonly BlockRecord[]): void {
    const desired = new Set(blocks.map((block) => block.blockId));
    for (const blockId of [...this.refs.keys()]) {
      if (!desired.has(blockId)) this.remove(blockId);
    }
    for (const block of blocks) {
      const ref = this.refs.get(block.blockId);
      if (ref && ref.typeId !== block.typeId) {
        throw new Error(`TypeChangeRequiresCommand: ${block.blockId}`);
      }
      this.put(block);
    }
  }

  dispose(): void {
    for (const typeId of [...this.capacities.keys()]) this.mesh.release(typeId);
    this.slots.clear();
    this.refs.clear();
    this.records.clear();
    this.capacities.clear();
  }
}

/** 显式资源寿命端口；真实实现绑定 rAF、监听器与 GPU 资源。 */
export type LifetimePort = Readonly<{
  startLoop: () => () => void;
  bindListener: () => () => void;
  allocate: () => void;
  release: () => void;
}>;

type LifetimePhase = 'idle' | 'prepared' | 'active' | 'suspended';

/**
 * prepare/activate/suspend/dispose 每阶段幂等：
 * - prepare 只分配一次 GPU 资源；
 * - activate 最多一条循环、一组监听器；
 * - suspend 只停循环，保留监听器与资源；
 * - dispose 停循环、退监听、释放资源，可再次 prepare。
 */
export class SceneLifetime {
  private readonly port: LifetimePort;
  private phase: LifetimePhase = 'idle';
  private stopLoop: (() => void) | null = null;
  private unbind: (() => void) | null = null;
  private allocations = 0;

  constructor(port: LifetimePort) {
    this.port = port;
  }

  get gpuCount(): number {
    return this.allocations;
  }

  get loopActive(): boolean {
    return this.stopLoop !== null;
  }

  get listenersBound(): boolean {
    return this.unbind !== null;
  }

  async prepare(): Promise<void> {
    if (this.phase !== 'idle') return;
    this.port.allocate();
    this.allocations += 1;
    this.phase = 'prepared';
  }

  activate(): void {
    if (this.phase === 'idle') throw new Error('SceneLifetimeNotPrepared');
    if (this.phase === 'active') return;
    this.stopLoop = this.port.startLoop();
    if (this.unbind === null) this.unbind = this.port.bindListener();
    this.phase = 'active';
  }

  suspend(): void {
    if (this.phase !== 'active') return;
    if (this.stopLoop) {
      this.stopLoop();
      this.stopLoop = null;
    }
    this.phase = 'suspended';
  }

  dispose(): void {
    if (this.stopLoop) {
      this.stopLoop();
      this.stopLoop = null;
    }
    if (this.unbind) {
      this.unbind();
      this.unbind = null;
    }
    while (this.allocations > 0) {
      this.port.release();
      this.allocations -= 1;
    }
    this.phase = 'idle';
  }
}
