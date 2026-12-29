import type { LevelConfig } from '../types/game';
import { ScoreManager } from './ScoreManager';

export type LevelStatus = 'playing' | 'won' | 'lost';

export interface TargetProgress {
  characterId: string;
  required: number;
  collected: number;
  completed: boolean;
}

/**
 * 管理单个关卡的步数、收集目标、分数与胜负状态。
 * 有效交换由 GameScene 确认后调用 consumeMove，结算完成后调用 finishTurn。
 */
export class LevelManager {
  readonly level: LevelConfig;

  private readonly scoreManager = new ScoreManager();
  private readonly targetCharacterIds: ReadonlySet<string>;
  private readonly collectedByCharacter = new Map<string, number>();
  private remainingMovesValue: number;
  private statusValue: LevelStatus = 'playing';

  constructor(level: LevelConfig) {
    this.level = level;
    this.remainingMovesValue = level.moves;
    this.targetCharacterIds = new Set(level.targets.map((target) => target.characterId));

    for (const target of level.targets) {
      this.collectedByCharacter.set(target.characterId, 0);
    }
  }

  get remainingMoves(): number {
    return this.remainingMovesValue;
  }

  get score(): number {
    return this.scoreManager.score;
  }

  get status(): LevelStatus {
    return this.statusValue;
  }

  consumeMove(): void {
    if (this.statusValue !== 'playing' || this.remainingMovesValue <= 0) {
      return;
    }
    this.remainingMovesValue -= 1;
  }

  /**
   * 记录一次消除步骤。连锁中的每一步都立即计分并累计目标数量，
   * 但胜负只在 finishTurn 中统一判断，避免最后一步连锁被提前判负。
   */
  recordRemovals(
    removedByCharacter: Readonly<Record<string, number>>,
    chain: number,
  ): number {
    if (this.statusValue !== 'playing') {
      return 0;
    }

    let removedCount = 0;
    for (const [characterId, count] of Object.entries(removedByCharacter)) {
      if (!Number.isFinite(count) || count <= 0) {
        continue;
      }

      const safeCount = Math.floor(count);
      removedCount += safeCount;

      if (this.targetCharacterIds.has(characterId)) {
        const current = this.collectedByCharacter.get(characterId) ?? 0;
        this.collectedByCharacter.set(characterId, current + safeCount);
      }
    }

    return this.scoreManager.addRemoval(removedCount, chain);
  }

  finishTurn(): LevelStatus {
    if (this.statusValue !== 'playing') {
      return this.statusValue;
    }

    const allTargetsCompleted = this.getTargetProgress().every((target) => target.completed);
    if (allTargetsCompleted) {
      this.statusValue = 'won';
    } else if (this.remainingMovesValue <= 0) {
      this.statusValue = 'lost';
    }

    return this.statusValue;
  }

  getTargetProgress(): TargetProgress[] {
    return this.level.targets.map((target) => {
      const collected = this.collectedByCharacter.get(target.characterId) ?? 0;
      return {
        characterId: target.characterId,
        required: target.count,
        collected,
        completed: collected >= target.count,
      };
    });
  }

  reset(): void {
    this.remainingMovesValue = this.level.moves;
    this.statusValue = 'playing';
    this.scoreManager.reset();

    for (const target of this.level.targets) {
      this.collectedByCharacter.set(target.characterId, 0);
    }
  }
}
