import { RELEASE } from '../config/release';
import type { GameEngine } from '../game/engine/GameEngine';
import {
  AD_DAILY_LIMIT,
  type AdStatsSaveState,
  type SaveService,
} from '../services/SaveService';
import type { PlatformAdapter, RewardAdOutcome } from '../platform';
import { getBeijingDateKey } from './beijingTime';

export type AdReviveReason =
  | 'ok'
  | 'platform-unavailable'
  | 'not-eligible'
  | 'daily-limit'
  | 'in-progress'
  | RewardAdOutcome;

export interface AdRewardView {
  date: string;
  watchedToday: number;
  remainingToday: number;
  totalWatched: number;
  completedCount: number;
  failedCount: number;
  revivedCount: number;
  lastWatchedAt: string;
  dailyLimit: number;
}

export interface AdReviveResult {
  accepted: boolean;
  reason: AdReviveReason;
  movesAdded: number;
  error: string;
  view: AdRewardView;
}

/** 管理激励视频资格、每日上限与广告统计，只有完整观看回调才会修改棋局。 */
export class AdRewardSystem {
  private isShowing = false;

  constructor(
    private readonly saveService: SaveService,
    private readonly platform: PlatformAdapter,
    private readonly nowProvider: () => Date = () => platform.getServerTime(),
  ) {
    this.ensureCurrentDay();
  }

  getView(): AdRewardView {
    this.ensureCurrentDay();
    const ads = this.saveService.getData().ads;
    return this.buildView(ads);
  }

  canOffer(engine: GameEngine | null): boolean {
    return this.getBlockReason(engine) === null;
  }

  /** 仅当失败、步数为 0、目标未完成且广告与每日额度均可用时返回 true。 */
  canUseAdForEngine(engine: GameEngine | null): boolean {
    return this.getBlockReason(engine) === null;
  }

  async watchAndRevive(engine: GameEngine): Promise<AdReviveResult> {
    const blockReason = this.getBlockReason(engine);
    if (blockReason) {
      return {
        accepted: false,
        reason: blockReason,
        movesAdded: 0,
        error: '当前不满足激励视频复活条件',
        view: this.getView(),
      };
    }

    this.isShowing = true;
    let adResult;
    try {
      adResult = await this.platform.showRewardedVideo();
    } catch {
      adResult = {
        ok: false,
        outcome: 'callback-error' as const,
        error: '广告回调异常',
      };
    }
    try {
      if (!adResult.ok) {
        this.recordFailure();
        return {
          accepted: false,
          reason: adResult.outcome,
          movesAdded: 0,
          error: adResult.error,
          view: this.getView(),
        };
      }

      this.ensureCurrentDay();
      const reviver = engine.useAdRevive();
      if (!reviver.accepted) {
        this.recordFailure();
        return {
          accepted: false,
          reason: 'callback-error',
          movesAdded: 0,
          error: '广告已完成，但当前棋局无法应用复活',
          view: this.getView(),
        };
      }

      const nowIso = this.nowProvider().toISOString();
      const ads = this.saveService.getData().ads;
      this.saveService.update({
        ads: {
          ...ads,
          watchedToday: Math.min(AD_DAILY_LIMIT, ads.watchedToday + 1),
          totalWatched: ads.totalWatched + 1,
          completedCount: ads.completedCount + 1,
          revivedCount: ads.revivedCount + 1,
          lastWatchedAt: nowIso,
        },
      });
      return {
        accepted: true,
        reason: 'ok',
        movesAdded: 5,
        error: '',
        view: this.getView(),
      };
    } finally {
      this.isShowing = false;
    }
  }

  getDebugState(): Record<string, unknown> {
    return {
      isShowing: this.isShowing,
      view: this.getView(),
      capability: this.platform.isCapabilityAvailable('rewardAd'),
    };
  }

  private getBlockReason(engine: GameEngine | null): AdReviveReason | null {
    if (!RELEASE.platformEnabled || !this.platform.isCapabilityAvailable('rewardAd')) {
      return 'platform-unavailable';
    }
    if (this.isShowing) {
      return 'in-progress';
    }
    if (!engine || engine.status !== 'lost' || engine.remainingMoves !== 0) {
      return 'not-eligible';
    }
    const unfinished =
      engine.getTargetProgress().some((target) => !target.completed) ||
      engine.getCollectibleProgress().some((target) => !target.completed);
    if (!unfinished || !engine.canUseAdRevive()) {
      return 'not-eligible';
    }
    this.ensureCurrentDay();
    if (this.saveService.getData().ads.watchedToday >= AD_DAILY_LIMIT) {
      return 'daily-limit';
    }
    return null;
  }

  private ensureCurrentDay(): boolean {
    const date = getBeijingDateKey(this.nowProvider());
    const ads = this.saveService.getData().ads;
    if (ads.date === date) {
      return false;
    }
    this.saveService.update({
      ads: {
        ...ads,
        date,
        watchedToday: 0,
      },
    });
    return true;
  }

  private recordFailure(): void {
    const ads = this.saveService.getData().ads;
    this.saveService.update({
      ads: {
        ...ads,
        failedCount: ads.failedCount + 1,
      },
    });
  }

  private buildView(ads: AdStatsSaveState): AdRewardView {
    return {
      date: ads.date,
      watchedToday: Math.min(AD_DAILY_LIMIT, ads.watchedToday),
      remainingToday: Math.max(0, AD_DAILY_LIMIT - ads.watchedToday),
      totalWatched: ads.totalWatched,
      completedCount: ads.completedCount,
      failedCount: ads.failedCount,
      revivedCount: ads.revivedCount,
      lastWatchedAt: ads.lastWatchedAt,
      dailyLimit: AD_DAILY_LIMIT,
    };
  }
}
