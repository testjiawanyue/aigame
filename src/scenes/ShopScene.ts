import Phaser from 'phaser';
import { ITEMS, getItemConfig } from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { economySystem, inventorySystem } from '../game/GameContext';
import type { ItemId } from '../types/game';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
} from '../ui/theme';

const CARD_TOP = 232;
const CARD_HEIGHT = 720;
const CARD_WIDTH = 204;
const CARD_GAP = 14;
const CARD_LEFT = (GAME_WIDTH - (CARD_WIDTH * 3 + CARD_GAP * 2)) / 2;
const BUY_BUTTON_OFFSET_Y = 630;

export interface ShopSceneDebugState {
  coins: number;
  inventory: Record<ItemId, number>;
  hint: string;
}

export class ShopScene extends Phaser.Scene {
  private dynamicLayer: Phaser.GameObjects.Container | null = null;
  private hintText: Phaser.GameObjects.Text | null = null;
  private lastHint = '';

  constructor() {
    super(SCENE_KEYS.SHOP);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;
    this.lastHint = '';
    this.dynamicLayer = this.add.container(0, 0);

    this.add
      .text(centerX, 68, '道具商店', {
        fontFamily: FONT_FAMILY,
        fontSize: '52px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 126, '使用金币购买道具，每种最多持有 9 个', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.hintText = this.add
      .text(centerX, 1010, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
        align: 'center',
        wordWrap: { width: 620 },
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: centerX,
      y: 1110,
      width: 360,
      height: 88,
      label: '返回首页',
      fontSize: 32,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1244, '道具每局限用一次，使用时不消耗步数', {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);

    this.renderDynamic();
  }

  private renderDynamic(): void {
    const layer = this.dynamicLayer;
    if (!layer) {
      return;
    }
    layer.removeAll(true);

    const coins = economySystem.getCoins();
    const pill = createPill(this, GAME_WIDTH / 2, 186, 300, `金币：${coins}`, {
      fontSize: 27,
      height: 54,
    });
    layer.add(pill);

    ITEMS.forEach((item, index) => {
      const left = CARD_LEFT + index * (CARD_WIDTH + CARD_GAP);
      const centerX = left + CARD_WIDTH / 2;

      const panel = drawPanel(this, {
        x: left,
        y: CARD_TOP,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        radius: 26,
        alpha: 0.97,
      });
      layer.add(panel);

      const glyphCircle = this.add
        .circle(centerX, CARD_TOP + 86, 46, 0xf4e4c4, 1)
        .setStrokeStyle(3, COLORS.gold, 0.9);
      const glyphText = this.add
        .text(centerX, CARD_TOP + 84, item.glyph, {
          fontFamily: FONT_FAMILY,
          fontSize: '42px',
          fontStyle: 'bold',
          color: '#7a4a24',
        })
        .setOrigin(0.5);
      layer.add([glyphCircle, glyphText]);

      const nameText = this.add
        .text(centerX, CARD_TOP + 168, item.name, {
          fontFamily: FONT_FAMILY,
          fontSize: '32px',
          fontStyle: 'bold',
          color: COLORS.ink,
        })
        .setOrigin(0.5);
      const priceText = this.add
        .text(centerX, CARD_TOP + 222, `${item.price} 金币`, {
          fontFamily: FONT_FAMILY,
          fontSize: '25px',
          fontStyle: 'bold',
          color: '#a36b26',
        })
        .setOrigin(0.5);
      const count = inventorySystem.getCount(item.id);
      const stockText = this.add
        .text(centerX, CARD_TOP + 274, `持有 ${count} / ${item.maxStack}`, {
          fontFamily: FONT_FAMILY,
          fontSize: '22px',
          color: count >= item.maxStack ? COLORS.matchInk : COLORS.inkMuted,
        })
        .setOrigin(0.5);
      const descriptionText = this.add
        .text(centerX, CARD_TOP + 330, item.description, {
          fontFamily: FONT_FAMILY,
          fontSize: '19px',
          color: COLORS.inkMuted,
          align: 'center',
          wordWrap: { width: 172 },
          lineSpacing: 6,
        })
        .setOrigin(0.5, 0);
      layer.add([nameText, priceText, stockText, descriptionText]);

      const affordable = coins >= item.price && count < item.maxStack;
      const buyButton = createTextButton(this, {
        x: centerX,
        y: CARD_TOP + BUY_BUTTON_OFFSET_Y,
        width: 168,
        height: 74,
        label: count >= item.maxStack ? '已满' : '购买',
        fontSize: 28,
        variant: affordable ? 'primary' : 'secondary',
        onClick: () => this.handlePurchase(item.id),
      });
      layer.add(buyButton);
    });

    if (this.hintText) {
      this.hintText.setText(
        this.lastHint || '金币可通过章节奖励、每日任务、成就与支线挑战获得',
      );
      this.hintText.setColor(this.lastHint ? '#8f5a22' : COLORS.inkMuted);
    }
  }

  private handlePurchase(itemId: ItemId): void {
    const item = getItemConfig(itemId);
    const result = economySystem.purchaseItem(itemId);
    if (result.accepted) {
      this.lastHint = `购买成功：${item.name}，当前持有 ${result.count} 个`;
    } else if (result.reason === 'inventory-full') {
      this.lastHint = `${item.name}已达持有上限（${item.maxStack} 个）`;
    } else if (result.reason === 'insufficient-coins') {
      this.lastHint = `金币不足，购买${item.name}需要 ${item.price} 金币`;
    } else {
      this.lastHint = '该商品暂不可购买';
    }
    this.renderDynamic();
  }

  /** 暴露购买按钮坐标给端到端验收脚本。 */
  getBuyButtonPosition(itemId: ItemId): { x: number; y: number } {
    const index = ITEMS.findIndex((item) => item.id === itemId);
    const left = CARD_LEFT + Math.max(0, index) * (CARD_WIDTH + CARD_GAP);
    return { x: left + CARD_WIDTH / 2, y: CARD_TOP + BUY_BUTTON_OFFSET_Y };
  }

  getDebugState(): ShopSceneDebugState {
    return {
      coins: economySystem.getCoins(),
      inventory: inventorySystem.getSnapshot().counts,
      hint: this.lastHint,
    };
  }
}
