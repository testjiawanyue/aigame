import { MAIN_LEVELS } from '../config';
import { RELEASE } from '../config/release';
import type {
  FriendAccessState,
  FriendLeaderboardFailure,
  FriendLeaderboardProfile,
  PlatformAdapter,
  PlatformIdentity,
} from '../platform';
import type { SaveService } from '../services/SaveService';

export interface LeaderboardEntry extends FriendLeaderboardProfile {
  rank: number;
  isSelf: boolean;
}

export interface LeaderboardState {
  available: boolean;
  reason: FriendLeaderboardFailure | null;
  message: string;
  entries: LeaderboardEntry[];
  updatedAt: string;
}

const MAX_TOTAL_STARS = 120;
const MAX_CLEARED_LEVELS = 40;

function clampInteger(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(max, Math.max(0, Math.floor(value)));
}

function normalizeText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim().slice(0, 32)
    : fallback;
}

function normalizeAvatarUrl(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 500) : '';
}

function normalizeTime(value: unknown): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : '';
}

/** 排行榜只保留昵称、头像、累计星数、通关进度和达到时间，拒绝单局原始分数。 */
export function normalizeLeaderboardProfile(
  profile: Partial<FriendLeaderboardProfile>,
  fallbackId: string,
): FriendLeaderboardProfile {
  return {
    id: normalizeText(profile.id, fallbackId),
    nickname: normalizeText(profile.nickname, '平台好友'),
    avatarUrl: normalizeAvatarUrl(profile.avatarUrl),
    totalStars: clampInteger(profile.totalStars, MAX_TOTAL_STARS),
    clearedLevels: clampInteger(profile.clearedLevels, MAX_CLEARED_LEVELS),
    reachedStarsAt: normalizeTime(profile.reachedStarsAt),
  };
}

/** 排序规则：累计星数降序 → 通关数降序 → 更早达到该星数时间。 */
export function sortLeaderboardProfiles(
  entries: FriendLeaderboardProfile[],
): FriendLeaderboardProfile[] {
  return entries
    .map((entry, index) => normalizeLeaderboardProfile(entry, `player_${index + 1}`))
    .sort((first, second) => {
      if (second.totalStars !== first.totalStars) {
        return second.totalStars - first.totalStars;
      }
      if (second.clearedLevels !== first.clearedLevels) {
        return second.clearedLevels - first.clearedLevels;
      }
      const firstTime = Date.parse(first.reachedStarsAt);
      const secondTime = Date.parse(second.reachedStarsAt);
      const firstValid = Number.isFinite(firstTime);
      const secondValid = Number.isFinite(secondTime);
      if (firstValid && secondValid && firstTime !== secondTime) {
        return firstTime - secondTime;
      }
      if (firstValid !== secondValid) {
        return firstValid ? -1 : 1;
      }
      return first.id.localeCompare(second.id, 'zh-CN');
    });
}

export class LeaderboardSystem {
  private state: LeaderboardState = {
    available: false,
    reason: null,
    message: '',
    entries: [],
    updatedAt: '',
  };

  constructor(
    private readonly saveService: SaveService,
    private readonly platform: PlatformAdapter,
    private readonly identityProvider: () => PlatformIdentity | null = () => null,
  ) {}

  getAccessState(): FriendAccessState {
    if (!RELEASE.platformEnabled) {
      return 'unavailable';
    }
    return this.platform.getFriendAccess();
  }

  canOfferEntry(): boolean {
    return this.getAccessState() === 'ready';
  }

  getSelfEntry(): FriendLeaderboardProfile {
    const data = this.saveService.getData();
    const identity = this.identityProvider();
    const relevantLevels = MAIN_LEVELS.filter(
      (level) => level.levelId <= RELEASE.mainLevelLimit,
    );
    const totalStars = relevantLevels.reduce(
      (sum, level) => sum + (data.levelRecords[String(level.levelId)]?.bestStars ?? 0),
      0,
    );
    const clearedLevels = relevantLevels.filter(
      (level) => data.levelRecords[String(level.levelId)]?.completed === true,
    ).length;
    return {
      id: identity?.accountId || data.accountId || `local_${data.deviceId}`,
      nickname: identity?.nickname || '本机玩家',
      avatarUrl: identity?.avatarUrl || '',
      totalStars: Math.min(MAX_TOTAL_STARS, totalStars),
      clearedLevels: Math.min(MAX_CLEARED_LEVELS, clearedLevels),
      reachedStarsAt: data.leaderboard.reachedStarsAt || data.updatedAt || '',
    };
  }

  async refresh(): Promise<LeaderboardState> {
    const access = this.getAccessState();
    if (access !== 'ready') {
      this.state = {
        available: false,
        reason: 'unavailable',
        message: '当前平台暂不支持',
        entries: [],
        updatedAt: this.saveService.getData().updatedAt,
      };
      return this.getState();
    }

    const selfEntry = this.getSelfEntry();
    const result = await this.platform.getFriendsLeaderboard(selfEntry.id, selfEntry);
    if (!result.ok) {
      this.state = {
        available: false,
        reason: result.reason ?? 'failed',
        message:
          result.reason === 'unauthorized' || result.reason === 'unavailable'
            ? '当前平台暂不支持'
            : result.error || '好友排行榜暂不可用',
        entries: [],
        updatedAt: this.saveService.getData().updatedAt,
      };
      return this.getState();
    }

    const merged = new Map<string, FriendLeaderboardProfile>();
    for (const entry of result.entries) {
      const normalized = normalizeLeaderboardProfile(entry, `friend_${merged.size + 1}`);
      merged.set(normalized.id, normalized);
    }
    merged.set(selfEntry.id, normalizeLeaderboardProfile(selfEntry, selfEntry.id));
    const entries = sortLeaderboardProfiles([...merged.values()]).map((entry, index) => ({
      ...entry,
      rank: index + 1,
      isSelf: entry.id === selfEntry.id,
    }));
    this.state = {
      available: true,
      reason: null,
      message: '',
      entries,
      updatedAt: this.saveService.getData().updatedAt,
    };
    return this.getState();
  }

  getState(): LeaderboardState {
    return {
      ...this.state,
      entries: this.state.entries.map((entry) => ({ ...entry })),
    };
  }

  getDebugState(): Record<string, unknown> {
    return {
      access: this.getAccessState(),
      canOfferEntry: this.canOfferEntry(),
      state: this.getState(),
      self: this.getSelfEntry(),
    };
  }
}
