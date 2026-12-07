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
import { islandDecor } from '../../features/content/island.js';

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
  /** T16：低质量只减装饰/阴影/渲染分辨率，不减触点/规则精度/轮廓。 */
  setQuality(quality: SceneQuality): void;
}

export type SceneQuality = 'high' | 'low';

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
  // T16 圆润玩具表现：在真实顶接点加凸点。凸点只属于渲染几何，
  // 不改变目录顶点/碰撞/接点，规则侧仍使用 CATALOG 原始凸体。
  if (shape.top.length > 0) {
    const studRadius = 0.15;
    const studHeight = 0.1;
    for (const point of shape.top) {
      const stud = new THREE.CylinderGeometry(studRadius, studRadius, studHeight, 8, 1, false);
      stud.translate(point[0], point[1] + studHeight / 2 - 0.004, point[2]);
      appendPositions(positions, stud);
      stud.dispose();
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/** 把任意几何的三角顶点追加到平面坐标数组；输入几何按需转非索引。 */
function appendPositions(target: number[], geometry: THREE.BufferGeometry): void {
  const source = geometry.index !== null ? geometry.toNonIndexed() : geometry;
  const attribute = source.getAttribute('position');
  for (let i = 0; i < attribute.count; i += 1) {
    target.push(attribute.getX(i), attribute.getY(i), attribute.getZ(i));
  }
  if (source !== geometry) source.dispose();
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
  // T16：温暖小岛/伙伴/固定装饰与质量档。装饰不进入拾取与规则。
  private quality: SceneQuality = 'high';
  private decor: THREE.Group | null = null;
  private readonly decorGeometries: THREE.BufferGeometry[] = [];
  private readonly decorMaterials: THREE.Material[] = [];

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
    this.applyPixelRatio();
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
        // Vue 在 window.resize 后才更新宿主尺寸；观察画布以使用最终布局尺寸。
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(listener);
        observer?.observe(canvas);
        return () => {
          observer?.disconnect();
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

  /**
   * 质量档：低质量只降低渲染分辨率并隐藏固定装饰/阴影相关对象；
   * 触点尺寸、规则精度、轮廓/预览/层标记由各自路径保证，不在这里降级。
   */
  setQuality(quality: SceneQuality): void {
    this.quality = quality === 'low' ? 'low' : 'high';
    this.applyPixelRatio();
    if (this.decor) this.decor.visible = this.quality === 'high';
    this.renderFrame();
  }

  private applyPixelRatio(): void {
    if (!this.renderer) return;
    const ratio = this.quality === 'low' ? 1 : Math.min(globalThis.devicePixelRatio ?? 1, 2);
    this.renderer.setPixelRatio(ratio);
  }

  dispose(): void {
    this.clearPresented();
    this.setMoveSource(null);
    this.disposeDecor();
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
    if (this.board) {
      this.disposeBoard();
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

  /**
   * T16 固定装饰：小岛底座、树/石/花与一只小熊。全部位于可搭建边界之外或地面以下，
   * 不进入拾取目标、不提供支撑、不发任务，也不改动目录/规则/存档。
   */
  private ensureDecor(board: BoardSpec): void {
    this.disposeDecor();
    if (!this.scene) return;
    const group = new THREE.Group();
    group.name = 'island-decor';
    const center = boardCenter(board);
    const baseRadius = Math.max(board.width, board.depth) * 0.72;
    const sand = this.decorMaterial(0xe8cfa0);
    sand.polygonOffset = true;
    sand.polygonOffsetFactor = 3;
    sand.polygonOffsetUnits = 3;
    const base = this.addDecorMesh(
      group,
      new THREE.CylinderGeometry(baseRadius, baseRadius * 1.06, 1.0, 48),
      sand
    );
    base.position.set(center[0], -0.58, center[2]);
    const grass = this.addDecorMesh(
      group,
      new THREE.CylinderGeometry(baseRadius * 0.98, baseRadius * 0.98, 0.16, 48),
      this.decorMaterial(0x9fce8a)
    );
    // 草层、搭建地面、网格按深度偏移分层，防止斜视角下的深度精度冲突。
    const grassMaterial = grass.material as THREE.MeshLambertMaterial;
    grassMaterial.polygonOffset = true;
    grassMaterial.polygonOffsetFactor = 2;
    grassMaterial.polygonOffsetUnits = 2;
    // 草层顶面低于 y=0 的搭建地面，避免共面深度冲突产生交错条纹。
    grass.position.set(center[0], -0.10, center[2]);

    for (const decor of islandDecor(board)) {
      switch (decor.kind) {
        case 'tree':
          this.addTree(group, decor.x, decor.z);
          break;
        case 'rock':
          this.addRock(group, decor.x, decor.z);
          break;
        case 'flower':
          this.addFlower(group, decor.x, decor.z, decor.color);
          break;
        case 'bear':
          this.addBear(group, decor.x, decor.z);
          break;
        default:
          break;
      }
    }

    group.visible = this.quality === 'high';
    this.scene.add(group);
    this.decor = group;
  }

  private decorMaterial(color: number): THREE.MeshLambertMaterial {
    const material = new THREE.MeshLambertMaterial({ color });
    this.decorMaterials.push(material);
    return material;
  }

  private addDecorMesh(
    parent: THREE.Group,
    geometry: THREE.BufferGeometry,
    material: THREE.Material
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    this.decorGeometries.push(geometry);
    return mesh;
  }

  private addTree(parent: THREE.Group, x: number, z: number): void {
    const trunk = this.addDecorMesh(
      parent,
      new THREE.CylinderGeometry(0.16, 0.24, 1.05, 8),
      this.decorMaterial(0x8a5a36)
    );
    trunk.position.set(x, 0.52, z);
    const lower = this.addDecorMesh(
      parent,
      new THREE.ConeGeometry(0.98, 2.0, 10),
      this.decorMaterial(0x6fae6a)
    );
    lower.position.set(x, 1.85, z);
    const upper = this.addDecorMesh(
      parent,
      new THREE.ConeGeometry(0.64, 1.2, 10),
      this.decorMaterial(0x8ccf7f)
    );
    upper.position.set(x, 2.78, z);
  }

  private addRock(parent: THREE.Group, x: number, z: number): void {
    const rock = this.addDecorMesh(
      parent,
      new THREE.DodecahedronGeometry(0.64, 0),
      this.decorMaterial(0x949aa2)
    );
    rock.position.set(x, 0.46, z);
    rock.scale.set(1.1, 0.78, 1);
  }

  private addFlower(parent: THREE.Group, x: number, z: number, color: number): void {
    const stem = this.addDecorMesh(
      parent,
      new THREE.CylinderGeometry(0.035, 0.045, 0.42, 6),
      this.decorMaterial(0x6fae6a)
    );
    stem.position.set(x, 0.21, z);
    const petal = this.addDecorMesh(
      parent,
      new THREE.SphereGeometry(0.17, 8, 6),
      this.decorMaterial(color)
    );
    petal.position.set(x, 0.46, z);
  }

  private addBear(parent: THREE.Group, x: number, z: number): void {
    const fur = this.decorMaterial(0xc9946a);
    const cream = this.decorMaterial(0xf2dfc4);
    const dark = this.decorMaterial(0x3f3028);
    const body = this.addDecorMesh(parent, new THREE.SphereGeometry(0.55, 16, 12), fur);
    body.position.set(x, 0.72, z);
    body.scale.set(1, 1.15, 0.85);
    const head = this.addDecorMesh(parent, new THREE.SphereGeometry(0.42, 16, 12), fur);
    head.position.set(x, 1.43, z);
    const leftEar = this.addDecorMesh(parent, new THREE.SphereGeometry(0.17, 10, 8), fur);
    leftEar.position.set(x - 0.3, 1.72, z);
    const rightEar = this.addDecorMesh(parent, new THREE.SphereGeometry(0.17, 10, 8), fur);
    rightEar.position.set(x + 0.3, 1.72, z);
    const muzzle = this.addDecorMesh(parent, new THREE.SphereGeometry(0.2, 12, 8), cream);
    muzzle.position.set(x, 1.34, z + 0.34);
    muzzle.scale.set(1, 0.8, 0.8);
    const leftEye = this.addDecorMesh(parent, new THREE.SphereGeometry(0.055, 8, 6), dark);
    leftEye.position.set(x - 0.14, 1.5, z + 0.36);
    const rightEye = this.addDecorMesh(parent, new THREE.SphereGeometry(0.055, 8, 6), dark);
    rightEye.position.set(x + 0.14, 1.5, z + 0.36);
    const leftArm = this.addDecorMesh(parent, new THREE.SphereGeometry(0.16, 10, 8), fur);
    leftArm.position.set(x - 0.52, 0.85, z);
    const rightArm = this.addDecorMesh(parent, new THREE.SphereGeometry(0.16, 10, 8), fur);
    rightArm.position.set(x + 0.52, 0.85, z);
  }

  private disposeDecor(): void {
    if (this.decor && this.scene) this.scene.remove(this.decor);
    this.decor = null;
    for (const geometry of this.decorGeometries) geometry.dispose();
    this.decorGeometries.length = 0;
    for (const material of this.decorMaterials) material.dispose();
    this.decorMaterials.length = 0;
  }

  private meshPort(): InstanceMeshPort {    return {
      allocate: (typeId, capacity) => {
        if (!this.scene) return;
        const shape = CATALOG.find((entry) => entry.typeId === typeId);
        if (!shape) throw new Error(`UnknownType: ${typeId}`);
        // 容量增长会用新 InstancedMesh 替换旧对象；旧 mesh 必须先移出场景并释放，
        // 否则会在场景里叠加一层旧实例（视觉重复 + GPU 资源泄漏）。
        const previous = this.meshes.get(typeId);
        if (previous) {
          this.scene.remove(previous.mesh);
          previous.geometry.dispose();
          previous.material.dispose();
          this.meshes.delete(typeId);
        }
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

  /**
   * 释放上一块地面/网格的几何与材质。
   * activate/replace 会重建 board；若只从场景移除而不 dispose，每次进入编辑器都会
   * 泄漏一套 PlaneGeometry/MeshLambertMaterial/GridHelper（T07 资源寿命要求）。
   */
  private disposeBoard(): void {
    if (!this.board) return;
    this.scene?.remove(this.board);
    this.board.traverse((object) => {
      const drawable = object as unknown as {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
      };
      drawable.geometry?.dispose();
      if (Array.isArray(drawable.material)) {
        for (const material of drawable.material) material.dispose();
      } else {
        drawable.material?.dispose();
      }
    });
    this.board = null;
    this.groundMesh = null;
  }

  private ensureBoard(board: BoardSpec): void {
    if (!this.scene) return;
    this.disposeBoard();
    const group = new THREE.Group();
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(board.width, board.depth),
      new THREE.MeshLambertMaterial({
        color: 0xdcefc8,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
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
    this.ensureDecor(board);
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
