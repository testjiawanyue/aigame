import { MAIN_LEVELS } from '../config';
import { ProgressManager } from '../game/ProgressManager';
import { platformAdapter } from '../platform';
import { gameSaveService } from '../services/SaveService';
import { AchievementSystem } from '../systems/AchievementSystem';
import { AdRewardSystem } from '../systems/AdRewardSystem';
import { ChallengeSystem } from '../systems/ChallengeSystem';
import { CloudSaveSystem } from '../systems/CloudSaveSystem';
import { DailyTaskSystem } from '../systems/DailyTaskSystem';
import { EconomySystem } from '../systems/EconomySystem';
import { InventorySystem } from '../systems/InventorySystem';
import { LeaderboardSystem } from '../systems/LeaderboardSystem';

const maxLevelId = MAIN_LEVELS[MAIN_LEVELS.length - 1]?.levelId ?? 40;

/** 全应用共享的唯一存档与系统实例，避免多个页面各持缓存互相覆盖。 */
export const saveService = gameSaveService;
export const progressManager = new ProgressManager(maxLevelId, saveService);
export const inventorySystem = new InventorySystem(saveService);
export const economySystem = new EconomySystem(saveService, inventorySystem);
export const dailyTaskSystem = new DailyTaskSystem(
  saveService,
  () => platformAdapter.getServerTime(),
);
export const achievementSystem = new AchievementSystem(saveService);
export const challengeSystem = new ChallengeSystem(saveService);
export const adRewardSystem = new AdRewardSystem(
  saveService,
  platformAdapter,
  () => platformAdapter.getServerTime(),
);
export const cloudSaveSystem = new CloudSaveSystem(saveService, platformAdapter, {
  now: () => platformAdapter.getServerTime(),
  onImported: () => {
    progressManager.reloadFromSave();
    economySystem.syncChapterRewards(progressManager);
    achievementSystem.refreshFromProgress(progressManager);
  },
});
export const leaderboardSystem = new LeaderboardSystem(
  saveService,
  platformAdapter,
  () => cloudSaveSystem.getIdentity(),
);

// 启动时补齐可推导奖励与成就；所有方法内部均做一次性标记，重复执行不会重复发放。
economySystem.syncChapterRewards(progressManager);
achievementSystem.refreshFromProgress(progressManager);

// 平台能力不可用或离线时，云同步失败只记录状态，不阻塞本地游戏启动。
void cloudSaveSystem
  .initialize()
  .then(() => leaderboardSystem.refresh())
  .catch(() => {
    // 平台能力异常由同步状态页展示，不向玩家抛出。
  });

// 仅开发环境暴露调试上下文，供端到端验收脚本读取共享系统；生产构建不会包含。
if (import.meta.env.DEV) {
  (
    window as typeof window & {
      __HISTORY_MATCH_CONTEXT__?: Record<string, unknown>;
    }
  ).__HISTORY_MATCH_CONTEXT__ = {
    saveService,
    progressManager,
    inventorySystem,
    economySystem,
    dailyTaskSystem,
    achievementSystem,
    challengeSystem,
    adRewardSystem,
    cloudSaveSystem,
    leaderboardSystem,
    platformAdapter,
  };
}
