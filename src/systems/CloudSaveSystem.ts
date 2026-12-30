import { ACHIEVEMENTS, CHAPTERS, DAILY_TASKS, MAIN_LEVELS } from '../config';
import { RELEASE } from '../config/release';
import type { PlatformAdapter, PlatformCapabilities, PlatformIdentity } from '../platform';
import { getPlatformDisplayName } from '../platform';
import {
  AD_DAILY_LIMIT,
  CLOUD_CONFLICT_HISTORY_LIMIT,
  DAILY_BONUS_COINS,
  DAILY_MAX_COINS,
  EXTRA_CHAIN_TASK_TARGET,
  SAVE_VERSION,
  computeSaveChecksum,
  type AchievementSaveEntry,
  type AdStatsSaveState,
  type ChallengeSaveState,
  type ChapterSaveState,
  type CloudConflictReason,
  type CloudConflictRecord,
  type CloudSyncStatus,
  type DailyTaskSaveEntry,
  type DailyTasksSaveState,
  type LevelRecord,
  type SaveData,
  type SaveService,
} from '../services/SaveService';

export type PlatformLoginStatus =
  | 'unauthenticated'
  | 'logging-in'
  | 'logged-in'
  | 'unavailable'
  | 'offline'
  | 'failed';

export interface CloudSyncView {
  platformName: string;
  displayName: string;
  capabilities: PlatformCapabilities;
  loginStatus: PlatformLoginStatus;
  identity: PlatformIdentity | null;
  accountId: string;
  deviceId: string;
  cloudStatus: CloudSyncStatus;
  cloudVersion: number;
  updatedAt: string;
  lastSyncedAt: string;
  pendingUpload: boolean;
  retryCount: number;
  lastError: string;
  conflicts: CloudConflictRecord[];
  isSyncing: boolean;
}

export interface CloudSyncResult {
  ok: boolean;
  status: 'success' | 'offline' | 'failed' | 'unavailable' | 'busy';
  message: string;
  cloudVersion: number;
}

export interface MergeContext {
  now: string;
  deviceId: string;
  accountId: string;
  reason: CloudConflictReason;
  cloudVersion?: number;
}

export interface CloudSaveSystemOptions {
  now?: () => Date;
  autoSyncDelayMs?: number;
  onImported?: (data: SaveData) => void;
}

function isTaskComplete(
  taskId: string,
  target: number,
  entry: DailyTaskSaveEntry,
): boolean {
  if (taskId === 'locks_or_chains') {
    return entry.progress >= target || entry.extraChains >= EXTRA_CHAIN_TASK_TARGET;
  }
  return entry.progress >= target;
}

function mergeDailyTasks(
  local: DailyTasksSaveState,
  cloud: DailyTasksSaveState,
): DailyTasksSaveState {
  const localDate = local.date;
  const cloudDate = cloud.date;
  if (localDate !== cloudDate) {
    const primary = !localDate
      ? cloud
      : !cloudDate
        ? local
        : cloudDate > localDate
          ? cloud
          : local;
    return {
      date: primary.date,
      tasks: Object.fromEntries(
        Object.entries(primary.tasks).map(([id, entry]) => [id, { ...entry }]),
      ),
      bonusClaimed: primary.bonusClaimed,
      claimedCoins: primary.claimedCoins,
    };
  }

  const tasks: Record<string, DailyTaskSaveEntry> = {};
  let allCompleted = true;
  let claimedCoins = 0;
  for (const task of DAILY_TASKS) {
    const localEntry = local.tasks[task.id] ?? {
      progress: 0,
      extraChains: 0,
      claimed: false,
    };
    const cloudEntry = cloud.tasks[task.id] ?? {
      progress: 0,
      extraChains: 0,
      claimed: false,
    };
    const progress = Math.min(task.target, Math.max(localEntry.progress, cloudEntry.progress));
    const extraChains =
      task.id === 'locks_or_chains'
        ? Math.min(
            EXTRA_CHAIN_TASK_TARGET,
            Math.max(localEntry.extraChains, cloudEntry.extraChains),
          )
        : 0;
    const complete = isTaskComplete(task.id, task.target, {
      progress,
      extraChains,
      claimed: false,
    });
    const claimed = complete && (localEntry.claimed || cloudEntry.claimed);
    tasks[task.id] = { progress, extraChains, claimed };
    if (claimed) {
      claimedCoins += task.rewardCoins;
    }
    if (!complete) {
      allCompleted = false;
    }
  }
  const bonusClaimed = allCompleted && (local.bonusClaimed || cloud.bonusClaimed);
  if (bonusClaimed) {
    claimedCoins += DAILY_BONUS_COINS;
  }
  return {
    date: localDate,
    tasks,
    bonusClaimed,
    claimedCoins: Math.min(DAILY_MAX_COINS, claimedCoins),
  };
}

function mergeAds(local: AdStatsSaveState, cloud: AdStatsSaveState): AdStatsSaveState {
  const localDate = local.date;
  const cloudDate = cloud.date;
  let date = localDate;
  let watchedToday = local.watchedToday;
  if (cloudDate > localDate) {
    date = cloudDate;
    watchedToday = cloud.watchedToday;
  } else if (cloudDate === localDate) {
    watchedToday = Math.max(local.watchedToday, cloud.watchedToday);
  }
  const lastWatchedAt =
    local.lastWatchedAt && cloud.lastWatchedAt
      ? local.lastWatchedAt > cloud.lastWatchedAt
        ? local.lastWatchedAt
        : cloud.lastWatchedAt
      : local.lastWatchedAt || cloud.lastWatchedAt;
  return {
    date,
    watchedToday: Math.min(AD_DAILY_LIMIT, watchedToday),
    totalWatched: Math.max(local.totalWatched, cloud.totalWatched),
    completedCount: Math.max(local.completedCount, cloud.completedCount),
    failedCount: Math.max(local.failedCount, cloud.failedCount),
    revivedCount: Math.max(local.revivedCount, cloud.revivedCount),
    lastWatchedAt,
  };
}

function countStars(records: Record<string, LevelRecord>): number {
  return MAIN_LEVELS.reduce((sum, level) => sum + (records[String(level.levelId)]?.bestStars ?? 0), 0);
}

function chooseReachedStarsAt(
  local: SaveData,
  cloud: SaveData,
  mergedRecords: Record<string, LevelRecord>,
  now: string,
): string {
  const localStars = countStars(local.levelRecords);
  const cloudStars = countStars(cloud.levelRecords);
  const mergedStars = countStars(mergedRecords);
  if (mergedStars > Math.max(localStars, cloudStars)) {
    return now;
  }
  const candidates: string[] = [];
  if (localStars === mergedStars && Number.isFinite(Date.parse(local.leaderboard.reachedStarsAt))) {
    candidates.push(local.leaderboard.reachedStarsAt);
  }
  if (cloudStars === mergedStars && Number.isFinite(Date.parse(cloud.leaderboard.reachedStarsAt))) {
    candidates.push(cloud.leaderboard.reachedStarsAt);
  }
  candidates.sort((a, b) => Date.parse(a) - Date.parse(b));
  return candidates[0] ?? '';
}

/** 按需求文档执行多端存档冲突合并，返回可直接上传的完整 v4 存档。 */
export function mergeSaveSnapshots(
  local: SaveData,
  cloud: SaveData,
  context: MergeContext,
): SaveData {
  const cloudIsNewer = Date.parse(cloud.updatedAt) > Date.parse(local.updatedAt);
  const newer = cloudIsNewer ? cloud : local;
  const maxLevelId = MAIN_LEVELS[MAIN_LEVELS.length - 1]?.levelId ?? 40;

  const levelRecords: Record<string, LevelRecord> = {};
  const levelIds = new Set([
    ...Object.keys(local.levelRecords),
    ...Object.keys(cloud.levelRecords),
  ]);
  let highestCompleted = 0;
  for (const levelIdText of levelIds) {
    const levelId = Number(levelIdText);
    if (!Number.isInteger(levelId) || levelId < 1 || levelId > maxLevelId) {
      continue;
    }
    const localRecord = local.levelRecords[levelIdText];
    const cloudRecord = cloud.levelRecords[levelIdText];
    const completed = localRecord?.completed === true || cloudRecord?.completed === true;
    const record: LevelRecord = {
      bestScore: Math.max(localRecord?.bestScore ?? 0, cloudRecord?.bestScore ?? 0),
      completed,
      bestStars: completed
        ? Math.min(3, Math.max(localRecord?.bestStars ?? 0, cloudRecord?.bestStars ?? 0, 1))
        : 0,
    };
    levelRecords[levelIdText] = record;
    if (completed) {
      highestCompleted = Math.max(highestCompleted, levelId);
    }
  }
  const unlockedLevel = Math.min(
    maxLevelId,
    Math.max(
      local.unlockedLevel,
      cloud.unlockedLevel,
      highestCompleted > 0 ? highestCompleted + 1 : 1,
    ),
  );

  const chapters: Record<string, ChapterSaveState> = {};
  for (const chapter of CHAPTERS) {
    chapters[chapter.id] = {
      unlocked:
        local.chapters[chapter.id]?.unlocked === true ||
        cloud.chapters[chapter.id]?.unlocked === true,
      rewardClaimed:
        local.chapters[chapter.id]?.rewardClaimed === true ||
        cloud.chapters[chapter.id]?.rewardClaimed === true,
    };
  }

  const unlockedCharacters = [
    ...new Set([...local.unlockedCharacters, ...cloud.unlockedCharacters]),
  ].sort();

  const achievements: SaveData['achievements'] = {
    locksBroken: Math.max(local.achievements.locksBroken, cloud.achievements.locksBroken),
    maxChain: Math.max(local.achievements.maxChain, cloud.achievements.maxChain),
    entries: {},
  };
  for (const config of ACHIEVEMENTS) {
    const localEntry = local.achievements.entries[config.id];
    const cloudEntry = cloud.achievements.entries[config.id];
    const progress = Math.min(
      config.target,
      Math.max(localEntry?.progress ?? 0, cloudEntry?.progress ?? 0),
    );
    const unlocked = localEntry?.unlocked === true || cloudEntry?.unlocked === true || progress >= config.target;
    const entry: AchievementSaveEntry = {
      progress,
      unlocked,
      claimed: unlocked && (localEntry?.claimed === true || cloudEntry?.claimed === true),
    };
    achievements.entries[config.id] = entry;
  }

  const challenges: Record<string, ChallengeSaveState> = {};
  const challengeIds = new Set([
    ...Object.keys(local.challenges),
    ...Object.keys(cloud.challenges),
  ]);
  for (const levelId of challengeIds) {
    const localEntry = local.challenges[levelId];
    const cloudEntry = cloud.challenges[levelId];
    const cleared = localEntry?.cleared === true || cloudEntry?.cleared === true;
    challenges[levelId] = {
      cleared,
      bestScore: Math.max(localEntry?.bestScore ?? 0, cloudEntry?.bestScore ?? 0),
      rewardClaimed: cleared && (localEntry?.rewardClaimed === true || cloudEntry?.rewardClaimed === true),
    };
  }

  const dailyTasks = mergeDailyTasks(local.dailyTasks, cloud.dailyTasks);
  const ads = mergeAds(local.ads, cloud.ads);
  const cloudVersion = Math.max(
    local.cloudVersion,
    cloud.cloudVersion,
    context.cloudVersion ?? 0,
    Math.max(local.cloudVersion, cloud.cloudVersion) + 1,
  );
  const nextConflict: CloudConflictRecord = {
    at: context.now,
    reason: context.reason,
    localUpdatedAt: local.updatedAt,
    cloudUpdatedAt: cloud.updatedAt,
    cloudVersion: cloud.cloudVersion,
  };
  const conflicts = [...local.cloud.conflicts, ...cloud.cloud.conflicts, nextConflict].slice(
    -CLOUD_CONFLICT_HISTORY_LIMIT,
  );

  const merged: SaveData = {
    version: SAVE_VERSION,
    updatedAt: context.now,
    deviceId: context.deviceId,
    checksum: '',
    accountId: context.accountId,
    cloudVersion,
    unlockedLevel,
    levelRecords,
    chapters,
    unlockedCharacters,
    settings: { ...newer.settings },
    coins: newer.coins,
    inventory: { ...newer.inventory },
    purchases: { ...newer.purchases },
    itemUsage: { ...newer.itemUsage },
    dailyTasks,
    achievements,
    challenges,
    ads,
    cloud: {
      lastSyncedAt: context.now,
      lastSyncStatus: 'success',
      lastError: '',
      pendingUpload: false,
      retryCount: 0,
      conflicts,
    },
    leaderboard: {
      reachedStarsAt: chooseReachedStarsAt(local, cloud, levelRecords, context.now),
    },
  };
  merged.checksum = computeSaveChecksum(merged);
  return merged;
}

export function hasMeaningfulProgress(data: SaveData): boolean {
  if (data.unlockedLevel > 1 || data.coins > 0) {
    return true;
  }
  if (Object.values(data.levelRecords).some((record) => record.completed || record.bestStars > 0)) {
    return true;
  }
  if (Object.values(data.inventory).some((count) => count > 0)) {
    return true;
  }
  if (Object.values(data.challenges).some((state) => state.cleared || state.bestScore > 0)) {
    return true;
  }
  if (
    Object.values(data.achievements.entries).some(
      (entry) => entry.progress > 0 || entry.unlocked || entry.claimed,
    )
  ) {
    return true;
  }
  if (
    Object.values(data.dailyTasks.tasks).some(
      (entry) => entry.progress > 0 || entry.extraChains > 0 || entry.claimed,
    ) ||
    data.dailyTasks.bonusClaimed
  ) {
    return true;
  }
  return data.ads.totalWatched > 0 || data.ads.revivedCount > 0;
}

/** 负责平台登录、云端读取、冲突合并、离线待上传与状态回写。 */
export class CloudSaveSystem {
  private readonly nowProvider: () => Date;
  private readonly autoSyncDelayMs: number;
  private readonly onImported: ((data: SaveData) => void) | null;
  private initialized = false;
  private initPromise: Promise<CloudSyncResult> | null = null;
  private isSyncingValue = false;
  private suppressChange = false;
  private loginStatusValue: PlatformLoginStatus = 'unauthenticated';
  private identityValue: PlatformIdentity | null = null;
  private localDirty = false;
  private autoSyncTimer: number | null = null;
  private unsubscribe: (() => void) | null = null;
  private lastResultMessage = '';

  constructor(
    private readonly saveService: SaveService,
    private readonly platform: PlatformAdapter,
    options: CloudSaveSystemOptions = {},
  ) {
    this.nowProvider = options.now ?? (() => platform.getServerTime());
    this.autoSyncDelayMs = Math.max(0, Math.floor(options.autoSyncDelayMs ?? 350));
    this.onImported = options.onImported ?? null;
    this.unsubscribe = this.saveService.subscribe(() => this.handleLocalChange());
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.autoSyncTimer !== null) {
      globalThis.clearTimeout(this.autoSyncTimer);
      this.autoSyncTimer = null;
    }
  }

  async initialize(): Promise<CloudSyncResult> {
    if (this.initialized) {
      return this.syncNow('startup');
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.performInitialize();
    try {
      return await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  async loginAndSync(): Promise<CloudSyncResult> {
    this.initialized = false;
    this.loginStatusValue = 'unauthenticated';
    this.identityValue = null;
    return this.initialize();
  }

  async syncNow(_reason = 'manual'): Promise<CloudSyncResult> {
    if (this.isSyncingValue) {
      return {
        ok: false,
        status: 'busy',
        message: '云同步正在进行中',
        cloudVersion: this.saveService.getData().cloudVersion,
      };
    }
    if (!RELEASE.platformEnabled || !this.platform.isCapabilityAvailable('cloudSave')) {
      return this.finishUnavailable('当前平台暂不支持云存档');
    }
    if (this.loginStatusValue !== 'logged-in' || !this.identityValue) {
      this.updateCloudMetadata('failed', '尚未完成平台登录', true);
      return {
        ok: false,
        status: 'failed',
        message: '尚未完成平台登录',
        cloudVersion: this.saveService.getData().cloudVersion,
      };
    }

    const accountId = this.identityValue.accountId;
    this.isSyncingValue = true;
    try {
      const readResult = await this.platform.readCloudSave(accountId);
      if (!readResult.ok) {
        const status = readResult.offline ? 'offline' : 'failed';
        this.updateCloudMetadata(status, readResult.error || '云端读取失败', true);
        return {
          ok: false,
          status,
          message: readResult.error || '云端读取失败',
          cloudVersion: this.saveService.getData().cloudVersion,
        };
      }

      let cloudData: SaveData | null = null;
      if (readResult.data) {
        cloudData = this.saveService.normalizeExternalData(readResult.data);
        if (!cloudData) {
          const message = '云端存档校验失败，已保留本地存档';
          this.updateCloudMetadata('failed', message, true);
          return {
            ok: false,
            status: 'failed',
            message,
            cloudVersion: this.saveService.getData().cloudVersion,
          };
        }
      }

      const local = this.saveService.getData();
      const localProgress = hasMeaningfulProgress(local);
      const cloudProgress = cloudData ? hasMeaningfulProgress(cloudData) : false;

      if (!cloudData) {
        if (!localProgress) {
          this.applyMetadataOnly({
            lastSyncStatus: 'success',
            lastError: '',
            pendingUpload: false,
            retryCount: 0,
            lastSyncedAt: this.nowProvider().toISOString(),
          });
          return this.successResult('本地暂无进度，云端为空');
        }
        return await this.uploadLocalAsNew(local, accountId, 'cloud-empty');
      }

      if (!localProgress && cloudProgress) {
        return this.adoptCloudSave(local, cloudData, accountId);
      }

      if (this.isAlreadySynced(local, cloudData)) {
        this.applyMetadataOnly({
          lastSyncStatus: 'success',
          lastError: '',
          pendingUpload: false,
          retryCount: 0,
          lastSyncedAt: this.nowProvider().toISOString(),
        });
        return this.successResult('本地与云端已一致');
      }

      return await this.mergeAndUpload(local, cloudData, accountId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '云同步发生未知异常';
      this.updateCloudMetadata('failed', message, true);
      return {
        ok: false,
        status: 'failed',
        message,
        cloudVersion: this.saveService.getData().cloudVersion,
      };
    } finally {
      this.isSyncingValue = false;
    }
  }

  getIdentity(): PlatformIdentity | null {
    return this.identityValue ? { ...this.identityValue } : null;
  }

  isLoggedIn(): boolean {
    return this.loginStatusValue === 'logged-in' && this.identityValue !== null;
  }

  getView(): CloudSyncView {
    const data = this.saveService.getData();
    return {
      platformName: this.platform.name,
      displayName: getPlatformDisplayName(this.platform.name),
      capabilities: this.platform.getCapabilities(),
      loginStatus: this.loginStatusValue,
      identity: this.getIdentity(),
      accountId: data.accountId,
      deviceId: data.deviceId,
      cloudStatus: data.cloud.lastSyncStatus,
      cloudVersion: data.cloudVersion,
      updatedAt: data.updatedAt,
      lastSyncedAt: data.cloud.lastSyncedAt,
      pendingUpload: data.cloud.pendingUpload,
      retryCount: data.cloud.retryCount,
      lastError: data.cloud.lastError,
      conflicts: data.cloud.conflicts.map((record) => ({ ...record })),
      isSyncing: this.isSyncingValue,
    };
  }

  getDebugState(): Record<string, unknown> {
    return {
      ...this.getView(),
      initialized: this.initialized,
      localDirty: this.localDirty,
      lastResultMessage: this.lastResultMessage,
    };
  }

  private async performInitialize(): Promise<CloudSyncResult> {
    if (!RELEASE.platformEnabled || !this.platform.isCapabilityAvailable('login')) {
      this.loginStatusValue = 'unavailable';
      return this.finishUnavailable('当前平台暂不支持平台登录');
    }
    this.loginStatusValue = 'logging-in';
    const loginResult = await this.platform.login();
    if (!loginResult.ok || !loginResult.identity) {
      this.loginStatusValue = loginResult.offline ? 'offline' : 'failed';
      return {
        ok: false,
        status: loginResult.offline ? 'offline' : 'failed',
        message: loginResult.error || '平台登录失败',
        cloudVersion: this.saveService.getData().cloudVersion,
      };
    }

    this.identityValue = { ...loginResult.identity };
    this.loginStatusValue = 'logged-in';
    const current = this.saveService.getData();
    if (current.accountId !== loginResult.identity.accountId) {
      this.importInternal(
        this.saveService.finalizeMergedData({
          ...current,
          accountId: loginResult.identity.accountId,
        }),
        true,
      );
    }
    this.initialized = true;
    return this.syncNow('startup');
  }

  private finishUnavailable(message: string): CloudSyncResult {
    if (this.loginStatusValue !== 'offline' && this.loginStatusValue !== 'failed') {
      this.loginStatusValue = 'unavailable';
    }
    this.lastResultMessage = message;
    return {
      ok: false,
      status: 'unavailable',
      message,
      cloudVersion: this.saveService.getData().cloudVersion,
    };
  }

  private async uploadLocalAsNew(
    local: SaveData,
    accountId: string,
    reason: CloudConflictReason,
  ): Promise<CloudSyncResult> {
    const now = this.nowProvider().toISOString();
    const cloudVersion = Math.max(1, local.cloudVersion + 1);
    const conflict: CloudConflictRecord = {
      at: now,
      reason,
      localUpdatedAt: local.updatedAt,
      cloudUpdatedAt: '',
      cloudVersion: 0,
    };
    const candidate = this.saveService.finalizeMergedData({
      ...local,
      accountId,
      cloudVersion,
      updatedAt: now,
      cloud: {
        ...local.cloud,
        lastSyncedAt: now,
        lastSyncStatus: 'success',
        lastError: '',
        pendingUpload: false,
        retryCount: 0,
        conflicts: [...local.cloud.conflicts, conflict].slice(-CLOUD_CONFLICT_HISTORY_LIMIT),
      },
    });
    const writeResult = await this.platform.writeCloudSave(
      accountId,
      candidate as unknown as Record<string, unknown>,
    );
    if (!writeResult.ok) {
      const status = writeResult.offline ? 'offline' : 'failed';
      this.importInternal(
        this.saveService.finalizeMergedData({
          ...candidate,
          cloud: {
            ...candidate.cloud,
            lastSyncStatus: status,
            lastError: writeResult.error || '云端上传失败',
            pendingUpload: true,
            retryCount: Math.min(99, candidate.cloud.retryCount + 1),
          },
        }),
        true,
      );
      return {
        ok: false,
        status,
        message: writeResult.error || '云端上传失败',
        cloudVersion: candidate.cloudVersion,
      };
    }
    this.importInternal(candidate, true);
    this.localDirty = false;
    return this.successResult('本地存档已上传到云端');
  }

  private adoptCloudSave(
    local: SaveData,
    cloud: SaveData,
    accountId: string,
  ): CloudSyncResult {
    const now = this.nowProvider().toISOString();
    const conflict: CloudConflictRecord = {
      at: now,
      reason: 'local-empty',
      localUpdatedAt: local.updatedAt,
      cloudUpdatedAt: cloud.updatedAt,
      cloudVersion: cloud.cloudVersion,
    };
    const adopted = this.saveService.finalizeMergedData({
      ...cloud,
      deviceId: this.saveService.getDeviceId(),
      accountId,
      cloudVersion: Math.max(local.cloudVersion, cloud.cloudVersion),
      cloud: {
        ...cloud.cloud,
        lastSyncedAt: now,
        lastSyncStatus: 'success',
        lastError: '',
        pendingUpload: false,
        retryCount: 0,
        conflicts: [...local.cloud.conflicts, ...cloud.cloud.conflicts, conflict].slice(
          -CLOUD_CONFLICT_HISTORY_LIMIT,
        ),
      },
    });
    this.importInternal(adopted, true);
    this.localDirty = false;
    return this.successResult('已读取云端存档');
  }

  private async mergeAndUpload(
    local: SaveData,
    cloud: SaveData,
    accountId: string,
  ): Promise<CloudSyncResult> {
    const now = this.nowProvider().toISOString();
    const merged = mergeSaveSnapshots(local, cloud, {
      now,
      deviceId: this.saveService.getDeviceId(),
      accountId,
      reason: 'merged',
    });
    const finalized = this.saveService.finalizeMergedData(merged);
    const writeResult = await this.platform.writeCloudSave(
      accountId,
      finalized as unknown as Record<string, unknown>,
    );
    if (!writeResult.ok) {
      const status = writeResult.offline ? 'offline' : 'failed';
      const pending = this.saveService.finalizeMergedData({
        ...finalized,
        cloud: {
          ...finalized.cloud,
          lastSyncStatus: status,
          lastError: writeResult.error || '合并结果上传失败',
          pendingUpload: true,
          retryCount: Math.min(99, finalized.cloud.retryCount + 1),
        },
      });
      this.importInternal(pending, true);
      this.localDirty = true;
      return {
        ok: false,
        status,
        message: writeResult.error || '合并结果上传失败',
        cloudVersion: finalized.cloudVersion,
      };
    }
    this.importInternal(finalized, true);
    this.localDirty = false;
    return this.successResult('冲突已合并并同步到云端');
  }

  private isAlreadySynced(local: SaveData, cloud: SaveData): boolean {
    return (
      local.updatedAt === cloud.updatedAt &&
      local.cloudVersion === cloud.cloudVersion &&
      !local.cloud.pendingUpload &&
      this.localDirty === false
    );
  }

  private handleLocalChange(): void {
    if (this.suppressChange) {
      return;
    }
    if (!this.initialized || this.loginStatusValue !== 'logged-in') {
      return;
    }
    this.localDirty = true;
    const data = this.saveService.getData();
    if (!data.cloud.pendingUpload) {
      this.suppressChange = true;
      try {
        this.saveService.update({
          cloud: {
            ...data.cloud,
            pendingUpload: true,
          },
        });
      } finally {
        this.suppressChange = false;
      }
    }
    this.scheduleAutoSync();
  }

  private scheduleAutoSync(): void {
    if (this.autoSyncTimer !== null) {
      globalThis.clearTimeout(this.autoSyncTimer);
    }
    this.autoSyncTimer = globalThis.setTimeout(() => {
      this.autoSyncTimer = null;
      void this.syncNow('auto');
    }, this.autoSyncDelayMs);
  }

  private applyMetadataOnly(
    patch: Partial<SaveData['cloud']>,
  ): void {
    const current = this.saveService.getData();
    const finalized = this.saveService.finalizeMergedData({
      ...current,
      cloud: {
        ...current.cloud,
        ...patch,
      },
    });
    this.importInternal(finalized, false);
  }

  private updateCloudMetadata(
    status: CloudSyncStatus,
    message: string,
    pendingUpload: boolean,
  ): void {
    const current = this.saveService.getData();
    const finalized = this.saveService.finalizeMergedData({
      ...current,
      cloud: {
        ...current.cloud,
        lastSyncStatus: status,
        lastError: message.slice(0, 200),
        pendingUpload,
        retryCount: Math.min(99, current.cloud.retryCount + 1),
      },
    });
    this.importInternal(finalized, false);
  }

  private importInternal(data: SaveData, notifyImported: boolean): void {
    this.suppressChange = true;
    try {
      this.saveService.importExternalData(data as unknown as Record<string, unknown>, {
        preserveUpdatedAt: true,
        preserveDeviceId: true,
      });
    } finally {
      this.suppressChange = false;
    }
    if (notifyImported) {
      this.onImported?.(this.saveService.getData());
    }
  }

  private successResult(message: string): CloudSyncResult {
    this.lastResultMessage = message;
    return {
      ok: true,
      status: 'success',
      message,
      cloudVersion: this.saveService.getData().cloudVersion,
    };
  }
}
