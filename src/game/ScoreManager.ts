export const POINTS_PER_TILE = 10;

/**
 * 计算单次消除得分：每个被消除人物基础 10 分，连锁层数作为倍率。
 * 例如第 2 次连锁消除 3 个人物，得分为 3 × 10 × 2 = 60 分。
 */
export function calculateStepScore(removedCount: number, chain: number): number {
  if (!Number.isFinite(removedCount) || !Number.isFinite(chain)) {
    return 0;
  }

  const safeRemovedCount = Math.max(0, Math.floor(removedCount));
  const safeChain = Math.max(1, Math.floor(chain));
  return safeRemovedCount * POINTS_PER_TILE * safeChain;
}

export class ScoreManager {
  private scoreValue = 0;

  get score(): number {
    return this.scoreValue;
  }

  addRemoval(removedCount: number, chain: number): number {
    const gained = calculateStepScore(removedCount, chain);
    this.scoreValue += gained;
    return gained;
  }

  reset(): void {
    this.scoreValue = 0;
  }
}
