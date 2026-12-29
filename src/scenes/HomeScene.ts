import Phaser from 'phaser';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { HOME_PREVIEW_ROWS } from '../config/homePreview';
import { progressManager } from '../game/ProgressManager';
import { COLORS, FONT_FAMILY, createTextButton, drawParchmentBackground } from '../ui/theme';

export class HomeScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.HOME);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(260, 249, 239, 217);

    const centerX = GAME_WIDTH / 2;

    this.createBadge(centerX, 108, '国风 · 休闲 · 三消');

    this.add
      .text(centerX + 4, 218, '历史人物三消', {
        fontFamily: FONT_FAMILY,
        fontSize: '88px',
        fontStyle: 'bold',
        color: '#6f3b23',
      })
      .setOrigin(0.5)
      .setAlpha(0.22);

    this.add
      .text(centerX, 212, '历史人物三消', {
        fontFamily: FONT_FAMILY,
        fontSize: '88px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 8,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 306, '交换人物 · 连成三消 · 收集通关', {
        fontFamily: FONT_FAMILY,
        fontSize: '29px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.drawPreviewBoard(centerX, 586);

    createTextButton(this, {
      x: centerX,
      y: 916,
      width: 520,
      label: '开始游戏',
      onClick: () =>
        this.scene.start(SCENE_KEYS.GAME, { levelId: progressManager.getResumeLevelId() }),
    });

    createTextButton(this, {
      x: centerX,
      y: 1042,
      width: 520,
      label: '关卡选择',
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.LEVEL_SELECT),
    });

    this.add
      .text(centerX, 1244, '历史人物三消 · MVP V0.1', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.75);
  }

  private createBadge(centerX: number, y: number, label: string): void {
    const width = 316;
    const height = 54;
    const badge = this.add.graphics();
    badge.fillStyle(COLORS.primary, 0.1);
    badge.fillRoundedRect(centerX - width / 2, y - height / 2, width, height, height / 2);
    badge.lineStyle(2, COLORS.primary, 0.3);
    badge.strokeRoundedRect(centerX - width / 2, y - height / 2, width, height, height / 2);

    this.add
      .text(centerX, y - 1, label, {
        fontFamily: FONT_FAMILY,
        fontSize: '25px',
        fontStyle: 'bold',
        color: '#9c3a29',
      })
      .setOrigin(0.5);
  }

  private drawPreviewBoard(centerX: number, centerY: number): void {
    const boardSize = 432;
    const left = centerX - boardSize / 2;
    const top = centerY - boardSize / 2;

    const board = this.add.graphics();
    board.fillStyle(COLORS.boardShadow, 0.26);
    board.fillRoundedRect(left + 6, top + 14, boardSize, boardSize, 42);
    board.fillStyle(COLORS.board, 1);
    board.fillRoundedRect(left, top, boardSize, boardSize, 42);
    board.lineStyle(6, COLORS.gold, 0.92);
    board.strokeRoundedRect(left, top, boardSize, boardSize, 42);
    board.fillStyle(COLORS.boardInner, 1);
    board.fillRoundedRect(left + 16, top + 16, boardSize - 32, boardSize - 32, 30);

    const tileSize = 104;
    const gap = 16;
    const total = tileSize * 3 + gap * 2;
    const firstX = centerX - total / 2 + tileSize / 2;
    const firstY = centerY - total / 2 + tileSize / 2;

    HOME_PREVIEW_ROWS.forEach((row, rowIndex) => {
      row.forEach((character, columnIndex) => {
        const tileX = firstX + columnIndex * (tileSize + gap);
        const tileY = firstY + rowIndex * (tileSize + gap);
        const tile = this.add.graphics();
        tile.fillStyle(COLORS.tile, 1);
        tile.fillRoundedRect(tileX - tileSize / 2, tileY - tileSize / 2, tileSize, tileSize, 20);
        tile.lineStyle(3, COLORS.tileBorder, 1);
        tile.strokeRoundedRect(tileX - tileSize / 2, tileY - tileSize / 2, tileSize, tileSize, 20);

        this.add
          .text(tileX, tileY - 2, character, {
            fontFamily: FONT_FAMILY,
            fontSize: '56px',
            fontStyle: 'bold',
            color: COLORS.ink,
          })
          .setOrigin(0.5);
      });
    });
  }
}