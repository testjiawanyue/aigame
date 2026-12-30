import type {
  EngineBoard,
  EngineTile,
  LevelConfig,
  ObstacleConfig,
} from '../../types/game';
import { findEngineMatches, hasEnginePossibleMove } from './MatchEngine';
import { randomIndex, shuffleArray, type RandomSource } from './random';

export type UidAllocator = () => string;

interface Coordinate {
  row: number;
  column: number;
}

export function createTile(characterId: string, allocateUid: UidAllocator): EngineTile {
  return {
    uid: allocateUid(),
    characterId,
    special: null,
    collectible: null,
    obstacle: null,
  };
}

function obstacleLayers(type: ObstacleConfig['type']): number {
  if (type === 'seal') {
    return 2;
  }
  return 1;
}

function candidateCharacters(
  board: EngineBoard,
  row: number,
  column: number,
  characterIds: readonly string[],
): string[] {
  const excluded = new Set<string>();
  if (column >= 2) {
    const left = board[row][column - 1];
    const leftTwo = board[row][column - 2];
    if (left && leftTwo && left.characterId === leftTwo.characterId) {
      excluded.add(left.characterId);
    }
  }
  if (row >= 2) {
    const up = board[row - 1][column];
    const upTwo = board[row - 2][column];
    if (up && upTwo && up.characterId === upTwo.characterId) {
      excluded.add(up.characterId);
    }
  }
  const candidates = characterIds.filter((id) => !excluded.has(id));
  return candidates.length > 0 ? candidates : [...characterIds];
}

function createRawBoard(
  level: LevelConfig,
  pool: readonly string[],
  random: RandomSource,
  allocateUid: UidAllocator,
): EngineBoard {
  const board: EngineBoard = Array.from({ length: level.rows }, () =>
    Array<EngineTile | null>(level.cols).fill(null),
  );

  for (let row = 0; row < level.rows; row += 1) {
    for (let column = 0; column < level.cols; column += 1) {
      const candidates = candidateCharacters(board, row, column, pool);
      const characterId = candidates[randomIndex(random, candidates.length)];
      board[row][column] = createTile(characterId, allocateUid);
    }
  }
  return board;
}

function listCoordinates(rows: number, cols: number): Coordinate[] {
  const coordinates: Coordinate[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      coordinates.push({ row, column });
    }
  }
  return coordinates;
}

export interface DecorateBoardOptions {
  random: RandomSource;
  allocateUid: UidAllocator;
}

/**
 * 按配置在普通棋子上放置障碍和收集物。
 * 障碍与收集物不重叠；封泥 2 层、锁链和薄冰 1 层。
 */
export function decorateEngineBoard(
  board: EngineBoard,
  level: LevelConfig,
  options: DecorateBoardOptions,
): EngineBoard {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const coordinates = shuffleArray(listCoordinates(rows, cols), options.random);
  let cursor = 0;

  for (const obstacleConfig of level.obstacles ?? []) {
    for (let index = 0; index < obstacleConfig.count; index += 1) {
      const coordinate = coordinates[cursor];
      cursor += 1;
      if (!coordinate) {
        throw new Error(`关卡 ${level.levelId} 的障碍数量超过棋盘容量`);
      }
      const tile = board[coordinate.row][coordinate.column];
      if (!tile) {
        throw new Error('无法在空格上放置障碍');
      }
      tile.obstacle = {
        type: obstacleConfig.type,
        layers: obstacleLayers(obstacleConfig.type),
      };
    }
  }

  for (const collectibleTarget of level.itemTargets ?? []) {
    for (let index = 0; index < collectibleTarget.count; index += 1) {
      const coordinate = coordinates[cursor];
      cursor += 1;
      if (!coordinate) {
        throw new Error(`关卡 ${level.levelId} 的收集物数量超过棋盘容量`);
      }
      const tile = board[coordinate.row][coordinate.column];
      if (!tile || tile.obstacle) {
        throw new Error('收集物不能与障碍重叠');
      }
      tile.collectible = collectibleTarget.itemId;
    }
  }

  return board;
}

export function createInitialEngineBoard(
  level: LevelConfig,
  pool: readonly string[],
  random: RandomSource,
  allocateUid: UidAllocator,
): EngineBoard {
  if (pool.length < 3) {
    throw new Error(`关卡 ${level.levelId} 的生成池至少需要 3 种人物`);
  }

  for (let attempt = 0; attempt < 600; attempt += 1) {
    const board = createRawBoard(level, pool, random, allocateUid);
    if (findEngineMatches(board).length > 0) {
      continue;
    }
    decorateEngineBoard(board, level, { random, allocateUid });
    if (hasEnginePossibleMove(board, level.combosEnabled !== false)) {
      return board;
    }
  }

  throw new Error(`关卡 ${level.levelId} 无法生成同时满足无三连和有解条件的棋盘`);
}

export function cloneEngineBoard(board: EngineBoard): EngineBoard {
  return board.map((row) =>
    row.map((tile) =>
      tile
        ? {
            ...tile,
            obstacle: tile.obstacle ? { ...tile.obstacle } : null,
          }
        : null,
    ),
  );
}

