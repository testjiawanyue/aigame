import {
  MiniGamePlatformAdapter,
  type MiniGameAdapterOptions,
  type MiniGameHost,
} from './MiniGamePlatformAdapter';

export type WechatAdapterOptions = Omit<MiniGameAdapterOptions, 'platformName'>;

export class WechatPlatformAdapter extends MiniGamePlatformAdapter {
  constructor(host: MiniGameHost, options: WechatAdapterOptions = {}) {
    super(host, { ...options, platformName: 'wechat' });
  }
}
