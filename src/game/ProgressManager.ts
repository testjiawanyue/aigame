import { LEVELS } from '../config';
import { SaveService, type LevelRecord as SavedLevelRecord } from '../services/SaveService';

export type LevelRecord = SavedLevelRecord;

/**
 * 管理关卡解锁与最高分，并通过 SaveService 持久化到 LocalStorage。
 */
export class ProgressManager {
  private readonly maxLevelId: number;
  private readonly saveService: SaveService;
  private unlockedLevelValue = 1;
  private readonly records = new Map<number, LevelRecord>();

  constructor(
    maxLevelId: number = LEVELS[LEVELS.length - 1]?.levelId ?? 1,
    saveService?: SaveService,
  ) {
    this.maxLevelId = Math.max(1, maxLevelId);
    this.saveService = saveService ?? new SaveService({ maxLevelId: this.maxLevelId });

    const saved = this.saveService.getData();
    this.unlockedLevelValue = Math.min(
      this.maxLevelId,
      Math.max(1, Math.floor(saved.unlockedLevel)),
    );
    for (const [levelIdText, record] of Object.entries(saved.levelRecords)) {
      const levelId = Number(levelIdText);
      if (Number.isInteger(levelId) && levelId >= 1 && levelId <= this.maxLevelId) {
        this.records.set(levelId, { ...record });
      }
    }
  }

  get unlockedLevel(): number {
    return this.unlockedLevelValue;
  }

  isLevelUnlocked(levelId: number): boolean {
    return levelId >= 1 && levelId <= this.maxLevelId && levelId <= this.unlockedLevelValue;
  }

  getRecord(levelId: number): LevelRecord {
    const record = this.records.get(levelId);
    return record ? { ...record } : { bestScore: 0, completed: false };
  }

  getBestScore(levelId: number): number {
    return this.records.get(levelId)?.bestScore ?? 0;
  }

  isCompleted(levelId: number): boolean {
    return this.records.get(levelId)?.completed ?? false;
  }

  getResumeLevelId(): number {
    return Math.min(this.unlockedLevelValue, this.maxLevelId);
  }

  getNextLevelId(levelId: number): number | null {
    const nextLevelId = levelId + 1;
    return nextLevelId <= this.maxLevelId ? nextLevelId : null;
  }

  recordResult(levelId: number, score: number, won: boolean): void {
    if (levelId < 1 || levelId > this.maxLevelId) {
      return;
    }

    const safeScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
    const current = this.records.get(levelId) ?? { bestScore: 0, completed: false };
    const nextRecord: LevelRecord = {
      bestScore: Math.max(current.bestScore, safeScore),
      completed: current.completed || won,
    };
    this.records.set(levelId, nextRecord);

    if (won && levelId < this.maxLevelId) {
      this.unlockedLevelValue = Math.max(this.unlockedLevelValue, levelId + 1);
    }

    this.persist();
  }

  reset(): void {
    this.unlockedLevelValue = 1;
    this.records.clear();
    this.persist();
  }

  private persist(): void {
    const levelRecords: Record<string, LevelRecord> = {};
    for (const [levelId, record] of this.records) {
      levelRecords[String(levelId)] = { ...record };
    }
    this.saveService.setProgress(this.unlockedLevelValue, levelRecords);
  }
}

export const progressManager = new ProgressManager();
