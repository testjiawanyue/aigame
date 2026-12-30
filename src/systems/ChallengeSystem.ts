import { CHALLENGE_LEVELS, getLevelConfig } from '../config';
import { RELEASE } from '../config/release';
import type { ProgressManager } from '../game/ProgressManager';
import type { ChallengeSaveState, SaveService } from '../services/SaveService';

export interface ChallengeView {
  levelId: number;
  name: string;
  unlockAfterLevel: number;
  unlocked: boolean;
  cleared: boolean;
  bestScore: number;
  rewardClaimed: boolean;
  rewardCoins: number;
}

export interface ChallengeResultRecord {
  accepted: boolean;
  reason: 'ok' | 'not-challenge';
  coinsAwarded: number;
  state: ChallengeSaveState;
}

/** 支线挑战关独立保存通关、最高分和首次 100 金币奖励。 */
export class ChallengeSystem {
  constructor(private readonly saveService: SaveService) {}

  isUnlocked(levelId: number, progress: ProgressManager): boolean {
    if (!RELEASE.challengesEnabled) {
      return false;
    }
    let level;
    try {
      level = getLevelConfig(levelId);
    } catch {
      return false;
    }
    if (!level.isChallenge) {
      return false;
    }
    return progress.isCompleted(level.unlockAfterLevel ?? 0);
  }

  getState(levelId: number): ChallengeSaveState {
    const saved = this.saveService.getData().challenges[String(levelId)];
    return saved
      ? { ...saved }
      : { cleared: false, bestScore: 0, rewardClaimed: false };
  }

  getView(levelId: number, progress: ProgressManager): ChallengeView {
    const level = getLevelConfig(levelId);
    const state = this.getState(levelId);
    return {
      levelId: level.levelId,
      name: level.name,
      unlockAfterLevel: level.unlockAfterLevel ?? 0,
      unlocked: this.isUnlocked(levelId, progress),
      cleared: state.cleared,
      bestScore: state.bestScore,
      rewardClaimed: state.rewardClaimed,
      rewardCoins: level.rewardCoins ?? 0,
    };
  }

  getAll(progress: ProgressManager): ChallengeView[] {
    return CHALLENGE_LEVELS.map((level) => this.getView(level.levelId, progress));
  }

  recordResult(levelId: number, score: number, won: boolean): ChallengeResultRecord {
    let level;
    try {
      level = getLevelConfig(levelId);
    } catch {
      return {
        accepted: false,
        reason: 'not-challenge',
        coinsAwarded: 0,
        state: { cleared: false, bestScore: 0, rewardClaimed: false },
      };
    }
    if (!level.isChallenge) {
      return {
        accepted: false,
        reason: 'not-challenge',
        coinsAwarded: 0,
        state: { cleared: false, bestScore: 0, rewardClaimed: false },
      };
    }

    const data = this.saveService.getData();
    const current = data.challenges[String(levelId)] ?? {
      cleared: false,
      bestScore: 0,
      rewardClaimed: false,
    };
    const safeScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
    const cleared = current.cleared || won;
    const firstClearReward = won && !current.rewardClaimed;
    const coinsAwarded = firstClearReward ? Math.max(0, Math.floor(level.rewardCoins ?? 0)) : 0;
    const next: ChallengeSaveState = {
      cleared,
      bestScore: Math.max(current.bestScore, safeScore),
      rewardClaimed: current.rewardClaimed || firstClearReward,
    };

    if (
      next.cleared !== current.cleared ||
      next.bestScore !== current.bestScore ||
      next.rewardClaimed !== current.rewardClaimed
    ) {
      this.saveService.update({
        coins: data.coins + coinsAwarded,
        challenges: {
          ...data.challenges,
          [String(levelId)]: next,
        },
      });
    }
    return {
      accepted: true,
      reason: 'ok',
      coinsAwarded,
      state: { ...next },
    };
  }
}
