/**
 * 布局纯计算：先扣安全区，再决定横/竖与平板/手机。
 * 单位是逻辑显示单位（不是设备物理像素）；CSS 像素/uni 显示单位映射由
 * 坐标适配器集中标定，触点尺寸从不按设备像素缩小。
 */
export type LayoutKind = 'tablet-landscape' | 'tablet-portrait' | 'phone-landscape' | 'phone-portrait';
export type Insets = Readonly<{ top: number; right: number; bottom: number; left: number }>;
export type TrayAxis = 'side' | 'bottom';

export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>;

/** 初始平板断点：短边 ≥600 逻辑单位（待真机复核，不当作已验证结论）。 */
export const TABLET_SHORT_SIDE = 600;
/** 主要触点最小 48×48 逻辑单位。 */
export const MIN_TARGET = 48;
/** 相邻触点最小间距。 */
export const GAP = 8;
/** 单行托盘厚度：触点 + 两侧间距，不因手机而缩小。 */
export const TRAY_THICKNESS = MIN_TARGET + GAP * 2;

/** 12 种目录形状；手机分页按每页形状数量计算。 */
export const SHAPE_COUNT = 12;

export type LayoutPlan = Readonly<{
  kind: LayoutKind;
  sceneRect: Rect;
  trayRect: Rect;
  trayAxis: TrayAxis;
  itemsPerPage: number;
  minTarget: typeof MIN_TARGET;
  trayItemSize: typeof MIN_TARGET;
  gap: typeof GAP;
  safeArea: Rect;
  usableWidth: number;
  usableHeight: number;
  shortSide: number;
  landscape: boolean;
}>;

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function clampInset(value: number, extent: number): number {
  return Math.min(Math.max(finite(value), 0), extent);
}

function itemsPerPageOf(kind: LayoutKind): number {
  switch (kind) {
    case 'tablet-landscape':
    case 'tablet-portrait':
      // 平板一页展示全部 12 种形状。
      return SHAPE_COUNT;
    case 'phone-landscape':
      return 8;
    case 'phone-portrait':
      return 6;
    default:
      return 6;
  }
}

export function chooseLayout(width: number, height: number, insets: Insets): LayoutPlan {
  const rawWidth = Math.max(finite(width), 0);
  const rawHeight = Math.max(finite(height), 0);
  const left = clampInset(insets.left, rawWidth);
  const right = clampInset(insets.right, rawWidth - left);
  const top = clampInset(insets.top, rawHeight);
  const bottom = clampInset(insets.bottom, rawHeight - top);

  const usableWidth = Math.max(rawWidth - left - right, 0);
  const usableHeight = Math.max(rawHeight - top - bottom, 0);
  const landscape = rawWidth >= rawHeight;
  const shortSide = Math.min(usableWidth, usableHeight);
  const tablet = shortSide >= TABLET_SHORT_SIDE;

  const kind: LayoutKind = tablet
    ? landscape
      ? 'tablet-landscape'
      : 'tablet-portrait'
    : landscape
      ? 'phone-landscape'
      : 'phone-portrait';
  const trayAxis: TrayAxis = landscape ? 'side' : 'bottom';

  const safeArea: Rect = { x: left, y: top, width: usableWidth, height: usableHeight };

  let sceneRect: Rect;
  let trayRect: Rect;
  if (trayAxis === 'side') {
    const thickness = Math.min(TRAY_THICKNESS, usableWidth);
    const sceneWidth = Math.max(usableWidth - thickness, 0);
    sceneRect = { x: left, y: top, width: sceneWidth, height: usableHeight };
    trayRect = { x: left + sceneWidth, y: top, width: thickness, height: usableHeight };
  } else {
    const thickness = Math.min(TRAY_THICKNESS, usableHeight);
    const sceneHeight = Math.max(usableHeight - thickness, 0);
    sceneRect = { x: left, y: top, width: usableWidth, height: sceneHeight };
    trayRect = { x: left, y: top + sceneHeight, width: usableWidth, height: thickness };
  }

  return {
    kind,
    sceneRect,
    trayRect,
    trayAxis,
    itemsPerPage: itemsPerPageOf(kind),
    minTarget: MIN_TARGET,
    trayItemSize: MIN_TARGET,
    gap: GAP,
    safeArea,
    usableWidth,
    usableHeight,
    shortSide,
    landscape,
  };
}
