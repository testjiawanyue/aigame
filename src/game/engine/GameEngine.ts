import { resolveLevelBoardPool } from '../../config';
import type {
  BoardPosition,
  CollectibleId,
  CollectibleProgress,
  EngineBoard,
  EngineTile,
  ItemId,
  LevelConfig,
  LevelStatus,
  SpecialKind,
  TargetProgress,
} from '../../types/game';
import {
  cloneEngineBoard,
  createInitialEngineBoard,
  createTile,
} from './BoardFactory';
import {
  areAdjacent,
  chooseSpecialCreation,
  collectMatchPositions,
  findEngineMatches,
  findValidMoves,
  getSpecialCombo,
  hasEnginePossibleMove,
  isInsideBoard,
  isSwappableTile,
  parsePositionKey,
  positionKey,
  type SpecialCombo,
  type SpecialCreation,
  type ValidMove,
} from './MatchEngine';
import {
  createRandomSeed,
  createSeededRandom,
  shuffleArray,
  type RandomSource,
} from './random';

export const MAX_RESOLVE_ROUNDS = 64;
export const TILE_POINTS = 10;
export const COLLECTIBLE_POINTS = 20;
export const CHAIN_POINTS = 20;
export const SPECIAL_TRIGGER_POINTS = 50;
export const REMAINING_MOVE_POINTS = 20;

export interface ScoreBreakdown {
  tiles: number;
  collectibles: number;
  chains: number;
  specials: number;
  remainingMovesBonus: number;
  total: number;
}

export interface TurnSummary {
  valid: boolean;
  comboTriggered: SpecialCombo['kind'] | null;
  rounds: number;
  extraChains: number;
  removedByCharacter: Record<string, number>;
  removedCount: number;
  collected: Partial<Record<CollectibleId, number>>;
  collectiblesCollected: number;
  chainsBroken: number;
  specialsCreated: SpecialCreation[];
  specialsTriggered: number;
  scoreBreakdown: ScoreBreakdown;
  scoreGained: number;
  shuffled: boolean;
  remainingMoves: number;
  score: number;
  status: LevelStatus;
  stars: number;
}

export interface TurnResult {
  accepted: boolean;
  reason:
    | 'ok'
    | 'not-playing'
    | 'not-adjacent'
    | 'locked'
    | 'no-match';
  summary: TurnSummary | null;
}

export interface ItemActionResult {
  accepted: boolean;
  reason:
    | 'ok'
    | 'not-playing'
    | 'already-used'
    | 'invalid-position'
    | 'empty'
    | 'invalid-status';
  summary: TurnSummary | null;
}

export interface GameEngineOptions {
  seed?: number;
  random?: RandomSource;
  board?: EngineBoard;
  decorateProvidedBoard?: boolean;
  combosEnabled?: boolean;
}

interface MutableSummary {
  comboTriggered: SpecialCombo['kind'] | null;
  rounds: number;
  removedByCharacter: Record<string, number>;
  collected: Partial<Record<CollectibleId, number>>;
  chainsBroken: number;
  specialsCreated: SpecialCreation[];
  specialsTriggered: number;
  tileScore: number;
  collectibleScore: number;
  chainScore: number;
  specialScore: number;
  remainingMovesBonus: number;
  shuffled: boolean;
}

interface ComboResolution {
  kind: SpecialCombo['kind'];
  rangeKeys: Set<string>;
  suppressedSpecialKeys: Set<string>;
}

function createMutableSummary(): MutableSummary {
  return {
    comboTriggered: null,
    rounds: 0,
    removedByCharacter: {},
    collected: {},
    chainsBroken: 0,
    specialsCreated: [],
    specialsTriggered: 0,
    tileScore: 0,
    collectibleScore: 0,
    chainScore: 0,
    specialScore: 0,
    remainingMovesBonus: 0,
    shuffled: false,
  };
}

function effectPositions(
  board: EngineBoard,
  origin: BoardPosition,
  kind: SpecialKind,
): BoardPosition[] {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const result: BoardPosition[] = [];
  const seen = new Set<string>();
  const add = (row: number, column: number): void => {
    if (row < 0 || row >= rows || column < 0 || column >= cols) {
      return;
    }
    const key = positionKey(row, column);
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ row, column });
    }
  };

  if (kind === 'tiger_h') {
    for (let column = 0; column < cols; column += 1) {
      add(origin.row, column);
    }
  } else if (kind === 'tiger_v') {
    for (let row = 0; row < rows; row += 1) {
      add(row, origin.column);
    }
  } else if (kind === 'jade') {
    for (let row = origin.row - 1; row <= origin.row + 1; row += 1) {
      for (let column = origin.column - 1; column <= origin.column + 1; column += 1) {
        add(row, column);
      }
    }
  } else {
    for (let column = 0; column < cols; column += 1) {
      add(origin.row, column);
    }
    for (let row = 0; row < rows; row += 1) {
      add(row, origin.column);
    }
  }
  return result;
}

function addPositionToSet(
  set: Set<string>,
  row: number,
  column: number,
  board: EngineBoard,
): void {
  if (row >= 0 && row < board.length && column >= 0 && column < (board[0]?.length ?? 0)) {
    set.add(positionKey(row, column));
  }
}

function buildComboResolution(
  board: EngineBoard,
  first: BoardPosition,
  second: BoardPosition,
  firstTile: EngineTile,
  kind: SpecialCombo['kind'],
): ComboResolution {
  const rangeKeys = new Set<string>();
  const firstKey = positionKey(first.row, first.column);
  const secondKey = positionKey(second.row, second.column);

  if (kind === 'double_tiger') {
    for (const position of [first, second]) {
      for (let column = 0; column < (board[0]?.length ?? 0); column += 1) {
        addPositionToSet(rangeKeys, position.row, column, board);
      }
      for (let row = 0; row < board.length; row += 1) {
        addPositionToSet(rangeKeys, row, position.column, board);
      }
    }
  } else {
    const jadePosition = firstTile.special === 'jade' ? first : second;
    for (let row = jadePosition.row - 2; row <= jadePosition.row + 2; row += 1) {
      for (let column = jadePosition.column - 2; column <= jadePosition.column + 2; column += 1) {
        addPositionToSet(rangeKeys, row, column, board);
      }
    }
  }

  rangeKeys.add(firstKey);
  rangeKeys.add(secondKey);
  return {
    kind,
    rangeKeys,
    suppressedSpecialKeys: new Set([firstKey, secondKey]),
  };
}

function mergeMutableSummary(target: MutableSummary, source: MutableSummary): void {
  target.rounds = Math.max(target.rounds, source.rounds);
  target.chainScore += source.chainScore;
  target.chainsBroken += source.chainsBroken;
  target.collectibleScore += source.collectibleScore;
  target.specialScore += source.specialScore;
  target.specialsTriggered += source.specialsTriggered;
  target.tileScore += source.tileScore;
  target.remainingMovesBonus += source.remainingMovesBonus;
  target.shuffled = target.shuffled || source.shuffled;
  for (const [characterId, count] of Object.entries(source.removedByCharacter)) {
    target.removedByCharacter[characterId] =
      (target.removedByCharacter[characterId] ?? 0) + count;
  }
  for (const [collectibleId, count] of Object.entries(source.collected)) {
    const id = collectibleId as CollectibleId;
    target.collected[id] = (target.collected[id] ?? 0) + (count ?? 0);
  }
  target.specialsCreated.push(...source.specialsCreated.map((creation) => ({
    ...creation,
    position: { ...creation.position },
  })));
}

/**
 * 纯规则三消引擎：不依赖 Phaser，可在 Node 和浏览器中直接运行。
 * V1.5 实现封泥、薄冰、双虎符/虎符加玉玺组合以及局内道具规则。
 */
export class GameEngine {
  readonly level: LevelConfig;
  readonly seed: number;
  readonly pool: readonly string[];
  private readonly random: RandomSource;
  private readonly combosEnabledValue: boolean;
  private boardValue: EngineBoard;
  private remainingMovesValue: number;
  private scoreValue = 0;
  private statusValue: LevelStatus = 'playing';
  private starsValue = 0;
  private starCapValue = 3;
  private uidCounter = 0;
  private readonly collectedCharacters = new Map<string, number>();
  private readonly collectedItems = new Map<CollectibleId, number>();
  private readonly targetCharacters: ReadonlySet<string>;
  private readonly usedItems = new Set<ItemId>();
  private adReviveUsed = false;
  private lastHints: ValidMove[] = [];

  constructor(level: LevelConfig, options: GameEngineOptions = {}) {
    this.level = level;
    this.pool = resolveLevelBoardPool(level);
    this.seed = options.seed ?? createRandomSeed();
    this.random = options.random ?? createSeededRandom(this.seed);
    this.remainingMovesValue = level.moves;
    this.combosEnabledValue = options.combosEnabled ?? level.combosEnabled !== false;
    this.targetCharacters = new Set(level.targets.map((target) => target.characterId));

    for (const target of level.targets) {
      this.collectedCharacters.set(target.characterId, 0);
    }
    for (const target of level.itemTargets ?? []) {
      this.collectedItems.set(target.itemId, 0);
    }

    if (options.board) {
      this.boardValue = cloneEngineBoard(options.board);
      this.normalizeProvidedBoard();
      if (options.decorateProvidedBoard) {
        this.decorateExistingBoard();
      }
    } else {
      this.boardValue = createInitialEngineBoard(
        level,
        this.pool,
        this.random,
        () => this.allocateUid(),
      );
    }

    this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
  }

  get combosEnabled(): boolean {
    return this.combosEnabledValue;
  }

  private allocateUid(): string {
    this.uidCounter += 1;
    return `tile-${this.uidCounter}`;
  }

  private normalizeProvidedBoard(): void {
    for (const row of this.boardValue) {
      for (let column = 0; column < row.length; column += 1) {
        const tile = row[column];
        if (tile && !tile.uid) {
          tile.uid = this.allocateUid();
        }
      }
    }
  }

  private decorateExistingBoard(): void {
    const flattened = this.boardValue.flat().filter((tile): tile is EngineTile => tile !== null);
    let cursor = 0;
    for (const obstacle of this.level.obstacles ?? []) {
      for (let index = 0; index < obstacle.count && cursor < flattened.length; index += 1) {
        flattened[cursor].obstacle = {
          type: obstacle.type,
          layers: obstacle.type === 'seal' ? 2 : 1,
        };
        cursor += 1;
      }
    }
    for (const collectible of this.level.itemTargets ?? []) {
      for (let index = 0; index < collectible.count && cursor < flattened.length; index += 1) {
        while (cursor < flattened.length && flattened[cursor].obstacle) {
          cursor += 1;
        }
        if (cursor < flattened.length) {
          flattened[cursor].collectible = collectible.itemId;
          cursor += 1;
        }
      }
    }
  }

  getBoard(): EngineBoard {
    return cloneEngineBoard(this.boardValue);
  }

  /** 仅用于渲染和测试读取，不暴露内部可变引用。 */
  getCell(row: number, column: number): EngineTile | null {
    const tile = this.boardValue[row]?.[column];
    if (!tile) {
      return null;
    }
    return {
      ...tile,
      obstacle: tile.obstacle ? { ...tile.obstacle } : null,
    };
  }

  get remainingMoves(): number {
    return this.remainingMovesValue;
  }

  get score(): number {
    return this.scoreValue;
  }

  get status(): LevelStatus {
    return this.statusValue;
  }

  get stars(): number {
    return this.starsValue;
  }

  get starCap(): number {
    return this.starCapValue;
  }

  getUsedItems(): ItemId[] {
    return [...this.usedItems];
  }

  canUseItem(itemId: ItemId): boolean {
    if (this.usedItems.has(itemId)) {
      return false;
    }
    if (itemId === 'extra_moves') {
      return this.statusValue === 'lost' && !this.adReviveUsed;
    }
    return this.statusValue === 'playing';
  }

  isAdReviveUsed(): boolean {
    return this.adReviveUsed;
  }

  /** 广告复活与加步令二选一，同一局尝试内各最多 1 次。 */
  canUseAdRevive(): boolean {
    return (
      this.statusValue === 'lost' &&
      !this.adReviveUsed &&
      !this.usedItems.has('extra_moves')
    );
  }

  getTargetProgress(): TargetProgress[] {
    return this.level.targets.map((target) => {
      const collected = this.collectedCharacters.get(target.characterId) ?? 0;
      return {
        characterId: target.characterId,
        required: target.count,
        collected,
        completed: collected >= target.count,
      };
    });
  }

  getCollectibleProgress(): CollectibleProgress[] {
    return (this.level.itemTargets ?? []).map((target) => {
      const collected = this.collectedItems.get(target.itemId) ?? 0;
      return {
        itemId: target.itemId,
        required: target.count,
        collected,
        completed: collected >= target.count,
      };
    });
  }

  getHintMove(): ValidMove | null {
    return this.lastHints[0] ?? null;
  }

  /**
   * 尝试交换两个相邻格子。
   * V1.5 的两种组合可直接成立；其他交换仍必须形成包含交换格的新匹配。
   */
  attemptSwap(first: BoardPosition, second: BoardPosition): TurnResult {
    if (this.statusValue !== 'playing') {
      return { accepted: false, reason: 'not-playing', summary: null };
    }
    if (!areAdjacent(first, second)) {
      return { accepted: false, reason: 'not-adjacent', summary: null };
    }
    const firstTile = this.boardValue[first.row]?.[first.column] ?? null;
    const secondTile = this.boardValue[second.row]?.[second.column] ?? null;
    if (!isSwappableTile(firstTile) || !isSwappableTile(secondTile)) {
      return { accepted: false, reason: 'locked', summary: null };
    }

    const comboKind = this.combosEnabledValue
      ? getSpecialCombo(firstTile, secondTile)
      : null;

    this.boardValue[first.row][first.column] = secondTile;
    this.boardValue[second.row][second.column] = firstTile;

    if (comboKind) {
      this.remainingMovesValue = Math.max(0, this.remainingMovesValue - 1);
      const combo = buildComboResolution(
        this.boardValue,
        first,
        second,
        firstTile,
        comboKind,
      );
      const comboSummary = this.resolveMatches(null, combo);
      this.finishStableBoard(comboSummary);
      this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
      return { accepted: true, reason: 'ok', summary: this.finalizeSummary(comboSummary) };
    }

    const groups = findEngineMatches(this.boardValue);
    const includesSwap = groups.some((group) =>
      group.cells.some(
        (cell) =>
          (cell.row === first.row && cell.column === first.column) ||
          (cell.row === second.row && cell.column === second.column),
      ),
    );
    if (!includesSwap) {
      this.boardValue[first.row][first.column] = firstTile;
      this.boardValue[second.row][second.column] = secondTile;
      return { accepted: false, reason: 'no-match', summary: null };
    }

    this.remainingMovesValue = Math.max(0, this.remainingMovesValue - 1);
    const creation = chooseSpecialCreation(this.boardValue, first, second);
    const summary = this.resolveMatches(creation, null);
    this.finishStableBoard(summary);
    this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
    return { accepted: true, reason: 'ok', summary: this.finalizeSummary(summary) };
  }

  private resolveMatches(
    initialCreation: SpecialCreation | null,
    initialCombo: ComboResolution | null,
  ): MutableSummary {
    const summary = createMutableSummary();
    let pendingRemovalKeys = initialCombo?.rangeKeys ?? null;
    let suppressedSpecialKeys = new Set(initialCombo?.suppressedSpecialKeys ?? []);
    let round = 1;

    if (initialCombo) {
      summary.comboTriggered = initialCombo.kind;
      summary.specialsTriggered += 2;
      summary.specialScore += SPECIAL_TRIGGER_POINTS * 2;
    }

    while (round <= MAX_RESOLVE_ROUNDS) {
      const groups = findEngineMatches(this.boardValue);
      if (!pendingRemovalKeys && groups.length === 0) {
        break;
      }

      const creation = round === 1 ? initialCreation : null;
      const creationKey = creation
        ? positionKey(creation.position.row, creation.position.column)
        : null;
      const seedKeys = pendingRemovalKeys
        ? new Set(pendingRemovalKeys)
        : collectMatchPositions(groups);
      const removalKeys = new Set(seedKeys);
      if (creationKey) {
        removalKeys.delete(creationKey);
      }

      const triggerQueue: string[] = [];
      const queued = new Set<string>();
      const triggered = new Set(suppressedSpecialKeys);
      const queueIfSpecial = (key: string): void => {
        if (queued.has(key) || triggered.has(key) || key === creationKey) {
          return;
        }
        const position = parsePositionKey(key);
        const tile = this.boardValue[position.row]?.[position.column];
        // 薄冰第一次受击只破冰；封泥覆盖期间不触发特殊棋子。
        if (
          tile?.special &&
          tile.obstacle?.type !== 'ice' &&
          tile.obstacle?.type !== 'seal'
        ) {
          queued.add(key);
          triggerQueue.push(key);
        }
      };

      for (const key of seedKeys) {
        queueIfSpecial(key);
      }

      for (let queueIndex = 0; queueIndex < triggerQueue.length; queueIndex += 1) {
        const key = triggerQueue[queueIndex];
        if (triggered.has(key)) {
          continue;
        }
        const origin = parsePositionKey(key);
        const tile = this.boardValue[origin.row]?.[origin.column];
        if (!tile?.special || tile.obstacle?.type === 'ice' || tile.obstacle?.type === 'seal') {
          continue;
        }
        triggered.add(key);
        summary.specialsTriggered += 1;
        summary.specialScore += SPECIAL_TRIGGER_POINTS;

        for (const affected of effectPositions(this.boardValue, origin, tile.special)) {
          const affectedKey = positionKey(affected.row, affected.column);
          if (affectedKey !== creationKey) {
            removalKeys.add(affectedKey);
          }
          const affectedTile = this.boardValue[affected.row]?.[affected.column];
          if (
            affectedTile?.special &&
            affectedTile.obstacle?.type !== 'ice' &&
            affectedTile.obstacle?.type !== 'seal' &&
            !triggered.has(affectedKey)
          ) {
            queueIfSpecial(affectedKey);
          }
        }
      }

      pendingRemovalKeys = null;
      suppressedSpecialKeys = new Set();

      const actualRemovalKeys = new Set<string>();
      for (const key of removalKeys) {
        const position = parsePositionKey(key);
        const tile = this.boardValue[position.row]?.[position.column];
        if (
          tile &&
          tile.obstacle?.type !== 'ice' &&
          tile.obstacle?.type !== 'seal'
        ) {
          actualRemovalKeys.add(key);
        }
      }

      const sealDamageKeys = new Set<string>();
      for (const key of removalKeys) {
        const position = parsePositionKey(key);
        if (this.boardValue[position.row]?.[position.column]?.obstacle?.type === 'seal') {
          sealDamageKeys.add(key);
        }
      }

      const chainBreakCandidates = new Set<string>();
      for (const key of actualRemovalKeys) {
        const position = parsePositionKey(key);
        const neighbors: BoardPosition[] = [
          { row: position.row - 1, column: position.column },
          { row: position.row + 1, column: position.column },
          { row: position.row, column: position.column - 1 },
          { row: position.row, column: position.column + 1 },
        ];
        for (const neighbor of neighbors) {
          if (!isInsideBoard(this.boardValue, neighbor)) {
            continue;
          }
          const neighborTile = this.boardValue[neighbor.row][neighbor.column];
          if (neighborTile?.obstacle?.type === 'chain') {
            chainBreakCandidates.add(positionKey(neighbor.row, neighbor.column));
          }
          if (neighborTile?.obstacle?.type === 'seal') {
            sealDamageKeys.add(positionKey(neighbor.row, neighbor.column));
          }
        }
      }

      let removedTileCount = 0;
      let collectedCount = 0;
      let chainsBrokenThisRound = 0;

      for (const key of removalKeys) {
        const position = parsePositionKey(key);
        const tile = this.boardValue[position.row]?.[position.column];
        if (!tile) {
          continue;
        }
        if (tile.obstacle?.type === 'ice') {
          tile.obstacle.layers -= 1;
          if (tile.obstacle.layers <= 0) {
            tile.obstacle = null;
          }
          continue;
        }
        if (tile.obstacle?.type === 'seal') {
          continue;
        }
        if (tile.obstacle?.type === 'chain') {
          chainsBrokenThisRound += 1;
        }
        if (tile.collectible) {
          summary.collected[tile.collectible] = (summary.collected[tile.collectible] ?? 0) + 1;
          collectedCount += 1;
          this.collectedItems.set(
            tile.collectible,
            (this.collectedItems.get(tile.collectible) ?? 0) + 1,
          );
        }
        summary.removedByCharacter[tile.characterId] =
          (summary.removedByCharacter[tile.characterId] ?? 0) + 1;
        if (this.targetCharacters.has(tile.characterId)) {
          this.collectedCharacters.set(
            tile.characterId,
            (this.collectedCharacters.get(tile.characterId) ?? 0) + 1,
          );
        }
        removedTileCount += 1;
        this.boardValue[position.row][position.column] = null;
      }

      // 封泥在同一轮所有命中来源去重后只掉 1 层。
      for (const key of sealDamageKeys) {
        const position = parsePositionKey(key);
        const tile = this.boardValue[position.row]?.[position.column];
        if (tile?.obstacle?.type === 'seal') {
          tile.obstacle.layers -= 1;
          if (tile.obstacle.layers <= 0) {
            tile.obstacle = null;
          }
        }
      }

      for (const key of chainBreakCandidates) {
        if (actualRemovalKeys.has(key)) {
          continue;
        }
        const position = parsePositionKey(key);
        const tile = this.boardValue[position.row]?.[position.column];
        if (tile?.obstacle?.type === 'chain') {
          tile.obstacle = null;
          chainsBrokenThisRound += 1;
        }
      }
      summary.chainsBroken += chainsBrokenThisRound;

      if (creation && creationKey) {
        const tile = this.boardValue[creation.position.row]?.[creation.position.column];
        if (tile) {
          if (tile.obstacle?.type === 'ice') {
            tile.obstacle.layers -= 1;
            if (tile.obstacle.layers <= 0) {
              tile.obstacle = null;
            }
          } else if (tile.obstacle?.type !== 'seal') {
            tile.special = creation.kind;
            summary.specialsCreated.push({ ...creation });
          }
        }
      }

      const multiplier = Math.min(round, 5);
      summary.tileScore += removedTileCount * TILE_POINTS * multiplier;
      summary.collectibleScore += collectedCount * COLLECTIBLE_POINTS * multiplier;
      summary.chainScore += chainsBrokenThisRound * CHAIN_POINTS * multiplier;
      summary.rounds = round;

      this.collapseAndRefill();
      round += 1;
    }

    if (findEngineMatches(this.boardValue).length > 0) {
      this.shuffleBoardInternal();
      summary.shuffled = true;
    }

    return summary;
  }

  private collapseAndRefill(): void {
    const rows = this.boardValue.length;
    const cols = this.boardValue[0]?.length ?? 0;
    for (let column = 0; column < cols; column += 1) {
      let writeRow = rows - 1;
      for (let row = rows - 1; row >= 0; row -= 1) {
        const tile = this.boardValue[row][column];
        if (tile) {
          this.boardValue[writeRow][column] = tile;
          if (writeRow !== row) {
            this.boardValue[row][column] = null;
          }
          writeRow -= 1;
        }
      }
      for (let row = writeRow; row >= 0; row -= 1) {
        const characterId = this.pool[Math.floor(this.random() * this.pool.length)] ?? this.pool[0];
        this.boardValue[row][column] = createTile(characterId, () => this.allocateUid());
      }
    }
  }

  private finishStableBoard(summary: MutableSummary): void {
    const allTargetsCompleted = this.allTargetsCompleted();
    if (allTargetsCompleted) {
      this.statusValue = 'won';
    } else if (this.remainingMovesValue <= 0) {
      this.statusValue = 'lost';
    } else if (!hasEnginePossibleMove(this.boardValue, this.combosEnabledValue)) {
      this.shuffleBoardInternal();
      summary.shuffled = true;
    }

    if (this.statusValue === 'won') {
      summary.remainingMovesBonus = this.remainingMovesValue * REMAINING_MOVE_POINTS;
      this.starsValue = this.calculateStars();
    } else {
      summary.remainingMovesBonus = 0;
      this.starsValue = 0;
    }
  }

  private allTargetsCompleted(): boolean {
    const charactersDone = this.level.targets.every(
      (target) => (this.collectedCharacters.get(target.characterId) ?? 0) >= target.count,
    );
    const itemsDone = (this.level.itemTargets ?? []).every(
      (target) => (this.collectedItems.get(target.itemId) ?? 0) >= target.count,
    );
    return charactersDone && itemsDone;
  }

  private calculateStars(): number {
    const twoStarMoves = this.level.twoStarMoves ?? Math.ceil(this.level.moves * 0.15);
    const threeStarMoves = this.level.threeStarMoves ?? Math.ceil(this.level.moves * 0.3);
    let stars = 1;
    if (this.remainingMovesValue >= threeStarMoves) {
      stars = 3;
    } else if (this.remainingMovesValue >= twoStarMoves) {
      stars = 2;
    }
    return Math.min(stars, this.starCapValue, 3);
  }

  private finalizeSummary(summary: MutableSummary): TurnSummary {
    const baseScore =
      summary.tileScore +
      summary.collectibleScore +
      summary.chainScore +
      summary.specialScore +
      summary.remainingMovesBonus;
    this.scoreValue += baseScore;
    return {
      valid: true,
      comboTriggered: summary.comboTriggered,
      rounds: summary.rounds,
      extraChains: Math.max(0, summary.rounds - 1),
      removedByCharacter: { ...summary.removedByCharacter },
      removedCount: Object.values(summary.removedByCharacter).reduce(
        (sum, count) => sum + count,
        0,
      ),
      collected: { ...summary.collected },
      collectiblesCollected: Object.values(summary.collected).reduce(
        (sum, count) => sum + count,
        0,
      ),
      chainsBroken: summary.chainsBroken,
      specialsCreated: summary.specialsCreated.map((creation) => ({
        ...creation,
        position: { ...creation.position },
      })),
      specialsTriggered: summary.specialsTriggered,
      scoreBreakdown: {
        tiles: summary.tileScore,
        collectibles: summary.collectibleScore,
        chains: summary.chainScore,
        specials: summary.specialScore,
        remainingMovesBonus: summary.remainingMovesBonus,
        total: baseScore,
      },
      scoreGained: baseScore,
      shuffled: summary.shuffled,
      remainingMoves: this.remainingMovesValue,
      score: this.scoreValue,
      status: this.statusValue,
      stars: this.starsValue,
    };
  }

  private shuffleBoardInternal(): boolean {
    const rows = this.boardValue.length;
    const cols = this.boardValue[0]?.length ?? 0;
    const movablePositions: BoardPosition[] = [];
    const movableTiles: EngineTile[] = [];

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < cols; column += 1) {
        const tile = this.boardValue[row][column];
        if (!tile) {
          continue;
        }
        if (tile.obstacle?.type === 'chain' || tile.obstacle?.type === 'seal') {
          continue;
        }
        movablePositions.push({ row, column });
        movableTiles.push(tile);
      }
    }

    const tryAssign = (positions: BoardPosition[], tiles: EngineTile[]): EngineBoard | null => {
      const candidate = this.boardValue.map((row) =>
        row.map((tile) =>
          tile
            ? {
                ...tile,
                obstacle: tile.obstacle ? { ...tile.obstacle } : null,
              }
            : null,
        ),
      );
      for (let index = 0; index < positions.length; index += 1) {
        const position = positions[index];
        candidate[position.row][position.column] = tiles[index];
      }
      return findEngineMatches(candidate).length === 0 &&
        hasEnginePossibleMove(candidate, this.combosEnabledValue)
        ? candidate
        : null;
    };

    for (let attempt = 0; attempt < 240; attempt += 1) {
      const shuffledTiles = shuffleArray(movableTiles, this.random);
      const candidate = tryAssign(movablePositions, shuffledTiles);
      if (candidate) {
        this.boardValue = candidate;
        return true;
      }
    }

    const allPositions: BoardPosition[] = [];
    const allTiles: EngineTile[] = [];
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < cols; column += 1) {
        const tile = this.boardValue[row][column];
        if (tile) {
          allPositions.push({ row, column });
          allTiles.push(tile);
        }
      }
    }
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const shuffledTiles = shuffleArray(allTiles, this.random);
      const candidate = tryAssign(allPositions, shuffledTiles);
      if (candidate) {
        this.boardValue = candidate;
        return true;
      }
    }

    this.boardValue = createInitialEngineBoard(
      this.level,
      this.pool,
      this.random,
      () => this.allocateUid(),
    );
    return true;
  }

  /** 玩家主动或自动洗牌入口：不消耗步数、不触发奖励。 */
  shuffleBoard(): boolean {
    if (this.statusValue !== 'playing') {
      return false;
    }
    const result = this.shuffleBoardInternal();
    this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
    return result;
  }

  /**
   * 锤子：只处理目标格，不触发特殊棋子范围与邻接锁链。
   * 移除棋子后正常下落，并允许后续自动匹配；自动匹配不生成新特殊棋子。
   */
  useHammer(position: BoardPosition): ItemActionResult {
    if (this.statusValue !== 'playing') {
      return { accepted: false, reason: 'not-playing', summary: null };
    }
    if (this.usedItems.has('hammer')) {
      return { accepted: false, reason: 'already-used', summary: null };
    }
    if (!isInsideBoard(this.boardValue, position)) {
      return { accepted: false, reason: 'invalid-position', summary: null };
    }
    const tile = this.boardValue[position.row]?.[position.column] ?? null;
    if (!tile) {
      return { accepted: false, reason: 'empty', summary: null };
    }

    this.usedItems.add('hammer');
    const summary = createMutableSummary();

    if (tile.obstacle?.type === 'ice') {
      tile.obstacle.layers -= 1;
      if (tile.obstacle.layers <= 0) {
        tile.obstacle = null;
      }
      this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
      return { accepted: true, reason: 'ok', summary: this.finalizeSummary(summary) };
    }

    if (tile.obstacle?.type === 'seal') {
      tile.obstacle.layers -= 1;
      let sealRemoved = false;
      if (tile.obstacle.layers <= 0) {
        tile.obstacle = null;
        sealRemoved = true;
      }
      if (sealRemoved) {
        const automatic = this.resolveMatches(null, null);
        mergeMutableSummary(summary, automatic);
        summary.rounds = automatic.rounds;
        if (automatic.rounds > 0) {
          this.finishStableBoard(summary);
        }
      }
      this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
      return { accepted: true, reason: 'ok', summary: this.finalizeSummary(summary) };
    }

    if (tile.obstacle?.type === 'chain') {
      summary.chainsBroken += 1;
      summary.chainScore += CHAIN_POINTS;
    }
    if (tile.collectible) {
      summary.collected[tile.collectible] = 1;
      summary.collectibleScore += COLLECTIBLE_POINTS;
      this.collectedItems.set(
        tile.collectible,
        (this.collectedItems.get(tile.collectible) ?? 0) + 1,
      );
    }
    summary.removedByCharacter[tile.characterId] = 1;
    summary.tileScore += TILE_POINTS;
    if (this.targetCharacters.has(tile.characterId)) {
      this.collectedCharacters.set(
        tile.characterId,
        (this.collectedCharacters.get(tile.characterId) ?? 0) + 1,
      );
    }
    this.boardValue[position.row][position.column] = null;
    this.collapseAndRefill();

    const automatic = this.resolveMatches(null, null);
    mergeMutableSummary(summary, automatic);
    summary.rounds = automatic.rounds;
    this.finishStableBoard(summary);
    this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
    return { accepted: true, reason: 'ok', summary: this.finalizeSummary(summary) };
  }

  /** 道具洗牌：每局一次，不消耗步数。 */
  useShuffle(): ItemActionResult {
    if (this.statusValue !== 'playing') {
      return { accepted: false, reason: 'not-playing', summary: null };
    }
    if (this.usedItems.has('shuffle')) {
      return { accepted: false, reason: 'already-used', summary: null };
    }
    const result = this.shuffleBoardInternal();
    if (result) {
      this.usedItems.add('shuffle');
    }
    this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
    return { accepted: result, reason: result ? 'ok' : 'invalid-status', summary: null };
  }

  /** 加步令：只能在失败界面使用，增加 5 步且当局最高 2 星。 */
  useExtraMoves(): ItemActionResult {
    if (this.statusValue !== 'lost') {
      return { accepted: false, reason: 'invalid-status', summary: null };
    }
    if (this.usedItems.has('extra_moves') || this.adReviveUsed) {
      return { accepted: false, reason: 'already-used', summary: null };
    }
    this.usedItems.add('extra_moves');
    this.addMoves(5, 2);
    const summary = createMutableSummary();
    return { accepted: true, reason: 'ok', summary: this.finalizeSummary(summary) };
  }

  /** 激励视频复活：完整观看后 +5 步继续本局，当局最高仅 1 星。 */
  useAdRevive(): ItemActionResult {
    if (this.statusValue !== 'lost') {
      return { accepted: false, reason: 'invalid-status', summary: null };
    }
    if (!this.canUseAdRevive()) {
      return { accepted: false, reason: 'already-used', summary: null };
    }
    this.adReviveUsed = true;
    this.addMoves(5, 1);
    const summary = createMutableSummary();
    return { accepted: true, reason: 'ok', summary: this.finalizeSummary(summary) };
  }

  /** 供广告复活等继续同一局使用：增加步数并限制当局最高星级。 */
  addMoves(count: number, maxStars: 2 | 1 = 2): void {
    if (count <= 0) {
      return;
    }
    this.remainingMovesValue += Math.floor(count);
    this.statusValue = 'playing';
    this.starsValue = 0;
    this.starCapValue = Math.min(this.starCapValue, maxStars);
    this.lastHints = findValidMoves(this.boardValue, this.combosEnabledValue);
  }
}
