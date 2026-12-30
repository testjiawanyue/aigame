export type PlatformName = 'web' | 'wechat' | 'douyin';

export type PlatformCapability =
  | 'login'
  | 'cloudSave'
  | 'rewardAd'
  | 'friendsLeaderboard';

export interface PlatformCapabilities {
  login: boolean;
  cloudSave: boolean;
  rewardAd: boolean;
  friendsLeaderboard: boolean;
}

export interface PlatformIdentity {
  accountId: string;
  nickname: string;
  avatarUrl: string;
}

export interface PlatformLoginResult {
  ok: boolean;
  identity: PlatformIdentity | null;
  offline: boolean;
  error: string;
}

export interface CloudReadResult {
  ok: boolean;
  data: Record<string, unknown> | null;
  cloudVersion: number;
  updatedAt: string;
  offline: boolean;
  error: string;
}

export interface CloudWriteResult {
  ok: boolean;
  cloudVersion: number;
  updatedAt: string;
  offline: boolean;
  error: string;
}

export type RewardAdOutcome =
  | 'completed'
  | 'closed-early'
  | 'load-failed'
  | 'no-inventory'
  | 'callback-error'
  | 'unavailable';

export interface RewardAdResult {
  ok: boolean;
  outcome: RewardAdOutcome;
  error: string;
}

export interface FriendLeaderboardProfile {
  id: string;
  nickname: string;
  avatarUrl: string;
  totalStars: number;
  clearedLevels: number;
  reachedStarsAt: string;
}

export type FriendLeaderboardFailure =
  | 'unavailable'
  | 'unauthorized'
  | 'offline'
  | 'failed';

export interface FriendsLeaderboardResult {
  ok: boolean;
  entries: FriendLeaderboardProfile[];
  reason: FriendLeaderboardFailure | null;
  error: string;
}

export type FriendAccessState = 'ready' | 'unauthorized' | 'unavailable';

export interface PlatformAdapter {
  readonly name: PlatformName;
  getCapabilities(): PlatformCapabilities;
  isCapabilityAvailable(capability: PlatformCapability): boolean;
  getFriendAccess(): FriendAccessState;
  login(): Promise<PlatformLoginResult>;
  readCloudSave(accountId: string): Promise<CloudReadResult>;
  writeCloudSave(
    accountId: string,
    data: Record<string, unknown>,
  ): Promise<CloudWriteResult>;
  showRewardedVideo(): Promise<RewardAdResult>;
  getFriendsLeaderboard(
    accountId: string,
    selfEntry?: FriendLeaderboardProfile,
  ): Promise<FriendsLeaderboardResult>;
  getServerTime(): Date;
}
