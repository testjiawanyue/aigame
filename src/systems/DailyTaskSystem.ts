import { DAILY_TASKS, getLevelConfig } from '../config';
import { getBeijingDateKey } from './beijingTime';

export { getBeijingDateKey };
import { RELEASE } from '../config/release';
import {
  DAILY_BONUS_COINS,
  DAILY_MAX_COINS,
  EXTRA_CHAIN_TASK_TARGET,
  type DailyTaskSaveEntry,
  type DailyTasksSaveState,
  type SaveService,
} from '../services/SaveService';

function createFreshDailyTasks(date: string): DailyTasksSaveState {
  return {
    date,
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

function isTaskComplete(
  task: (typeof DAILY_TASKS)[number],
  entry: DailyTaskSaveEntry,
): boolean {
  if (task.id === 'locks_or_chains') {
    return entry.progress >= task.target || entry.extraChains >= EXTRA_CHAIN_TASK_TARGET;
  }
  return entry.progress >= task.target;
}

export interface DailyGameplayEvent {
  levelId: number;
  won: boolean;
  removedCharacters: number;
  chainsBroken: number;
  extraChains: number;
}

export interface DailyTaskView {
  id: string;
  description: string;
  target: number;
  extraChainTarget: number | null;
  progress: number;
  extraChains: number;
  completed: boolean;
  claimed: boolean;
  rewardCoins: number;
}

export interface DailyTasksView {
  date: string;
  tasks: DailyTaskView[];
  allCompleted: boolean;
  bonusClaimed: boolean;
  bonusAvailable: boolean;
  claimedCoins: number;
  maxCoins: number;
}

export type DailyClaimFailureReason =
  | 'unknown-task'
  | 'not-complete'
  | 'already-claimed'
  | 'daily-cap'
  | 'bonus-not-available';

export interface DailyClaimResult {
  accepted: boolean;
  reason: 'ok' | DailyClaimFailureReason;
  coinsAdded: number;
  coins: number;
}

/** 每日任务按北京时间 00:00 刷新，状态写入共享 v3 存档。 */
export class DailyTaskSystem {
  constructor(
    private readonly saveService: SaveService,
    private readonly nowProvider: () => Date = () => new Date(),
  ) {
    this.ensureCurrentDay();
  }

  ensureCurrentDay(): boolean {
    const date = getBeijingDateKey(this.nowProvider());
    const data = this.saveService.getData();
    if (data.dailyTasks.date === date) {
      return false;
    }
    this.saveService.update({ dailyTasks: createFreshDailyTasks(date) });
    return true;
  }

  isEligibleLevel(levelId: number): boolean {
    let level;
    try {
      level = getLevelConfig(levelId);
    } catch {
      return false;
    }
    if (level.isChallenge) {
      return RELEASE.challengesEnabled;
    }
    return levelId >= 1 && levelId <= RELEASE.mainLevelLimit;
  }

  getState(): DailyTasksView {
    this.ensureCurrentDay();
    const data = this.saveService.getData();
    return this.buildView(data.dailyTasks);
  }

  recordGameplay(event: DailyGameplayEvent): DailyTasksView {
    this.ensureCurrentDay();
    if (!this.isEligibleLevel(event.levelId)) {
      return this.getState();
    }

    const data = this.saveService.getData();
    const daily = data.dailyTasks;
    const tasks: Record<string, DailyTaskSaveEntry> = Object.fromEntries(
      Object.entries(daily.tasks).map(([id, entry]) => [id, { ...entry }]),
    );
    let changed = false;

    const addProgress = (
      taskId: string,
      delta: number,
      extraDelta = 0,
    ): void => {
      const task = DAILY_TASKS.find((item) => item.id === taskId);
      const entry = tasks[taskId];
      if (!task || !entry) {
        return;
      }
      const safeDelta = Number.isFinite(delta) ? Math.max(0, Math.floor(delta)) : 0;
      const safeExtra = Number.isFinite(extraDelta) ? Math.max(0, Math.floor(extraDelta)) : 0;
      const nextProgress = Math.min(task.target, entry.progress + safeDelta);
      const nextExtra =
        taskId === 'locks_or_chains'
          ? Math.min(EXTRA_CHAIN_TASK_TARGET, entry.extraChains + safeExtra)
          : 0;
      if (nextProgress !== entry.progress || nextExtra !== entry.extraChains) {
        entry.progress = nextProgress;
        entry.extraChains = nextExtra;
        changed = true;
      }
    };

    if (event.won) {
      addProgress('clear_levels', 1);
    }
    addProgress('eliminate_characters', event.removedCharacters);
    addProgress('locks_or_chains', event.chainsBroken, event.extraChains);

    if (changed) {
      this.saveService.update({
        dailyTasks: {
          ...daily,
          tasks,
        },
      });
    }
    return this.getState();
  }

  claimTask(taskId: string): DailyClaimResult {
    this.ensureCurrentDay();
    const task = DAILY_TASKS.find((item) => item.id === taskId);
    const data = this.saveService.getData();
    if (!task) {
      return { accepted: false, reason: 'unknown-task', coinsAdded: 0, coins: data.coins };
    }
    const entry = data.dailyTasks.tasks[taskId];
    if (!entry || !isTaskComplete(task, entry)) {
      return { accepted: false, reason: 'not-complete', coinsAdded: 0, coins: data.coins };
    }
    if (entry.claimed) {
      return { accepted: false, reason: 'already-claimed', coinsAdded: 0, coins: data.coins };
    }
    if (data.dailyTasks.claimedCoins + task.rewardCoins > DAILY_MAX_COINS) {
      return { accepted: false, reason: 'daily-cap', coinsAdded: 0, coins: data.coins };
    }

    const tasks = {
      ...data.dailyTasks.tasks,
      [taskId]: { ...entry, claimed: true },
    };
    const coinsAdded = task.rewardCoins;
    this.saveService.update({
      coins: data.coins + coinsAdded,
      dailyTasks: {
        ...data.dailyTasks,
        tasks,
        claimedCoins: data.dailyTasks.claimedCoins + coinsAdded,
      },
    });
    return {
      accepted: true,
      reason: 'ok',
      coinsAdded,
      coins: this.saveService.getData().coins,
    };
  }

  claimCompletionBonus(): DailyClaimResult {
    this.ensureCurrentDay();
    const data = this.saveService.getData();
    const allCompleted = DAILY_TASKS.every((task) => {
      const entry = data.dailyTasks.tasks[task.id];
      return entry ? isTaskComplete(task, entry) : false;
    });
    if (!allCompleted) {
      return {
        accepted: false,
        reason: 'bonus-not-available',
        coinsAdded: 0,
        coins: data.coins,
      };
    }
    if (data.dailyTasks.bonusClaimed) {
      return {
        accepted: false,
        reason: 'already-claimed',
        coinsAdded: 0,
        coins: data.coins,
      };
    }
    if (data.dailyTasks.claimedCoins + DAILY_BONUS_COINS > DAILY_MAX_COINS) {
      return {
        accepted: false,
        reason: 'daily-cap',
        coinsAdded: 0,
        coins: data.coins,
      };
    }

    const coinsAdded = DAILY_BONUS_COINS;
    this.saveService.update({
      coins: data.coins + coinsAdded,
      dailyTasks: {
        ...data.dailyTasks,
        bonusClaimed: true,
        claimedCoins: data.dailyTasks.claimedCoins + coinsAdded,
      },
    });
    return {
      accepted: true,
      reason: 'ok',
      coinsAdded,
      coins: this.saveService.getData().coins,
    };
  }

  private buildView(daily: DailyTasksSaveState): DailyTasksView {
    const tasks: DailyTaskView[] = DAILY_TASKS.map((task) => {
      const entry = daily.tasks[task.id] ?? {
        progress: 0,
        extraChains: 0,
        claimed: false,
      };
      return {
        id: task.id,
        description: task.description,
        target: task.target,
        extraChainTarget: task.id === 'locks_or_chains' ? EXTRA_CHAIN_TASK_TARGET : null,
        progress: entry.progress,
        extraChains: entry.extraChains,
        completed: isTaskComplete(task, entry),
        claimed: entry.claimed,
        rewardCoins: task.rewardCoins,
      };
    });
    const allCompleted = tasks.every((task) => task.completed);
    return {
      date: daily.date,
      tasks,
      allCompleted,
      bonusClaimed: daily.bonusClaimed,
      bonusAvailable: allCompleted && !daily.bonusClaimed,
      claimedCoins: daily.claimedCoins,
      maxCoins: DAILY_MAX_COINS,
    };
  }
}
