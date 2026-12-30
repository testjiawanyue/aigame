import { ACHIEVEMENTS, CHALLENGE_LEVELS } from '../config';
import type { AchievementConfig, ItemId } from '../types/game';
import type { ProgressManager } from '../game/ProgressManager';
import {
  MAX_CHAIN_STAT,
  type AchievementSaveEntry,
  type AchievementsSaveState,
  type SaveService,
} from '../services/SaveService';
import type { EconomySystem, RewardGrantResult } from './EconomySystem';

export interface AchievementView {
  id: string;
  name: string;
  description: string;
  metric: AchievementConfig['metric'];
  target: number;
  progress: number;
  unlocked: boolean;
  claimed: boolean;
  rewardCoins: number;
  rewardItem?: ItemId;
  rewardItemCount: number;
}

export interface AchievementClaimResult {
  accepted: boolean;
  reason: 'ok' | 'unknown' | 'locked' | 'already-claimed';
  reward: RewardGrantResult | null;
}

function normalizedProgress(config: AchievementConfig, value: number): number {
  return Math.min(config.target, Math.max(0, Math.floor(value)));
}

/** 成就进度只增不减；解锁后可按成就表领取一次金币与道具奖励。 */
export class AchievementSystem {
  constructor(private readonly saveService: SaveService) {}

  getView(achievementId: string): AchievementView | null {
    const config = ACHIEVEMENTS.find((item) => item.id === achievementId);
    if (!config) {
      return null;
    }
    const entry = this.saveService.getData().achievements.entries[achievementId] ?? {
      progress: 0,
      unlocked: false,
      claimed: false,
    };
    return this.toView(config, entry);
  }

  getAll(): AchievementView[] {
    const entries = this.saveService.getData().achievements.entries;
    return ACHIEVEMENTS.map((config) =>
      this.toView(
        config,
        entries[config.id] ?? { progress: 0, unlocked: false, claimed: false },
      ),
    );
  }

  /** 根据当前永久进度刷新可直接推导的成就，并保留 V1.5 累计行为数据。 */
  refreshFromProgress(progressManager: ProgressManager): AchievementView[] {
    const data = this.saveService.getData();
    const metrics = this.computeDerivedMetrics(data.achievements, progressManager);
    const entries: Record<string, AchievementSaveEntry> = {
      ...data.achievements.entries,
    };
    let changed = false;

    for (const config of ACHIEVEMENTS) {
      const current = entries[config.id] ?? { progress: 0, unlocked: false, claimed: false };
      const value = metrics[config.metric] ?? 0;
      const nextProgress = Math.max(
        current.progress,
        normalizedProgress(config, value),
      );
      const nextUnlocked = current.unlocked || nextProgress >= config.target;
      if (nextProgress !== current.progress || nextUnlocked !== current.unlocked) {
        entries[config.id] = {
          ...current,
          progress: nextProgress,
          unlocked: nextUnlocked,
        };
        changed = true;
      }
    }

    if (changed) {
      this.saveService.update({
        achievements: {
          ...data.achievements,
          entries,
        },
      });
    }
    return this.getAll();
  }

  recordCombat(stats: { locksBroken?: number; maxRounds?: number }): void {
    const safeLocks = Number.isFinite(stats.locksBroken)
      ? Math.max(0, Math.floor(stats.locksBroken ?? 0))
      : 0;
    const safeRounds = Number.isFinite(stats.maxRounds)
      ? Math.max(0, Math.floor(stats.maxRounds ?? 0))
      : 0;
    if (safeLocks === 0 && safeRounds === 0) {
      return;
    }

    const data = this.saveService.getData();
    const achievements: AchievementsSaveState = {
      ...data.achievements,
      locksBroken: data.achievements.locksBroken + safeLocks,
      maxChain: Math.min(MAX_CHAIN_STAT, Math.max(data.achievements.maxChain, safeRounds)),
      entries: { ...data.achievements.entries },
    };
    let changed = safeLocks > 0 || safeRounds > data.achievements.maxChain;

    for (const config of ACHIEVEMENTS) {
      if (config.metric !== 'locksBroken' && config.metric !== 'maxChain') {
        continue;
      }
      const current = achievements.entries[config.id] ?? {
        progress: 0,
        unlocked: false,
        claimed: false,
      };
      const value =
        config.metric === 'locksBroken'
          ? achievements.locksBroken
          : achievements.maxChain;
      const nextProgress = Math.max(current.progress, normalizedProgress(config, value));
      const nextUnlocked = current.unlocked || nextProgress >= config.target;
      if (nextProgress !== current.progress || nextUnlocked !== current.unlocked) {
        achievements.entries[config.id] = {
          ...current,
          progress: nextProgress,
          unlocked: nextUnlocked,
        };
        changed = true;
      }
    }

    if (changed) {
      this.saveService.update({ achievements });
    }
  }

  claim(achievementId: string, economy: EconomySystem): AchievementClaimResult {
    const config = ACHIEVEMENTS.find((item) => item.id === achievementId);
    if (!config) {
      return { accepted: false, reason: 'unknown', reward: null };
    }
    const data = this.saveService.getData();
    const entry = data.achievements.entries[achievementId] ?? {
      progress: 0,
      unlocked: false,
      claimed: false,
    };
    if (!entry.unlocked) {
      return { accepted: false, reason: 'locked', reward: null };
    }
    if (entry.claimed) {
      return { accepted: false, reason: 'already-claimed', reward: null };
    }

    const reward = economy.grantReward(
      config.rewardCoins,
      config.rewardItem,
      config.rewardItemCount ?? 1,
    );
    const latest = this.saveService.getData();
    const latestEntry = latest.achievements.entries[achievementId] ?? entry;
    this.saveService.update({
      achievements: {
        ...latest.achievements,
        entries: {
          ...latest.achievements.entries,
          [achievementId]: {
            ...latestEntry,
            claimed: true,
          },
        },
      },
    });
    return { accepted: true, reason: 'ok', reward };
  }

  private toView(config: AchievementConfig, entry: AchievementSaveEntry): AchievementView {
    return {
      id: config.id,
      name: config.name,
      description: config.description,
      metric: config.metric,
      target: config.target,
      progress: entry.progress,
      unlocked: entry.unlocked,
      claimed: entry.claimed,
      rewardCoins: config.rewardCoins,
      rewardItem: config.rewardItem,
      rewardItemCount: config.rewardItemCount ?? 0,
    };
  }

  private computeDerivedMetrics(
    achievements: AchievementsSaveState,
    progress: ProgressManager,
  ): Record<AchievementConfig['metric'], number> {
    const challengeCleared = CHALLENGE_LEVELS.filter(
      (level) => this.saveService.getData().challenges[String(level.levelId)]?.cleared === true,
    ).length;
    return {
      clearedLevels: progress.getCompletedMainCount(),
      totalStars: progress.getTotalStars(),
      unlockedCharacters: progress.getUnlockedCharacterCount(),
      locksBroken: achievements.locksBroken,
      maxChain: achievements.maxChain,
      challengeCleared,
    };
  }
}
