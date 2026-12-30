import { CHAPTERS, CHARACTERS, MAIN_LEVELS, getLevelConfig } from '../config';
import { SaveService, gameSaveService, type LevelRecord } from '../services/SaveService';

export type { LevelRecord };

export interface ChapterState {
  unlocked: boolean;
  completed: boolean;
  rewardClaimed: boolean;
}

/**
 * 管理主线解锁、星级、章节、图鉴和本地持久化。
 * 云存档合并后会主动重载内存快照，确保界面读取到最新进度。
 */
export class ProgressManager {
  private readonly maxLevelId: number;
  private readonly saveService: SaveService;
  private readonly nowProvider: () => Date;
  private unlockedLevelValue = 1;
  private readonly records = new Map<number, LevelRecord>();
  private readonly unlockedCharacters = new Set<string>();
  private readonly chapterRewardClaimed = new Set<string>();
  private soundEnabledValue = true;
  private reachedStarsAtValue = '';

  constructor(
    maxLevelId: number = MAIN_LEVELS[MAIN_LEVELS.length - 1]?.levelId ?? 40,
    saveService?: SaveService,
    nowProvider: () => Date = () => new Date(),
  ) {
    this.maxLevelId = Math.max(1, maxLevelId);
    this.saveService = saveService ?? gameSaveService;
    this.nowProvider = nowProvider;
    this.reloadFromSave();
  }

  /** 云存档导入或冲突合并后重新加载存档快照。 */
  reloadFromSave(): void {
    const saved = this.saveService.getData();
    this.unlockedLevelValue = Math.min(
      this.maxLevelId,
      Math.max(1, Math.floor(saved.unlockedLevel)),
    );
    this.records.clear();
    for (const [levelIdText, record] of Object.entries(saved.levelRecords)) {
      const levelId = Number(levelIdText);
      if (Number.isInteger(levelId) && levelId >= 1 && levelId <= this.maxLevelId) {
        this.records.set(levelId, { ...record });
      }
    }
    this.unlockedCharacters.clear();
    for (const id of saved.unlockedCharacters) {
      this.unlockedCharacters.add(id);
    }
    this.chapterRewardClaimed.clear();
    for (const [chapterId, state] of Object.entries(saved.chapters)) {
      if (state.rewardClaimed) {
        this.chapterRewardClaimed.add(chapterId);
      }
    }
    this.soundEnabledValue = saved.settings.soundEnabled;
    this.reachedStarsAtValue = saved.leaderboard.reachedStarsAt;
  }

  getSaveService(): SaveService {
    return this.saveService;
  }
  get unlockedLevel(): number {
    return this.unlockedLevelValue;
  }

  get soundEnabled(): boolean {
    return this.soundEnabledValue;
  }

  isLevelUnlocked(levelId: number): boolean {
    const level = getLevelConfig(levelId);
    if (level.isChallenge) {
      return this.isCompleted(level.unlockAfterLevel ?? 0);
    }
    return levelId >= 1 && levelId <= this.maxLevelId && levelId <= this.unlockedLevelValue;
  }

  getRecord(levelId: number): LevelRecord {
    const record = this.records.get(levelId);
    return record
      ? { ...record }
      : { bestScore: 0, completed: false, bestStars: 0 };
  }

  getBestScore(levelId: number): number {
    return this.records.get(levelId)?.bestScore ?? 0;
  }

  getBestStars(levelId: number): number {
    return this.records.get(levelId)?.bestStars ?? 0;
  }

  isCompleted(levelId: number): boolean {
    return this.records.get(levelId)?.completed ?? false;
  }

  getCompletedMainCount(): number {
    return MAIN_LEVELS.filter((level) => this.isCompleted(level.levelId)).length;
  }

  getTotalStars(): number {
    return MAIN_LEVELS.reduce((sum, level) => sum + this.getBestStars(level.levelId), 0);
  }

  /** 最近一次达到当前累计星数的时间，用于好友排行榜并列排序。 */
  getTotalStarsReachedAt(): string {
    return this.reachedStarsAtValue;
  }

  getResumeLevelId(): number {
    return Math.min(this.unlockedLevelValue, this.maxLevelId);
  }

  getNextLevelId(levelId: number): number | null {
    if (levelId >= this.maxLevelId) {
      return null;
    }
    const next = levelId + 1;
    return next <= this.maxLevelId ? next : null;
  }

  isChapterUnlocked(chapterId: string): boolean {
    const chapter = CHAPTERS.find((item) => item.id === chapterId);
    if (!chapter) {
      return false;
    }
    return chapter.unlockAfterLevel === 0 || this.isCompleted(chapter.unlockAfterLevel);
  }

  isChapterCompleted(chapterId: string): boolean {
    const chapter = CHAPTERS.find((item) => item.id === chapterId);
    return chapter ? chapter.levelIds.every((levelId) => this.isCompleted(levelId)) : false;
  }

  getChapterState(chapterId: string): ChapterState {
    const savedClaimed = this.saveService.getData().chapters[chapterId]?.rewardClaimed === true;
    return {
      unlocked: this.isChapterUnlocked(chapterId),
      completed: this.isChapterCompleted(chapterId),
      rewardClaimed: this.chapterRewardClaimed.has(chapterId) || savedClaimed,
    };
  }

  /** 原子补发章节首次通关金币并记录领取标记，返回是否本次发放成功。 */
  awardChapterRewardCoins(chapterId: string, coins: number): boolean {
    if (!this.isChapterCompleted(chapterId)) {
      return false;
    }
    const saved = this.saveService.getData();
    if (this.chapterRewardClaimed.has(chapterId) || saved.chapters[chapterId]?.rewardClaimed) {
      this.chapterRewardClaimed.add(chapterId);
      return false;
    }
    this.chapterRewardClaimed.add(chapterId);
    const safeCoins = Number.isFinite(coins) ? Math.max(0, Math.floor(coins)) : 0;
    this.saveService.update({
      coins: saved.coins + safeCoins,
      chapters: {
        ...saved.chapters,
        [chapterId]: {
          unlocked: true,
          rewardClaimed: true,
        },
      },
    });
    return true;
  }

  isCharacterUnlocked(characterId: string): boolean {
    const character = CHARACTERS.find((item) => item.id === characterId);
    if (!character) {
      return false;
    }
    return (
      this.unlockedCharacters.has(characterId) ||
      character.unlockLevel <= 0 ||
      this.isCompleted(character.unlockLevel)
    );
  }

  getUnlockedCharacterIds(): string[] {
    return CHARACTERS.filter((character) => this.isCharacterUnlocked(character.id)).map(
      (character) => character.id,
    );
  }

  getUnlockedCharacterCount(): number {
    return this.getUnlockedCharacterIds().length;
  }

  recordResult(levelId: number, score: number, won: boolean, stars = 0): void {
    const level = getLevelConfig(levelId);
    if (level.isChallenge) {
      return;
    }
    if (levelId < 1 || levelId > this.maxLevelId) {
      return;
    }

    const totalStarsBefore = this.getTotalStars();
    const safeScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
    const safeStars = won ? Math.min(3, Math.max(1, Math.floor(stars))) : 0;
    const current = this.records.get(levelId) ?? {
      bestScore: 0,
      completed: false,
      bestStars: 0,
    };
    this.records.set(levelId, {
      bestScore: Math.max(current.bestScore, safeScore),
      completed: current.completed || won,
      bestStars: Math.max(current.bestStars, safeStars),
    });

    if (won && levelId < this.maxLevelId) {
      this.unlockedLevelValue = Math.max(this.unlockedLevelValue, levelId + 1);
    }
    if (this.getTotalStars() > totalStarsBefore) {
      this.reachedStarsAtValue = this.nowProvider().toISOString();
    }
    this.refreshUnlockedCharacters();
    this.persist();
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundEnabledValue = enabled;
    this.persist();
  }

  reset(): void {
    this.unlockedLevelValue = 1;
    this.records.clear();
    this.unlockedCharacters.clear();
    this.chapterRewardClaimed.clear();
    this.reachedStarsAtValue = '';
    this.persist();
  }

  private refreshUnlockedCharacters(): void {
    for (const character of CHARACTERS) {
      if (
        character.unlockLevel <= 0 ||
        this.isCompleted(character.unlockLevel) ||
        this.unlockedLevelValue > character.unlockLevel
      ) {
        this.unlockedCharacters.add(character.id);
      }
    }
  }

  private persist(): void {
    const levelRecords: Record<string, LevelRecord> = {};
    for (const [levelId, record] of this.records) {
      levelRecords[String(levelId)] = { ...record };
    }
    const chapters = Object.fromEntries(
      CHAPTERS.map((chapter) => [
        chapter.id,
        {
          unlocked: this.isChapterUnlocked(chapter.id),
          rewardClaimed:
            this.chapterRewardClaimed.has(chapter.id) ||
            this.saveService.getData().chapters[chapter.id]?.rewardClaimed === true,
        },
      ]),
    );
    this.saveService.update({
      unlockedLevel: this.unlockedLevelValue,
      levelRecords,
      chapters,
      unlockedCharacters: this.getUnlockedCharacterIds(),
      settings: {
        soundEnabled: this.soundEnabledValue,
        vibrationEnabled: this.saveService.getData().settings.vibrationEnabled,
      },
      leaderboard: {
        reachedStarsAt: this.reachedStarsAtValue,
      },
    });
  }
}

export const progressManager = new ProgressManager();
