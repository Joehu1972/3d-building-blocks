/**
 * 构建产物离线化守卫（T16 禁用项）。
 *
 * uni-app H5 编译器会向框架 `shadow.css` 注入
 * `@keyframes shadow-preload { background-image: url(https://cdn.dcloud.net.cn/img/shadow-grey.png) }`，
 * 页面加载约 3s 后 `body::after` 的动画会真实请求该远端图片。正式包要求运行时
 * 不依赖 CDN/远端，所以这里在构建后把已知远端图片替换为内联 1x1 PNG，并把任何
 * 残留的远端 `url(http...)` 作为构建失败，防止未来依赖漂移静默进入产物。
 *
 * 本模块是纯函数，不读文件、不联网；Node 构建脚本与纯测试共用同一实现。
 */
export const OFFLINE_CSS_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/** 已知会被运行时加载的远端图片（目前只有 DCloud 框架阴影图）。 */
const KNOWN_REMOTE_IMAGE = /https?:\/\/cdn\.dcloud\.net\.cn\/img\/[A-Za-z0-9._-]+\.(?:png|jpg|jpeg|webp|gif)/g;

/** 任意 CSS `url(http...)`；替换后仍有命中即视为离线不完整。 */
const ANY_REMOTE_CSS_URL = /url\(\s*(['"]?)(https?:\/\/[^'")\s]+)/g;

export type OfflineCssResult = Readonly<{
  css: string;
  /** 被替换为内联 data URI 的远端图片数。 */
  replaced: number;
  /** 仍未离线化的远端 URL（去重）；应为空。 */
  remainingRemote: readonly string[];
}>;

export function inlineRemoteCssAssets(css: string): OfflineCssResult {
  let replaced = 0;
  const rewritten = css.replace(KNOWN_REMOTE_IMAGE, () => {
    replaced += 1;
    return OFFLINE_CSS_PIXEL;
  });

  const remaining = new Set<string>();
  const pattern = new RegExp(ANY_REMOTE_CSS_URL.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(rewritten)) !== null) {
    remaining.add(match[2]);
  }
  return { css: rewritten, replaced, remainingRemote: [...remaining] };
}
