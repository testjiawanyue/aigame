import type { BoardGrid, BoardPosition } from '../types/game';
import { hasMatch, hasPossibleMove } from './MatchFinder';

export interface CreateBoardOptions {
  rows: number;
  cols: number;
  characterIds: readonly string[];
  random?: () => number;
  maxAttempts?: number;
}

export function createBoard({
  rows,
  cols,
  characterIds,
  random = Math.random,
  maxAttempts = 200,
}: CreateBoardOptions): BoardGrid {
  if (rows < 3 || cols < 3) {
    throw new Error('棋盘尺寸至少为 3 × 3');
  }
  if (characterIds.length < 3) {
    throw new Error('棋盘至少需要 3 种人物');
  }
  if (new Set(characterIds).size !== characterIds.length) {
    throw new Error('人物 ID 不能重复');
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const board = createBoardWithoutMatches(rows, cols, characterIds, random);
    if (hasPossibleMove(board)) {
      return board;
    }
  }

  // 极端随机情况下使用确定性兜底棋盘，保证仍有至少一次有效交换。
  return createGuaranteedPlayableBoard(rows, cols, characterIds);
}

export interface ReshuffleBoardOptions {
  board: BoardGrid;
  characterIds: readonly string[];
  random?: () => number;
  maxAttempts?: number;
}

/**
 * 重排现有棋盘：优先保留当前人物及数量，并保证重排后无三连且至少存在一次有效交换。
 * 极端随机情况下使用新生成的可玩棋盘兜底，避免玩家卡死。
 */
export function reshuffleBoard({
  board,
  characterIds,
  random = Math.random,
  maxAttempts = 300,
}: ReshuffleBoardOptions): BoardGrid {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;

  if (rows < 3 || cols < 3) {
    throw new Error('棋盘尺寸至少为 3 × 3');
  }
  if (board.some((row) => row.length !== cols)) {
    throw new Error('棋盘每一行的长度必须一致');
  }

  const characters = board.flat();

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const shuffled = [...characters];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const targetIndex = Math.min(
        index,
        Math.max(0, Math.floor(random() * (index + 1))),
      );
      [shuffled[index], shuffled[targetIndex]] = [shuffled[targetIndex], shuffled[index]];
    }

    const candidate = Array.from({ length: rows }, (_, row) =>
      shuffled.slice(row * cols, (row + 1) * cols),
    );

    if (!hasMatch(candidate) && hasPossibleMove(candidate)) {
      return candidate;
    }
  }

  return createBoard({ rows, cols, characterIds, random });
}

export function createBoardWithoutMatches(
  rows: number,
  cols: number,
  characterIds: readonly string[],
  random: () => number = Math.random,
): BoardGrid {
  const board: BoardGrid = Array.from({ length: rows }, () => Array<string>(cols).fill(''));

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      const excluded = new Set<string>();

      if (column >= 2 && board[row][column - 1] === board[row][column - 2]) {
        excluded.add(board[row][column - 1]);
      }
      if (row >= 2 && board[row - 1][column] === board[row - 2][column]) {
        excluded.add(board[row - 1][column]);
      }

      const candidates = characterIds.filter((characterId) => !excluded.has(characterId));
      const randomIndex = Math.min(
        candidates.length - 1,
        Math.max(0, Math.floor(random() * candidates.length)),
      );
      board[row][column] = candidates[randomIndex] ?? characterIds[0];
    }
  }

  return board;
}

function createGuaranteedPlayableBoard(
  rows: number,
  cols: number,
  characterIds: readonly string[],
): BoardGrid {
  const board: BoardGrid = Array.from({ length: rows }, () => Array<string>(cols).fill(''));
  const [first, second] = characterIds;

  if (cols === 3) {
    const third = characterIds[2];
    // 3 列棋盘使用 A B A / B A B / A B C 兜底，交换第 2 列上下两格可形成三连。
    board[0][0] = first;
    board[0][1] = second;
    board[0][2] = first;
    board[1][0] = second;
    board[1][1] = first;
    board[1][2] = second;
    board[2][0] = first;
    board[2][1] = second;
    board[2][2] = third;
  } else {
    // 第一行放置 A B A A，交换前两格后可形成 A A A。
    board[0][0] = first;
    board[0][1] = second;
    board[0][2] = first;
    board[0][3] = first;
  }

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      if (board[row][column]) {
        continue;
      }

      const excluded = new Set<string>();
      if (column >= 2 && board[row][column - 1] === board[row][column - 2]) {
        excluded.add(board[row][column - 1]);
      }
      if (row >= 2 && board[row - 1][column] === board[row - 2][column]) {
        excluded.add(board[row - 1][column]);
      }

      board[row][column] = characterIds.find((characterId) => !excluded.has(characterId)) ?? first;
    }
  }

  return board;
}
export function cloneBoard(board: BoardGrid): BoardGrid {
  return board.map((row) => [...row]);
}

export function swapCells(board: BoardGrid, first: BoardPosition, second: BoardPosition): void {
  const temp = board[first.row][first.column];
  board[first.row][first.column] = board[second.row][second.column];
  board[second.row][second.column] = temp;
}

export function areAdjacent(first: BoardPosition, second: BoardPosition): boolean {
  return Math.abs(first.row - second.row) + Math.abs(first.column - second.column) === 1;
}