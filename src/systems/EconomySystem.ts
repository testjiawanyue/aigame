import { getItemConfig } from '../config';
import { ACTIVE_CHAPTERS } from '../config/release';
import type { ItemId } from '../types/game';
import type { ProgressManager } from '../game/ProgressManager';
import type { SaveService } from '../services/SaveService';
import type { InventorySystem } from './InventorySystem';

export type PurchaseFailureReason =
  | 'unknown-item'
  | 'inventory-full'
  | 'insufficient-coins';

export interface PurchaseResult {
  accepted: boolean;
  reason: 'ok' | PurchaseFailureReason;
  coins: number;
  count: number;
}

export interface RewardGrantResult {
  coinsAdded: number;
  itemAdded: number;
  convertedCoins: number;
}

export interface ChapterRewardSyncResult {
  awardedChapterIds: string[];
  coinsAwarded: number;
}

/** 管理金币、商店购买、成就/章节奖励发放，所有扣减均为非负整数。 */
export class EconomySystem {
  constructor(
    private readonly saveService: SaveService,
    private readonly inventory: InventorySystem,
  ) {}

  getCoins(): number {
    return this.saveService.getData().coins;
  }

  addCoins(amount: number): number {
    const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    if (safeAmount <= 0) {
      return this.getCoins();
    }
    const data = this.saveService.getData();
    this.saveService.update({ coins: data.coins + safeAmount });
    return this.getCoins();
  }

  spendCoins(amount: number): boolean {
    const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    const data = this.saveService.getData();
    if (data.coins < safeAmount) {
      return false;
    }
    this.saveService.update({ coins: data.coins - safeAmount });
    return true;
  }

  purchaseItem(itemId: ItemId): PurchaseResult {
    let item;
    try {
      item = getItemConfig(itemId);
    } catch {
      return {
        accepted: false,
        reason: 'unknown-item',
        coins: this.getCoins(),
        count: 0,
      };
    }

    const data = this.saveService.getData();
    const current = data.inventory[item.id] ?? 0;
    if (current >= item.maxStack) {
      return {
        accepted: false,
        reason: 'inventory-full',
        coins: data.coins,
        count: current,
      };
    }
    if (data.coins < item.price) {
      return {
        accepted: false,
        reason: 'insufficient-coins',
        coins: data.coins,
        count: current,
      };
    }

    this.saveService.update({
      coins: data.coins - item.price,
      inventory: {
        ...data.inventory,
        [item.id]: current + 1,
      },
      purchases: {
        ...data.purchases,
        [item.id]: (data.purchases[item.id] ?? 0) + 1,
      },
    });
    return {
      accepted: true,
      reason: 'ok',
      coins: this.getCoins(),
      count: current + 1,
    };
  }

  /** 一次性发放“金币 + 可选道具”，满仓部分按 50% 自动转金币。 */
  grantReward(coins: number, itemId?: ItemId, itemCount = 1): RewardGrantResult {
    const safeCoins = Number.isFinite(coins) ? Math.max(0, Math.floor(coins)) : 0;
    if (itemId) {
      const granted = this.inventory.grantItem(itemId, itemCount, safeCoins);
      return {
        coinsAdded: granted.coinsAdded,
        itemAdded: granted.added,
        convertedCoins: granted.conversionCoins,
      };
    }
    this.addCoins(safeCoins);
    return {
      coinsAdded: safeCoins,
      itemAdded: 0,
      convertedCoins: 0,
    };
  }

  /** 章节首次通关一次性金币：按当前阶段开放章节检查并原子标记。 */
  syncChapterRewards(progress: ProgressManager): ChapterRewardSyncResult {
    const awardedChapterIds: string[] = [];
    let coinsAwarded = 0;
    for (const chapter of ACTIVE_CHAPTERS) {
      if (!progress.isChapterCompleted(chapter.id)) {
        continue;
      }
      if (progress.awardChapterRewardCoins(chapter.id, chapter.rewardCoins)) {
        awardedChapterIds.push(chapter.id);
        coinsAwarded += chapter.rewardCoins;
      }
    }
    return { awardedChapterIds, coinsAwarded };
  }
}
