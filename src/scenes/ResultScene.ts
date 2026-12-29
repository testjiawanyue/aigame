import Phaser from 'phaser';
import { getCharacterConfig, getLevelConfig } from '../config';
import { GAME_HEIGHT, GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import type { TargetProgress } from '../game/LevelManager';
import { progressManager } from '../game/ProgressManager';
import { COLORS, FONT_FAMILY, createTextButton, drawParchmentBackground } from '../ui/theme';

export interface ResultSceneData {
  levelId?: number;
  status?: 'won' | 'lost';
  score?: number;
  targets?: TargetProgress[];
}

export class ResultScene extends Phaser.Scene {
  private levelId = 1;
  private status: 'won' | 'lost' = 'lost';
  private score = 0;
  private targets: TargetProgress[] = [];

  constructor() {
    super(SCENE_KEYS.RESULT);
  }

  init(data: ResultSceneData): void {
    this.levelId = data.levelId ?? 1;
    this.status = data.status ?? 'lost';
    this.score = data.score ?? 0;
    this.targets = data.targets ?? [];
  }

  create(): void {
    if (!this.levelId || this.targets.length === 0) {
      this.scene.start(SCENE_KEYS.LEVEL_SELECT);
      return;
    }

    drawParchmentBackground(this);
    this.cameras.main.fadeIn(240, 249, 239, 217);

    const won = this.status === 'won';
    const level = getLevelConfig(this.levelId);

    // 结算时写入本局进度：胜利解锁下一关，并记录本关最高分。
    progressManager.recordResult(this.levelId, this.score, won);

    const centerX = GAME_WIDTH / 2;

    const panel = this.add.graphics();
    panel.fillStyle(COLORS.boardShadow, 0.18);
    panel.fillRoundedRect(76, 132, 610, 1010, 40);
    panel.fillStyle(COLORS.card, 0.97);
    panel.fillRoundedRect(70, 122, 610, 1010, 40);
    panel.lineStyle(4, won ? COLORS.gold : 0xb98570, 0.85);
    panel.strokeRoundedRect(70, 122, 610, 1010, 40);

    this.add
      .text(centerX, 196, won ? '恭喜通关' : '挑战失败', {
        fontFamily: FONT_FAMILY,
        fontSize: '64px',
        fontStyle: 'bold',
        color: won ? '#6b3f1f' : COLORS.matchInk,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 274, `第 ${level.levelId} 关 · ${level.name}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '30px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 374, `${won ? '最终分数' : '当前分数'}：${this.score}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '44px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 456, '收集目标完成情况', {
        fontFamily: FONT_FAMILY,
        fontSize: '26px',
        fontStyle: 'bold',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    const targetLines = this.targets
      .map((target) => {
        const character = getCharacterConfig(target.characterId);
        const collected = Math.min(target.collected, target.required);
        const statusLabel = target.completed ? '已完成' : '未完成';
        return `${character.name}：${collected} / ${target.required} · ${statusLabel}`;
      })
      .join('\n');

    this.add
      .text(centerX, 536, targetLines, {
        fontFamily: FONT_FAMILY,
        fontSize: '30px',
        color: COLORS.ink,
        align: 'center',
        lineSpacing: 16,
      })
      .setOrigin(0.5, 0);

    const nextLevelId = progressManager.getNextLevelId(this.levelId);
    const hasNextLevel = won && nextLevelId !== null;
    const statusMessage = won
      ? hasNextLevel
        ? `已解锁第 ${nextLevelId} 关`
        : '已通关全部关卡，感谢游玩！'
      : '步数已耗尽，再试一次吧';

    this.add
      .text(centerX, 690, statusMessage, {
        fontFamily: FONT_FAMILY,
        fontSize: '28px',
        color: won ? '#3f7a45' : COLORS.matchInk,
      })
      .setOrigin(0.5);

    const buttons: Array<{
      label: string;
      variant: 'primary' | 'secondary';
      onClick: () => void;
    }> = [];

    if (hasNextLevel && nextLevelId !== null) {
      buttons.push({
        label: '下一关',
        variant: 'primary',
        onClick: () => this.scene.start(SCENE_KEYS.GAME, { levelId: nextLevelId }),
      });
    }

    buttons.push({
      label: won ? '重玩本关' : '重新开始',
      variant: hasNextLevel ? 'secondary' : 'primary',
      onClick: () => this.scene.start(SCENE_KEYS.GAME, { levelId: this.levelId }),
    });

    buttons.push({
      label: '返回关卡列表',
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.LEVEL_SELECT),
    });

    let buttonY = hasNextLevel ? 804 : 842;
    for (const button of buttons) {
      createTextButton(this, {
        x: centerX,
        y: buttonY,
        width: 430,
        height: 88,
        label: button.label,
        variant: button.variant,
        fontSize: 32,
        onClick: button.onClick,
      });
      buttonY += 108;
    }

    this.add
      .text(centerX, GAME_HEIGHT - 72, '历史人物三消 · 关卡结算', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
  }
}
