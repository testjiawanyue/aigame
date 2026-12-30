import Phaser from 'phaser';
import { CHALLENGE_LEVELS } from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { RELEASE } from '../config/release';
import { activeRunStore } from '../game/ActiveRunStore';
import { challengeSystem, economySystem, progressManager } from '../game/GameContext';
import type { ChallengeView } from '../systems/ChallengeSystem';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
} from '../ui/theme';

const CARD_WIDTH = 330;
const CARD_HEIGHT = 252;
const CARD_TOP = 194;
const CARD_GAP = 16;
const ROW_STEP = CARD_HEIGHT + CARD_GAP;
const CARD_LEFT = (GAME_WIDTH - (CARD_WIDTH * 2 + CARD_GAP)) / 2;
const START_BUTTON_OFFSET_Y = 208;

export interface ChallengeSceneDebugState {
  coins: number;
  challenges: ChallengeView[];
  hint: string;
}

export class ChallengeScene extends Phaser.Scene {
  private dynamicLayer: Phaser.GameObjects.Container | null = null;
  private hintText: Phaser.GameObjects.Text | null = null;
  private lastHint = '';

  constructor() {
    super(SCENE_KEYS.CHALLENGE);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;
    this.lastHint = '';
    this.dynamicLayer = this.add.container(0, 0);

    this.add
      .text(centerX, 62, '支线挑战', {
        fontFamily: FONT_FAMILY,
        fontSize: '50px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 114, '独立挑战关不占用主线进度，首次通关奖励 100 金币', {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.hintText = this.add
      .text(centerX, 1016, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
        align: 'center',
        wordWrap: { width: 640 },
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: centerX,
      y: 1108,
      width: 360,
      height: 84,
      label: '返回首页',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1244, '挑战关按主线通关进度解锁，首次通关奖励仅发放一次', {
        fontFamily: FONT_FAMILY,
        fontSize: '20px',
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

    const views = challengeSystem.getAll(progressManager);
    const pill = createPill(this, GAME_WIDTH / 2, 158, 300, `金币：${economySystem.getCoins()}`, {
      fontSize: 22,
      height: 44,
    });
    layer.add(pill);

    views.forEach((view, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const left = CARD_LEFT + column * (CARD_WIDTH + CARD_GAP);
      const top = CARD_TOP + row * ROW_STEP;
      const centerX = left + CARD_WIDTH / 2;

      const panel = drawPanel(this, {
        x: left,
        y: top,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        radius: 26,
        alpha: 0.97,
        fill: view.cleared ? 0xf3e6cf : COLORS.card,
      });
      layer.add(panel);

      const nameText = this.add
        .text(centerX, top + 36, view.name, {
          fontFamily: FONT_FAMILY,
          fontSize: '29px',
          fontStyle: 'bold',
          color: COLORS.ink,
        })
        .setOrigin(0.5);
      const lockText = this.add
        .text(
          centerX,
          top + 78,
          view.unlocked ? '已解锁' : `完成第 ${view.unlockAfterLevel} 关后解锁`,
          {
            fontFamily: FONT_FAMILY,
            fontSize: '19px',
            color: view.unlocked ? '#3f7545' : COLORS.matchInk,
          },
        )
        .setOrigin(0.5);
      const scoreText = this.add
        .text(centerX, top + 114, `最高分：${view.bestScore}`, {
          fontFamily: FONT_FAMILY,
          fontSize: '22px',
          color: COLORS.ink,
        })
        .setOrigin(0.5);
      const stateLabel = view.cleared
        ? view.rewardClaimed
          ? '已通关 · 首次奖励已领取'
          : '已通关'
        : view.unlocked
          ? `尚未通关 · 首次 +${view.rewardCoins} 金币`
          : '尚未解锁';
      const stateText = this.add
        .text(centerX, top + 152, stateLabel, {
          fontFamily: FONT_FAMILY,
          fontSize: '18px',
          color: view.cleared ? '#3f7545' : COLORS.inkMuted,
        })
        .setOrigin(0.5);
      layer.add([nameText, lockText, scoreText, stateText]);

      const startLabel = view.unlocked ? (view.cleared ? '再次挑战' : '开始挑战') : '未解锁';
      const startButton = createTextButton(this, {
        x: centerX,
        y: top + START_BUTTON_OFFSET_Y,
        width: 230,
        height: 62,
        label: startLabel,
        fontSize: 26,
        variant: view.unlocked ? 'primary' : 'secondary',
        onClick: () => this.handleStart(view),
      });
      layer.add(startButton);
    });

    if (this.hintText) {
      this.hintText.setText(
        this.lastHint ||
          (RELEASE.challengesEnabled
            ? '挑战关可使用局内道具，但每局限用一次'
            : '当前版本暂未开放支线挑战'),
      );
      this.hintText.setColor(this.lastHint ? '#8f5a22' : COLORS.inkMuted);
    }
  }

  private handleStart(view: ChallengeView): void {
    if (!RELEASE.challengesEnabled) {
      this.lastHint = '当前版本暂未开放支线挑战';
      this.renderDynamic();
      return;
    }
    if (!view.unlocked) {
      this.lastHint = `完成第 ${view.unlockAfterLevel} 关后解锁「${view.name}」`;
      this.renderDynamic();
      return;
    }
    activeRunStore.clear();
    this.scene.start(SCENE_KEYS.GAME, { levelId: view.levelId });
  }

  /** 暴露开始按钮坐标给端到端验收脚本。 */
  getStartButtonPosition(levelId: number): { x: number; y: number } {
    const index = Math.max(
      0,
      CHALLENGE_LEVELS.findIndex((level) => level.levelId === levelId),
    );
    const column = index % 2;
    const row = Math.floor(index / 2);
    return {
      x: CARD_LEFT + CARD_WIDTH / 2 + column * (CARD_WIDTH + CARD_GAP),
      y: CARD_TOP + row * ROW_STEP + START_BUTTON_OFFSET_Y,
    };
  }

  getDebugState(): ChallengeSceneDebugState {
    return {
      coins: economySystem.getCoins(),
      challenges: challengeSystem.getAll(progressManager),
      hint: this.lastHint,
    };
  }
}
