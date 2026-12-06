/**
 * 构建 flavor 只决定能力/命名空间/容量，不写签名材料。
 * applicationId 基值由 T01 所有者确立；本模块只给出后缀，不伪造最终包名。
 */
export const BUILD_FLAVORS = ['production', 'diagnostics', 'stress'] as const;

export type BuildFlavor = (typeof BUILD_FLAVORS)[number];

export type BuildConfig = Readonly<{
  flavor: BuildFlavor;
  capacity: 300 | 500;
  storageNamespace: string;
  applicationIdSuffix: string;
  diagnostics: boolean;
  faultInjection: boolean;
}>;

const TABLE: Readonly<Record<BuildFlavor, BuildConfig>> = Object.freeze({
  production: Object.freeze({
    flavor: 'production',
    capacity: 300,
    storageNamespace: 'block-island-production',
    applicationIdSuffix: '',
    diagnostics: false,
    faultInjection: false,
  }),
  diagnostics: Object.freeze({
    flavor: 'diagnostics',
    capacity: 300,
    storageNamespace: 'block-island-diagnostics',
    applicationIdSuffix: '.diagnostics',
    diagnostics: true,
    faultInjection: true,
  }),
  stress: Object.freeze({
    flavor: 'stress',
    capacity: 500,
    storageNamespace: 'block-island-stress',
    applicationIdSuffix: '.stress',
    diagnostics: true,
    faultInjection: true,
  }),
});

/** 返回冻结配置；采样 300 与正式同玩法，500 只进 pressure/stress 包。 */
export function buildConfig(flavor: BuildFlavor): BuildConfig {
  const found = (TABLE as Readonly<Record<string, BuildConfig | undefined>>)[flavor];
  if (!found) throw new Error(`UnknownBuildFlavor:${String(flavor)}`);
  return Object.freeze({ ...found });
}
