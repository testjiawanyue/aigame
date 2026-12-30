import {
  MiniGamePlatformAdapter,
  type MiniGameAdapterOptions,
  type MiniGameHost,
} from './MiniGamePlatformAdapter';

export type DouyinAdapterOptions = Omit<MiniGameAdapterOptions, 'platformName'>;

export class DouyinPlatformAdapter extends MiniGamePlatformAdapter {
  constructor(host: MiniGameHost, options: DouyinAdapterOptions = {}) {
    super(host, { ...options, platformName: 'douyin' });
  }
}
