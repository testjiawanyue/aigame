import Phaser from 'phaser';
import {
  getCharacterConfig,
  getCollectibleConfig,
  getLevelConfig,
  getChapterConfig,
} from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { RELEASE } from '../config/release';
import { activeRunStore } from '../game/ActiveRunStore';
import {
  adRewardSystem,
  challengeSystem,
  inventorySystem,
  progressManager,
} from '../game/GameContext';
import {
  COLORS,
  FONT_FAMILY,
  createModalOverlay,
  createStarsDisplay,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
  fitTextToBox,
} from '../ui/theme';

export interface ResultSceneData {
  levelId?: number;
  status?: 'won' | 'lost';
  challengeCoinsAwarded?: number;
  adMessage?: string;
}

export interface ResultSceneDebugState {
  levelId: number;
  status: string;
  canRevive: boolean;
  canAdRevive: boolean;
  adRemainingToday: number;
  adReviveUsed: boolean;
  adPending: boolean;
  extraMoves: number;
  isChallenge: boolean;
  challengeCoinsAwarded: number;
  buttonPositions: Record<string, { x: number; y: number }>;
}

const BUTTON_START_Y = 878;
const BUTTON_STEP = 96;

type ResultButtonId = 'next' | 'ad_revive' | 'extra_moves' | 'restart' | 'return';

export class ResultScene extends Phaser.Scene {
  private levelId = 1;
  private status: 'won' | 'lost' = 'lost';
  private challengeCoinsAwarded = 0;
  private adMessage = '';
  private adPending = false;
  private buttonPositions: Record<string, { x: number; y: number }> = {};

  constructor() {
    super(SCENE_KEYS.RESULT);
  }

  init(data: ResultSceneData): void {
    this.levelId = data.levelId ?? 1;
    this.status = data.status ?? 'lost';
    this.challengeCoinsAwarded = data.challengeCoinsAwarded ?? 0;
    this.adMessage = data.adMessage ?? '';
    this.adPending = false;
    this.buttonPositions = {};
  }

  create(): void {
    const engine = activeRunStore.get();
    if (!engine || engine.level.levelId !== this.levelId) {
      this.scene.start(SCENE_KEYS.LEVEL_SELECT);
      return;
    }

    drawParchmentBackground(this);
    this.cameras.main.fadeIn(240, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;
    const won = this.status === 'won';
    const level = getLevelConfig(this.levelId);
    const chapter = level.isChallenge ? null : getChapterConfig(level.chapterId);
    const chapterName = chapter?.name ?? '支线挑战';
    const stars = won ? engine.stars : 0;
    const bestScore = level.isChallenge
      ? challengeSystem.getState(this.levelId).bestScore
      : progressManager.getBestScore(this.levelId);
    const extraMovesCount = inventorySystem.getCount('extra_moves');
    const canRevive = !won && extraMovesCount > 0 && engine.canUseItem('extra_moves');
    const adView = adRewardSystem.getView();
    const canAdRevive = !won && adRewardSystem.canUseAdForEngine(engine);

    drawPanel(this, {
      x: 58,
      y: 106,
      width: 634,
      height: 1118,
      fill: COLORS.card,
      radius: 40,
      alpha: 0.98,
    }).setDepth(0);

    this.add
      .text(centerX, 182, won ? '恭喜通关' : '挑战失败', {
        fontFamily: FONT_FAMILY,
        fontSize: '62px',
        fontStyle: 'bold',
        color: won ? '#6b3f1f' : COLORS.matchInk,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(
        centerX,
        250,
        level.isChallenge
          ? `支线 ${level.levelId} · ${level.name}`
          : `第 ${level.levelId} 关 · ${level.name}`,
        {
          fontFamily: FONT_FAMILY,
          fontSize: '30px',
          color: COLORS.inkMuted,
        },
      )
      .setOrigin(0.5);

    if (won) {
      createStarsDisplay(this, centerX, 334, stars, 66);
      this.add
        .text(centerX, 406, `${stars} 星评价`, {
          fontFamily: FONT_FAMILY,
          fontSize: '25px',
          fontStyle: 'bold',
          color: '#a36b26',
        })
        .setOrigin(0.5);
    } else {
      this.add
        .text(centerX, 346, '剩余目标未完成', {
          fontFamily: FONT_FAMILY,
          fontSize: '34px',
          fontStyle: 'bold',
          color: COLORS.matchInk,
        })
        .setOrigin(0.5);
    }

    this.add
      .text(centerX, won ? 464 : 414, `最终分数：${engine.score}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '42px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, won ? 520 : 470, `历史最高：${bestScore}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 578, '目标完成情况', {
        fontFamily: FONT_FAMILY,
        fontSize: '25px',
        fontStyle: 'bold',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    const lines: string[] = [];
    for (const target of engine.getTargetProgress()) {
      const character = getCharacterConfig(target.characterId);
      const collected = Math.min(target.collected, target.required);
      lines.push(`${character.name}：${collected} / ${target.required}${target.completed ? ' ✓' : ''}`);
    }
    for (const target of engine.getCollectibleProgress()) {
      const item = getCollectibleConfig(target.itemId);
      const collected = Math.min(target.collected, target.required);
      lines.push(`${item.name}：${collected} / ${target.required}${target.completed ? ' ✓' : ''}`);
    }

    this.add
      .text(centerX, 618, lines.join('\n'), {
        fontFamily: FONT_FAMILY,
        fontSize: lines.length > 6 ? '22px' : '27px',
        color: COLORS.ink,
        align: 'center',
        lineSpacing: lines.length > 6 ? 3 : 10,
      })
      .setOrigin(0.5, 0);

    const nextLevelId =
      won && !level.isChallenge && this.levelId < RELEASE.mainLevelLimit
        ? this.levelId + 1
        : null;
    let statusMessage: string;
    if (won) {
      statusMessage =
        nextLevelId !== null
          ? `已解锁第 ${nextLevelId} 关`
          : level.isChallenge
            ? this.challengeCoinsAwarded > 0
              ? `支线挑战完成 · 首次通关奖励 +${this.challengeCoinsAwarded} 金币`
              : '支线挑战完成 · 首次通关奖励已领取'
            : `已完成 ${RELEASE.label}`;
    } else if (this.adMessage) {
      statusMessage = this.adMessage;
    } else if (canAdRevive && canRevive) {
      statusMessage = '步数已耗尽：可选加步令，或看视频 +5 步（广告复活当局最高 1 星）';
    } else if (canAdRevive) {
      statusMessage = '步数已耗尽，可看视频 +5 步继续本局（可选，当局最高 1 星）';
    } else if (canRevive) {
      statusMessage = '步数已耗尽，可使用加步令 +5 步继续本局（当局最高 2 星）';
    } else if (extraMovesCount > 0) {
      statusMessage = '步数已耗尽，本局已使用过复活机会';
    } else {
      statusMessage = '步数已耗尽，可重新开始本关，或在商店购买加步令';
    }

    const reviveButtonCount = (canAdRevive ? 1 : 0) + (canRevive ? 1 : 0);
    const totalButtons = 2 + reviveButtonCount + (nextLevelId !== null ? 1 : 0);
    const compactButtons = totalButtons >= 4;
    const statusY = compactButtons ? 790 : 820;

    this.add
      .text(centerX, statusY, statusMessage, {
        fontFamily: FONT_FAMILY,
        fontSize: compactButtons ? '22px' : '25px',
        color: won ? '#3f7a45' : COLORS.matchInk,
        align: 'center',
        wordWrap: { width: 570 },
      })
      .setOrigin(0.5);

    const buttons: Array<{
      id: ResultButtonId;
      label: string;
      variant: 'primary' | 'secondary';
      onClick: () => void;
    }> = [];
    if (nextLevelId !== null) {
      buttons.push({
        id: 'next',
        label: '下一关',
        variant: 'primary',
        onClick: () => {
          activeRunStore.clear();
          this.scene.start(SCENE_KEYS.GAME, { levelId: nextLevelId });
        },
      });
    }
    if (canAdRevive) {
      buttons.push({
        id: 'ad_revive',
        label: `看视频 +5 步（可选，今日剩 ${adView.remainingToday} 次）`,
        variant: canRevive ? 'secondary' : 'primary',
        onClick: () => void this.handleAdRevive(),
      });
    }
    if (canRevive) {
      buttons.push({
        id: 'extra_moves',
        label: `使用加步令 +5 步（剩 ${extraMovesCount}）`,
        variant: 'primary',
        onClick: () => this.handleUseExtraMoves(),
      });
    }
    const hasPrimary = buttons.some((button) => button.variant === 'primary');
    buttons.push({
      id: 'restart',
      label: won ? '重玩本关' : '重新开始',
      variant: hasPrimary ? 'secondary' : 'primary',
      onClick: () => {
        activeRunStore.clear();
        this.scene.start(SCENE_KEYS.GAME, { levelId: this.levelId });
      },
    });
    buttons.push({
      id: 'return',
      label: level.isChallenge ? '返回挑战列表' : '返回章节地图',
      variant: 'secondary',
      onClick: () => {
        activeRunStore.clear();
        if (level.isChallenge) {
          this.scene.start(SCENE_KEYS.CHALLENGE);
        } else {
          this.scene.start(SCENE_KEYS.LEVEL_SELECT, { focusLevelId: this.levelId });
        }
      },
    });

    const startY = compactButtons ? 842 : BUTTON_START_Y;
    const step = compactButtons ? 86 : BUTTON_STEP;
    const buttonHeight = compactButtons ? 74 : 82;

    buttons.forEach((button, index) => {
      const y = startY + index * step;
      this.buttonPositions[button.id] = { x: centerX, y };
      createTextButton(this, {
        x: centerX,
        y,
        width: 470,
        height: buttonHeight,
        label: button.label,
        fontSize: button.label.length > 12 ? (compactButtons ? 22 : 25) : compactButtons ? 26 : 30,
        variant: button.variant,
        onClick: () => {
          if (!this.adPending) {
            button.onClick();
          }
        },
      });
    });

    this.add
      .text(centerX, compactButtons ? 1188 : 1204, `${chapterName} · ${level.rows}×${level.cols} 棋盘`, {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.7);
  }

  private handleUseExtraMoves(): void {
    const engine = activeRunStore.get();
    if (!engine || engine.level.levelId !== this.levelId) {
      return;
    }
    if (inventorySystem.getCount('extra_moves') <= 0) {
      return;
    }
    const result = engine.useExtraMoves();
    if (!result.accepted) {
      return;
    }
    inventorySystem.consumeItem('extra_moves');
    inventorySystem.recordUse('extra_moves');
    activeRunStore.set(engine);
    this.scene.start(SCENE_KEYS.GAME, {
      levelId: this.levelId,
      resume: true,
    });
  }

  private async handleAdRevive(): Promise<void> {
    if (this.adPending) {
      return;
    }
    const engine = activeRunStore.get();
    if (!engine || engine.level.levelId !== this.levelId) {
      return;
    }
    this.adPending = true;
    this.showAdPendingOverlay();
    const result = await adRewardSystem.watchAndRevive(engine);
    if (!this.scene.isActive()) {
      return;
    }
    if (result.accepted) {
      activeRunStore.set(engine);
      this.scene.start(SCENE_KEYS.GAME, {
        levelId: this.levelId,
        resume: true,
      });
      return;
    }
    this.adPending = false;
    this.scene.restart({
      levelId: this.levelId,
      status: 'lost',
      challengeCoinsAwarded: this.challengeCoinsAwarded,
      adMessage: `未获得复活奖励：${result.error || '广告未完整观看'}`,
    });
  }

  private showAdPendingOverlay(): void {
    const centerX = GAME_WIDTH / 2;
    createModalOverlay(this, 300);
    drawPanel(this, {
      x: 110,
      y: 480,
      width: 530,
      height: 260,
      fill: COLORS.card,
      radius: 30,
      alpha: 0.99,
    }).setDepth(301);
    this.add
      .text(centerX, 554, '激励视频播放中…', {
        fontFamily: FONT_FAMILY,
        fontSize: '34px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5)
      .setDepth(302);
    const body = this.add
      .text(centerX, 606, '请完整观看视频，收到平台完成回调后\n才会增加 5 步。', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
        align: 'center',
        lineSpacing: 6,
        wordWrap: { width: 440 },
      })
      .setOrigin(0.5, 0)
      .setDepth(302);
    fitTextToBox(body, 24, 440, 92, 16);
  }

  getDebugState(): ResultSceneDebugState {
    const engine = activeRunStore.get();
    return {
      levelId: this.levelId,
      status: this.status,
      canRevive:
        this.status === 'lost' &&
        inventorySystem.getCount('extra_moves') > 0 &&
        engine !== null &&
        engine.level.levelId === this.levelId &&
        engine.canUseItem('extra_moves'),
      canAdRevive:
        this.status === 'lost' &&
        engine !== null &&
        engine.level.levelId === this.levelId &&
        adRewardSystem.canUseAdForEngine(engine),
      adRemainingToday: adRewardSystem.getView().remainingToday,
      adReviveUsed: engine?.isAdReviveUsed() ?? false,
      adPending: this.adPending,
      extraMoves: inventorySystem.getCount('extra_moves'),
      isChallenge: getLevelConfig(this.levelId).isChallenge === true,
      challengeCoinsAwarded: this.challengeCoinsAwarded,
      buttonPositions: Object.fromEntries(
        Object.entries(this.buttonPositions).map(([key, value]) => [key, { ...value }]),
      ),
    };
  }

  getButtonPosition(idOrLabel: string): { x: number; y: number } | null {
    if (this.buttonPositions[idOrLabel]) {
      return { ...this.buttonPositions[idOrLabel] };
    }
    return null;
  }
}
