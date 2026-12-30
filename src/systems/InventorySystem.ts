import { getItemConfig } from '../config';
import type { ItemId } from '../types/game';
import type { SaveService } from '../services/SaveService';

export interface InventorySnapshot {
  counts: Record<ItemId, number>;
  purchases: Record<ItemId, number>;
  usage: Record<ItemId, number>;
}

export interface ItemGrantResult {
  requested: number;
  added: number;
  overflow: number;
  conversionCoins: number;
  baseCoins: number;
  coinsAdded: number;
  count: number;
}

/** 管理背包装备数量、满仓 50% 转金币、消耗与使用统计。 */
export class InventorySystem {
  constructor(private readonly saveService: SaveService) {}

  getCount(itemId: ItemId): number {
    return this.saveService.getData().inventory[itemId] ?? 0;
  }

  isFull(itemId: ItemId): boolean {
    return this.getCount(itemId) >= getItemConfig(itemId).maxStack;
  }

  getSnapshot(): InventorySnapshot {
    const data = this.saveService.getData();
    return {
      counts: { ...data.inventory },
      purchases: { ...data.purchases },
      usage: { ...data.itemUsage },
    };
  }

  /**
   * 发放道具；满仓后的溢出数量按商店价格的 50% 转为金币。
   * baseCoins 可同时并入本次原子写入，供成就“金币+道具”奖励使用。
   */
  grantItem(itemId: ItemId, count = 1, baseCoins = 0): ItemGrantResult {
    const item = getItemConfig(itemId);
    const requested = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    const safeBaseCoins = Number.isFinite(baseCoins) ? Math.max(0, Math.floor(baseCoins)) : 0;
    const data = this.saveService.getData();
    const current = data.inventory[item.id] ?? 0;
    const capacity = Math.max(0, item.maxStack - current);
    const added = Math.min(requested, capacity);
    const overflow = requested - added;
    const conversionCoins = overflow * Math.floor(item.price * 0.5);
    const coinsAdded = safeBaseCoins + conversionCoins;

    if (added > 0 || coinsAdded > 0) {
      this.saveService.update({
        coins: data.coins + coinsAdded,
        inventory: {
          ...data.inventory,
          [item.id]: current + added,
        },
      });
    }

    return {
      requested,
      added,
      overflow,
      conversionCoins,
      baseCoins: safeBaseCoins,
      coinsAdded,
      count: current + added,
    };
  }

  consumeItem(itemId: ItemId, count = 1): boolean {
    const safeCount = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
    const data = this.saveService.getData();
    const current = data.inventory[itemId] ?? 0;
    if (current < safeCount) {
      return false;
    }
    this.saveService.update({
      inventory: {
        ...data.inventory,
        [itemId]: current - safeCount,
      },
    });
    return true;
  }

  recordUse(itemId: ItemId): void {
    const data = this.saveService.getData();
    this.saveService.update({
      itemUsage: {
        ...data.itemUsage,
        [itemId]: (data.itemUsage[itemId] ?? 0) + 1,
      },
    });
  }
}
