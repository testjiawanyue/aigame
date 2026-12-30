import Phaser from 'phaser';
import {
  getCharacterConfig,
  getCollectibleConfig,
  getItemConfig,
  getLevelConfig,
} from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { activeRunStore } from '../game/ActiveRunStore';
import { GameEngine, type TurnSummary } from '../game/engine/GameEngine';
import { areAdjacent, positionKey } from '../game/engine/MatchEngine';
import { createRandomSeed } from '../game/engine/random';
import {
  achievementSystem,
  challengeSystem,
  dailyTaskSystem,
  economySystem,
  inventorySystem,
  progressManager,
} from '../game/GameContext';
import { playTone } from '../services/AudioService';
import type {
  BoardPosition,
  CharacterConfig,
  CollectibleId,
  EngineBoard,
  EngineTile,
  ItemId,
  LevelConfig,
  ObstacleType,
  SpecialKind,
} from '../types/game';
import {
  COLORS,
  FONT_FAMILY,
  createModalOverlay,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
  fitTextToBox,
} from '../ui/theme';

const FRAME_LEFT = 38;
const FRAME_TOP = 274;
const FRAME_SIZE = 674;
const FRAME_PADDING = 18;
const TILE_GAP = 6;
const PAUSE_DEPTH = 200;
const TUTORIAL_DEPTH = 260;

interface CharacterTileStyle {
  border: number;
  fill: number;
}

const characterTileStyleCache = new Map<string, CharacterTileStyle>();

function getCharacterTileStyle(character: CharacterConfig): CharacterTileStyle {
  const cached = characterTileStyleCache.get(character.id);
  if (cached) {
    return cached;
  }
  const normalizedColor = /^#[0-9a-f]{6}$/i.test(character.tileColor)
    ? character.tileColor
    : '#b98550';
  const color = Phaser.Display.Color.HexStringToColor(normalizedColor);
  const fill = Phaser.Display.Color.GetColor(
    Math.round(255 * 0.8 + color.red * 0.2),
    Math.round(255 * 0.8 + color.green * 0.2),
    Math.round(255 * 0.8 + color.blue * 0.2),
  );
  const style = { border: color.color, fill };
  characterTileStyleCache.set(character.id, style);
  return style;
}

interface GameSceneData {
  levelId?: number;
  resume?: boolean;
}

interface TileLayout {
  tileSize: number;
  gridLeft: number;
  gridTop: number;
}

interface DebugState {
  levelId: number;
  rows: number;
  cols: number;
  moves: number;
  score: number;
  status: string;
  stars: number;
  tileSize: number;
  gridLeft: number;
  gridTop: number;
  selected: BoardPosition | null;
  tutorialOpen: boolean;
  paused: boolean;
  usedItems: ItemId[];
  adReviveUsed: boolean;
  starCap: number;
  hammerMode: boolean;
  inventory: Record<ItemId, number>;
  board: EngineBoard;
}

export class GameScene extends Phaser.Scene {
  private levelId = 1;
  private level!: LevelConfig;
  private engine!: GameEngine;
  private layout!: TileLayout;
  private boardLayer!: Phaser.GameObjects.Container;
  private targetLayer!: Phaser.GameObjects.Container;
  private movesText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private selectedPosition: BoardPosition | null = null;
  private hintPositions = new Set<string>();
  private pauseObjects: Phaser.GameObjects.GameObject[] = [];
  private helpObjects: Phaser.GameObjects.GameObject[] = [];
  private tutorialObjects: Phaser.GameObjects.GameObject[] = [];
  private isResolving = false;
  private isPaused = false;
  private isTutorialOpen = false;
  private isHelpOpen = false;
  private itemButtons: Partial<Record<ItemId, Phaser.GameObjects.Container>> = {};
  private isHammerMode = false;

  constructor() {
    super(SCENE_KEYS.GAME);
  }

  init(data: GameSceneData): void {
    this.levelId = data.levelId ?? 1;
    this.selectedPosition = null;
    this.hintPositions = new Set();
    this.pauseObjects = [];
    this.helpObjects = [];
    this.tutorialObjects = [];
    this.isResolving = false;
    this.isPaused = false;
    this.isTutorialOpen = false;
    this.isHelpOpen = false;
    this.itemButtons = {};
    this.isHammerMode = false;
    this.level = getLevelConfig(this.levelId);
    const resume = data.resume === true;
    if (resume) {
      const stored = activeRunStore.get();
      this.engine = stored && stored.level.levelId === this.levelId
        ? stored
        : new GameEngine(this.level, { seed: createRandomSeed() });
    } else {
      activeRunStore.clear();
      this.engine = new GameEngine(this.level, { seed: createRandomSeed() });
    }
  }

  create(): void {
    if (!this.engine) {
      this.scene.start(SCENE_KEYS.LEVEL_SELECT);
      return;
    }
    if (
      !progressManager.isLevelUnlocked(this.levelId) &&
      this.engine.status === 'playing' &&
      activeRunStore.get() !== this.engine
    ) {
      this.scene.start(SCENE_KEYS.LEVEL_SELECT);
      return;
    }

    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    this.layout = this.calculateLayout();
    this.createHeader();
    this.createStats();
    this.createTargetPanel();
    this.drawBoardFrame();
    this.boardLayer = this.add.container(0, 0);
    this.createBottomControls();
    this.renderBoard();
    this.refreshTargets();
    this.updateHud();
    this.setHint(this.initialHint(), COLORS.inkMuted);

    if (this.level.tutorial?.length && this.engine.status === 'playing') {
      this.showTutorialIfNeeded();
    }
  }

  private calculateLayout(): TileLayout {
    const cols = this.level.cols;
    const rows = this.level.rows;
    const maxFromWidth = Math.floor(
      (FRAME_SIZE - FRAME_PADDING * 2 - TILE_GAP * (cols - 1)) / cols,
    );
    const maxFromHeight = Math.floor(
      (FRAME_SIZE - FRAME_PADDING * 2 - TILE_GAP * (rows - 1)) / rows,
    );
    const tileSize = Math.min(96, Math.max(50, maxFromWidth), Math.max(50, maxFromHeight));
    const totalWidth = tileSize * cols + TILE_GAP * (cols - 1);
    const totalHeight = tileSize * rows + TILE_GAP * (rows - 1);
    return {
      tileSize,
      gridLeft: FRAME_LEFT + (FRAME_SIZE - totalWidth) / 2,
      gridTop: FRAME_TOP + (FRAME_SIZE - totalHeight) / 2,
    };
  }

  private createHeader(): void {
    const centerX = GAME_WIDTH / 2;
    createTextButton(this, {
      x: 70,
      y: 58,
      width: 88,
      height: 62,
      label: '‹',
      fontSize: 44,
      variant: 'secondary',
      onClick: () => this.openPauseMenu(),
    });

    this.add
      .text(centerX, 54, `第 ${this.level.levelId} 关 · ${this.level.name}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '36px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: 680,
      y: 58,
      width: 88,
      height: 62,
      label: 'Ⅱ',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.openPauseMenu(),
    });
  }

  private createStats(): void {
    this.movesText = this.createStatChip(140, 124, '剩余步数', 230);
    this.scoreText = this.createStatChip(395, 124, '当前分数', 260);
  }

  private createStatChip(
    centerX: number,
    centerY: number,
    label: string,
    width: number,
  ): Phaser.GameObjects.Text {
    const height = 72;
    const left = centerX - width / 2;
    const top = centerY - height / 2;
    const chip = this.add.graphics();
    chip.fillStyle(COLORS.boardShadow, 0.14);
    chip.fillRoundedRect(left + 4, top + 6, width, height, 22);
    chip.fillStyle(COLORS.card, 0.97);
    chip.fillRoundedRect(left, top, width, height, 22);
    chip.lineStyle(3, COLORS.gold, 0.6);
    chip.strokeRoundedRect(left, top, width, height, 22);

    this.add
      .text(left + 22, centerY, label, {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0, 0.5);

    return this.add
      .text(left + width - 24, centerY - 2, '0', {
        fontFamily: FONT_FAMILY,
        fontSize: '34px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(1, 0.5);
  }

  private createTargetPanel(): void {
    drawPanel(this, {
      x: 34,
      y: 168,
      width: 682,
      height: 94,
      fill: COLORS.card,
      radius: 24,
      alpha: 0.95,
    });
    this.targetLayer = this.add.container(0, 0);
  }

  private drawBoardFrame(): void {
    const frame = this.add.graphics();
    frame.fillStyle(COLORS.boardShadow, 0.26);
    frame.fillRoundedRect(FRAME_LEFT + 5, FRAME_TOP + 11, FRAME_SIZE, FRAME_SIZE, 38);
    frame.fillStyle(COLORS.board, 1);
    frame.fillRoundedRect(FRAME_LEFT, FRAME_TOP, FRAME_SIZE, FRAME_SIZE, 38);
    frame.lineStyle(6, COLORS.gold, 0.92);
    frame.strokeRoundedRect(FRAME_LEFT, FRAME_TOP, FRAME_SIZE, FRAME_SIZE, 38);
    frame.fillStyle(COLORS.boardInner, 1);
    frame.fillRoundedRect(
      FRAME_LEFT + 12,
      FRAME_TOP + 12,
      FRAME_SIZE - 24,
      FRAME_SIZE - 24,
      30,
    );
  }

  private createBottomControls(): void {
    this.hintText = this.add
      .text(GAME_WIDTH / 2, 978, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
        align: 'center',
        wordWrap: { width: 650 },
      })
      .setOrigin(0.5);

    const itemOrder: ItemId[] = ['hammer', 'shuffle', 'extra_moves'];
    const itemCenters: Record<ItemId, number> = { hammer: 140, shuffle: 375, extra_moves: 610 };
    this.itemButtons = {};
    itemOrder.forEach((itemId) => {
      const button = createTextButton(this, {
        x: itemCenters[itemId],
        y: 1046,
        width: 206,
        height: 76,
        label: this.itemButtonLabel(itemId),
        fontSize: 25,
        variant: 'secondary',
        onClick: () => this.handleItemTap(itemId),
      });
      this.itemButtons[itemId] = button;
    });
    this.refreshItemButtons();

    createTextButton(this, {
      x: 182,
      y: 1138,
      width: 286,
      height: 80,
      label: '提示一步',
      fontSize: 29,
      variant: 'secondary',
      onClick: () => this.showHint(),
    });

    createTextButton(this, {
      x: 568,
      y: 1138,
      width: 286,
      height: 80,
      label: '暂停 / 规则',
      fontSize: 27,
      variant: 'secondary',
      onClick: () => this.openPauseMenu(),
    });

    this.add
      .text(GAME_WIDTH / 2, 1242, `随机种子 ${this.engine.seed}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '18px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.58);
  }

  private itemButtonLabel(itemId: ItemId): string {
    const item = getItemConfig(itemId);
    const count = inventorySystem.getCount(itemId);
    const used = this.engine.getUsedItems().includes(itemId);
    return `${item.name}×${count}${used ? ' ✓' : ''}`;
  }

  private refreshItemButtons(): void {
    const order: ItemId[] = ['hammer', 'shuffle', 'extra_moves'];
    for (const itemId of order) {
      const button = this.itemButtons[itemId];
      if (!button) {
        continue;
      }
      const label = this.itemButtonLabel(itemId);
      for (const child of button.list) {
        if (child instanceof Phaser.GameObjects.Text) {
          child.setText(label);
        }
      }
      const count = inventorySystem.getCount(itemId);
      const used = this.engine.getUsedItems().includes(itemId);
      const unavailable =
        count <= 0 ||
        used ||
        (itemId === 'extra_moves' && this.engine.status === 'playing');
      button.setAlpha(unavailable ? 0.62 : 1);
    }
  }

  private handleItemTap(itemId: ItemId): void {
    if (this.isResolving || this.isPaused || this.isTutorialOpen || this.isHelpOpen) {
      return;
    }
    const item = getItemConfig(itemId);
    if (itemId === 'extra_moves') {
      playTone('invalid');
      this.setHint('加步令只能在挑战失败后的结算页使用', COLORS.matchInk);
      return;
    }
    const count = inventorySystem.getCount(itemId);
    if (count <= 0) {
      playTone('invalid');
      this.setHint(`背包中没有${item.name}，可在商店购买`, COLORS.matchInk);
      return;
    }
    if (!this.engine.canUseItem(itemId)) {
      playTone('invalid');
      this.setHint(`本局已使用过${item.name}，每局只能使用一次`, COLORS.matchInk);
      return;
    }
    if (itemId === 'hammer') {
      this.toggleHammerMode();
      return;
    }

    const result = this.engine.useShuffle();
    if (!result.accepted) {
      playTone('invalid');
      this.setHint('当前无法使用洗牌', COLORS.matchInk);
      return;
    }
    this.consumeItemUse('shuffle');
    this.isHammerMode = false;
    this.selectedPosition = null;
    this.hintPositions.clear();
    this.renderBoard(true);
    this.refreshTargets();
    this.updateHud();
    this.refreshItemButtons();
    playTone('shuffle');
    this.setHint('已使用洗牌重排棋盘，不消耗步数', '#8f5a22');
  }

  private toggleHammerMode(): void {
    this.isHammerMode = !this.isHammerMode;
    this.selectedPosition = null;
    this.hintPositions.clear();
    this.renderBoard();
    playTone('select');
    if (this.isHammerMode) {
      this.setHint('锤子已就绪：点击任意格子敲除（不消耗步数），再次点击可取消', '#8f5a22');
    } else {
      this.setHint(this.initialHint(), COLORS.inkMuted);
    }
  }

  private applyHammer(position: BoardPosition): void {
    const result = this.engine.useHammer(position);
    if (!result.accepted) {
      this.isHammerMode = false;
      this.renderBoard();
      playTone('invalid');
      this.setHint('该位置无法使用锤子', COLORS.matchInk);
      return;
    }
    this.isHammerMode = false;
    this.isResolving = true;
    this.consumeItemUse('hammer');
    this.recordActionProgress(result.summary);
    this.renderBoard(true);
    this.refreshTargets();
    this.updateHud();
    this.refreshItemButtons();
    playTone('special');
    this.setHint(
      result.summary && result.summary.scoreGained > 0
        ? `锤子生效，获得 ${result.summary.scoreGained} 分`
        : '锤子已敲除目标格（不消耗步数）',
      '#8f5a22',
    );
    this.time.delayedCall(210, () => {
      if (this.engine.status !== 'playing') {
        this.finishRun();
        return;
      }
      this.isResolving = false;
    });
  }

  private consumeItemUse(itemId: ItemId): void {
    inventorySystem.consumeItem(itemId);
    inventorySystem.recordUse(itemId);
  }

  private recordActionProgress(summary: TurnSummary | null): void {
    if (!summary) {
      return;
    }
    dailyTaskSystem.recordGameplay({
      levelId: this.levelId,
      won: false,
      removedCharacters: summary.removedCount,
      chainsBroken: summary.chainsBroken,
      extraChains: summary.extraChains,
    });
    achievementSystem.recordCombat({
      locksBroken: summary.chainsBroken,
      maxRounds: summary.rounds,
    });
  }

  private refreshTargets(): void {
    this.targetLayer.removeAll(true);
    const slots: Array<{
      kind: 'character' | 'collectible';
      id: string;
      name: string;
      collected: number;
      required: number;
      completed: boolean;
      glyph?: string;
    }> = [
      ...this.engine.getTargetProgress().map((target) => ({
        kind: 'character' as const,
        id: target.characterId,
        name: getCharacterConfig(target.characterId).name,
        collected: target.collected,
        required: target.required,
        completed: target.completed,
      })),
      ...this.engine.getCollectibleProgress().map((target) => ({
        kind: 'collectible' as const,
        id: target.itemId,
        name: getCollectibleConfig(target.itemId).name,
        collected: target.collected,
        required: target.required,
        completed: target.completed,
        glyph: getCollectibleConfig(target.itemId).glyph,
      })),
    ];
    const slotsPerRow = slots.length > 5 ? Math.ceil(slots.length / 2) : slots.length;
    const rowCount = slots.length > 5 ? 2 : 1;
    const slotWidth = Math.min(112, 648 / Math.max(1, slotsPerRow));

    slots.forEach((slot, index) => {
      const row = rowCount === 1 ? 0 : Math.floor(index / slotsPerRow);
      const column = rowCount === 1 ? index : index % slotsPerRow;
      const totalInRow = rowCount === 1 ? slots.length : Math.min(slotsPerRow, slots.length - row * slotsPerRow);
      const x = GAME_WIDTH / 2 + (column - (totalInRow - 1) / 2) * slotWidth;
      const y = rowCount === 1 ? 214 : row === 0 ? 196 : 236;

      if (rowCount === 1) {
        const name = this.add
          .text(x, y - 25, slot.name, {
            fontFamily: FONT_FAMILY,
            fontSize: '16px',
            color: slot.completed ? '#3f7545' : COLORS.inkMuted,
            align: 'center',
          })
          .setOrigin(0.5);
        this.targetLayer.add(name);
      }

      if (slot.kind === 'character') {
        const style = getCharacterTileStyle(getCharacterConfig(slot.id));
        const ring = this.add
          .circle(x, y, 21, style.fill, 1)
          .setStrokeStyle(3, style.border, 0.96);
        const image = this.add.image(x, y, slot.id).setDisplaySize(32, 32);
        this.targetLayer.add([ring, image]);
      } else {
        const circle = this.add.circle(x, y, 18, 0xe8bd67, 1).setStrokeStyle(2, 0xb47a2f, 0.9);
        const glyph = this.add
          .text(x, y - 1, slot.glyph ?? '物', {
            fontFamily: FONT_FAMILY,
            fontSize: '19px',
            fontStyle: 'bold',
            color: '#5d371b',
          })
          .setOrigin(0.5);
        this.targetLayer.add([circle, glyph]);
      }

      const progress = this.add
        .text(x, y + 25, `${Math.min(slot.collected, slot.required)}/${slot.required}${slot.completed ? ' ✓' : ''}`, {
          fontFamily: FONT_FAMILY,
          fontSize: '16px',
          fontStyle: 'bold',
          color: slot.completed ? '#3f7545' : COLORS.ink,
          stroke: '#fff8e7',
          strokeThickness: 2,
        })
        .setOrigin(0.5);
      this.targetLayer.add(progress);
    });
  }

  private renderBoard(animate = false): void {
    this.boardLayer.removeAll(true);
    const board = this.engine.getBoard();
    board.forEach((row, rowIndex) => {
      row.forEach((tile, columnIndex) => {
        if (!tile) {
          return;
        }
        const center = this.getCellCenter(rowIndex, columnIndex);
        const container = this.createTileView(tile, rowIndex, columnIndex);
        container.setPosition(center.x, center.y);
        this.boardLayer.add(container);
        if (animate) {
          const targetY = center.y;
          container.y = targetY - 9;
          container.setAlpha(0.72);
          this.tweens.add({
            targets: container,
            y: targetY,
            alpha: 1,
            duration: 170,
            ease: 'Cubic.easeOut',
          });
        }
      });
    });
  }

  private createTileView(
    tile: EngineTile,
    row: number,
    column: number,
  ): Phaser.GameObjects.Container {
    const size = this.layout.tileSize;
    const key = positionKey(row, column);
    const selected =
      this.selectedPosition?.row === row && this.selectedPosition?.column === column;
    const hinted = this.hintPositions.has(key);
    const characterStyle = getCharacterTileStyle(getCharacterConfig(tile.characterId));
    const container = this.add.container(0, 0);
    const tileRadius = Math.max(10, size * 0.16);

    const background = this.add.graphics();
    background.fillStyle(selected ? COLORS.tileSelected : characterStyle.fill, 1);
    background.fillRoundedRect(-size / 2 + 1, -size / 2 + 1, size - 2, size - 2, tileRadius);
    background.lineStyle(
      selected || hinted || this.isHammerMode ? 4 : Math.max(3, Math.round(size * 0.042)),
      selected
        ? COLORS.tileSelectedBorder
        : hinted
          ? 0x4b9b6d
          : this.isHammerMode
            ? 0xc9612f
            : characterStyle.border,
      selected || hinted ? 0.98 : this.isHammerMode ? 0.78 : 0.94,
    );
    background.strokeRoundedRect(-size / 2 + 1, -size / 2 + 1, size - 2, size - 2, tileRadius);
    container.add(background);

    if (tile.special) {
      const specialGraphics = this.add.graphics();
      specialGraphics.fillStyle(0xf4cc77, 0.24);
      specialGraphics.fillRoundedRect(-size / 2 + 4, -size / 2 + 4, size - 8, size - 8, Math.max(8, size * 0.14));
      specialGraphics.lineStyle(3, 0xd39631, 0.95);
      if (tile.special === 'tiger_h') {
        specialGraphics.lineBetween(-size / 2 + 10, 0, size / 2 - 10, 0);
      } else if (tile.special === 'tiger_v') {
        specialGraphics.lineBetween(0, -size / 2 + 10, 0, size / 2 - 10);
      } else if (tile.special === 'jade') {
        specialGraphics.strokeCircle(0, 0, size * 0.36);
      } else {
        specialGraphics.lineBetween(-size / 2 + 10, 0, size / 2 - 10, 0);
        specialGraphics.lineBetween(0, -size / 2 + 10, 0, size / 2 - 10);
      }
      container.add(specialGraphics);
    }

    const avatar = this.add
      .image(0, -1, tile.characterId)
      .setDisplaySize(size - 14, size - 14);
    if (tile.obstacle?.type === 'seal') {
      avatar.setAlpha(0.72);
    }
    container.add(avatar);

    // 人物专属内描边始终保留，避免选中、提示或障碍状态遮住人物识别色。
    const identityFrame = this.add.graphics();
    const frameInset = Math.max(5, Math.round(size * 0.075));
    identityFrame.lineStyle(
      Math.max(2, Math.round(size * 0.028)),
      characterStyle.border,
      selected ? 0.98 : 0.88,
    );
    identityFrame.strokeRoundedRect(
      -size / 2 + frameInset,
      -size / 2 + frameInset,
      size - frameInset * 2,
      size - frameInset * 2,
      Math.max(8, size * 0.12),
    );
    container.add(identityFrame);

    if (tile.special) {
      this.addSpecialBadge(container, size, tile.special);
    }
    if (tile.obstacle) {
      this.addObstacleOverlay(container, size, tile.obstacle.type, tile.obstacle.layers);
    }
    if (tile.collectible) {
      this.addCollectibleBadge(container, size, tile.collectible);
    }
    if (selected || hinted) {
      const glow = this.add.graphics();
      glow.lineStyle(2, selected ? 0xfff3c4 : 0x9ee0b4, 0.9);
      glow.strokeRoundedRect(-size / 2 + 5, -size / 2 + 5, size - 10, size - 10, Math.max(8, size * 0.12));
      container.add(glow);
    }

    const zone = this.add
      .zone(0, 0, size, size)
      .setInteractive({ useHandCursor: true });
    zone.on('pointerup', () => this.handleCellTap({ row, column }));
    container.add(zone);
    return container;
  }

  private addSpecialBadge(
    container: Phaser.GameObjects.Container,
    size: number,
    special: SpecialKind,
  ): void {
    const glyph = special === 'tiger_h' ? '横' : special === 'tiger_v' ? '纵' : special === 'jade' ? '玺' : '烽';
    const x = size / 2 - 16;
    const y = size / 2 - 16;
    const badge = this.add.circle(x, y, 13, COLORS.primary, 0.96).setStrokeStyle(2, 0xffe5a4, 0.95);
    const text = this.add
      .text(x, y - 1, glyph, {
        fontFamily: FONT_FAMILY,
        fontSize: '15px',
        fontStyle: 'bold',
        color: COLORS.white,
      })
      .setOrigin(0.5);
    container.add([badge, text]);
  }

  private addObstacleOverlay(
    container: Phaser.GameObjects.Container,
    size: number,
    type: ObstacleType,
    layers: number,
  ): void {
    const overlay = this.add.graphics();
    if (type === 'chain') {
      overlay.lineStyle(4, 0x4b4038, 0.78);
      overlay.lineBetween(-size / 2 + 8, -size / 2 + 10, size / 2 - 8, size / 2 - 10);
      overlay.lineBetween(size / 2 - 8, -size / 2 + 10, -size / 2 + 8, size / 2 - 10);
      overlay.fillStyle(0x62564d, 0.92);
      overlay.fillCircle(0, 0, 6);
      container.add(overlay);
      this.addCornerLabel(container, size, '链', 'left', 'bottom');
    } else if (type === 'seal') {
      overlay.fillStyle(0x7c5a3c, 0.42);
      overlay.fillRoundedRect(-size / 2 + 5, -size / 2 + 5, size - 10, size - 10, 10);
      overlay.lineStyle(3, 0x7c5a3c, 0.75);
      overlay.strokeRoundedRect(-size / 2 + 5, -size / 2 + 5, size - 10, size - 10, 10);
      container.add(overlay);
      this.addCornerLabel(container, size, `封${layers}`, 'left', 'top');
    } else {
      overlay.fillStyle(0xa9e1eb, 0.2);
      overlay.fillRoundedRect(-size / 2 + 4, -size / 2 + 4, size - 8, size - 8, 10);
      overlay.lineStyle(4, 0x71bacb, 0.92);
      overlay.strokeRoundedRect(-size / 2 + 4, -size / 2 + 4, size - 8, size - 8, 10);
      container.add(overlay);
      this.addCornerLabel(container, size, '冰', 'left', 'bottom');
    }
  }

  private addCornerLabel(
    container: Phaser.GameObjects.Container,
    size: number,
    text: string,
    horizontal: 'left' | 'right',
    vertical: 'top' | 'bottom',
  ): void {
    const x = horizontal === 'left' ? -size / 2 + 17 : size / 2 - 17;
    const y = vertical === 'top' ? -size / 2 + 15 : size / 2 - 15;
    const badge = this.add.circle(x, y, 13, 0x6a4b32, 0.9).setStrokeStyle(2, 0xffdf9e, 0.75);
    const label = this.add
      .text(x, y - 1, text, {
        fontFamily: FONT_FAMILY,
        fontSize: text.length > 1 ? '12px' : '15px',
        fontStyle: 'bold',
        color: COLORS.white,
      })
      .setOrigin(0.5);
    container.add([badge, label]);
  }

  private addCollectibleBadge(
    container: Phaser.GameObjects.Container,
    size: number,
    collectible: CollectibleId,
  ): void {
    const x = size / 2 - 15;
    const y = -size / 2 + 15;
    const badge = this.add.circle(x, y, 13, 0xefc465, 0.98).setStrokeStyle(2, 0xa66d25, 0.95);
    const text = this.add
      .text(x, y - 1, getCollectibleConfig(collectible).glyph, {
        fontFamily: FONT_FAMILY,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#5b3519',
      })
      .setOrigin(0.5);
    container.add([badge, text]);
  }

  private getCellCenter(row: number, column: number): { x: number; y: number } {
    return {
      x: this.layout.gridLeft + this.layout.tileSize / 2 + column * (this.layout.tileSize + TILE_GAP),
      y: this.layout.gridTop + this.layout.tileSize / 2 + row * (this.layout.tileSize + TILE_GAP),
    };
  }

  /** 暴露给端到端测试，用于把逻辑坐标换算为画布坐标。 */
  getCellCenterForTest(row: number, column: number): { x: number; y: number } {
    return this.getCellCenter(row, column);
  }

  getDebugState(): DebugState {
    return {
      levelId: this.levelId,
      rows: this.level.rows,
      cols: this.level.cols,
      moves: this.engine.remainingMoves,
      score: this.engine.score,
      status: this.engine.status,
      stars: this.engine.stars,
      tileSize: this.layout.tileSize,
      gridLeft: this.layout.gridLeft,
      gridTop: this.layout.gridTop,
      selected: this.selectedPosition ? { ...this.selectedPosition } : null,
      tutorialOpen: this.isTutorialOpen,
      paused: this.isPaused,
      usedItems: this.engine.getUsedItems(),
      adReviveUsed: this.engine.isAdReviveUsed(),
      starCap: this.engine.starCap,
      hammerMode: this.isHammerMode,
      inventory: inventorySystem.getSnapshot().counts,
      board: this.engine.getBoard(),
    };
  }

  private handleCellTap(position: BoardPosition): void {
    if (this.isInputLocked()) {
      return;
    }
    if (this.isHammerMode) {
      this.applyHammer(position);
      return;
    }
    const tile = this.engine.getCell(position.row, position.column);
    if (!tile) {
      return;
    }
    if (tile.obstacle?.type === 'chain') {
      this.setHint('锁链固定的棋子不能交换，可在相邻消除后解除。', COLORS.matchInk);
      playTone('invalid');
      return;
    }
    if (tile.obstacle?.type === 'seal') {
      this.setHint('封泥覆盖的棋子不能交换和匹配，需要先逐层去除。', COLORS.matchInk);
      playTone('invalid');
      return;
    }

    if (!this.selectedPosition) {
      this.selectedPosition = { ...position };
      playTone('select');
      this.renderBoard();
      this.setHint('请选择相邻人物进行交换', COLORS.inkMuted);
      return;
    }
    if (
      this.selectedPosition.row === position.row &&
      this.selectedPosition.column === position.column
    ) {
      this.selectedPosition = null;
      this.renderBoard();
      this.setHint(this.initialHint(), COLORS.inkMuted);
      return;
    }
    if (!areAdjacent(this.selectedPosition, position)) {
      this.selectedPosition = { ...position };
      playTone('select');
      this.renderBoard();
      this.setHint('请选择上下左右相邻的人物', COLORS.inkMuted);
      return;
    }

    const first = this.selectedPosition;
    this.selectedPosition = null;
    this.hintPositions.clear();
    this.isResolving = true;
    const result = this.engine.attemptSwap(first, position);
    if (!result.accepted) {
      playTone('invalid');
      this.renderBoard();
      this.isResolving = false;
      this.cameras.main.shake(70, 0.0018);
      const reason =
        result.reason === 'locked'
          ? '该棋子当前不能交换'
          : '这一步不会形成三连，已恢复原位';
      this.setHint(reason, COLORS.matchInk);
      return;
    }

    this.recordActionProgress(result.summary);
    this.renderBoard(true);
    this.refreshTargets();
    this.updateHud();
    if (result.summary) {
      this.playResolveFeedback(result.summary);
    }
    this.time.delayedCall(210, () => {
      if (this.engine.status !== 'playing') {
        this.finishRun();
        return;
      }
      this.isResolving = false;
    });
  }

  private playResolveFeedback(summary: TurnSummary): void {
    if (summary.specialsCreated.length > 0) {
      const labels: Record<SpecialKind, string> = {
        tiger_h: '横向虎符',
        tiger_v: '纵向虎符',
        jade: '玉玺',
        beacon: '烽火台',
      };
      playTone('special');
      this.setHint(`生成${labels[summary.specialsCreated[0].kind]}！`, '#8f5a22');
    } else if (summary.shuffled) {
      playTone('shuffle');
      this.setHint('暂无可消除组合，已自动洗牌（不扣步）', '#8f5a22');
    } else if (summary.extraChains > 0) {
      playTone('match');
      this.setHint(`连锁 ×${summary.rounds}！获得 ${summary.scoreGained} 分`, '#8f5a22');
    } else {
      playTone('match');
      this.setHint(`消除 ${summary.removedCount} 个人物，获得 ${summary.scoreGained} 分`, COLORS.inkMuted);
    }
  }

  private finishRun(): void {
    activeRunStore.set(this.engine);
    const won = this.engine.status === 'won';
    let challengeCoinsAwarded = 0;
    if (this.level.isChallenge) {
      const record = challengeSystem.recordResult(this.levelId, this.engine.score, won);
      challengeCoinsAwarded = record.coinsAwarded;
    } else {
      progressManager.recordResult(this.levelId, this.engine.score, won, this.engine.stars);
      economySystem.syncChapterRewards(progressManager);
    }
    if (won) {
      dailyTaskSystem.recordGameplay({
        levelId: this.levelId,
        won: true,
        removedCharacters: 0,
        chainsBroken: 0,
        extraChains: 0,
      });
    }
    achievementSystem.refreshFromProgress(progressManager);
    playTone(won ? 'win' : 'lose');
    this.time.delayedCall(260, () => {
      this.scene.start(SCENE_KEYS.RESULT, {
        levelId: this.levelId,
        status: won ? 'won' : 'lost',
        challengeCoinsAwarded,
      });
    });
  }

  private updateHud(): void {
    this.movesText.setText(String(this.engine.remainingMoves));
    this.movesText.setColor(this.engine.remainingMoves <= 3 ? COLORS.matchInk : COLORS.ink);
    this.scoreText.setText(String(this.engine.score));
    this.refreshItemButtons();
  }

  private showHint(): void {
    if (this.isInputLocked()) {
      return;
    }
    if (this.isHammerMode) {
      this.isHammerMode = false;
      this.renderBoard();
    }
    const hint = this.engine.getHintMove();
    if (!hint) {
      this.setHint('当前没有可用交换，将自动洗牌', COLORS.matchInk);
      return;
    }
    this.hintPositions = new Set([
      positionKey(hint.first.row, hint.first.column),
      positionKey(hint.second.row, hint.second.column),
    ]);
    this.selectedPosition = null;
    this.renderBoard();
    this.setHint('已高亮一组可行交换', '#3c7b57');
    this.time.delayedCall(1400, () => {
      if (this.hintPositions.size === 0) {
        return;
      }
      this.hintPositions.clear();
      if (!this.isPaused && !this.isTutorialOpen) {
        this.renderBoard();
      }
    });
  }

  private initialHint(): string {
    if (this.level.targets.length + (this.level.itemTargets?.length ?? 0) > 1) {
      return '点击相邻人物交换，完成全部目标';
    }
    return '点击相邻人物交换，三个相同人物连成一线';
  }

  private setHint(text: string, color: string = COLORS.inkMuted): void {
    this.hintText.setText(text);
    this.hintText.setColor(color);
  }

  private isInputLocked(): boolean {
    return this.isResolving || this.isPaused || this.isTutorialOpen || this.isHelpOpen;
  }

  private openPauseMenu(): void {
    if (this.isResolving || this.isPaused || this.isTutorialOpen || this.isHelpOpen) {
      return;
    }
    this.isPaused = true;
    this.isHammerMode = false;
    this.selectedPosition = null;
    this.renderBoard();
    const centerX = GAME_WIDTH / 2;
    const overlay = createModalOverlay(this, PAUSE_DEPTH);
    const panel = drawPanel(this, {
      x: 155,
      y: 336,
      width: 440,
      height: 744,
      fill: COLORS.card,
      radius: 36,
      alpha: 0.99,
    }).setDepth(PAUSE_DEPTH + 1);
    const title = this.add
      .text(centerX, 410, '游戏暂停', {
        fontFamily: FONT_FAMILY,
        fontSize: '42px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5)
      .setDepth(PAUSE_DEPTH + 2);
    const subtitle = this.add
      .text(centerX, 460, `剩余 ${this.engine.remainingMoves} 步 · 当前 ${this.engine.score} 分`, {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setDepth(PAUSE_DEPTH + 2);
    fitTextToBox(subtitle, 22, 370, 38, 16);

    const buttons: Phaser.GameObjects.GameObject[] = [overlay, panel, title, subtitle];
    const addButton = (y: number, label: string, variant: 'primary' | 'secondary', action: () => void): void => {
      const button = createTextButton(this, {
        x: centerX,
        y,
        width: 342,
        height: 78,
        label,
        fontSize: 28,
        variant,
        onClick: action,
      }).setDepth(PAUSE_DEPTH + 2);
      buttons.push(button);
    };
    addButton(548, '继续游戏', 'primary', () => this.resumeGame());
    addButton(642, '重新开始', 'secondary', () => this.restartLevel());
    addButton(736, '规则帮助', 'secondary', () => this.showHelp());
    addButton(830, `音效：${progressManager.soundEnabled ? '开' : '关'}`, 'secondary', () => {
      progressManager.setSoundEnabled(!progressManager.soundEnabled);
      this.closePauseObjects();
      this.isPaused = false;
      this.openPauseMenu();
    });
    addButton(924, '返回章节地图', 'secondary', () => this.exitToMap());
    this.pauseObjects = buttons;
  }

  private closePauseObjects(): void {
    for (const object of this.pauseObjects) {
      object.destroy();
    }
    this.pauseObjects = [];
  }

  private resumeGame(): void {
    this.closePauseObjects();
    this.isPaused = false;
    this.setHint(this.initialHint(), COLORS.inkMuted);
  }

  private restartLevel(): void {
    this.closePauseObjects();
    activeRunStore.clear();
    this.scene.restart({ levelId: this.levelId });
  }

  private exitToMap(): void {
    this.closePauseObjects();
    activeRunStore.clear();
    this.scene.start(SCENE_KEYS.LEVEL_SELECT);
  }

  private showHelp(): void {
    this.closePauseObjects();
    this.isPaused = false;
    this.isHelpOpen = true;
    const centerX = GAME_WIDTH / 2;
    const overlay = createModalOverlay(this, PAUSE_DEPTH);
    const panel = drawPanel(this, {
      x: 64,
      y: 108,
      width: 622,
      height: 1020,
      fill: COLORS.card,
      radius: 36,
      alpha: 0.99,
    }).setDepth(PAUSE_DEPTH + 1);
    const title = this.add
      .text(centerX, 168, '玩法与规则帮助', {
        fontFamily: FONT_FAMILY,
        fontSize: '40px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5)
      .setDepth(PAUSE_DEPTH + 2);

    const helpPages: Array<{ title: string; paragraphs: string[] }> = [
      {
        title: '基础与特殊棋子',
        paragraphs: [
          '基础：点击两个相邻人物交换，三个相同人物连成一线即可消除；无效交换会回退且不扣步。',
          '虎符：横向四连生成横虎符并清整行，纵向四连生成纵虎符并清整列。',
          '玉玺：五连生成玉玺，清除周围 3×3 范围。',
          '烽火台：横竖匹配交叉生成烽火台，清除整行与整列。',
          '锁链：锁链棋子不能交换，仍可参与匹配；相邻消除或特殊棋子命中可解除。',
        ],
      },
      {
        title: '障碍、组合与连锁',
        paragraphs: [
          '封泥：封泥覆盖的棋子不能交换与匹配，同一轮内最多被削减 1 层。',
          '薄冰：薄冰首次被命中只破冰，不移除棋子也不计分；破冰后棋子继续下落结算。',
          '组合：相邻交换双虎符会清两行两列；虎符与玉玺相邻交换会清 5×5 范围（部分挑战关关闭组合）。',
          '收集物：消除带竹简、古钱、诗卷或玉璧角标的人物即可收集。',
          '连锁：自动下落形成的新匹配会提升倍率，最高按 5 倍计算；自动连锁不生成新的特殊棋子。',
        ],
      },
      {
        title: '道具、激励与星级',
        paragraphs: [
          '道具：锤子敲除单格；洗牌重排棋盘；加步令在失败后 +5 步。每种道具每局限用 1 次，不消耗步数。',
          '激励视频：仅在失败结算页自愿选择观看，完整观看后 +5 步；与加步令二选一，每局最多 1 次，每日最多 5 次，广告复活当局最高 1 星。',
          '星级：通关得 1 星，剩余步数达到初始步数的 15%/30% 时分别获得 2/3 星；加步令复活最高 2 星，广告复活最高 1 星。',
        ],
      },
    ];
    let helpPageIndex = 0;
    const pageTitle = this.add
      .text(centerX, 216, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '26px',
        fontStyle: 'bold',
        color: '#8d5a29',
      })
      .setOrigin(0.5)
      .setDepth(PAUSE_DEPTH + 2);
    const body = this.add
      .text(centerX, 258, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.ink,
        align: 'left',
        wordWrap: { width: 548 },
        lineSpacing: 7,
      })
      .setOrigin(0.5, 0)
      .setDepth(PAUSE_DEPTH + 2);
    const prevButton = createTextButton(this, {
      x: 195,
      y: 954,
      width: 230,
      height: 68,
      label: '‹ 上页',
      fontSize: 26,
      variant: 'secondary',
      onClick: () => {
        if (helpPageIndex <= 0) {
          return;
        }
        helpPageIndex -= 1;
        renderHelpPage();
      },
    }).setDepth(PAUSE_DEPTH + 2);
    const nextButton = createTextButton(this, {
      x: 555,
      y: 954,
      width: 230,
      height: 68,
      label: '下页 ›',
      fontSize: 26,
      variant: 'secondary',
      onClick: () => {
        if (helpPageIndex >= helpPages.length - 1) {
          return;
        }
        helpPageIndex += 1;
        renderHelpPage();
      },
    }).setDepth(PAUSE_DEPTH + 2);
    const closeButton = createTextButton(this, {
      x: centerX,
      y: 1050,
      width: 360,
      height: 76,
      label: '返回游戏',
      fontSize: 30,
      onClick: () => this.closeHelp(),
    }).setDepth(PAUSE_DEPTH + 2);

    const renderHelpPage = (): void => {
      const page = helpPages[helpPageIndex];
      pageTitle.setText(`${helpPageIndex + 1} / ${helpPages.length} · ${page.title}`);
      body.setText(page.paragraphs.join('\n\n'));
      body.setLineSpacing(7);
      fitTextToBox(body, 23, 548, 600, 17);
      prevButton.setAlpha(helpPageIndex === 0 ? 0.42 : 1);
      nextButton.setAlpha(helpPageIndex === helpPages.length - 1 ? 0.42 : 1);
    };
    renderHelpPage();
    this.helpObjects = [
      overlay,
      panel,
      title,
      pageTitle,
      body,
      prevButton,
      nextButton,
      closeButton,
    ];
  }
  private closeHelp(): void {
    for (const object of this.helpObjects) {
      object.destroy();
    }
    this.helpObjects = [];
    this.isHelpOpen = false;
    this.isPaused = false;
    this.setHint(this.initialHint(), COLORS.inkMuted);
  }

  private showTutorialIfNeeded(): void {
    if (!this.level.tutorial?.length) {
      return;
    }
    const storageKey = `history-match-tutorial-seen-${this.levelId}`;
    try {
      if (window.localStorage.getItem(storageKey) === '1') {
        return;
      }
    } catch {
      // 存储不可用时继续展示引导。
    }
    this.isTutorialOpen = true;
    this.selectedPosition = null;
    const centerX = GAME_WIDTH / 2;
    const overlay = createModalOverlay(this, TUTORIAL_DEPTH);
    const panel = drawPanel(this, {
      x: 84,
      y: 300,
      width: 582,
      height: 620,
      fill: COLORS.card,
      radius: 36,
      alpha: 0.99,
    }).setDepth(TUTORIAL_DEPTH + 1);
    const title = this.add
      .text(centerX, 378, '新机制提示', {
        fontFamily: FONT_FAMILY,
        fontSize: '42px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5)
      .setDepth(TUTORIAL_DEPTH + 2);
    const body = this.add
      .text(centerX, 474, this.level.tutorial.join('\n\n'), {
        fontFamily: FONT_FAMILY,
        fontSize: '28px',
        color: COLORS.ink,
        align: 'center',
        wordWrap: { width: 500 },
        lineSpacing: 10,
      })
      .setOrigin(0.5, 0)
      .setDepth(TUTORIAL_DEPTH + 2);
    fitTextToBox(body, 28, 500, 270, 17);
    const button = createTextButton(this, {
      x: centerX,
      y: 822,
      width: 390,
      height: 88,
      label: '知道了，开始挑战',
      fontSize: 31,
      onClick: () => this.dismissTutorial(),
    }).setDepth(TUTORIAL_DEPTH + 2);
    this.tutorialObjects = [overlay, panel, title, body, button];
  }

  dismissTutorial(): void {
    if (!this.isTutorialOpen) {
      return;
    }
    for (const object of this.tutorialObjects) {
      object.destroy();
    }
    this.tutorialObjects = [];
    this.isTutorialOpen = false;
    try {
      window.localStorage.setItem(`history-match-tutorial-seen-${this.levelId}`, '1');
    } catch {
      // 忽略存储异常。
    }
    this.setHint(this.initialHint(), COLORS.inkMuted);
  }
}


