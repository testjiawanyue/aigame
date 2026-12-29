import Phaser from 'phaser';
import { CHARACTER_IDS, getCharacterConfig, getLevelConfig } from '../config';
import { GAME_HEIGHT, GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { areAdjacent, createBoard, reshuffleBoard, swapCells } from '../game/Board';
import { LevelManager } from '../game/LevelManager';
import { hasMatch, hasPossibleMove } from '../game/MatchFinder';
import { progressManager } from '../game/ProgressManager';
import { resolveBoard, type GravityResult, type ResolutionStep } from '../game/MatchResolver';
import type { BoardGrid, BoardPosition, CharacterConfig, LevelConfig } from '../types/game';
import { COLORS, FONT_FAMILY, createTextButton, drawParchmentBackground } from '../ui/theme';

const BOARD_SIZE = 648;
const BOARD_PADDING = 20;
const TILE_GAP = 8;
const BOARD_CENTER_Y = 572;
const TILE_RADIUS = 18;
const AVATAR_PADDING = 6;
const SELECTED_SCALE = 1.05;
const HOVER_SCALE = 1.02;
const PRESSED_SCALE = 0.95;
const SWAP_DURATION = 170;
const REVERT_DURATION = 190;
const REMOVE_DURATION = 170;
const MAX_RESIDUAL_PASSES = 3;
const PAUSE_OVERLAY_DEPTH = 100;

interface GameSceneData {
  levelId?: number;
}

interface TileView {
  position: BoardPosition;
  character: CharacterConfig;
  container: Phaser.GameObjects.Container;
  background: Phaser.GameObjects.Graphics;
  avatar: Phaser.GameObjects.Image;
  selected: boolean;
  hovered: boolean;
  pressed: boolean;
}

interface BoardLayout {
  tileSize: number;
  gridLeft: number;
  gridTop: number;
}

export class GameScene extends Phaser.Scene {
  private levelId = 1;
  private level!: LevelConfig;
  private board!: BoardGrid;
  private tiles: TileView[] = [];
  private selectedPosition: BoardPosition | null = null;
  private hintText!: Phaser.GameObjects.Text;
  private movesText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private levelManager!: LevelManager;
  private targetProgressTexts = new Map<string, Phaser.GameObjects.Text>();
  private pauseOverlayObjects: Phaser.GameObjects.GameObject[] = [];
  private isResolving = false;
  private isPaused = false;

  constructor() {
    super(SCENE_KEYS.GAME);
  }

  init(data: GameSceneData): void {
    this.levelId = data.levelId ?? 1;
    this.tiles = [];
    this.selectedPosition = null;
    this.targetProgressTexts = new Map();
    this.pauseOverlayObjects = [];
    this.isResolving = false;
    this.isPaused = false;
  }

  create(): void {
    if (!progressManager.isLevelUnlocked(this.levelId)) {
      this.scene.start(SCENE_KEYS.LEVEL_SELECT);
      return;
    }

    drawParchmentBackground(this);
    this.cameras.main.fadeIn(240, 249, 239, 217);

    this.level = getLevelConfig(this.levelId);
    this.levelManager = new LevelManager(this.level);
    this.board = createBoard({
      rows: this.level.rows,
      cols: this.level.cols,
      characterIds: CHARACTER_IDS,
    });

    this.createHeader();
    this.createStats();
    this.drawBoardFrame();
    this.createTiles();
    this.createTargetPanel();
    this.createBottomControls();
  }

  private createHeader(): void {
    const centerX = GAME_WIDTH / 2;
    this.add
      .text(centerX, 66, `第 ${this.level.levelId} 关 · ${this.level.name}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '42px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 5,
      })
      .setOrigin(0.5);
  }

  private createStats(): void {
    this.movesText = this.createStatChip(
      190,
      150,
      '剩余步数',
      String(this.levelManager.remainingMoves),
    );
    this.scoreText = this.createStatChip(560, 150, '当前分数', String(this.levelManager.score));
  }

  private createStatChip(
    centerX: number,
    centerY: number,
    label: string,
    value: string,
  ): Phaser.GameObjects.Text {
    const width = 320;
    const height = 78;
    const left = centerX - width / 2;
    const top = centerY - height / 2;

    const chip = this.add.graphics();
    chip.fillStyle(COLORS.boardShadow, 0.15);
    chip.fillRoundedRect(left + 3, top + 6, width, height, 24);
    chip.fillStyle(COLORS.card, 0.96);
    chip.fillRoundedRect(left, top, width, height, 24);
    chip.lineStyle(3, COLORS.gold, 0.62);
    chip.strokeRoundedRect(left, top, width, height, 24);

    this.add
      .text(left + 26, centerY, label, {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0, 0.5);

    return this.add
      .text(left + width - 28, centerY - 2, value, {
        fontFamily: FONT_FAMILY,
        fontSize: '38px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(1, 0.5);
  }

  private drawBoardFrame(): void {
    const left = GAME_WIDTH / 2 - BOARD_SIZE / 2;
    const top = BOARD_CENTER_Y - BOARD_SIZE / 2;

    const board = this.add.graphics();
    board.fillStyle(COLORS.boardShadow, 0.28);
    board.fillRoundedRect(left + 6, top + 14, BOARD_SIZE, BOARD_SIZE, 40);
    board.fillStyle(COLORS.board, 1);
    board.fillRoundedRect(left, top, BOARD_SIZE, BOARD_SIZE, 40);
    board.lineStyle(6, COLORS.gold, 0.92);
    board.strokeRoundedRect(left, top, BOARD_SIZE, BOARD_SIZE, 40);
    board.fillStyle(COLORS.boardInner, 1);
    board.fillRoundedRect(left + 14, top + 14, BOARD_SIZE - 28, BOARD_SIZE - 28, 30);
  }

  private getTileSize(): number {
    const widthTile =
      (BOARD_SIZE - BOARD_PADDING * 2 - TILE_GAP * (this.level.cols - 1)) / this.level.cols;
    const heightTile =
      (BOARD_SIZE - BOARD_PADDING * 2 - TILE_GAP * (this.level.rows - 1)) / this.level.rows;
    return Math.min(widthTile, heightTile);
  }

  private getBoardLayout(): BoardLayout {
    const tileSize = this.getTileSize();
    const boardLeft = GAME_WIDTH / 2 - BOARD_SIZE / 2;
    const boardTop = BOARD_CENTER_Y - BOARD_SIZE / 2;
    const gridWidth = this.level.cols * tileSize + TILE_GAP * (this.level.cols - 1);
    const gridHeight = this.level.rows * tileSize + TILE_GAP * (this.level.rows - 1);

    return {
      tileSize,
      gridLeft: boardLeft + (BOARD_SIZE - gridWidth) / 2,
      gridTop: boardTop + (BOARD_SIZE - gridHeight) / 2,
    };
  }

  private getTileCenter(position: BoardPosition): { x: number; y: number } {
    const { tileSize, gridLeft, gridTop } = this.getBoardLayout();
    return {
      x: gridLeft + position.column * (tileSize + TILE_GAP) + tileSize / 2,
      y: gridTop + position.row * (tileSize + TILE_GAP) + tileSize / 2,
    };
  }

  private createTiles(): void {
    for (let row = 0; row < this.level.rows; row += 1) {
      for (let column = 0; column < this.level.cols; column += 1) {
        const character = getCharacterConfig(this.board[row][column]);
        this.createTileView(character, { row, column });
      }
    }
  }

  private createTileView(
    character: CharacterConfig,
    position: BoardPosition,
    initialY?: number,
  ): TileView {
    const { tileSize } = this.getBoardLayout();
    const center = this.getTileCenter(position);
    const container = this.add.container(center.x, initialY ?? center.y);
    const background = this.add.graphics();
    const avatar = this.add
      .image(0, 0, character.id)
      .setDisplaySize(tileSize - AVATAR_PADDING * 2, tileSize - AVATAR_PADDING * 2);
    const hitZone = this.add.zone(0, 0, tileSize, tileSize).setInteractive({ useHandCursor: true });

    container.add([background, avatar, hitZone]);

    const view: TileView = {
      position: { ...position },
      character,
      container,
      background,
      avatar,
      selected: false,
      hovered: false,
      pressed: false,
    };

    this.drawTileBackground(view, tileSize);
    this.bindTileEvents(view, hitZone);
    this.tiles.push(view);
    return view;
  }

  private getTileView(position: BoardPosition): TileView | undefined {
    return this.tiles.find(
      (tile) => tile.position.row === position.row && tile.position.column === position.column,
    );
  }

  private syncBoardFromTiles(): void {
    const syncedBoard: BoardGrid = Array.from({ length: this.level.rows }, () =>
      Array<string>(this.level.cols).fill(''),
    );

    for (const tile of this.tiles) {
      const { row, column } = tile.position;
      if (row >= 0 && row < this.level.rows && column >= 0 && column < this.level.cols) {
        syncedBoard[row][column] = tile.character.id;
      }
    }

    this.board = syncedBoard;
  }

  private drawTileBackground(view: TileView, tileSize: number): void {
    const half = tileSize / 2;
    const background = view.background;
    background.clear();

    if (view.selected) {
      background.fillStyle(COLORS.tileSelectedGlow, 0.72);
      background.fillRoundedRect(-half - 4, -half - 4, tileSize + 8, tileSize + 8, TILE_RADIUS + 4);
    }

    background.fillStyle(view.selected ? COLORS.tileSelected : COLORS.tile, 1);
    background.fillRoundedRect(-half, -half, tileSize, tileSize, TILE_RADIUS);
    background.lineStyle(
      view.selected ? 5 : 2,
      view.selected ? COLORS.tileSelectedBorder : COLORS.tileBorder,
      1,
    );
    background.strokeRoundedRect(-half, -half, tileSize, tileSize, TILE_RADIUS);

    if (view.selected) {
      background.lineStyle(2, 0xfff9e8, 0.95);
      background.strokeRoundedRect(
        -half + 6,
        -half + 6,
        tileSize - 12,
        tileSize - 12,
        TILE_RADIUS - 5,
      );
    }
  }

  private bindTileEvents(view: TileView, hitZone: Phaser.GameObjects.Zone): void {
    hitZone.on('pointerover', () => {
      if (this.isInputLocked()) {
        return;
      }
      view.hovered = true;
      this.updateTileScale(view);
    });

    hitZone.on('pointerout', () => {
      if (this.isInputLocked()) {
        return;
      }
      view.hovered = false;
      view.pressed = false;
      this.updateTileScale(view);
    });

    hitZone.on('pointerdown', () => {
      if (this.isInputLocked()) {
        return;
      }
      view.pressed = true;
      this.updateTileScale(view);
    });

    hitZone.on('pointerup', () => {
      if (this.isInputLocked() || !view.pressed) {
        return;
      }
      view.pressed = false;
      this.updateTileScale(view);
      this.handleTileClick(view);
    });
  }

  private isInputLocked(): boolean {
    return this.isResolving || this.isPaused || this.levelManager.status !== 'playing';
  }

  private updateTileScale(view: TileView): void {
    const scale = view.pressed
      ? PRESSED_SCALE
      : view.selected
        ? SELECTED_SCALE
        : view.hovered
          ? HOVER_SCALE
          : 1;

    view.container.setScale(scale);
    view.container.setDepth(view.selected ? 10 : view.hovered ? 5 : 1);
  }

  private handleTileClick(view: TileView): void {
    if (this.isInputLocked()) {
      return;
    }

    const selected = this.selectedPosition;
    if (!selected) {
      this.setSelectedPosition({ ...view.position });
      return;
    }

    if (selected.row === view.position.row && selected.column === view.position.column) {
      this.setSelectedPosition(null);
      return;
    }

    if (!areAdjacent(selected, view.position)) {
      this.setSelectedPosition({ ...view.position });
      return;
    }

    const first = { ...selected };
    const second = { ...view.position };
    void this.attemptSwap(first, second);
  }

  private setSelectedPosition(position: BoardPosition | null): void {
    this.selectedPosition = position;
    const { tileSize } = this.getBoardLayout();

    for (const tile of this.tiles) {
      tile.selected =
        position !== null &&
        tile.position.row === position.row &&
        tile.position.column === position.column;
      this.drawTileBackground(tile, tileSize);
      this.updateTileScale(tile);
    }

    if (!position) {
      this.setHint('点击人物头像进行选择');
      return;
    }

    const character = getCharacterConfig(this.board[position.row][position.column]);
    this.setHint(`已选择：${character.name} · 点击相邻头像交换`, '#9c3a29');
  }

  private setHint(text: string, color: string = COLORS.inkMuted): void {
    if (!this.hintText) {
      return;
    }
    this.hintText.setText(text);
    this.hintText.setColor(color);
  }

  private async attemptSwap(first: BoardPosition, second: BoardPosition): Promise<void> {
    if (this.isInputLocked()) {
      return;
    }

    const firstView = this.getTileView(first);
    const secondView = this.getTileView(second);
    if (!firstView || !secondView) {
      return;
    }

    // 以当前可见棋子为准同步棋盘，避免连续操作或动画后状态错位。
    this.syncBoardFromTiles();
    this.isResolving = true;
    for (const tile of this.tiles) {
      tile.hovered = false;
      tile.pressed = false;
    }
    this.setSelectedPosition(null);
    this.setHint('交换中…');

    try {
      const firstCharacter = this.board[first.row][first.column];
      const secondCharacter = this.board[second.row][second.column];
      if (firstCharacter === secondCharacter) {
        this.setHint('相同人物交换无法形成消除');
        return;
      }

      swapCells(this.board, first, second);
      await this.animateSwap(first, second, SWAP_DURATION, 'Sine.easeInOut');
      this.syncBoardFromTiles();

      const resolution = resolveBoard(this.board, CHARACTER_IDS);
      if (!resolution.valid) {
        swapCells(this.board, first, second);
        await this.animateSwap(first, second, REVERT_DURATION, 'Back.easeOut');
        this.syncBoardFromTiles();
        this.setHint('无法形成三连，已自动还原');
        this.events.emit('invalid-swap', { first, second });
        return;
      }

      // 只有确认有效交换后才扣除步数，无效交换不会消耗步数。
      this.levelManager.consumeMove();
      this.updateMovesDisplay();
      this.events.emit('valid-swap', {
        first,
        second,
        resolution,
        remainingMoves: this.levelManager.remainingMoves,
      });
      await this.playResolutionSteps(resolution.steps);

      await this.stabilizeBoardAfterResolution();
      this.updateProgressDisplay();

      const status = this.levelManager.finishTurn();
      if (status !== 'playing') {
        const resultData = {
          levelId: this.level.levelId,
          status,
          score: this.levelManager.score,
          targets: this.levelManager.getTargetProgress(),
        };
        this.setHint(status === 'won' ? '恭喜通关！' : '步数耗尽，挑战失败', '#9c3a29');
        this.events.emit('level-finished', {
          ...resultData,
          remainingMoves: this.levelManager.remainingMoves,
        });
        this.scene.start(SCENE_KEYS.RESULT, resultData);
        return;
      }

      if (!hasPossibleMove(this.board)) {
        await this.reshuffleDeadBoard();
      }
      this.setHint('点击人物头像进行选择');
    } finally {
      this.isResolving = false;
    }
  }

  private async stabilizeBoardAfterResolution(): Promise<void> {
    for (let pass = 0; pass < MAX_RESIDUAL_PASSES; pass += 1) {
      this.syncBoardFromTiles();
      const remainingResolution = resolveBoard(this.board, CHARACTER_IDS);
      if (!remainingResolution.valid) {
        return;
      }

      this.events.emit('residual-resolution', { pass, resolution: remainingResolution });
      await this.playResolutionSteps(remainingResolution.steps);
    }

    // 极端情况下若仍残留三连，直接重排为稳定且可玩的棋盘，保证解锁输入前无三连。
    this.syncBoardFromTiles();
    if (hasMatch(this.board)) {
      await this.reshuffleDeadBoard();
    }
  }

  private async reshuffleDeadBoard(): Promise<void> {
    this.setHint('无可消除组合，正在自动重排…', '#9c3a29');
    this.events.emit('deadlock-detected');

    const nextBoard = reshuffleBoard({
      board: this.board,
      characterIds: CHARACTER_IDS,
    });
    await this.animateBoardReshuffle(nextBoard);
    this.syncBoardFromTiles();
    this.events.emit('board-reshuffled', { board: nextBoard });
  }

  private async animateBoardReshuffle(nextBoard: BoardGrid): Promise<void> {
    const { tileSize } = this.getBoardLayout();
    const views = [...this.tiles];

    await Promise.all(
      views.map(
        (view) =>
          new Promise<void>((resolve) => {
            this.tweens.add({
              targets: view.container,
              alpha: 0,
              scale: 0.82,
              duration: 120,
              ease: 'Sine.easeIn',
              onComplete: () => resolve(),
            });
          }),
      ),
    );

    for (const view of views) {
      const { row, column } = view.position;
      const character = getCharacterConfig(nextBoard[row][column]);
      view.character = character;
      view.avatar
        .setTexture(character.id)
        .setDisplaySize(tileSize - AVATAR_PADDING * 2, tileSize - AVATAR_PADDING * 2);
      view.selected = false;
      view.hovered = false;
      view.pressed = false;
      this.drawTileBackground(view, tileSize);
    }

    this.board = nextBoard.map((row) => [...row]);

    await Promise.all(
      views.map(
        (view) =>
          new Promise<void>((resolve) => {
            this.tweens.add({
              targets: view.container,
              alpha: 1,
              scale: 1,
              duration: 180,
              ease: 'Back.easeOut',
              onComplete: () => resolve(),
            });
          }),
      ),
    );
  }

  private async playResolutionSteps(steps: readonly ResolutionStep[]): Promise<void> {
    for (const step of steps) {
      this.setHint(
        step.chain > 1 ? `连锁消除 ×${step.chain}` : '消除中…',
        step.chain > 1 ? '#9c3a29' : COLORS.inkMuted,
      );
      this.board = step.boardAfterRemoval;
      await this.animateRemoval(step.removed);

      // 每轮消除后立即计分并更新收集目标，连锁步骤同样计入。
      this.levelManager.recordRemovals(step.removedByCharacter, step.chain);
      this.updateProgressDisplay();

      await this.animateGravity(step.gravity);
      this.board = step.gravity.board;
    }
  }

  private animateSwap(
    first: BoardPosition,
    second: BoardPosition,
    duration: number,
    ease: string,
  ): Promise<void> {
    const firstView = this.getTileView(first);
    const secondView = this.getTileView(second);
    if (!firstView || !secondView) {
      return Promise.resolve();
    }

    const firstTarget = this.getTileCenter(second);
    const secondTarget = this.getTileCenter(first);

    return Promise.all([
      this.tweenContainer(firstView.container, firstTarget.x, firstTarget.y, duration, ease),
      this.tweenContainer(secondView.container, secondTarget.x, secondTarget.y, duration, ease),
    ]).then(() => {
      firstView.position = { ...second };
      secondView.position = { ...first };
    });
  }

  private tweenContainer(
    container: Phaser.GameObjects.Container,
    x: number,
    y: number,
    duration: number,
    ease: string,
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      this.tweens.add({
        targets: container,
        x,
        y,
        duration,
        ease,
        onComplete: () => resolve(),
      });
    });
  }

  private async animateRemoval(positions: BoardPosition[]): Promise<void> {
    const views = positions
      .map((position) => this.getTileView(position))
      .filter((view): view is TileView => view !== undefined);

    if (views.length === 0) {
      return;
    }

    this.tiles = this.tiles.filter((tile) => !views.includes(tile));

    await Promise.all(
      views.map(
        (view) =>
          new Promise<void>((resolve) => {
            this.tweens.add({
              targets: view.container,
              scale: 0.15,
              alpha: 0,
              angle: Phaser.Math.Between(-12, 12),
              duration: REMOVE_DURATION,
              ease: 'Back.easeIn',
              onComplete: () => {
                view.container.destroy(true);
                resolve();
              },
            });
          }),
      ),
    );
  }

  private async animateGravity(gravity: GravityResult): Promise<void> {
    const { tileSize } = this.getBoardLayout();
    const animations: Promise<void>[] = [];
    const movements = [...gravity.movements].sort((a, b) => b.from.row - a.from.row);

    for (const movement of movements) {
      const view = this.getTileView(movement.from);
      if (!view) {
        continue;
      }

      const target = this.getTileCenter(movement.to);
      const distance = movement.to.row - movement.from.row;
      view.position = { ...movement.to };
      animations.push(
        this.tweenContainer(
          view.container,
          target.x,
          target.y,
          170 + distance * 45,
          'Quad.easeIn',
        ),
      );
    }

    for (const spawn of gravity.spawns) {
      const target = this.getTileCenter(spawn.position);
      const startY = target.y - this.level.rows * (tileSize + TILE_GAP);
      const character = getCharacterConfig(spawn.characterId);
      const view = this.createTileView(character, spawn.position, startY);
      animations.push(
        this.tweenContainer(
          view.container,
          target.x,
          target.y,
          380 + (this.level.rows - spawn.position.row) * 12,
          'Quad.easeIn',
        ),
      );
    }

    await Promise.all(animations);
  }

  private createTargetPanel(): void {
    const panelX = 50;
    const panelY = 920;
    const panelWidth = 650;
    const panelHeight = 188;

    const panel = this.add.graphics();
    panel.fillStyle(COLORS.boardShadow, 0.16);
    panel.fillRoundedRect(panelX + 3, panelY + 7, panelWidth, panelHeight, 30);
    panel.fillStyle(COLORS.card, 0.96);
    panel.fillRoundedRect(panelX, panelY, panelWidth, panelHeight, 30);
    panel.lineStyle(3, COLORS.gold, 0.65);
    panel.strokeRoundedRect(panelX, panelY, panelWidth, panelHeight, 30);

    this.add
      .text(panelX + 28, panelY + 26, '关卡目标', {
        fontFamily: FONT_FAMILY,
        fontSize: '26px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0, 0);

    const itemWidth = 260;
    const totalWidth = this.level.targets.length * itemWidth;
    const startX = GAME_WIDTH / 2 - totalWidth / 2;
    const rowY = panelY + 108;

    this.level.targets.forEach((target, index) => {
      const character = getCharacterConfig(target.characterId);
      const centerX = startX + index * itemWidth + itemWidth / 2;
      const frameLeft = centerX - 100;
      const frameTop = rowY - 34;

      const frame = this.add.graphics();
      frame.fillStyle(COLORS.tile, 1);
      frame.fillRoundedRect(frameLeft, frameTop, 68, 68, 18);
      frame.lineStyle(2, COLORS.tileBorder, 1);
      frame.strokeRoundedRect(frameLeft, frameTop, 68, 68, 18);

      this.add.image(centerX - 66, rowY, character.id).setDisplaySize(62, 62);

      this.add
        .text(centerX - 22, rowY - 16, character.name, {
          fontFamily: FONT_FAMILY,
          fontSize: '26px',
          fontStyle: 'bold',
          color: COLORS.ink,
        })
        .setOrigin(0, 0.5);

      const progressText = this.add
        .text(centerX - 22, rowY + 18, `已收集 0 / ${target.count}`, {
          fontFamily: FONT_FAMILY,
          fontSize: '24px',
          color: COLORS.inkMuted,
        })
        .setOrigin(0, 0.5);
      this.targetProgressTexts.set(target.characterId, progressText);
    });
  }

  private updateMovesDisplay(): void {
    if (!this.movesText) {
      return;
    }

    const remainingMoves = this.levelManager.remainingMoves;
    this.movesText.setText(String(remainingMoves));
    this.movesText.setColor(remainingMoves <= 3 ? COLORS.matchInk : COLORS.ink);
  }

  private updateProgressDisplay(): void {
    if (!this.scoreText) {
      return;
    }

    this.scoreText.setText(String(this.levelManager.score));

    for (const progress of this.levelManager.getTargetProgress()) {
      const progressText = this.targetProgressTexts.get(progress.characterId);
      if (!progressText) {
        continue;
      }

      const displayedCollected = Math.min(progress.collected, progress.required);
      progressText.setText(`已收集 ${displayedCollected} / ${progress.required}`);
      progressText.setColor(progress.completed ? '#3f7a45' : COLORS.inkMuted);
    }
  }

  private createBottomControls(): void {
    const centerX = GAME_WIDTH / 2;

    this.hintText = this.add
      .text(centerX, 1150, '点击人物头像进行选择', {
        fontFamily: FONT_FAMILY,
        fontSize: '26px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: 200,
      y: 1232,
      width: 250,
      height: 84,
      label: '暂停',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.openPauseMenu(),
    });

    createTextButton(this, {
      x: 525,
      y: 1232,
      width: 330,
      height: 84,
      label: '返回关卡选择',
      fontSize: 28,
      variant: 'secondary',
      onClick: () => {
        if (!this.isInputLocked()) {
          this.scene.start(SCENE_KEYS.LEVEL_SELECT);
        }
      },
    });
  }

  private openPauseMenu(): void {
    if (this.isInputLocked()) {
      return;
    }

    this.isPaused = true;
    this.setSelectedPosition(null);
    this.setHint('游戏已暂停', COLORS.inkMuted);

    const centerX = GAME_WIDTH / 2;
    const overlay = this.add
      .rectangle(centerX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x1f130c, 0.64)
      .setDepth(PAUSE_OVERLAY_DEPTH)
      .setInteractive();
    overlay.on('pointerdown', () => undefined);

    const panel = this.add.graphics().setDepth(PAUSE_OVERLAY_DEPTH + 1);
    panel.fillStyle(COLORS.boardShadow, 0.28);
    panel.fillRoundedRect(centerX - 278, 396, 566, 552, 36);
    panel.fillStyle(COLORS.card, 0.98);
    panel.fillRoundedRect(centerX - 285, 388, 570, 552, 36);
    panel.lineStyle(4, COLORS.gold, 0.85);
    panel.strokeRoundedRect(centerX - 285, 388, 570, 552, 36);

    const title = this.add
      .text(centerX, 468, '游戏暂停', {
        fontFamily: FONT_FAMILY,
        fontSize: '52px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5)
      .setDepth(PAUSE_OVERLAY_DEPTH + 2);

    const subtitle = this.add
      .text(centerX, 530, '可以继续游戏，或重新开始本关', {
        fontFamily: FONT_FAMILY,
        fontSize: '25px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setDepth(PAUSE_OVERLAY_DEPTH + 2);

    const continueButton = createTextButton(this, {
      x: centerX,
      y: 626,
      width: 430,
      height: 88,
      label: '继续游戏',
      fontSize: 32,
      onClick: () => this.resumeGame(),
    }).setDepth(PAUSE_OVERLAY_DEPTH + 2);

    const restartButton = createTextButton(this, {
      x: centerX,
      y: 734,
      width: 430,
      height: 88,
      label: '重新开始',
      fontSize: 32,
      variant: 'secondary',
      onClick: () => this.restartLevel(),
    }).setDepth(PAUSE_OVERLAY_DEPTH + 2);

    const backButton = createTextButton(this, {
      x: centerX,
      y: 842,
      width: 430,
      height: 88,
      label: '返回关卡选择',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.LEVEL_SELECT),
    }).setDepth(PAUSE_OVERLAY_DEPTH + 2);

    this.pauseOverlayObjects = [
      overlay,
      panel,
      title,
      subtitle,
      continueButton,
      restartButton,
      backButton,
    ];
  }

  private resumeGame(): void {
    for (const object of this.pauseOverlayObjects) {
      object.destroy();
    }
    this.pauseOverlayObjects = [];
    this.isPaused = false;
    this.setHint('点击人物头像进行选择');
  }

  private restartLevel(): void {
    this.scene.restart({ levelId: this.levelId });
  }
}