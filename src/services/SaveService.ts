import { LEVELS } from '../config';

export const SAVE_VERSION = 1;
export const SAVE_STORAGE_KEY = 'history-match-game-save';

export interface LevelRecord {
  bestScore: number;
  completed: boolean;
}

export interface GameSettings {
  soundEnabled: boolean;
}

export interface SaveData {
  version: number;
  unlockedLevel: number;
  levelRecords: Record<string, LevelRecord>;
  settings: GameSettings;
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
}

export function createDefaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    unlockedLevel: 1,
    levelRecords: {},
    settings: {
      soundEnabled: true,
    },
  };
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toSafeScore(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

/**
 * 负责 LocalStorage 的读写、字段校验与异常兜底。
 * 即使浏览器禁用 LocalStorage 或存档内容损坏，也会返回可用的默认存档。
 */
export class SaveService {
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private readonly maxLevelId: number;
  private data: SaveData;

  constructor(options: SaveServiceOptions = {}) {
    this.storage = options.storage === undefined ? resolveDefaultStorage() : options.storage;
    this.storageKey = options.storageKey ?? SAVE_STORAGE_KEY;
    this.maxLevelId = Math.max(
      1,
      options.maxLevelId ?? LEVELS[LEVELS.length - 1]?.levelId ?? 1,
    );
    this.data = this.loadOrCreate();
  }

  getData(): SaveData {
    return {
      version: this.data.version,
      unlockedLevel: this.data.unlockedLevel,
      levelRecords: Object.fromEntries(
        Object.entries(this.data.levelRecords).map(([levelId, record]) => [
          levelId,
          { ...record },
        ]),
      ),
      settings: { ...this.data.settings },
    };
  }

  setProgress(unlockedLevel: number, levelRecords: Record<string, LevelRecord>): SaveData {
    this.data = this.sanitize({
      ...this.data,
      unlockedLevel,
      levelRecords,
    });
    this.write();
    return this.getData();
  }

  setSoundEnabled(enabled: boolean): SaveData {
    this.data = this.sanitize({
      ...this.data,
      settings: { ...this.data.settings, soundEnabled: enabled },
    });
    this.write();
    return this.getData();
  }

  resetProgress(): SaveData {
    this.data = this.sanitize({
      ...this.data,
      unlockedLevel: 1,
      levelRecords: {},
    });
    this.write();
    return this.getData();
  }

  reset(): SaveData {
    this.data = createDefaultSave();
    this.write();
    return this.getData();
  }

  private loadOrCreate(): SaveData {
    const raw = this.readRaw();
    if (raw === null) {
      const defaultSave = createDefaultSave();
      this.data = defaultSave;
      this.write();
      return defaultSave;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainObject(parsed) || parsed.version !== SAVE_VERSION) {
        throw new Error('存档版本或结构无效');
      }

      const sanitized = this.sanitize(parsed);
      this.data = sanitized;
      this.write();
      return sanitized;
    } catch {
      const defaultSave = createDefaultSave();
      this.data = defaultSave;
      this.write();
      return defaultSave;
    }
  }

  private readRaw(): string | null {
    if (!this.storage) {
      return null;
    }

    try {
      return this.storage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  private write(): void {
    if (!this.storage) {
      return;
    }

    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.data));
    } catch {
      // 隐私模式或存储空间不足时保留内存存档，避免阻断游戏流程。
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
        if (!Number.isInteger(levelId) || levelId < 1 || levelId > this.maxLevelId) {
          continue;
        }
        if (!isPlainObject(record)) {
          continue;
        }

        levelRecords[String(levelId)] = {
          bestScore: toSafeScore(record.bestScore),
          completed: record.completed === true,
        };
      }
    }

    const settings = isPlainObject(input.settings) ? input.settings : {};
    return {
      version: SAVE_VERSION,
      unlockedLevel,
      levelRecords,
      settings: {
        soundEnabled: settings.soundEnabled !== false,
      },
    };
  }
}
