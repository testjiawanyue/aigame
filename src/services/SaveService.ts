import {
  ACHIEVEMENTS,
  CHAPTERS,
  CHALLENGE_LEVELS,
  CHARACTERS,
  DAILY_TASKS,
  ITEMS,
  MAIN_LEVELS,
} from '../config';
import type { ItemId, LevelRecord as GameLevelRecord } from '../types/game';

export const SAVE_VERSION = 4;
export const SAVE_STORAGE_KEY = 'history-match-game-save';
export const DAILY_BONUS_COINS = 50;
export const DAILY_MAX_COINS = 200;
export const EXTRA_CHAIN_TASK_TARGET = 3;
export const MAX_CHAIN_STAT = 64;
export const AD_DAILY_LIMIT = 5;
export const CLOUD_CONFLICT_HISTORY_LIMIT = 5;

export type LevelRecord = GameLevelRecord;

export interface GameSettings {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
}

export interface ChapterSaveState {
  unlocked: boolean;
  rewardClaimed: boolean;
}

export interface DailyTaskSaveEntry {
  progress: number;
  extraChains: number;
  claimed: boolean;
}

export interface DailyTasksSaveState {
  date: string;
  tasks: Record<string, DailyTaskSaveEntry>;
  bonusClaimed: boolean;
  claimedCoins: number;
}

export interface AchievementSaveEntry {
  progress: number;
  unlocked: boolean;
  claimed: boolean;
}

export interface AchievementsSaveState {
  locksBroken: number;
  maxChain: number;
  entries: Record<string, AchievementSaveEntry>;
}

export interface ChallengeSaveState {
  cleared: boolean;
  bestScore: number;
  rewardClaimed: boolean;
}

export interface AdStatsSaveState {
  date: string;
  watchedToday: number;
  totalWatched: number;
  completedCount: number;
  failedCount: number;
  revivedCount: number;
  lastWatchedAt: string;
}

export type CloudSyncStatus = 'never' | 'success' | 'offline' | 'failed';

export type CloudConflictReason =
  | 'merged'
  | 'local-newer'
  | 'cloud-newer'
  | 'cloud-empty'
  | 'local-empty';

export interface CloudConflictRecord {
  at: string;
  reason: CloudConflictReason;
  localUpdatedAt: string;
  cloudUpdatedAt: string;
  cloudVersion: number;
}

export interface LeaderboardSaveState {
  reachedStarsAt: string;
}

export interface CloudSyncSaveState {
  lastSyncedAt: string;
  lastSyncStatus: CloudSyncStatus;
  lastError: string;
  pendingUpload: boolean;
  retryCount: number;
  conflicts: CloudConflictRecord[];
}

export interface SaveData {
  version: number;
  updatedAt: string;
  deviceId: string;
  checksum: string;
  accountId: string;
  cloudVersion: number;
  unlockedLevel: number;
  levelRecords: Record<string, LevelRecord>;
  chapters: Record<string, ChapterSaveState>;
  unlockedCharacters: string[];
  settings: GameSettings;
  coins: number;
  inventory: Record<ItemId, number>;
  purchases: Record<ItemId, number>;
  itemUsage: Record<ItemId, number>;
  dailyTasks: DailyTasksSaveState;
  achievements: AchievementsSaveState;
  challenges: Record<string, ChallengeSaveState>;
  ads: AdStatsSaveState;
  cloud: CloudSyncSaveState;
  leaderboard: LeaderboardSaveState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveServiceOptions {
  storage?: StorageLike | null;
  storageKey?: string;
  maxLevelId?: number;
  deviceId?: string;
  now?: () => Date;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toSafeInteger(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : fallback;
}

function toIsoOrEmpty(value: unknown): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : '';
}

function isValidDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** 稳定序列化：对象按键名排序，避免字段顺序影响校验值。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

/** FNV-1a 32 位校验值，用于识别云端或本地异常存档。 */
export function computeSaveChecksum(data: Record<string, unknown> | SaveData): string {
  const record = { ...(data as Record<string, unknown>) };
  delete record.checksum;
  const payload = stableStringify(record);
  let hash = 0x811c9dc5;
  for (let index = 0; index < payload.length; index += 1) {
    hash ^= payload.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a-${hash.toString(16).padStart(8, '0')}`;
}

export function verifySaveChecksum(record: unknown): boolean {
  if (!isPlainObject(record)) {
    return false;
  }
  const checksum = record.checksum;
  if (typeof checksum !== 'string' || checksum.length === 0) {
    return false;
  }
  return computeSaveChecksum(record) === checksum;
}

function createZeroItemRecord(): Record<ItemId, number> {
  return {
    hammer: 0,
    shuffle: 0,
    extra_moves: 0,
  };
}

function createDefaultDailyTasks(): DailyTasksSaveState {
  return {
    date: '',
    tasks: Object.fromEntries(
      DAILY_TASKS.map((task) => [
        task.id,
        { progress: 0, extraChains: 0, claimed: false },
      ]),
    ),
    bonusClaimed: false,
    claimedCoins: 0,
  };
}

function createDefaultAchievements(): AchievementsSaveState {
  return {
    locksBroken: 0,
    maxChain: 0,
    entries: Object.fromEntries(
      ACHIEVEMENTS.map((achievement) => [
        achievement.id,
        { progress: 0, unlocked: false, claimed: false },
      ]),
    ),
  };
}

function createDefaultAdStats(): AdStatsSaveState {
  return {
    date: '',
    watchedToday: 0,
    totalWatched: 0,
    completedCount: 0,
    failedCount: 0,
    revivedCount: 0,
    lastWatchedAt: '',
  };
}

function createDefaultCloudSync(): CloudSyncSaveState {
  return {
    lastSyncedAt: '',
    lastSyncStatus: 'never',
    lastError: '',
    pendingUpload: false,
    retryCount: 0,
    conflicts: [],
  };
}

function createDefaultChallenges(): Record<string, ChallengeSaveState> {
  return Object.fromEntries(
    CHALLENGE_LEVELS.map((level) => [
      String(level.levelId),
      { cleared: false, bestScore: 0, rewardClaimed: false },
    ]),
  );
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const storage = (globalThis as typeof globalThis & { localStorage?: StorageLike }).localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

function deriveUnlockedChapterIds(
  unlockedLevel: number,
  records: Record<string, LevelRecord>,
): string[] {
  const completed = (levelId: number): boolean =>
    levelId <= 0 || records[String(levelId)]?.completed === true || unlockedLevel > levelId;
  return CHAPTERS.filter((chapter) => completed(chapter.unlockAfterLevel)).map((chapter) => chapter.id);
}

function deriveUnlockedCharacters(
  existing: readonly string[],
  unlockedLevel: number,
  records: Record<string, LevelRecord>,
): string[] {
  const known = new Set(CHARACTERS.map((character) => character.id));
  const unlocked = new Set(existing.filter((id) => known.has(id)));
  for (const character of CHARACTERS) {
    const reached =
      character.unlockLevel <= 0 ||
      records[String(character.unlockLevel)]?.completed === true ||
      unlockedLevel > character.unlockLevel;
    if (reached) {
      unlocked.add(character.id);
    }
  }
  return CHARACTERS.filter((character) => unlocked.has(character.id)).map((character) => character.id);
}

function isDailyTaskComplete(
  task: (typeof DAILY_TASKS)[number],
  entry: DailyTaskSaveEntry,
): boolean {
  if (task.id === 'locks_or_chains') {
    return entry.progress >= task.target || entry.extraChains >= EXTRA_CHAIN_TASK_TARGET;
  }
  return entry.progress >= task.target;
}

export function createDefaultSave(): SaveData {
  const levelRecords: Record<string, LevelRecord> = {};
  return {
    version: SAVE_VERSION,
    updatedAt: '',
    deviceId: '',
    checksum: '',
    accountId: '',
    cloudVersion: 0,
    unlockedLevel: 1,
    levelRecords,
    chapters: Object.fromEntries(
      CHAPTERS.map((chapter) => [
        chapter.id,
        { unlocked: chapter.unlockAfterLevel === 0, rewardClaimed: false },
      ]),
    ),
    unlockedCharacters: [],
    settings: {
      soundEnabled: true,
      vibrationEnabled: true,
    },
    coins: 0,
    inventory: createZeroItemRecord(),
    purchases: createZeroItemRecord(),
    itemUsage: createZeroItemRecord(),
    dailyTasks: createDefaultDailyTasks(),
    achievements: createDefaultAchievements(),
    challenges: createDefaultChallenges(),
    ads: createDefaultAdStats(),
    cloud: createDefaultCloudSync(),
    leaderboard: {
      reachedStarsAt: '',
    },
  };
}

/**
 * 负责 LocalStorage 的读写、字段校验、V0.1～V1.0 存档迁移与异常兜底。
 * V1.5 的 v3 存档包含金币、背包、任务、成就、挑战与奖励防重状态。
 */
export class SaveService {
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private readonly backupKey: string;
  private readonly maxLevelId: number;
  private readonly now: () => Date;
  private readonly deviceId: string;
  private data: SaveData;
  private readonly changeListeners = new Set<(data: SaveData) => void>();

  constructor(options: SaveServiceOptions = {}) {
    this.storage = options.storage === undefined ? resolveDefaultStorage() : options.storage;
    this.storageKey = options.storageKey ?? SAVE_STORAGE_KEY;
    this.backupKey = `${this.storageKey}-backup`;
    this.maxLevelId = Math.max(
      1,
      options.maxLevelId ?? MAIN_LEVELS[MAIN_LEVELS.length - 1]?.levelId ?? 40,
    );
    this.now = options.now ?? (() => new Date());
    this.deviceId = this.resolveDeviceId(options.deviceId);
    this.data = this.loadOrCreate();
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  /** 订阅本地存档变化，供云同步系统标记待上传；返回取消订阅函数。 */
  subscribe(listener: (data: SaveData) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private notifyChangeListeners(): void {
    const snapshot = this.getData();
    for (const listener of this.changeListeners) {
      listener(snapshot);
    }
  }

  private resolveDeviceId(explicit?: string): string {
    if (explicit && explicit.trim().length > 0) {
      return explicit.trim().slice(0, 64);
    }
    const key = `${this.storageKey}-device`;
    const stored = this.readRaw(key);
    if (stored && stored.trim().length > 0) {
      return stored.trim().slice(0, 64);
    }
    const generated = `dev_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    if (this.storage) {
      try {
        this.storage.setItem(key, generated);
      } catch {
        // 设备标识写入失败时保留内存值。
      }
    }
    return generated;
  }

  private isSupportedVersion(version: unknown): boolean {
    return version === 1 || version === 2 || version === 3 || version === SAVE_VERSION;
  }

  private finalizeMetadata(data: SaveData, bumpUpdatedAt: boolean): SaveData {
    const updatedAt =
      bumpUpdatedAt || !Number.isFinite(Date.parse(data.updatedAt))
        ? this.now().toISOString()
        : data.updatedAt;
    const withMeta: SaveData = { ...data, updatedAt, deviceId: this.deviceId, checksum: '' };
    withMeta.checksum = computeSaveChecksum(withMeta);
    return withMeta;
  }

  getData(): SaveData {
    return {
      version: this.data.version,
      updatedAt: this.data.updatedAt,
      deviceId: this.data.deviceId,
      checksum: this.data.checksum,
      accountId: this.data.accountId,
      cloudVersion: this.data.cloudVersion,
      unlockedLevel: this.data.unlockedLevel,
      levelRecords: Object.fromEntries(
        Object.entries(this.data.levelRecords).map(([levelId, record]) => [levelId, { ...record }]),
      ),
      chapters: Object.fromEntries(
        Object.entries(this.data.chapters).map(([chapterId, state]) => [chapterId, { ...state }]),
      ),
      unlockedCharacters: [...this.data.unlockedCharacters],
      settings: { ...this.data.settings },
      coins: this.data.coins,
      inventory: { ...this.data.inventory },
      purchases: { ...this.data.purchases },
      itemUsage: { ...this.data.itemUsage },
      dailyTasks: {
        date: this.data.dailyTasks.date,
        tasks: Object.fromEntries(
          Object.entries(this.data.dailyTasks.tasks).map(([taskId, entry]) => [taskId, { ...entry }]),
        ),
        bonusClaimed: this.data.dailyTasks.bonusClaimed,
        claimedCoins: this.data.dailyTasks.claimedCoins,
      },
      achievements: {
        locksBroken: this.data.achievements.locksBroken,
        maxChain: this.data.achievements.maxChain,
        entries: Object.fromEntries(
          Object.entries(this.data.achievements.entries).map(([id, entry]) => [id, { ...entry }]),
        ),
      },
      challenges: Object.fromEntries(
        Object.entries(this.data.challenges).map(([levelId, state]) => [levelId, { ...state }]),
      ),
      ads: { ...this.data.ads },
      cloud: {
        ...this.data.cloud,
        conflicts: this.data.cloud.conflicts.map((record) => ({ ...record })),
      },
      leaderboard: { ...this.data.leaderboard },
    };
  }

  update(patch: Partial<Omit<SaveData, 'version'>>): SaveData {
    this.data = this.finalizeMetadata(
      this.sanitize({
        ...this.data,
        ...patch,
      }),
      true,
    );
    this.write();
    const result = this.getData();
    this.notifyChangeListeners();
    return result;
  }

  /**
   * 将云端标准化或合并后的数据写回本地。
   * preserveUpdatedAt 用于合并上传后回写，确保本地与云端使用同一版本时间。
   */
  importExternalData(
    input: Record<string, unknown>,
    options: { preserveUpdatedAt?: boolean; preserveDeviceId?: boolean } = {},
  ): SaveData {
    const base = {
      ...input,
      deviceId:
        options.preserveDeviceId === true && typeof input.deviceId === 'string'
          ? input.deviceId
          : this.deviceId,
      accountId: this.data.accountId || (typeof input.accountId === 'string' ? input.accountId : ''),
    };
    this.data = this.finalizeMetadata(
      this.sanitize(base),
      options.preserveUpdatedAt !== true,
    );
    this.write();
    const result = this.getData();
    this.notifyChangeListeners();
    return result;
  }

  /** 对合并后的完整存档执行字段清洗并重算校验值，不直接写入本地。 */
  finalizeMergedData(input: Record<string, unknown> | SaveData): SaveData {
    return this.finalizeMetadata(this.sanitize(input as Record<string, unknown>), false);
  }

  /** 校验并标准化外部存档；版本过旧时自动迁移，校验失败返回 null。 */
  normalizeExternalData(input: unknown): SaveData | null {
    if (!isPlainObject(input) || !this.isSupportedVersion(input.version)) {
      return null;
    }
    if (input.version === SAVE_VERSION && !verifySaveChecksum(input)) {
      return null;
    }
    const migrated = this.sanitize(this.migrate(input));
    return this.finalizeMetadata(migrated, false);
  }

  setProgress(unlockedLevel: number, levelRecords: Record<string, LevelRecord>): SaveData {
    return this.update({ unlockedLevel, levelRecords });
  }

  setSoundEnabled(enabled: boolean): SaveData {
    return this.update({
      settings: { ...this.data.settings, soundEnabled: enabled },
    });
  }

  resetProgress(): SaveData {
    const base = createDefaultSave();
    return this.update({
      unlockedLevel: base.unlockedLevel,
      levelRecords: {},
      chapters: base.chapters,
      unlockedCharacters: [],
      coins: 0,
      inventory: base.inventory,
      purchases: base.purchases,
      itemUsage: base.itemUsage,
      dailyTasks: base.dailyTasks,
      achievements: base.achievements,
      challenges: base.challenges,
      cloudVersion: 0,
      ads: base.ads,
      cloud: base.cloud,
      leaderboard: base.leaderboard,
    });
  }

  reset(): SaveData {
    this.data = this.finalizeMetadata(createDefaultSave(), true);
    this.write();
    const result = this.getData();
    this.notifyChangeListeners();
    return result;
  }

  private loadOrCreate(): SaveData {
    const raw = this.readRaw(this.storageKey);
    if (raw !== null) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (
          isPlainObject(parsed) &&
          this.isSupportedVersion(parsed.version) &&
          (parsed.version !== SAVE_VERSION || verifySaveChecksum(parsed))
        ) {
          const sourceVersion = parsed.version as number;
          const migrated = this.sanitize(this.migrate(parsed));
          this.data = this.finalizeMetadata(
            sourceVersion < SAVE_VERSION ? this.grantLegacyChapterRewards(migrated) : migrated,
            sourceVersion < SAVE_VERSION,
          );
          this.writeBackup(raw);
          this.write();
          return this.data;
        }
      } catch {
        // 继续尝试备份文件。
      }
    }

    const backupRaw = this.readRaw(this.backupKey);
    if (backupRaw !== null) {
      try {
        const parsedBackup: unknown = JSON.parse(backupRaw);
        if (
          isPlainObject(parsedBackup) &&
          this.isSupportedVersion(parsedBackup.version) &&
          (parsedBackup.version !== SAVE_VERSION || verifySaveChecksum(parsedBackup))
        ) {
          const sourceVersion = parsedBackup.version as number;
          const migrated = this.sanitize(this.migrate(parsedBackup));
          this.data = this.finalizeMetadata(
            sourceVersion < SAVE_VERSION ? this.grantLegacyChapterRewards(migrated) : migrated,
            sourceVersion < SAVE_VERSION,
          );
          this.write();
          return this.data;
        }
      } catch {
        // 备份也损坏时回到安全默认值。
      }
    }

    this.data = this.finalizeMetadata(createDefaultSave(), true);
    this.write();
    return this.data;
  }

  private migrate(input: Record<string, unknown>): Record<string, unknown> {
    if (input.version === 1) {
      return {
        ...input,
        version: SAVE_VERSION,
        settings: isPlainObject(input.settings)
          ? { vibrationEnabled: true, ...input.settings }
          : { soundEnabled: true, vibrationEnabled: true },
      };
    }
    if (input.version === 2 || input.version === 3) {
      return {
        ...input,
        version: SAVE_VERSION,
      };
    }
    return {
      ...input,
      version: SAVE_VERSION,
    };
  }

  private grantLegacyChapterRewards(data: SaveData): SaveData {
    let coins = data.coins;
    let changed = false;
    const chapters = Object.fromEntries(
      Object.entries(data.chapters).map(([chapterId, state]) => [chapterId, { ...state }]),
    );
    for (const chapter of CHAPTERS) {
      const completed = chapter.levelIds.every(
        (levelId) => data.levelRecords[String(levelId)]?.completed === true,
      );
      if (!completed || chapters[chapter.id]?.rewardClaimed) {
        continue;
      }
      chapters[chapter.id] = {
        unlocked: true,
        rewardClaimed: true,
      };
      coins += Math.max(0, Math.floor(chapter.rewardCoins));
      changed = true;
    }
    return changed ? { ...data, coins, chapters } : data;
  }

  private readRaw(key: string): string | null {
    if (!this.storage) {
      return null;
    }
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private writeBackup(raw: string): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.backupKey, raw);
    } catch {
      // 备份写入失败不阻断迁移。
    }
  }

  private write(): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.data));
    } catch {
      // 隐私模式或存储空间不足时保留内存存档。
    }
  }

  private sanitize(input: Record<string, unknown>): SaveData {
    const unlockedLevelValue = input.unlockedLevel;
    const unlockedLevel =
      typeof unlockedLevelValue === 'number' && Number.isFinite(unlockedLevelValue)
        ? Math.min(this.maxLevelId, Math.max(1, Math.floor(unlockedLevelValue)))
        : 1;

    const levelRecords: Record<string, LevelRecord> = {};
    if (isPlainObject(input.levelRecords)) {
      for (const [levelIdText, record] of Object.entries(input.levelRecords)) {
        const levelId = Number(levelIdText);
        if (
          !Number.isInteger(levelId) ||
          levelId < 1 ||
          levelId > this.maxLevelId ||
          !isPlainObject(record)
        ) {
          continue;
        }
        const completed = record.completed === true;
        const rawStars = toSafeInteger(record.bestStars, completed ? 1 : 0);
        levelRecords[String(levelId)] = {
          bestScore: toSafeInteger(record.bestScore),
          completed,
          bestStars: completed ? Math.min(3, Math.max(1, rawStars)) : 0,
        };
      }
    }

    const chapterInput = isPlainObject(input.chapters) ? input.chapters : {};
    const unlockedChapterIds = new Set(deriveUnlockedChapterIds(unlockedLevel, levelRecords));
    const chapters: Record<string, ChapterSaveState> = {};
    for (const chapter of CHAPTERS) {
      const saved: Record<string, unknown> = isPlainObject(chapterInput[chapter.id])
        ? (chapterInput[chapter.id] as Record<string, unknown>)
        : {};
      const unlocked = unlockedChapterIds.has(chapter.id);
      chapters[chapter.id] = {
        unlocked,
        rewardClaimed: unlocked && saved.rewardClaimed === true,
      };
    }

    const existingCharacters = Array.isArray(input.unlockedCharacters)
      ? input.unlockedCharacters.filter((id): id is string => typeof id === 'string')
      : [];
    const unlockedCharacters = deriveUnlockedCharacters(
      existingCharacters,
      unlockedLevel,
      levelRecords,
    );

    const settings = isPlainObject(input.settings) ? input.settings : {};
    const coins = toSafeInteger(input.coins);

    const inventoryInput = isPlainObject(input.inventory) ? input.inventory : {};
    const purchasesInput = isPlainObject(input.purchases) ? input.purchases : {};
    const usageInput = isPlainObject(input.itemUsage) ? input.itemUsage : {};
    const inventory = createZeroItemRecord();
    const purchases = createZeroItemRecord();
    const itemUsage = createZeroItemRecord();
    for (const item of ITEMS) {
      inventory[item.id] = Math.min(item.maxStack, toSafeInteger(inventoryInput[item.id]));
      purchases[item.id] = toSafeInteger(purchasesInput[item.id]);
      itemUsage[item.id] = toSafeInteger(usageInput[item.id]);
    }

    const dailyInput = isPlainObject(input.dailyTasks) ? input.dailyTasks : {};
    const dailyTasksInput = isPlainObject(dailyInput.tasks) ? dailyInput.tasks : {};
    const dailyTasks: Record<string, DailyTaskSaveEntry> = {};
    let allDailyTasksComplete = true;
    let dailyClaimedCoins = 0;
    for (const task of DAILY_TASKS) {
      const savedTask = isPlainObject(dailyTasksInput[task.id])
        ? (dailyTasksInput[task.id] as Record<string, unknown>)
        : {};
      const progress = Math.min(task.target, toSafeInteger(savedTask.progress));
      const extraChains =
        task.id === 'locks_or_chains'
          ? Math.min(EXTRA_CHAIN_TASK_TARGET, toSafeInteger(savedTask.extraChains))
          : 0;
      const entry: DailyTaskSaveEntry = {
        progress,
        extraChains,
        claimed: false,
      };
      const completed = isDailyTaskComplete(task, entry);
      entry.claimed = completed && savedTask.claimed === true;
      if (entry.claimed) {
        dailyClaimedCoins += task.rewardCoins;
      }
      if (!completed) {
        allDailyTasksComplete = false;
      }
      dailyTasks[task.id] = entry;
    }
    const bonusClaimed = allDailyTasksComplete && dailyInput.bonusClaimed === true;
    if (bonusClaimed) {
      dailyClaimedCoins += DAILY_BONUS_COINS;
    }
    const dateValue = dailyInput.date;
    const date =
      typeof dateValue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateValue)
        ? dateValue
        : '';

    const achievementInput = isPlainObject(input.achievements) ? input.achievements : {};
    const achievementEntriesInput = isPlainObject(achievementInput.entries)
      ? achievementInput.entries
      : {};
    const achievementEntries: Record<string, AchievementSaveEntry> = {};
    for (const achievement of ACHIEVEMENTS) {
      const saved = isPlainObject(achievementEntriesInput[achievement.id])
        ? (achievementEntriesInput[achievement.id] as Record<string, unknown>)
        : {};
      const progress = Math.min(achievement.target, toSafeInteger(saved.progress));
      const unlocked = saved.unlocked === true || progress >= achievement.target;
      achievementEntries[achievement.id] = {
        progress,
        unlocked,
        claimed: unlocked && saved.claimed === true,
      };
    }

    const challengeInput = isPlainObject(input.challenges) ? input.challenges : {};
    const challenges: Record<string, ChallengeSaveState> = {};
    for (const level of CHALLENGE_LEVELS) {
      const saved = isPlainObject(challengeInput[String(level.levelId)])
        ? (challengeInput[String(level.levelId)] as Record<string, unknown>)
        : {};
      const cleared = saved.cleared === true;
      challenges[String(level.levelId)] = {
        cleared,
        bestScore: toSafeInteger(saved.bestScore),
        rewardClaimed: cleared && saved.rewardClaimed === true,
      };
    }

    const adsInput = isPlainObject(input.ads) ? input.ads : {};
    const ads: AdStatsSaveState = {
      date: isValidDateKey(adsInput.date) ? adsInput.date : '',
      watchedToday: Math.min(AD_DAILY_LIMIT, toSafeInteger(adsInput.watchedToday)),
      totalWatched: toSafeInteger(adsInput.totalWatched),
      completedCount: toSafeInteger(adsInput.completedCount),
      failedCount: toSafeInteger(adsInput.failedCount),
      revivedCount: toSafeInteger(adsInput.revivedCount),
      lastWatchedAt: toIsoOrEmpty(adsInput.lastWatchedAt),
    };

    const cloudInput = isPlainObject(input.cloud) ? input.cloud : {};
    const conflictsInput = Array.isArray(cloudInput.conflicts) ? cloudInput.conflicts : [];
    const conflicts: CloudConflictRecord[] = [];
    for (const raw of conflictsInput.slice(-CLOUD_CONFLICT_HISTORY_LIMIT)) {
      if (!isPlainObject(raw)) {
        continue;
      }
      const reason = raw.reason;
      if (
        reason !== 'merged' &&
        reason !== 'local-newer' &&
        reason !== 'cloud-newer' &&
        reason !== 'cloud-empty' &&
        reason !== 'local-empty'
      ) {
        continue;
      }
      conflicts.push({
        at: toIsoOrEmpty(raw.at) || new Date().toISOString(),
        reason,
        localUpdatedAt: toIsoOrEmpty(raw.localUpdatedAt),
        cloudUpdatedAt: toIsoOrEmpty(raw.cloudUpdatedAt),
        cloudVersion: toSafeInteger(raw.cloudVersion),
      });
    }
    const cloudStatus = cloudInput.lastSyncStatus;
    const cloud: CloudSyncSaveState = {
      lastSyncedAt: toIsoOrEmpty(cloudInput.lastSyncedAt),
      lastSyncStatus:
        cloudStatus === 'success' || cloudStatus === 'offline' || cloudStatus === 'failed'
          ? cloudStatus
          : 'never',
      lastError: typeof cloudInput.lastError === 'string' ? cloudInput.lastError.slice(0, 200) : '',
      pendingUpload: cloudInput.pendingUpload === true,
      retryCount: Math.min(99, toSafeInteger(cloudInput.retryCount)),
      conflicts,
    };

    return {
      version: SAVE_VERSION,
      updatedAt: toIsoOrEmpty(input.updatedAt),
      deviceId:
        typeof input.deviceId === 'string' && input.deviceId.trim().length > 0
          ? input.deviceId.trim().slice(0, 64)
          : this.deviceId,
      checksum: typeof input.checksum === 'string' ? input.checksum : '',
      accountId: typeof input.accountId === 'string' ? input.accountId.trim().slice(0, 128) : '',
      cloudVersion: toSafeInteger(input.cloudVersion),
      unlockedLevel,
      levelRecords,
      chapters,
      unlockedCharacters,
      settings: {
        soundEnabled: settings.soundEnabled !== false,
        vibrationEnabled: settings.vibrationEnabled !== false,
      },
      coins,
      inventory,
      purchases,
      itemUsage,
      dailyTasks: {
        date,
        tasks: dailyTasks,
        bonusClaimed,
        claimedCoins: Math.min(DAILY_MAX_COINS, dailyClaimedCoins),
      },
      achievements: {
        locksBroken: toSafeInteger(achievementInput.locksBroken),
        maxChain: Math.min(MAX_CHAIN_STAT, toSafeInteger(achievementInput.maxChain)),
        entries: achievementEntries,
      },
      challenges,
      ads,
      cloud,
      leaderboard: {
        reachedStarsAt: isPlainObject(input.leaderboard)
          ? toIsoOrEmpty(input.leaderboard.reachedStarsAt)
          : '',
      },
    };
  }
}

export const gameSaveService = new SaveService();
