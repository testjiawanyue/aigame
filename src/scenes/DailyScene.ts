import Phaser from 'phaser';
import { DAILY_TASKS } from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { dailyTaskSystem, economySystem } from '../game/GameContext';
import { DAILY_BONUS_COINS, DAILY_MAX_COINS } from '../services/SaveService';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
} from '../ui/theme';

const TASK_CARD_LEFT = 38;
const TASK_CARD_WIDTH = 674;
const TASK_CARD_HEIGHT = 168;
const TASK_CARD_TOP = 212;
const TASK_CARD_STEP = 184;
const BONUS_CARD_TOP = TASK_CARD_TOP + TASK_CARD_STEP * DAILY_TASKS.length;
const CLAIM_BUTTON_X = 610;

export interface DailySceneDebugState {
  date: string;
  coins: number;
  claimedCoins: number;
  maxCoins: number;
  allCompleted: boolean;
  bonusClaimed: boolean;
  tasks: Array<{
    id: string;
    progress: number;
    extraChains: number;
    completed: boolean;
    claimed: boolean;
  }>;
  hint: string;
}

export class DailyScene extends Phaser.Scene {
  private dynamicLayer: Phaser.GameObjects.Container | null = null;
  private hintText: Phaser.GameObjects.Text | null = null;
  private lastHint = '';

  constructor() {
    super(SCENE_KEYS.DAILY);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;
    this.lastHint = '';
    this.dynamicLayer = this.add.container(0, 0);

    this.add
      .text(centerX, 62, '每日任务', {
        fontFamily: FONT_FAMILY,
        fontSize: '50px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 116, '任务于北京时间每日 00:00 刷新，当日最多可得 200 金币', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.hintText = this.add
      .text(centerX, 990, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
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
      .text(centerX, 1244, '完成每日任务可同时推进成就与主线养成', {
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

    const view = dailyTaskSystem.getState();
    const coins = economySystem.getCoins();
    const summaryPill = createPill(
      this,
      GAME_WIDTH / 2,
      170,
      520,
      `金币：${coins}　·　今日已领：${view.claimedCoins} / ${view.maxCoins}`,
      { fontSize: 24, height: 50 },
    );
    layer.add(summaryPill);

    view.tasks.forEach((task, index) => {
      const top = TASK_CARD_TOP + index * TASK_CARD_STEP;
      const centerY = top + TASK_CARD_HEIGHT / 2;
      const panel = drawPanel(this, {
        x: TASK_CARD_LEFT,
        y: top,
        width: TASK_CARD_WIDTH,
        height: TASK_CARD_HEIGHT,
        radius: 24,
        alpha: 0.97,
      });
      layer.add(panel);

      const description = this.add
        .text(TASK_CARD_LEFT + 24, top + 30, task.description, {
          fontFamily: FONT_FAMILY,
          fontSize: '27px',
          fontStyle: 'bold',
          color: COLORS.ink,
          wordWrap: { width: 470 },
        })
        .setOrigin(0, 0);
      layer.add(description);

      let progressLabel = `进度：${Math.min(task.progress, task.target)} / ${task.target}`;
      if (task.extraChainTarget !== null) {
        progressLabel = `锁链 ${Math.min(task.progress, task.target)} / ${task.target}　或　额外连锁 ${Math.min(task.extraChains, task.extraChainTarget)} / ${task.extraChainTarget}`;
      }
      const progressText = this.add
        .text(TASK_CARD_LEFT + 24, top + 100, progressLabel, {
          fontFamily: FONT_FAMILY,
          fontSize: '22px',
          color: task.completed ? '#3f7545' : COLORS.inkMuted,
        })
        .setOrigin(0, 0);
      const rewardText = this.add
        .text(TASK_CARD_LEFT + 24, top + 132, `奖励：${task.rewardCoins} 金币`, {
          fontFamily: FONT_FAMILY,
          fontSize: '19px',
          color: '#a36b26',
        })
        .setOrigin(0, 0);
      layer.add([progressText, rewardText]);

      const label = task.claimed ? '已领取' : task.completed ? '领取' : '未完成';
      const claimButton = createTextButton(this, {
        x: CLAIM_BUTTON_X,
        y: centerY,
        width: 150,
        height: 70,
        label,
        fontSize: 26,
        variant: task.completed && !task.claimed ? 'primary' : 'secondary',
        onClick: () => this.handleClaimTask(task.id),
      });
      layer.add(claimButton);
    });

    const bonusTop = BONUS_CARD_TOP;
    const bonusPanel = drawPanel(this, {
      x: TASK_CARD_LEFT,
      y: bonusTop,
      width: TASK_CARD_WIDTH,
      height: TASK_CARD_HEIGHT,
      radius: 24,
      alpha: 0.97,
      fill: 0xfff0d2,
    });
    layer.add(bonusPanel);

    const completedCount = view.tasks.filter((task) => task.completed).length;
    const bonusTitle = this.add
      .text(TASK_CARD_LEFT + 24, bonusTop + 30, `全部完成奖励：额外 ${DAILY_BONUS_COINS} 金币`, {
        fontFamily: FONT_FAMILY,
        fontSize: '27px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0, 0);
    const bonusProgress = this.add
      .text(
        TASK_CARD_LEFT + 24,
        bonusTop + 84,
        `已完成 ${completedCount} / ${view.tasks.length} 项任务`,
        {
          fontFamily: FONT_FAMILY,
          fontSize: '22px',
          color: view.allCompleted ? '#3f7545' : COLORS.inkMuted,
        },
      )
      .setOrigin(0, 0);
    const bonusNote = this.add
      .text(TASK_CARD_LEFT + 24, bonusTop + 122, `今日金币上限 ${DAILY_MAX_COINS}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '19px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0, 0);
    layer.add([bonusTitle, bonusProgress, bonusNote]);

    const bonusLabel = view.bonusClaimed ? '已领取' : view.bonusAvailable ? '领取' : '未达成';
    const bonusButton = createTextButton(this, {
      x: CLAIM_BUTTON_X,
      y: bonusTop + TASK_CARD_HEIGHT / 2,
      width: 150,
      height: 70,
      label: bonusLabel,
      fontSize: 26,
      variant: view.bonusAvailable ? 'primary' : 'secondary',
      onClick: () => this.handleClaimBonus(),
    });
    layer.add(bonusButton);

    if (this.hintText) {
      this.hintText.setText(
        this.lastHint || '在任意主线或支线关卡中完成消除即可累计任务进度',
      );
      this.hintText.setColor(this.lastHint ? '#8f5a22' : COLORS.inkMuted);
    }
  }

  private handleClaimTask(taskId: string): void {
    const result = dailyTaskSystem.claimTask(taskId);
    if (result.accepted) {
      this.lastHint = `领取成功，获得 ${result.coinsAdded} 金币`;
    } else if (result.reason === 'not-complete') {
      this.lastHint = '该任务尚未完成';
    } else if (result.reason === 'already-claimed') {
      this.lastHint = '该任务奖励已领取';
    } else if (result.reason === 'daily-cap') {
      this.lastHint = '已达今日金币上限';
    } else {
      this.lastHint = '暂不可领取';
    }
    this.renderDynamic();
  }

  private handleClaimBonus(): void {
    const result = dailyTaskSystem.claimCompletionBonus();
    if (result.accepted) {
      this.lastHint = `全部任务完成，额外获得 ${result.coinsAdded} 金币`;
    } else if (result.reason === 'bonus-not-available') {
      this.lastHint = '完成全部 3 项任务后可领取额外奖励';
    } else if (result.reason === 'already-claimed') {
      this.lastHint = '全部完成奖励已领取';
    } else {
      this.lastHint = '已达今日金币上限';
    }
    this.renderDynamic();
  }

  /** 暴露领取按钮坐标给端到端验收脚本。 */
  getClaimButtonPosition(taskId: string): { x: number; y: number } {
    if (taskId === 'bonus') {
      return { x: CLAIM_BUTTON_X, y: BONUS_CARD_TOP + TASK_CARD_HEIGHT / 2 };
    }
    const index = DAILY_TASKS.findIndex((task) => task.id === taskId);
    return {
      x: CLAIM_BUTTON_X,
      y: TASK_CARD_TOP + Math.max(0, index) * TASK_CARD_STEP + TASK_CARD_HEIGHT / 2,
    };
  }

  getDebugState(): DailySceneDebugState {
    const view = dailyTaskSystem.getState();
    return {
      date: view.date,
      coins: economySystem.getCoins(),
      claimedCoins: view.claimedCoins,
      maxCoins: view.maxCoins,
      allCompleted: view.allCompleted,
      bonusClaimed: view.bonusClaimed,
      tasks: view.tasks.map((task) => ({
        id: task.id,
        progress: task.progress,
        extraChains: task.extraChains,
        completed: task.completed,
        claimed: task.claimed,
      })),
      hint: this.lastHint,
    };
  }
}
