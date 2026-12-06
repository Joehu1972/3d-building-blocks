import * as THREE from 'three';
import { CATALOG, CATALOG_VERSION } from '../../domain/catalog.js';
import type { BlockRecord, BoardSpec, ResumePrefs, ShapeDefinition, Vec3, WorkDocument } from '../../domain/types.js';
import { applyCameraPose, boardCenter, createRenderCamera, islandCamera, orbitCamera, panCamera, stepAzimuthCamera, zoomCamera } from './camera.js';
import type { CameraPose } from './camera.js';
import { Instances, SceneLifetime } from './instances.js';
import type { InstanceMeshPort } from './instances.js';
import { canRelease, resolveCandidate } from './candidates.js';
import type {
  CandidateEpochs,
  CandidateToken,
  PlacementMaterial,
  ScreenPoint,
  SurfaceHit,
} from './candidates.js';
import { pickHits, rayFromScreen } from './picking.js';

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

/** T08 视图侧候选接口：拾取、求解、呈现门控与移动原位轮廓。 */
export interface ScenePlacement {
  pick(screen: ScreenPoint): readonly SurfaceHit[];
  resolvePreview(q: ScreenPoint, options?: PreviewOptions): CandidateToken | null;
  setCandidate(token: CandidateToken | null): void;
  lastPresentedToken(): CandidateToken | null;
  canReleaseAt(current: CandidateToken | null, pInScene: boolean, qInScene: boolean): boolean;
  clearPresented(): void;
  setMoveSource(block: BlockRecord | null): void;
  setMaterial(material: PlacementMaterial | null): void;
  setEpochs(patch: Partial<CandidateEpochs>): void;
  /** T09：观察手势与相机按钮的应用入口；调用前由输入层先 Cancel。 */
  cameraPose(): CameraPose | null;
  cameraCommand(action: CameraCommandName, delta?: ScreenPoint, factor?: number): CameraPose | null;
}

export type CameraCommandName =
  | 'Orbit'
  | 'Pinch'
  | 'Pan'
  | 'Left45'
  | 'Right45'
  | 'ZoomIn'
  | 'ZoomOut'
  | 'Island';

export type PreviewOptions = Readonly<{
  excludeBlockId?: string | null;
  newBlockId?: string | null;
  operationId?: string;
}>;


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
export class Scene implements SceneView, ScenePlacement {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private board: THREE.Group | null = null;
  private groundMesh: THREE.Mesh | null = null;
  private instances: Instances | null = null;
  private lifetime: SceneLifetime | null = null;
  private readonly meshes = new Map<string, MeshEntry>();
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private currentBoard: BoardSpec | null = null;
  private currentDocument: WorkDocument | null = null;
  private currentMaterial: PlacementMaterial | null = null;
  private pose: CameraPose | null = null;
  private onResize: (() => void) | null = null;

  // T08 候选/呈现状态：只有真实 renderer.render 之后才推进 lastPresented。
  private readonly raycaster = new THREE.Raycaster();
  private epochs: CandidateEpochs = { viewEpoch: 1, modeEpoch: 1, cameraEpoch: 1, layoutEpoch: 1 };
  private currentCandidate: CandidateToken | null = null;
  private pendingPresentation: CandidateToken | null = null;
  private presentationDirty = false;
  private lastPresented: CandidateToken | null = null;
  private moveSourceId: string | null = null;
  private moveOutline: THREE.LineSegments | null = null;
  private moveOutlineGeometry: THREE.BufferGeometry | null = null;
  private moveOutlineMaterial: THREE.Material | null = null;
  private overlay: THREE.Group | null = null;
  private readonly overlayMaterials: THREE.Material[] = [];
  private readonly overlayGeometries: THREE.BufferGeometry[] = [];
  private readonly previewGeometries = new Map<string, THREE.BufferGeometry>();
  private ringGeometry: THREE.BufferGeometry | null = null;
  private pivotGeometry: THREE.BufferGeometry | null = null;
  private crossGeometry: THREE.BufferGeometry | null = null;
  private lastCanvasWidth = 0;
  private lastCanvasHeight = 0;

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
    this.currentDocument = document;
    this.currentMaterial = { ...prefs.material };
    this.epochs = {
      viewEpoch: this.epochs.viewEpoch + 1,
      modeEpoch: this.epochs.modeEpoch,
      cameraEpoch: this.epochs.cameraEpoch + 1,
      layoutEpoch: this.epochs.layoutEpoch,
    };
    this.clearPresented();
    this.setMoveSource(null);
    this.ensureBoard(document.board);
    this.pose = applyCameraPose(this.camera, prefs.camera, document.board);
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
    this.currentDocument = document;
    // workRev 变化后旧候选/呈现资格立即失效，必须重新求解。
    this.clearPresented();
    this.instances.replace(document.blocks);
    this.renderFrame();
  }

  suspend(): void {
    this.lifetime?.suspend();
  }

  dispose(): void {
    this.clearPresented();
    this.setMoveSource(null);
    this.lifetime?.dispose();
    this.instances?.dispose();
    this.instances = null;
    for (const entry of this.meshes.values()) {
      this.scene?.remove(entry.mesh);
      entry.geometry.dispose();
      entry.material.dispose();
    }
    this.meshes.clear();
    for (const geometry of this.previewGeometries.values()) geometry.dispose();
    this.previewGeometries.clear();
    this.ringGeometry?.dispose();
    this.pivotGeometry?.dispose();
    this.crossGeometry?.dispose();
    this.ringGeometry = null;
    this.pivotGeometry = null;
    this.crossGeometry = null;
    if (this.board && this.scene) {
      this.scene.remove(this.board);
      this.board = null;
    }
    this.groundMesh = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.currentBoard = null;
    this.currentDocument = null;
    this.currentMaterial = null;
    this.pose = null;
    this.onResize = null;
  }

  /** 最近可见表面拾取；预览/标记不参与，移动时原块命中返回 origin。 */
  pick(screen: ScreenPoint): readonly SurfaceHit[] {
    if (!this.camera || !this.currentBoard) return [];
    const canvas = this.renderer?.domElement;
    const width = Math.max(1, canvas?.clientWidth ?? this.lastCanvasWidth);
    const height = Math.max(1, canvas?.clientHeight ?? this.lastCanvasHeight);
    rayFromScreen(this.raycaster, this.camera, screen, width, height);

    const blocks = [];
    if (this.instances) {
      for (const [typeId, entry] of this.meshes) {
        blocks.push({
          mesh: entry.mesh,
          typeId,
          blockIdAt: (instanceId: number) =>
            this.instances ? this.instances.blockIdForInstance(typeId, instanceId) : null,
          blockById: (blockId: string) =>
            this.currentDocument?.blocks.find((block) => block.blockId === blockId) ?? null,
        });
      }
    }
    return pickHits(this.raycaster, {
      board: this.currentBoard,
      blocks,
      ground: this.groundMesh,
      originBlockId: this.moveSourceId,
    });
  }

  /**
   * 在 q 处按当前权威快照求解纯候选，并登记为“下一帧待呈现”。
   * 是否可提交由 canReleaseAt 依据 lastPresented 判定；本方法不发布呈现资格。
   */
  resolvePreview(q: ScreenPoint, options: PreviewOptions = {}): CandidateToken | null {
    if (!this.currentDocument || !this.currentMaterial) return null;
    const token = resolveCandidate({
      document: this.currentDocument,
      material: this.currentMaterial,
      hits: this.pick(q),
      q,
      epochs: this.epochs,
      previous: this.currentCandidate,
      excludeBlockId: options.excludeBlockId ?? null,
      newBlockId: options.newBlockId ?? null,
      operationId: options.operationId,
      project: (world) => this.projectWorld(world),
    });
    this.currentCandidate = token;
    this.setCandidate(token);
    return token;
  }

  setCandidate(token: CandidateToken | null): void {
    this.currentCandidate = token;
    this.pendingPresentation = token;
    this.presentationDirty = true;
    this.rebuildOverlay(token);
  }

  lastPresentedToken(): CandidateToken | null {
    return this.lastPresented;
  }

  canReleaseAt(current: CandidateToken | null, pInScene: boolean, qInScene: boolean): boolean {
    return canRelease(current, this.lastPresented, pInScene, qInScene);
  }

  /** 统一取消：立即清候选/呈现资格，不等下一帧。 */
  clearPresented(): void {
    this.currentCandidate = null;
    this.pendingPresentation = null;
    this.presentationDirty = false;
    this.lastPresented = null;
    this.disposeOverlay();
  }

  setMoveSource(block: BlockRecord | null): void {
    this.moveSourceId = block === null ? null : block.blockId;
    this.rebuildMoveOutline(block);
  }

  setMaterial(material: PlacementMaterial | null): void {
    this.currentMaterial = material;
  }

  setEpochs(patch: Partial<CandidateEpochs>): void {
    this.epochs = { ...this.epochs, ...patch };
  }

  cameraPose(): CameraPose | null {
    return this.pose;
  }

  /**
   * 相机按钮/观察手势：受目标/俯仰/距离约束；每次应用都清候选并提升 cameraEpoch，
   * 不改作品、历史或落点。返回安全后的姿态，供逻辑侧保存偏好。
   */
  cameraCommand(action: CameraCommandName, delta?: ScreenPoint, factor?: number): CameraPose | null {
    if (!this.camera || !this.currentBoard || !this.pose) return null;
    const board = this.currentBoard;
    const movement = delta ?? { x: 0, y: 0 };
    let next = this.pose;
    switch (action) {
      case 'Orbit':
        next = orbitCamera(next, movement, board);
        break;
      case 'Pan':
        next = panCamera(next, movement, board);
        break;
      case 'Pinch':
        next = zoomCamera(next, factor ?? 1, board);
        next = panCamera(next, movement, board);
        break;
      case 'Left45':
        next = stepAzimuthCamera(next, 1, board);
        break;
      case 'Right45':
        next = stepAzimuthCamera(next, -1, board);
        break;
      case 'ZoomIn':
        next = zoomCamera(next, 0.85, board);
        break;
      case 'ZoomOut':
        next = zoomCamera(next, 1.18, board);
        break;
      case 'Island':
        next = islandCamera(this.currentDocument, board);
        break;
      default:
        return this.pose;
    }
    this.pose = applyCameraPose(this.camera, next, board);
    this.epochs = { ...this.epochs, cameraEpoch: this.epochs.cameraEpoch + 1 };
    this.clearPresented();
    this.renderFrame();
    return this.pose;
  }

  private projectWorld(world: Vec3): ScreenPoint | null {
    if (!this.camera) return null;
    const canvas = this.renderer?.domElement;
    const width = Math.max(1, canvas?.clientWidth ?? this.lastCanvasWidth);
    const height = Math.max(1, canvas?.clientHeight ?? this.lastCanvasHeight);
    const projected = new THREE.Vector3(world[0], world[1], world[2]).project(this.camera);
    return {
      x: (projected.x * 0.5 + 0.5) * width,
      y: (-projected.y * 0.5 + 0.5) * height,
    };
  }

  private previewGeometry(typeId: string): THREE.BufferGeometry | null {
    const cached = this.previewGeometries.get(typeId);
    if (cached) return cached;
    const shape = CATALOG.find((entry) => entry.typeId === typeId);
    if (!shape) return null;
    const geometry = geometryFor(shape);
    this.previewGeometries.set(typeId, geometry);
    return geometry;
  }

  private disposeOverlay(): void {
    if (this.overlay && this.scene) this.scene.remove(this.overlay);
    this.overlay = null;
    for (const material of this.overlayMaterials) material.dispose();
    this.overlayMaterials.length = 0;
    for (const geometry of this.overlayGeometries) geometry.dispose();
    this.overlayGeometries.length = 0;
  }

  /** 整块预览 + 接触环 + 支点方框 + 目标层引线 + 无效叉；全部为独立叠加对象。 */
  private rebuildOverlay(token: CandidateToken | null): void {
    this.disposeOverlay();
    if (!token || !this.scene) return;
    const geometry = this.previewGeometry(token.after.typeId);
    if (!geometry) return;

    const group = new THREE.Group();
    const valid = token.status === 'valid';
    const noop = token.status === 'noop';
    const color = valid ? 0x5abf88 : noop ? 0x8fa6b8 : 0xd05a5a;
    const previewMaterial = new THREE.MeshLambertMaterial({
      color,
      transparent: true,
      opacity: valid ? 0.5 : 0.3,
      depthWrite: false,
    });
    this.overlayMaterials.push(previewMaterial);
    const preview = new THREE.Mesh(geometry, previewMaterial);
    this.composeMatrix(token.after);
    preview.matrixAutoUpdate = false;
    preview.matrix.copy(this.matrix);
    group.add(preview);

    const centerX = token.after.x + 0.5;
    const centerZ = token.after.z + 0.5;

    if (token.contacts.length > 0) {
      if (!this.ringGeometry) {
        this.ringGeometry = new THREE.TorusGeometry(0.26, 0.04, 6, 16);
      }
      const contactMaterial = new THREE.MeshBasicMaterial({ color: valid ? 0x2f9e63 : 0x94a3b8 });
      this.overlayMaterials.push(contactMaterial);
      for (const contact of token.contacts) {
        const marker = new THREE.Mesh(this.ringGeometry, contactMaterial);
        marker.rotation.x = -Math.PI / 2;
        marker.position.set(contact[0], contact[1] + 0.03, contact[2]);
        group.add(marker);
      }
    }

    if (!this.pivotGeometry) {
      this.pivotGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.5, 0.5, 0.5));
    }
    const pivotMaterial = new THREE.LineBasicMaterial({ color: 0x2b6cb0 });
    this.overlayMaterials.push(pivotMaterial);
    const pivot = new THREE.LineSegments(this.pivotGeometry, pivotMaterial);
    pivot.position.set(centerX, token.after.y + 0.25, centerZ);
    group.add(pivot);

    if (token.level > 0) {
      const leadGeometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(centerX, token.level, centerZ),
        new THREE.Vector3(centerX, 0, centerZ),
      ]);
      this.overlayGeometries.push(leadGeometry);
      const leadMaterial = new THREE.LineBasicMaterial({
        color: 0x2b6cb0,
        transparent: true,
        opacity: 0.65,
      });
      this.overlayMaterials.push(leadMaterial);
      group.add(new THREE.Line(leadGeometry, leadMaterial));
    }

    if (token.status === 'invalid') {
      if (!this.crossGeometry) {
        this.crossGeometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-0.5, 0, -0.5),
          new THREE.Vector3(0.5, 0, 0.5),
          new THREE.Vector3(-0.5, 0, 0.5),
          new THREE.Vector3(0.5, 0, -0.5),
        ]);
      }
      const crossMaterial = new THREE.LineBasicMaterial({ color: 0xd03030 });
      this.overlayMaterials.push(crossMaterial);
      const cross = new THREE.LineSegments(this.crossGeometry, crossMaterial);
      cross.position.set(centerX, token.after.y + 0.06, centerZ);
      group.add(cross);
    }

    this.scene.add(group);
    this.overlay = group;
  }

  /** 显式移动的原位轮廓：只作视觉提示与不可见拾取代理，不改权威块。 */
  private rebuildMoveOutline(block: BlockRecord | null): void {
    if (this.moveOutline && this.scene) this.scene.remove(this.moveOutline);
    this.moveOutline = null;
    this.moveOutlineGeometry?.dispose();
    this.moveOutlineGeometry = null;
    this.moveOutlineMaterial?.dispose();
    this.moveOutlineMaterial = null;
    if (!block || !this.scene) return;
    const shape = CATALOG.find((entry) => entry.typeId === block.typeId);
    if (!shape) return;
    const base = geometryFor(shape);
    const geometry = new THREE.EdgesGeometry(base);
    base.dispose();
    const material = new THREE.LineBasicMaterial({ color: 0xf6ad55 });
    const outline = new THREE.LineSegments(geometry, material);
    this.composeMatrix(block);
    outline.matrixAutoUpdate = false;
    outline.matrix.copy(this.matrix);
    this.scene.add(outline);
    this.moveOutline = outline;
    this.moveOutlineGeometry = geometry;
    this.moveOutlineMaterial = material;
  }

  private meshPort(): InstanceMeshPort {    return {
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
    this.groundMesh = ground;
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
    if (this.lastCanvasWidth > 0 && (width !== this.lastCanvasWidth || height !== this.lastCanvasHeight)) {
      // 布局变化只换投影并清候选锁，不改作品/历史/坐标。
      this.epochs = { ...this.epochs, layoutEpoch: this.epochs.layoutEpoch + 1 };
      this.clearPresented();
    }
    this.lastCanvasWidth = width;
    this.lastCanvasHeight = height;
  }

  private renderFrame(): void {
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
      // 呈现门控：只有本帧真实调用 renderer.render 后，候选才获得提交资格。
      if (this.presentationDirty) {
        this.lastPresented = this.pendingPresentation;
        this.pendingPresentation = null;
        this.presentationDirty = false;
      }
    }
  }
}

/** 目录版本随构建产物一起导出，两侧开场可核对是否一致。 */
export const RENDER_CATALOG_VERSION = CATALOG_VERSION;
