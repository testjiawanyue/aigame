import Phaser from 'phaser';
import { LEVELS, getCharacterConfig } from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { progressManager } from '../game/ProgressManager';
import type { LevelConfig } from '../types/game';
import { COLORS, FONT_FAMILY, createTextButton, drawParchmentBackground } from '../ui/theme';

const CARD_WIDTH = 650;
const CARD_HEIGHT = 206;
const CARD_LEFT = 50;
const CARD_TOPS = [220, 446, 672];

export class LevelScene extends Phaser.Scene {
  private hintText!: Phaser.GameObjects.Text;

  constructor() {
    super(SCENE_KEYS.LEVEL_SELECT);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(240, 249, 239, 217);

    const centerX = GAME_WIDTH / 2;

    this.add
      .text(centerX, 88, '关卡选择', {
        fontFamily: FONT_FAMILY,
        fontSize: '62px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 154, '选择关卡，完成指定人物收集目标', {
        fontFamily: FONT_FAMILY,
        fontSize: '26px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.hintText = this.add
      .text(centerX, 938, '通关后自动解锁下一关', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    LEVELS.forEach((level, index) => {
      this.createLevelCard(level, CARD_TOPS[index] ?? 220 + index * 226);
    });

    createTextButton(this, {
      x: centerX,
      y: 1082,
      width: 380,
      height: 88,
      label: '返回首页',
      fontSize: 32,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1228, '历史人物三消 · 关卡列表', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
  }

  private createLevelCard(level: LevelConfig, top: number): void {
    const unlocked = progressManager.isLevelUnlocked(level.levelId);
    const completed = progressManager.isCompleted(level.levelId);
    const bestScore = progressManager.getBestScore(level.levelId);
    const halfWidth = CARD_WIDTH / 2;
    const halfHeight = CARD_HEIGHT / 2;
    const container = this.add.container(CARD_LEFT + halfWidth, top + halfHeight);

    const shadow = this.add.rectangle(
      0,
      7,
      CARD_WIDTH,
      CARD_HEIGHT,
      COLORS.boardShadow,
      0.16,
    );
    const background = this.add.rectangle(
      0,
      0,
      CARD_WIDTH,
      CARD_HEIGHT,
      unlocked ? COLORS.card : 0xeadcc3,
      unlocked ? 0.98 : 0.9,
    );
    background.setStrokeStyle(3, unlocked ? COLORS.gold : 0xbca98d, unlocked ? 0.8 : 0.6);

    const badge = this.add.graphics();
    badge.fillStyle(unlocked ? COLORS.primary : 0x9b8d7b, unlocked ? 0.94 : 0.55);
    badge.fillRoundedRect(-295, -43, 86, 86, 24);
    badge.lineStyle(2, unlocked ? COLORS.primaryBorder : 0xbca98d, 0.8);
    badge.strokeRoundedRect(-295, -43, 86, 86, 24);

    const levelNumber = this.add
      .text(-252, -1, String(level.levelId), {
        fontFamily: FONT_FAMILY,
        fontSize: '46px',
        fontStyle: 'bold',
        color: unlocked ? COLORS.white : '#e7dccb',
      })
      .setOrigin(0.5);

    const title = this.add
      .text(-190, -62, `第 ${level.levelId} 关 · ${level.name}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '30px',
        fontStyle: 'bold',
        color: unlocked ? COLORS.ink : '#8b7a65',
      })
      .setOrigin(0, 0.5);

    const targetSummary = level.targets
      .map((target) => `${getCharacterConfig(target.characterId).name} ×${target.count}`)
      .join('  ');
    const targetText = this.add
      .text(-190, -14, `目标：${targetSummary}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: unlocked ? COLORS.inkMuted : '#998a77',
      })
      .setOrigin(0, 0.5);

    const movesText = this.add
      .text(
        -190,
        34,
        `步数 ${level.moves} · 最高分 ${bestScore > 0 ? bestScore : '—'}`,
        {
          fontFamily: FONT_FAMILY,
          fontSize: '23px',
          color: unlocked ? COLORS.inkMuted : '#998a77',
        },
      )
      .setOrigin(0, 0.5);

    const statusLabel = !unlocked ? '未解锁' : completed ? '已通关' : '可挑战';
    const statusFill = !unlocked ? 0xcabba2 : completed ? 0x5d8a5a : 0xd9a24e;
    const statusColor = !unlocked ? '#746651' : completed ? COLORS.white : '#4a2c16';
    const statusBackground = this.add
      .rectangle(halfWidth - 68, -halfHeight + 40, 102, 38, statusFill, 0.95)
      .setStrokeStyle(2, unlocked ? COLORS.gold : 0xbca98d, 0.65);
    const statusText = this.add
      .text(halfWidth - 68, -halfHeight + 39, statusLabel, {
        fontFamily: FONT_FAMILY,
        fontSize: '20px',
        fontStyle: 'bold',
        color: statusColor,
      })
      .setOrigin(0.5);

    container.add([
      shadow,
      background,
      badge,
      levelNumber,
      title,
      targetText,
      movesText,
      statusBackground,
      statusText,
    ]);

    if (!unlocked) {
      const lockNote = this.add
        .text(-190, 72, `完成第 ${level.levelId - 1} 关后解锁`, {
          fontFamily: FONT_FAMILY,
          fontSize: '20px',
          color: '#8f7c65',
        })
        .setOrigin(0, 0.5);
      container.add(lockNote);
      container.setAlpha(0.88);
    }

    const hitZone = this.add
      .zone(0, 0, CARD_WIDTH, CARD_HEIGHT)
      .setInteractive({ useHandCursor: unlocked });
    container.add(hitZone);

    let pressed = false;
    const resetScale = (): void => {
      pressed = false;
      container.setScale(1);
    };

    hitZone.on('pointerover', () => {
      if (unlocked) {
        container.setScale(1.015);
      }
    });

    hitZone.on('pointerout', () => {
      resetScale();
    });

    hitZone.on('pointerdown', () => {
      pressed = true;
      container.setScale(0.985);
    });

    hitZone.on('pointerup', () => {
      if (!pressed) {
        return;
      }
      resetScale();

      if (!unlocked) {
        this.hintText.setText(`完成第 ${level.levelId - 1} 关后解锁第 ${level.levelId} 关`);
        this.hintText.setColor(COLORS.matchInk);
        return;
      }

      this.scene.start(SCENE_KEYS.GAME, { levelId: level.levelId });
    });
  }
}
