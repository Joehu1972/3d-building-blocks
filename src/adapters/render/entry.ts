import { CATALOG_VERSION } from '../../domain/catalog.js';
import { PROTOCOL_VERSION } from '../../ports/protocol.js';
import type { ResumePrefs, WorkDocument } from '../../domain/types.js';
import { Scene } from './scene.js';
import type { CameraCommandName, ScenePlacement, SceneView } from './scene.js';
import { createInputState, reduceInput } from './input.js';
import type { CreateInputStateOptions, InputEvent, InputMode, InputState, ReduceResult } from './input.js';
import type { ScreenPoint } from './candidates.js';

/**
 * renderjs 装载的本地 IIFE 入口：不依赖 CDN/远程脚本。
 * 明确要求 WebGL2：getContext('webgl2') 失败即报不支持，不暗退 WebGL1。
 * 除场景寿命外，视图侧拾取/候选/呈现门控与输入状态机也经本入口暴露给内联 renderjs。
 */
export type InputApi = Readonly<{
  createInputState: (mode: InputMode, options?: CreateInputStateOptions) => InputState;
  reduceInput: (state: InputState, event: InputEvent) => ReduceResult;
}>;

export type RenderApi = SceneView &
  ScenePlacement &
  InputApi &
  Readonly<{ protocolVersion: 1; catalogVersion: number }>;

export type RenderManifest = Readonly<{
  protocolVersion: number;
  catalogVersion: number;
  rulesHash: string;
  sourceRevision: string;
  artifactSha256: string;
}>;

/**
 * 两侧开场核对：manifest 与产物内置的协议/目录版本不一致即拒绝激活，
 * 避免逻辑侧与视图侧规则/目录版本分叉。
 */
export function assertManifestCompatible(manifest: unknown): true {
  const value = manifest as Partial<RenderManifest> | null;
  if (
    !value ||
    value.protocolVersion !== PROTOCOL_VERSION ||
    value.catalogVersion !== CATALOG_VERSION
  ) {
    throw new Error(
      `RenderManifestMismatch: expected protocol ${PROTOCOL_VERSION} catalog ${CATALOG_VERSION}, got ${JSON.stringify(
        value && { protocolVersion: value.protocolVersion, catalogVersion: value.catalogVersion }
      )}`
    );
  }
  return true;
}

export function createRenderApi(): RenderApi {
  const scene = new Scene();
  return {
    protocolVersion: PROTOCOL_VERSION,
    catalogVersion: CATALOG_VERSION,
    prepare: (canvas) => scene.prepare(canvas),
    activate: (document: WorkDocument, prefs: ResumePrefs) => scene.activate(document, prefs),
    replace: (document: WorkDocument) => scene.replace(document),
    suspend: () => scene.suspend(),
    dispose: () => scene.dispose(),
    setQuality: (quality) => scene.setQuality(quality),
    pick: (screen) => scene.pick(screen),
    resolvePreview: (q, options) => scene.resolvePreview(q, options),
    setCandidate: (token) => scene.setCandidate(token),
    lastPresentedToken: () => scene.lastPresentedToken(),
    canReleaseAt: (current, pInScene, qInScene) => scene.canReleaseAt(current, pInScene, qInScene),
    clearPresented: () => scene.clearPresented(),
    setMoveSource: (block) => scene.setMoveSource(block),
    setMaterial: (material) => scene.setMaterial(material),
    setEpochs: (patch) => scene.setEpochs(patch),
    cameraPose: () => scene.cameraPose(),
    cameraCommand: (action: CameraCommandName, delta?: ScreenPoint, factor?: number) =>
      scene.cameraCommand(action, delta, factor),
    createInputState,
    reduceInput,
  };
}

const api = createRenderApi();

export const protocolVersion = api.protocolVersion;
export const catalogVersion = api.catalogVersion;
export const prepare = api.prepare;
export const activate = api.activate;
export const replace = api.replace;
export const suspend = api.suspend;
export const dispose = api.dispose;
export const setQuality = api.setQuality;
export const pick = api.pick;
export const resolvePreview = api.resolvePreview;
export const setCandidate = api.setCandidate;
export const lastPresentedToken = api.lastPresentedToken;
export const canReleaseAt = api.canReleaseAt;
export const clearPresented = api.clearPresented;
export const setMoveSource = api.setMoveSource;
export const setMaterial = api.setMaterial;
export const setEpochs = api.setEpochs;
export const cameraPose = api.cameraPose;
export const cameraCommand = api.cameraCommand;
export { createInputState, reduceInput };

const globalScope = globalThis as typeof globalThis & { BlockRender?: RenderApi };
globalScope.BlockRender = api;
