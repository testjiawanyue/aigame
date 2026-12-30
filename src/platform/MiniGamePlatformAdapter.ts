import type {
  CloudReadResult,
  CloudWriteResult,
  FriendAccessState,
  FriendLeaderboardProfile,
  FriendsLeaderboardResult,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformLoginResult,
  PlatformName,
  RewardAdResult,
} from './types';

interface CloudDocumentReference {
  get?: () => Promise<unknown>;
  set?: (options: { data: Record<string, unknown> }) => Promise<unknown>;
}

interface CloudDatabaseCollection {
  doc?: (id: string) => CloudDocumentReference;
}

interface MiniGameCloudDatabase {
  collection?: (name: string) => CloudDatabaseCollection;
}

interface MiniGameCloud {
  init?: (options: Record<string, unknown>) => void;
  callFunction?: (options: Record<string, unknown>) => unknown;
  database?: () => MiniGameCloudDatabase;
}

interface MiniGameRewardAd {
  load?: () => Promise<void> | void;
  show?: () => Promise<void> | void;
  onClose?: (listener: (result: unknown) => void) => void;
  offClose?: (listener: (result: unknown) => void) => void;
  onError?: (listener: (error: unknown) => void) => void;
  offError?: (listener: (error: unknown) => void) => void;
}

export interface MiniGameHost {
  login?: (options: Record<string, unknown>) => unknown;
  createRewardedVideoAd?: (options: { adUnitId: string }) => MiniGameRewardAd;
  getFriendCloudStorage?: (options: Record<string, unknown>) => unknown;
  setUserCloudStorage?: (options: Record<string, unknown>) => unknown;
  cloud?: MiniGameCloud;
}

export interface MiniGameAdapterOptions {
  platformName: Exclude<PlatformName, 'web'>;
  adUnitId?: string;
  cloudEnvId?: string;
  loginFunctionName?: string;
  collectionName?: string;
  leaderboardKey?: string;
  timeProvider?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function describeError(error: unknown): string {
  if (typeof error === 'string') {
    return error;
  }
  if (isRecord(error)) {
    return safeString(error.errMsg) || safeString(error.message) || '平台接口调用失败';
  }
  return '平台接口调用失败';
}

function isAuthorizationError(error: unknown): boolean {
  const message = describeError(error).toLowerCase();
  return message.includes('auth') || message.includes('permission') || message.includes('deny');
}

function isNotFoundError(error: unknown): boolean {
  const message = describeError(error).toLowerCase();
  return message.includes('not exist') || message.includes('not found') || message.includes('does not exist');
}

function toIso(value: unknown, fallback = ''): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : fallback;
}

function clampStat(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(max, Math.max(0, Math.floor(value)));
}

function parseLeaderboardEntry(
  raw: unknown,
  index: number,
  leaderboardKey: string,
): FriendLeaderboardProfile | null {
  if (!isRecord(raw)) {
    return null;
  }
  const kvDataList = Array.isArray(raw.kvDataList) ? raw.kvDataList : [];
  let payload: Record<string, unknown> | null = null;
  for (const item of kvDataList) {
    if (!isRecord(item) || item.key !== leaderboardKey || typeof item.value !== 'string') {
      continue;
    }
    try {
      const parsed = JSON.parse(item.value) as unknown;
      if (isRecord(parsed)) {
        payload = parsed;
        break;
      }
    } catch {
      // 单个好友数据损坏时跳过，不影响其余榜单。
    }
  }
  if (!payload) {
    return null;
  }
  return {
    id: safeString(raw.openid) || safeString(payload.id) || `friend_${index + 1}`,
    nickname: safeString(payload.nickname) || safeString(raw.nickname, '平台好友'),
    avatarUrl: safeString(payload.avatarUrl) || safeString(raw.avatarUrl),
    totalStars: clampStat(payload.totalStars, 120),
    clearedLevels: clampStat(payload.clearedLevels, 40),
    reachedStarsAt: toIso(payload.reachedStarsAt),
  };
}

/**
 * 微信/抖音小游戏适配器：把登录、云开发存储、激励视频和好友关系链收敛为统一接口。
 * 任一能力缺失时自动标记不可用，游戏业务层不直接访问平台 SDK。
 */
export class MiniGamePlatformAdapter implements PlatformAdapter {
  readonly name: Exclude<PlatformName, 'web'>;
  private readonly host: MiniGameHost;
  private readonly adUnitId: string;
  private readonly cloudEnvId: string;
  private readonly loginFunctionName: string;
  private readonly collectionName: string;
  private readonly leaderboardKey: string;
  private readonly timeProvider: (() => Date) | null;
  private friendAccess: FriendAccessState = 'ready';

  constructor(host: MiniGameHost, options: MiniGameAdapterOptions) {
    this.host = host;
    this.name = options.platformName;
    this.adUnitId = options.adUnitId ?? '';
    this.cloudEnvId = options.cloudEnvId ?? '';
    this.loginFunctionName = options.loginFunctionName ?? 'historyMatchLogin';
    this.collectionName = options.collectionName ?? 'history_match_saves';
    this.leaderboardKey = options.leaderboardKey ?? 'history_match_leaderboard_v2';
    this.timeProvider = options.timeProvider ?? null;
  }

  getCapabilities(): PlatformCapabilities {
    const cloudReady = Boolean(
      this.host.cloud?.callFunction && this.host.cloud?.database,
    );
    return {
      login: cloudReady || Boolean(this.host.login),
      cloudSave: cloudReady,
      rewardAd: Boolean(this.host.createRewardedVideoAd && this.adUnitId),
      friendsLeaderboard: Boolean(
        this.host.getFriendCloudStorage && this.host.setUserCloudStorage,
      ),
    };
  }

  isCapabilityAvailable(capability: keyof PlatformCapabilities): boolean {
    return this.getCapabilities()[capability];
  }

  getFriendAccess(): FriendAccessState {
    if (!this.isCapabilityAvailable('friendsLeaderboard')) {
      return 'unavailable';
    }
    return this.friendAccess;
  }

  async login(): Promise<PlatformLoginResult> {
    const cloud = this.host.cloud;
    if (cloud?.init && this.cloudEnvId) {
      try {
        cloud.init({ env: this.cloudEnvId, traceUser: true });
      } catch (error) {
        return {
          ok: false,
          identity: null,
          offline: false,
          error: describeError(error),
        };
      }
    }

    if (cloud?.callFunction) {
      try {
        const response = await this.invokeWithCallbacks<unknown>(
          cloud.callFunction,
          { name: this.loginFunctionName },
        );
        const result = isRecord(response)
          ? isRecord(response.result)
            ? response.result
            : response
          : {};
        const accountId = safeString(result.openid) || safeString(result.accountId);
        if (!accountId) {
          return {
            ok: false,
            identity: null,
            offline: false,
            error: '平台登录未返回有效账号标识',
          };
        }
        return {
          ok: true,
          identity: {
            accountId,
            nickname: safeString(result.nickname, '平台玩家'),
            avatarUrl: safeString(result.avatarUrl),
          },
          offline: false,
          error: '',
        };
      } catch (error) {
        return {
          ok: false,
          identity: null,
          offline: /network|timeout|offline/i.test(describeError(error)),
          error: describeError(error),
        };
      }
    }

    if (this.host.login) {
      try {
        const response = await this.invokeWithCallbacks<unknown>(this.host.login, {});
        const result = isRecord(response) ? response : {};
        const accountId = safeString(result.openid) || safeString(result.accountId);
        if (!accountId) {
          return {
            ok: false,
            identity: null,
            offline: false,
            error: '当前平台缺少稳定的账号绑定能力',
          };
        }
        return {
          ok: true,
          identity: {
            accountId,
            nickname: safeString(result.nickname, '平台玩家'),
            avatarUrl: safeString(result.avatarUrl),
          },
          offline: false,
          error: '',
        };
      } catch (error) {
        return {
          ok: false,
          identity: null,
          offline: /network|timeout|offline/i.test(describeError(error)),
          error: describeError(error),
        };
      }
    }

    return {
      ok: false,
      identity: null,
      offline: false,
      error: '当前平台暂不支持登录',
    };
  }

  async readCloudSave(accountId: string): Promise<CloudReadResult> {
    const database = this.getDatabase();
    if (!database) {
      return {
        ok: false,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '当前平台暂不支持云存档',
      };
    }
    const document = database.collection?.(this.collectionName)?.doc?.(accountId);
    if (!document?.get) {
      return {
        ok: false,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '云存档集合不可用',
      };
    }
    try {
      const response = await document.get();
      const record = isRecord(response) && isRecord(response.data) ? response.data : null;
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
      const saveData = isRecord(record.data) ? record.data : record;
      return {
        ok: true,
        data: saveData,
        cloudVersion:
          typeof record.cloudVersion === 'number' && Number.isFinite(record.cloudVersion)
            ? Math.max(0, Math.floor(record.cloudVersion))
            : 0,
        updatedAt: toIso(record.updatedAt),
        offline: false,
        error: '',
      };
    } catch (error) {
      if (isNotFoundError(error)) {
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
        ok: false,
        data: null,
        cloudVersion: 0,
        updatedAt: '',
        offline: /network|timeout|offline/i.test(describeError(error)),
        error: describeError(error),
      };
    }
  }

  async writeCloudSave(
    accountId: string,
    data: Record<string, unknown>,
  ): Promise<CloudWriteResult> {
    const database = this.getDatabase();
    if (!database) {
      return {
        ok: false,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '当前平台暂不支持云存档',
      };
    }
    const document = database.collection?.(this.collectionName)?.doc?.(accountId);
    if (!document?.set) {
      return {
        ok: false,
        cloudVersion: 0,
        updatedAt: '',
        offline: false,
        error: '云存档集合不可写',
      };
    }
    const cloudVersion =
      typeof data.cloudVersion === 'number' && Number.isFinite(data.cloudVersion)
        ? Math.max(1, Math.floor(data.cloudVersion))
        : 1;
    const updatedAt = toIso(data.updatedAt, this.getServerTime().toISOString());
    try {
      await document.set({
        data: {
          accountId,
          cloudVersion,
          updatedAt,
          data,
        },
      });
      return {
        ok: true,
        cloudVersion,
        updatedAt,
        offline: false,
        error: '',
      };
    } catch (error) {
      return {
        ok: false,
        cloudVersion: 0,
        updatedAt: '',
        offline: /network|timeout|offline/i.test(describeError(error)),
        error: describeError(error),
      };
    }
  }

  async showRewardedVideo(): Promise<RewardAdResult> {
    if (!this.host.createRewardedVideoAd || !this.adUnitId) {
      return { ok: false, outcome: 'unavailable', error: '未配置激励视频广告位' };
    }
    let ad: MiniGameRewardAd;
    try {
      ad = this.host.createRewardedVideoAd({ adUnitId: this.adUnitId });
    } catch (error) {
      return { ok: false, outcome: 'load-failed', error: describeError(error) };
    }

    return new Promise<RewardAdResult>((resolve) => {
      let settled = false;
      const settle = (result: RewardAdResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        ad.offClose?.(handleClose);
        ad.offError?.(handleError);
        resolve(result);
      };
      const handleClose = (result: unknown): void => {
        const ended = isRecord(result) && result.isEnded === true;
        settle(
          ended
            ? { ok: true, outcome: 'completed', error: '' }
            : { ok: false, outcome: 'closed-early', error: '未完整观看视频' },
        );
      };
      const handleError = (error: unknown): void => {
        settle({ ok: false, outcome: 'load-failed', error: describeError(error) });
      };
      ad.onClose?.(handleClose);
      ad.onError?.(handleError);

      const show = async (): Promise<void> => {
        try {
          await ad.show?.();
        } catch {
          await ad.load?.();
          await ad.show?.();
        }
      };
      void show().catch((error: unknown) => {
        settle({ ok: false, outcome: 'load-failed', error: describeError(error) });
      });
    });
  }

  async getFriendsLeaderboard(
    accountId: string,
    selfEntry?: FriendLeaderboardProfile,
  ): Promise<FriendsLeaderboardResult> {
    if (!this.host.getFriendCloudStorage || !this.host.setUserCloudStorage) {
      this.friendAccess = 'unavailable';
      return {
        ok: false,
        entries: [],
        reason: 'unavailable',
        error: '当前平台暂不支持',
      };
    }
    try {
      if (selfEntry) {
        await this.invokeWithCallbacks<unknown>(this.host.setUserCloudStorage, {
          KVDataList: [
            {
              key: this.leaderboardKey,
              value: JSON.stringify({ ...selfEntry, id: accountId }),
            },
          ],
        });
      }
      const response = await this.invokeWithCallbacks<unknown>(
        this.host.getFriendCloudStorage,
        { keyList: [this.leaderboardKey] },
      );
      const list = isRecord(response) && Array.isArray(response.data) ? response.data : [];
      const entries = list
        .map((item, index) => parseLeaderboardEntry(item, index, this.leaderboardKey))
        .filter((item): item is FriendLeaderboardProfile => item !== null);
      this.friendAccess = 'ready';
      return { ok: true, entries, reason: null, error: '' };
    } catch (error) {
      const unauthorized = isAuthorizationError(error);
      this.friendAccess = unauthorized ? 'unauthorized' : 'unavailable';
      return {
        ok: false,
        entries: [],
        reason: unauthorized ? 'unauthorized' : 'failed',
        error: unauthorized ? '当前平台暂不支持' : describeError(error),
      };
    }
  }

  getServerTime(): Date {
    return this.timeProvider ? this.timeProvider() : new Date();
  }

  private getDatabase(): MiniGameCloudDatabase | null {
    const cloud = this.host.cloud;
    if (!cloud?.database) {
      return null;
    }
    if (cloud.init && this.cloudEnvId) {
      try {
        cloud.init({ env: this.cloudEnvId, traceUser: true });
      } catch {
        return null;
      }
    }
    try {
      return cloud.database();
    } catch {
      return null;
    }
  }

  private invokeWithCallbacks<T>(
    method: (options: Record<string, unknown>) => unknown,
    options: Record<string, unknown>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const settleResolve = (value: unknown): void => {
        if (!settled) {
          settled = true;
          resolve(value as T);
        }
      };
      const settleReject = (error: unknown): void => {
        if (!settled) {
          settled = true;
          reject(error instanceof Error ? error : new Error(describeError(error)));
        }
      };
      try {
        const returned = method({
          ...options,
          success: settleResolve,
          fail: settleReject,
        });
        if (
          returned &&
          typeof (returned as PromiseLike<unknown>).then === 'function'
        ) {
          (returned as PromiseLike<unknown>).then(settleResolve, settleReject);
        }
      } catch (error) {
        settleReject(error);
      }
    });
  }
}
