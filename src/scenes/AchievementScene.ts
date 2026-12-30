import Phaser from 'phaser';
import { ACHIEVEMENTS, getItemConfig } from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { achievementSystem, economySystem } from '../game/GameContext';
import type { AchievementView } from '../systems/AchievementSystem';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
} from '../ui/theme';

const ROW_LEFT = 34;
const ROW_TOP = 164;
const ROW_WIDTH = 682;
const ROW_HEIGHT = 104;
const ROW_STEP = 112;
const CLAIM_BUTTON_X = 624;

export interface AchievementSceneDebugState {
  coins: number;
  claimedCount: number;
  unlockedCount: number;
  achievements: AchievementView[];
  hint: string;
}

export class AchievementScene extends Phaser.Scene {
  private dynamicLayer: Phaser.GameObjects.Container | null = null;
  private hintText: Phaser.GameObjects.Text | null = null;
  private lastHint = '';

  constructor() {
    super(SCENE_KEYS.ACHIEVEMENTS);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;
    this.lastHint = '';
    this.dynamicLayer = this.add.container(0, 0);

    this.add
      .text(centerX, 50, '成就', {
        fontFamily: FONT_FAMILY,
        fontSize: '46px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 96, '达成成就后可领取金币与道具奖励', {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.hintText = this.add
      .text(centerX, 1086, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
        align: 'center',
        wordWrap: { width: 620 },
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: centerX,
      y: 1160,
      width: 340,
      height: 78,
      label: '返回首页',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.renderDynamic();
  }

  private renderDynamic(): void {
    const layer = this.dynamicLayer;
    if (!layer) {
      return;
    }
    layer.removeAll(true);

    const views = achievementSystem.getAll();
    const coins = economySystem.getCoins();
    const claimedCount = views.filter((view) => view.claimed).length;
    const pill = createPill(
      this,
      GAME_WIDTH / 2,
      136,
      380,
      `金币：${coins}　·　已领取 ${claimedCount} / ${views.length}`,
      { fontSize: 20, height: 40 },
    );
    layer.add(pill);

    views.forEach((view, index) => {
      const top = ROW_TOP + index * ROW_STEP;
      const centerY = top + ROW_HEIGHT / 2;
      const panel = drawPanel(this, {
        x: ROW_LEFT,
        y: top,
        width: ROW_WIDTH,
        height: ROW_HEIGHT,
        radius: 20,
        alpha: 0.97,
        fill: view.claimed ? 0xf3e6cf : COLORS.card,
      });
      layer.add(panel);

      const nameText = this.add
        .text(ROW_LEFT + 22, top + 13, view.name, {
          fontFamily: FONT_FAMILY,
          fontSize: '25px',
          fontStyle: 'bold',
          color: COLORS.ink,
        })
        .setOrigin(0, 0);
      const descText = this.add
        .text(ROW_LEFT + 22, top + 50, view.description, {
          fontFamily: FONT_FAMILY,
          fontSize: '17px',
          color: COLORS.inkMuted,
          wordWrap: { width: 340 },
        })
        .setOrigin(0, 0);
      const progressText = this.add
        .text(455, top + 22, `${view.progress} / ${view.target}`, {
          fontFamily: FONT_FAMILY,
          fontSize: '22px',
          fontStyle: 'bold',
          color: view.unlocked ? '#3f7545' : COLORS.inkMuted,
        })
        .setOrigin(0.5, 0);
      const rewardParts = [`+${view.rewardCoins} 金币`];
      if (view.rewardItem) {
        rewardParts.push(
          `${getItemConfig(view.rewardItem).name}×${view.rewardItemCount}`,
        );
      }
      const rewardText = this.add
        .text(455, top + 58, rewardParts.join(' '), {
          fontFamily: FONT_FAMILY,
          fontSize: '16px',
          color: '#a36b26',
        })
        .setOrigin(0.5, 0);
      layer.add([nameText, descText, progressText, rewardText]);

      const label = view.claimed ? '已领取' : view.unlocked ? '领取' : '未解锁';
      const claimButton = createTextButton(this, {
        x: CLAIM_BUTTON_X,
        y: centerY,
        width: 120,
        height: 66,
        label,
        fontSize: 23,
        variant: view.unlocked && !view.claimed ? 'primary' : 'secondary',
        onClick: () => this.handleClaim(view.id),
      });
      layer.add(claimButton);
    });

    if (this.hintText) {
      this.hintText.setText(this.lastHint || '成就进度永久保留，解锁后请及时领取奖励');
      this.hintText.setColor(this.lastHint ? '#8f5a22' : COLORS.inkMuted);
    }
  }

  private handleClaim(achievementId: string): void {
    const view = achievementSystem.getView(achievementId);
    const result = achievementSystem.claim(achievementId, economySystem);
    if (result.accepted && result.reward) {
      const rewardParts = [`${result.reward.coinsAdded} 金币`];
      if (result.reward.itemAdded > 0 && view?.rewardItem) {
        rewardParts.push(`${getItemConfig(view.rewardItem).name}×${result.reward.itemAdded}`);
      }
      if (result.reward.convertedCoins > 0) {
        rewardParts.push(`满仓折算 ${result.reward.convertedCoins} 金币`);
      }
      this.lastHint = `领取成功：${rewardParts.join('，')}`;
    } else if (result.reason === 'locked') {
      this.lastHint = '该成就尚未达成';
    } else if (result.reason === 'already-claimed') {
      this.lastHint = '该成就奖励已领取';
    } else {
      this.lastHint = '成就不存在';
    }
    this.renderDynamic();
  }

  /** 暴露领取按钮坐标给端到端验收脚本。 */
  getClaimButtonPosition(achievementId: string): { x: number; y: number } {
    const index = Math.max(
      0,
      ACHIEVEMENTS.findIndex((achievement) => achievement.id === achievementId),
    );
    return {
      x: CLAIM_BUTTON_X,
      y: ROW_TOP + index * ROW_STEP + ROW_HEIGHT / 2,
    };
  }

  getDebugState(): AchievementSceneDebugState {
    const views = achievementSystem.getAll();
    return {
      coins: economySystem.getCoins(),
      claimedCount: views.filter((view) => view.claimed).length,
      unlockedCount: views.filter((view) => view.unlocked).length,
      achievements: views,
      hint: this.lastHint,
    };
  }
}
