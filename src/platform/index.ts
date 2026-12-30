import { DouyinPlatformAdapter } from './DouyinPlatformAdapter';
import type { MiniGameHost } from './MiniGamePlatformAdapter';
import type { PlatformAdapter, PlatformName } from './types';
import { WebPlatformAdapter } from './WebPlatformAdapter';
import { WechatPlatformAdapter } from './WechatPlatformAdapter';

interface MiniGameGlobal {
  wx?: MiniGameHost;
  tt?: MiniGameHost;
}

export * from './types';
export * from './WebPlatformAdapter';
export * from './WechatPlatformAdapter';
export * from './DouyinPlatformAdapter';

/** 按运行环境选择统一适配器；开发网页使用 Mock，正式网页自动禁用平台能力。 */
export function createPlatformAdapter(): PlatformAdapter {
  const runtime = globalThis as typeof globalThis & MiniGameGlobal;
  if (runtime.wx) {
    return new WechatPlatformAdapter(runtime.wx, {
      adUnitId: import.meta.env.VITE_WECHAT_AD_UNIT_ID ?? '',
      cloudEnvId: import.meta.env.VITE_WECHAT_CLOUD_ENV ?? '',
      loginFunctionName: import.meta.env.VITE_WECHAT_LOGIN_FUNCTION ?? 'historyMatchLogin',
      collectionName: import.meta.env.VITE_WECHAT_SAVE_COLLECTION ?? 'history_match_saves',
    });
  }
  if (runtime.tt) {
    return new DouyinPlatformAdapter(runtime.tt, {
      adUnitId: import.meta.env.VITE_DOUYIN_AD_UNIT_ID ?? '',
      cloudEnvId: import.meta.env.VITE_DOUYIN_CLOUD_ENV ?? '',
      loginFunctionName: import.meta.env.VITE_DOUYIN_LOGIN_FUNCTION ?? 'historyMatchLogin',
      collectionName: import.meta.env.VITE_DOUYIN_SAVE_COLLECTION ?? 'history_match_saves',
    });
  }
  return new WebPlatformAdapter({
    mock: import.meta.env.DEV && import.meta.env.VITE_PLATFORM_MOCK !== 'false',
  });
}

export function getPlatformDisplayName(name: PlatformName): string {
  if (name === 'wechat') {
    return '微信小游戏';
  }
  if (name === 'douyin') {
    return '抖音小游戏';
  }
  return '网页端';
}

export const platformAdapter: PlatformAdapter = createPlatformAdapter();
