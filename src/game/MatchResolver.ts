import type { BoardGrid, BoardPosition } from '../types/game';
import { cloneBoard, createBoardWithoutMatches } from './Board';
import { findMatches, positionKey, type MatchResult } from './MatchFinder';

export interface TileMovement {
  characterId: string;
  from: BoardPosition;
  to: BoardPosition;
}

export interface TileSpawn {
  characterId: string;
  position: BoardPosition;
}

export interface GravityResult {
  board: BoardGrid;
  movements: TileMovement[];
  spawns: TileSpawn[];
}

export interface ResolutionStep {
  chain: number;
  matches: MatchResult;
  removed: BoardPosition[];
  removedByCharacter: Record<string, number>;
  boardAfterRemoval: BoardGrid;
  gravity: GravityResult;
  boardAfter: BoardGrid;
}

export interface ResolutionSummary {
  valid: boolean;
  steps: ResolutionStep[];
  finalBoard: BoardGrid;
  totalRemoved: number;
  removedByCharacter: Record<string, number>;
  maxChain: number;
}

export const MAX_CHAIN_STEPS = 100;

function pickCharacter(characterIds: readonly string[], random: () => number): string {
  const randomIndex = Math.min(
    characterIds.length - 1,
    Math.max(0, Math.floor(random() * characterIds.length)),
  );
  return characterIds[randomIndex];
}

function createsMatchAt(board: BoardGrid, row: number, column: number): boolean {
  const characterId = board[row][column];
  if (!characterId) {
    return false;
  }

  const rows = board.length;
  const cols = board[row].length;
  let horizontalCount = 1;
  for (
    let currentColumn = column - 1;
    currentColumn >= 0 && board[row][currentColumn] === characterId;
    currentColumn -= 1
  ) {
    horizontalCount += 1;
  }
  for (
    let currentColumn = column + 1;
    currentColumn < cols && board[row][currentColumn] === characterId;
    currentColumn += 1
  ) {
    horizontalCount += 1;
  }
  if (horizontalCount >= 3) {
    return true;
  }

  let verticalCount = 1;
  for (
    let currentRow = row - 1;
    currentRow >= 0 && board[currentRow][column] === characterId;
    currentRow -= 1
  ) {
    verticalCount += 1;
  }
  for (
    let currentRow = row + 1;
    currentRow < rows && board[currentRow][column] === characterId;
    currentRow += 1
  ) {
    verticalCount += 1;
  }
  return verticalCount >= 3;
}

function pickCharacterWithoutMatch(
  board: BoardGrid,
  row: number,
  column: number,
  characterIds: readonly string[],
  random: () => number,
): string {
  const candidates: string[] = [];

  for (const characterId of characterIds) {
    board[row][column] = characterId;
    if (!createsMatchAt(board, row, column)) {
      candidates.push(characterId);
    }
  }
  board[row][column] = '';

  if (candidates.length === 0) {
    return pickCharacter(characterIds, random);
  }

  const randomIndex = Math.min(
    candidates.length - 1,
    Math.max(0, Math.floor(random() * candidates.length)),
  );
  return candidates[randomIndex];
}

export function collapseAndRefill(
  board: BoardGrid,
  characterIds: readonly string[],
  random: () => number = Math.random,
  avoidMatches = false,
): GravityResult {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;

  if (rows === 0 || cols === 0) {
    throw new Error('棋盘不能为空');
  }
  if (characterIds.length === 0) {
    throw new Error('至少需要一种人物用于补充');
  }

  const nextBoard: BoardGrid = Array.from({ length: rows }, () => Array<string>(cols).fill(''));
  const movements: TileMovement[] = [];
  const spawns: TileSpawn[] = [];

  for (let column = 0; column < cols; column += 1) {
    let writeRow = rows - 1;

    // 从下往上收集仍存在的人物，保证下落顺序稳定。
    for (let sourceRow = rows - 1; sourceRow >= 0; sourceRow -= 1) {
      const characterId = board[sourceRow][column];
      if (!characterId) {
        continue;
      }

      nextBoard[writeRow][column] = characterId;
      if (sourceRow !== writeRow) {
        movements.push({
          characterId,
          from: { row: sourceRow, column },
          to: { row: writeRow, column },
        });
      }
      writeRow -= 1;
    }

    // 顶部空位生成新人物。
    for (let row = 0; row <= writeRow; row += 1) {
      const characterId = avoidMatches
        ? pickCharacterWithoutMatch(nextBoard, row, column, characterIds, random)
        : pickCharacter(characterIds, random);
      nextBoard[row][column] = characterId;
      spawns.push({ characterId, position: { row, column } });
    }
  }

  return { board: nextBoard, movements, spawns };
}

export function resolveBoard(
  board: BoardGrid,
  characterIds: readonly string[],
  random: () => number = Math.random,
  maxChainSteps: number = MAX_CHAIN_STEPS,
): ResolutionSummary {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;

  if (rows === 0 || cols === 0) {
    throw new Error('棋盘不能为空');
  }
  if (characterIds.length === 0) {
    throw new Error('至少需要一种人物用于补充');
  }

  let current = cloneBoard(board);
  const steps: ResolutionStep[] = [];
  const removedByCharacter: Record<string, number> = {};
  let totalRemoved = 0;
  const safeMaxChainSteps = Number.isFinite(maxChainSteps)
    ? Math.max(1, Math.floor(maxChainSteps))
    : MAX_CHAIN_STEPS;
  const hardChainLimit = Math.max(safeMaxChainSteps + 1, safeMaxChainSteps * 2);

  while (true) {
    const matches = findMatches(current);
    if (matches.cells.size === 0) {
      break;
    }

    // 极端随机源下避免无限连锁；达到硬上限时生成无三连棋盘兜底。
    if (steps.length >= hardChainLimit) {
      current = createBoardWithoutMatches(rows, cols, characterIds, random);
      break;
    }

    const removed: BoardPosition[] = [];
    const stepRemovedByCharacter: Record<string, number> = {};

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < cols; column += 1) {
        if (!matches.cells.has(positionKey(row, column))) {
          continue;
        }

        removed.push({ row, column });
        const characterId = current[row][column];
        if (characterId) {
          stepRemovedByCharacter[characterId] = (stepRemovedByCharacter[characterId] ?? 0) + 1;
          removedByCharacter[characterId] = (removedByCharacter[characterId] ?? 0) + 1;
        }
      }
    }

    const boardAfterRemoval = cloneBoard(current);
    for (const position of removed) {
      boardAfterRemoval[position.row][position.column] = '';
    }

    const chain = steps.length + 1;
    const gravity = collapseAndRefill(
      boardAfterRemoval,
      characterIds,
      random,
      chain >= safeMaxChainSteps,
    );

    steps.push({
      chain,
      matches,
      removed,
      removedByCharacter: stepRemovedByCharacter,
      boardAfterRemoval,
      gravity,
      boardAfter: gravity.board,
    });

    totalRemoved += removed.length;
    current = gravity.board;
  }

  return {
    valid: steps.length > 0,
    steps,
    finalBoard: current,
    totalRemoved,
    removedByCharacter,
    maxChain: steps.length,
  };
}