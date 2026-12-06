import * as THREE from 'three';
import { CATALOG, CATALOG_VERSION } from '../../domain/catalog.js';
import type { BlockRecord, BoardSpec, ResumePrefs, ShapeDefinition, WorkDocument } from '../../domain/types.js';
import { applyCameraPose, boardCenter, createRenderCamera } from './camera.js';
import { Instances, SceneLifetime } from './instances.js';
import type { InstanceMeshPort } from './instances.js';

/**
 * 渲染入口契约：只消费权威快照，不提供任何写作品/历史的接口。
 * prepare/activate/suspend/dispose 为显式资源寿命消息，不依赖 renderjs 销毁钩子。
 */
export interface SceneView {
  prepare(canvas: HTMLCanvasElement): Promise<void>;
  activate(document: WorkDocument, prefs: ResumePrefs): void;
  replace(document: WorkDocument): void;
  suspend(): void;
  dispose(): void;
}

type MeshEntry = Readonly<{
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}>;

function geometryFor(shape: ShapeDefinition): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const face of shape.faces) {
    for (let i = 1; i < face.length - 1; i += 1) {
      const a = shape.vertices[face[0]];
      const b = shape.vertices[face[i]];
      const c = shape.vertices[face[i + 1]];
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

const QUARTER_TURN = Math.PI / 2;

/**
 * 本地 Three.js 场景：12 类型共享几何/材质、InstancedMesh 实例颜色、
 * blockId ↔ slot 双映射由纯 Instances 维护。
 */
export class Scene implements SceneView {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private board: THREE.Group | null = null;
  private instances: Instances | null = null;
  private lifetime: SceneLifetime | null = null;
  private readonly meshes = new Map<string, MeshEntry>();
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private currentBoard: BoardSpec | null = null;
  private onResize: (() => void) | null = null;

  async prepare(canvas: HTMLCanvasElement): Promise<void> {
    if (this.renderer) return;
    const context = canvas.getContext('webgl2');
    if (!context) {
      throw new Error('WebGL2Unsupported: this device/webview cannot create a WebGL2 context');
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, 2));
    this.renderer.setClearColor(0xbfe3f7, 1);

    this.scene = new THREE.Scene();
    this.camera = createRenderCamera(canvas.clientWidth / Math.max(1, canvas.clientHeight));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x94a3b8, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(24, 40, 18);
    this.scene.add(sun);

    this.instances = new Instances(this.meshPort());
    this.lifetime = new SceneLifetime({
      startLoop: () => {
        let frame = 0;
        let stopped = false;
        const tick = () => {
          if (stopped) return;
          frame = requestAnimationFrame(tick);
          this.renderFrame();
        };
        frame = requestAnimationFrame(tick);
        return () => {
          stopped = true;
          cancelAnimationFrame(frame);
        };
      },
      bindListener: () => {
        const listener = () => this.resize();
        this.onResize = listener;
        window.addEventListener('resize', listener);
        return () => {
          window.removeEventListener('resize', listener);
          this.onResize = null;
        };
      },
      allocate: () => {
        // GPU 资源按类型在首次使用时创建；生命周期计数由 SceneLifetime 维护。
      },
      release: () => {
        // 释放由 Instances.dispose 与 renderer.dispose 完成。
      },
    });
    await this.lifetime.prepare();
  }

  activate(document: WorkDocument, prefs: ResumePrefs): void {
    if (!this.renderer || !this.scene || !this.camera || !this.instances || !this.lifetime) {
      throw new Error('SceneNotPrepared');
    }
    this.currentBoard = document.board;
    this.ensureBoard(document.board);
    applyCameraPose(this.camera, prefs.camera, document.board);
    this.resize();
    this.instances.replace(document.blocks);
    this.lifetime.activate();
    this.renderFrame();
  }

  replace(document: WorkDocument): void {
    if (!this.instances) return;
    if (!this.currentBoard || this.currentBoard.width !== document.board.width) {
      this.ensureBoard(document.board);
    }
    this.instances.replace(document.blocks);
    this.renderFrame();
  }

  suspend(): void {
    this.lifetime?.suspend();
  }

  dispose(): void {
    this.lifetime?.dispose();
    this.instances?.dispose();
    this.instances = null;
    for (const entry of this.meshes.values()) {
      this.scene?.remove(entry.mesh);
      entry.geometry.dispose();
      entry.material.dispose();
    }
    this.meshes.clear();
    if (this.board && this.scene) {
      this.scene.remove(this.board);
      this.board = null;
    }
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.currentBoard = null;
    this.onResize = null;
  }

  private meshPort(): InstanceMeshPort {
    return {
      allocate: (typeId, capacity) => {
        if (!this.scene) return;
        const shape = CATALOG.find((entry) => entry.typeId === typeId);
        if (!shape) throw new Error(`UnknownType: ${typeId}`);
        const geometry = geometryFor(shape);
        const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
        const mesh = new THREE.InstancedMesh(geometry, material, capacity);
        mesh.count = 0;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        this.scene.add(mesh);
        this.meshes.set(typeId, { mesh, geometry, material });
      },
      setCount: (typeId, count) => {
        const entry = this.meshes.get(typeId);
        if (entry) entry.mesh.count = count;
      },
      setMatrix: (typeId, slot, block) => {
        const entry = this.meshes.get(typeId);
        if (!entry) return;
        this.composeMatrix(block);
        entry.mesh.setMatrixAt(slot, this.matrix);
        entry.mesh.instanceMatrix.needsUpdate = true;
      },
      setColor: (typeId, slot, srgb) => {
        const entry = this.meshes.get(typeId);
        if (!entry) return;
        entry.mesh.setColorAt(slot, new THREE.Color(srgb));
        if (entry.mesh.instanceColor) entry.mesh.instanceColor.needsUpdate = true;
      },
      markNeedsUpdate: (typeId, bounds) => {
        const entry = this.meshes.get(typeId);
        if (!entry) return;
        entry.mesh.instanceMatrix.needsUpdate = true;
        if (bounds) {
          // 删除/补洞后必须重算包围体，避免“看得见但点不到”的旧包围球。
          entry.mesh.computeBoundingBox();
          entry.mesh.computeBoundingSphere();
        }
      },
      release: (typeId) => {
        const entry = this.meshes.get(typeId);
        if (!entry) return;
        this.scene?.remove(entry.mesh);
        entry.geometry.dispose();
        entry.material.dispose();
        this.meshes.delete(typeId);
      },
    };
  }

  private composeMatrix(block: BlockRecord): void {
    this.position.set(block.x + 0.5, block.y, block.z + 0.5);
    this.quaternion.setFromAxisAngle(this.axisY, -block.rotationQuarterTurns * QUARTER_TURN);
    this.matrix.compose(this.position, this.quaternion, this.scale);
  }

  private ensureBoard(board: BoardSpec): void {
    if (!this.scene) return;
    if (this.board) {
      this.scene.remove(this.board);
      this.board = null;
    }
    const group = new THREE.Group();
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(board.width, board.depth),
      new THREE.MeshLambertMaterial({ color: 0xdcefc8 })
    );
    ground.rotation.x = -Math.PI / 2;
    const center = boardCenter(board);
    ground.position.set(center[0], 0, center[2]);
    group.add(ground);
    const grid = new THREE.GridHelper(board.width, board.width, 0x9ab88a, 0xb9d3aa);
    grid.position.set(center[0], 0.002, center[2]);
    group.add(grid);
    this.scene.add(group);
    this.board = group;
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const canvas = this.renderer.domElement;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private renderFrame(): void {
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }
}

/** 目录版本随构建产物一起导出，两侧开场可核对是否一致。 */
export const RENDER_CATALOG_VERSION = CATALOG_VERSION;
