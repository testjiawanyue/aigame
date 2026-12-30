import type {
  CloudReadResult,
  CloudWriteResult,
  FriendAccessState,
  FriendLeaderboardProfile,
  FriendsLeaderboardResult,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformLoginResult,
  RewardAdOutcome,
  RewardAdResult,
} from './types';

export interface PlatformStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WebPlatformAdapterOptions {
  mock?: boolean;
  storage?: PlatformStorageLike | null;
  storagePrefix?: string;
  adDelayMs?: number;
  now?: () => Date;
}

type MockAdScenario = RewardAdOutcome;
type MockCloudScenario = 'none' | 'read-failed' | 'write-failed';

interface MockPlatformConfig {
  online: boolean;
  friendsAuthorized: boolean;
  adScenario: MockAdScenario;
  cloudScenario: MockCloudScenario;
  serverTimeOffsetMs: number;
}

interface MockCloudRecord {
  cloudVersion: number;
  updatedAt: string;
  data: Record<string, unknown>;
}

const DEFAULT_CONFIG: MockPlatformConfig = {
  online: true,
  friendsAuthorized: true,
  adScenario: 'completed',
  cloudScenario: 'none',
  serverTimeOffsetMs: 0,
};

const DEFAULT_FRIENDS: FriendLeaderboardProfile[] = [
  {
    id: 'mock_friend_01',
    nickname: '长安小将',
    avatarUrl: '',
    totalStars: 108,
    clearedLevels: 38,
    reachedStarsAt: '2026-12-28T08:00:00.000Z',
  },
  {
    id: 'mock_friend_02',
    nickname: '江左书客',
    avatarUrl: '',
    totalStars: 96,
    clearedLevels: 34,
    reachedStarsAt: '2026-12-27T08:00:00.000Z',
  },
  {
    id: 'mock_friend_03',
    nickname: '青史玩家',
    avatarUrl: '',
    totalStars: 84,
    clearedLevels: 31,
    reachedStarsAt: '2026-12-26T08:00:00.000Z',
  },
];

function resolveStorage(): PlatformStorageLike | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const storage = (
      globalThis as typeof globalThis & { localStorage?: PlatformStorageLike }
    ).localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

function sleep(milliseconds: number): Promise<void> {
  if (milliseconds <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, milliseconds);
  });
}

function cloneProfile(profile: FriendLeaderboardProfile): FriendLeaderboardProfile {
  return {
    id: profile.id,
    nickname: profile.nickname,
    avatarUrl: profile.avatarUrl,
    totalStars: profile.totalStars,
    clearedLevels: profile.clearedLevels,
    reachedStarsAt: profile.reachedStarsAt,
  };
}

/** 网页适配器：开发环境提供可配置 Mock，正式网页环境保持纯本地离线能力。 */
export class WebPlatformAdapter implements PlatformAdapter {
  readonly name = 'web' as const;
  private readonly mock: boolean;
  private readonly storage: PlatformStorageLike | null;
  private readonly storagePrefix: string;
  private readonly adDelayMs: number;
  private readonly now: () => Date;
  private config: MockPlatformConfig;
  private friends: FriendLeaderboardProfile[] = DEFAULT_FRIENDS.map(cloneProfile);
  private mockTimeMs: number | null = null;

  constructor(options: WebPlatformAdapterOptions = {}) {
    this.mock = options.mock === true;
    this.storage = options.storage === undefined ? resolveStorage() : options.storage;
    this.storagePrefix = options.storagePrefix ?? 'history-match-platform-mock';
    this.adDelayMs = Math.max(0, Math.floor(options.adDelayMs ?? 90));
    this.now = options.now ?? (() => new Date());
    this.config = this.loadConfig();
  }

  isMockEnabled(): boolean {
    return this.mock;
  }

  getCapabilities(): PlatformCapabilities {
    const enabled = this.mock;
    return {
      login: enabled,
      cloudSave: enabled,
      rewardAd: enabled,
      friendsLeaderboard: enabled,
    };
  }

  isCapabilityAvailable(capability: keyof PlatformCapabilities): boolean {
    return this.getCapabilities()[capability];
  }

  getFriendAccess(): FriendAccessState {
    if (!this.isCapabilityAvailable('friendsLeaderboard')) {
      return 'unavailable';
    }
    if (!this.config.friendsAuthorized) {
      return 'unauthorized';
    }
    return 'ready';
  }

  async login(): Promise<PlatformLoginResult> {
    if (!this.isCapabilityAvailable('login')) {
      return {
        ok: false,
        identity: null,
        offline: false,
        error: '当前平台暂不支持登录',
      };
    }
    if (!this.config.online) {
      return {
        ok: false,
        identity: null,
        offline: true,
        error: '当前网络不可用',
      };
    }
    return {
      ok: true,
      identity: {
        accountId: 'mock_user_001',
        nickname: '测试玩家',
        avatarUrl: '',
      },
      offline: false,
      error: '',
    };
  }

  async readCloudSave(accountId: string): Promise<CloudReadResult> {
    if (!this.isCapabilityAvailable('cloudSave')) {
      return {
        ok: false,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '当前平台暂不支持云存档',
      };
    }
    if (!this.config.online) {
      return {
        ok: false,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: true,
        error: '当前网络不可用',
      };
    }
    if (this.config.cloudScenario === 'read-failed') {
      return {
        ok: false,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '云端读取失败',
      };
    }
    const record = this.readCloudRecord(accountId);
    if (!record) {
      return {
        ok: true,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '',
      };
    }
    return {
      ok: true,
      data: { ...record.data },
      cloudVersion: record.cloudVersion,
      updatedAt: record.updatedAt,
      offline: false,
      error: '',
    };
  }

  async writeCloudSave(
    accountId: string,
    data: Record<string, unknown>,
  ): Promise<CloudWriteResult> {
    if (!this.isCapabilityAvailable('cloudSave')) {
      return {
        ok: false,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '当前平台暂不支持云存档',
      };
    }
    if (!this.config.online) {
      return {
        ok: false,
        cloudVersion: 0,
        updatedAt: '',
        offline: true,
        error: '当前网络不可用',
      };
    }
    if (this.config.cloudScenario === 'write-failed') {
      return {
        ok: false,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '云端写入失败',
      };
    }
    const existing = this.readCloudRecord(accountId);
    const requestedVersion =
      typeof data.cloudVersion === 'number' && Number.isFinite(data.cloudVersion)
        ? Math.max(0, Math.floor(data.cloudVersion))
        : 0;
    const cloudVersion = Math.max(existing?.cloudVersion ?? 0, requestedVersion, 1);
    const updatedAt =
      typeof data.updatedAt === 'string' && Number.isFinite(Date.parse(data.updatedAt))
        ? data.updatedAt
        : this.getServerTime().toISOString();
    const record: MockCloudRecord = {
      cloudVersion,
      updatedAt,
      data: JSON.parse(JSON.stringify(data)) as Record<string, unknown>,
    };
    this.writeCloudRecord(accountId, record);
    return {
      ok: true,
      cloudVersion,
      updatedAt,
      offline: false,
      error: '',
    };
  }

  async showRewardedVideo(): Promise<RewardAdResult> {
    if (!this.isCapabilityAvailable('rewardAd') || !this.config.online) {
      return { ok: false, outcome: 'unavailable', error: '激励视频当前不可用' };
    }
    await sleep(this.adDelayMs);
    const outcome = this.config.adScenario;
    if (outcome === 'completed') {
      return { ok: true, outcome, error: '' };
    }
    const errors: Record<Exclude<RewardAdOutcome, 'completed'>, string> = {
      'closed-early': '未完整观看视频',
      'load-failed': '视频加载失败',
      'no-inventory': '暂无可用广告',
      'callback-error': '广告回调异常',
      unavailable: '激励视频当前不可用',
    };
    return { ok: false, outcome, error: errors[outcome] };
  }

  async getFriendsLeaderboard(
    _accountId: string,
    _selfEntry?: FriendLeaderboardProfile,
  ): Promise<FriendsLeaderboardResult> {
    if (!this.isCapabilityAvailable('friendsLeaderboard')) {
      return {
        ok: false,
        entries: [],
        reason: 'unavailable',
        error: '当前平台暂不支持',
      };
    }
    if (!this.config.online) {
      return {
        ok: false,
        entries: [],
        reason: 'offline',
        error: '当前网络不可用',
      };
    }
    if (!this.config.friendsAuthorized) {
      return {
        ok: false,
        entries: [],
        reason: 'unauthorized',
        error: '当前平台暂不支持',
      };
    }
    return {
      ok: true,
      entries: this.friends.map(cloneProfile),
      reason: null,
      error: '',
    };
  }

  getServerTime(): Date {
    if (this.mockTimeMs !== null) {
      return new Date(this.mockTimeMs);
    }
    return new Date(this.now().getTime() + this.config.serverTimeOffsetMs);
  }

  setNetworkOnline(online: boolean): void {
    this.config = { ...this.config, online };
    this.persistConfig();
  }

  setFriendsAuthorized(authorized: boolean): void {
    this.config = { ...this.config, friendsAuthorized: authorized };
    this.persistConfig();
  }

  setAdScenario(scenario: MockAdScenario): void {
    this.config = { ...this.config, adScenario: scenario };
    this.persistConfig();
  }

  setCloudScenario(scenario: MockCloudScenario): void {
    this.config = { ...this.config, cloudScenario: scenario };
    this.persistConfig();
  }

  setFriends(friends: FriendLeaderboardProfile[]): void {
    this.friends = friends.map(cloneProfile);
  }

  setServerTime(date: Date): void {
    this.mockTimeMs = date.getTime();
  }

  advanceServerTime(milliseconds: number): void {
    const current = this.getServerTime().getTime();
    this.mockTimeMs = current + Math.max(0, Math.floor(milliseconds));
  }

  /** 端到端验收使用：清空 Mock 云端与配置，避免不同测试场景互相污染。 */
  resetMockState(): void {
    this.config = { ...DEFAULT_CONFIG };
    this.mockTimeMs = null;
    this.friends = DEFAULT_FRIENDS.map(cloneProfile);
    this.removeStorage(`${this.storagePrefix}:config`);
    this.removeStorage(`${this.storagePrefix}:cloud:mock_user_001`);
    this.removeStorage(`${this.storagePrefix}:cloud:mock_friend`);
  }

  getMockDebugState(): Record<string, unknown> {
    return {
      mock: this.mock,
      config: { ...this.config },
      friends: this.friends.map(cloneProfile),
      serverTime: this.getServerTime().toISOString(),
    };
  }

  private get configKey(): string {
    return `${this.storagePrefix}:config`;
  }

  private cloudKey(accountId: string): string {
    return `${this.storagePrefix}:cloud:${accountId}`;
  }

  private loadConfig(): MockPlatformConfig {
    if (!this.mock || !this.storage) {
      return { ...DEFAULT_CONFIG };
    }
    try {
      const raw = this.storage.getItem(this.configKey);
      if (!raw) {
        return { ...DEFAULT_CONFIG };
      }
      const parsed = JSON.parse(raw) as Partial<MockPlatformConfig>;
      return {
        online: parsed.online !== false,
        friendsAuthorized: parsed.friendsAuthorized !== false,
        adScenario:
          parsed.adScenario === 'completed' ||
          parsed.adScenario === 'closed-early' ||
          parsed.adScenario === 'load-failed' ||
          parsed.adScenario === 'no-inventory' ||
          parsed.adScenario === 'callback-error' ||
          parsed.adScenario === 'unavailable'
            ? parsed.adScenario
            : 'completed',
        cloudScenario:
          parsed.cloudScenario === 'read-failed' || parsed.cloudScenario === 'write-failed'
            ? parsed.cloudScenario
            : 'none',
        serverTimeOffsetMs:
          typeof parsed.serverTimeOffsetMs === 'number' &&
          Number.isFinite(parsed.serverTimeOffsetMs)
            ? Math.trunc(parsed.serverTimeOffsetMs)
            : 0,
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  private persistConfig(): void {
    if (!this.mock || !this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.configKey, JSON.stringify(this.config));
    } catch {
      // 配置写入失败时仅影响本次调试状态。
    }
  }

  private readCloudRecord(accountId: string): MockCloudRecord | null {
    if (!this.storage) {
      return null;
    }
    try {
      const raw = this.storage.getItem(this.cloudKey(accountId));
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as Partial<MockCloudRecord>;
      if (
        typeof parsed.cloudVersion !== 'number' ||
        !Number.isFinite(parsed.cloudVersion) ||
        !parsed.data ||
        typeof parsed.data !== 'object' ||
        Array.isArray(parsed.data)
      ) {
        return null;
      }
      return {
        cloudVersion: Math.max(0, Math.floor(parsed.cloudVersion)),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
        data: parsed.data,
      };
    } catch {
      return null;
    }
  }

  private writeCloudRecord(accountId: string, record: MockCloudRecord): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.cloudKey(accountId), JSON.stringify(record));
    } catch {
      // 模拟存储不可用时保持内存结果。
    }
  }

  private removeStorage(key: string): void {
    try {
      this.storage?.removeItem(key);
    } catch {
      // 忽略存储清理异常。
    }
  }
}
