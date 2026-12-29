import type { BoardGrid, BoardPosition } from '../types/game';

export interface MatchResult {
  cells: Set<string>;
  groups: BoardPosition[][];
}

export function positionKey(row: number, column: number): string {
  return `${row}:${column}`;
}

export function findMatches(board: BoardGrid): MatchResult {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const cells = new Set<string>();
  const groups: BoardPosition[][] = [];

  for (let row = 0; row < rows; row += 1) {
    let start = 0;
    while (start < cols) {
      const characterId = board[row][start];
      let end = start + 1;
      while (end < cols && board[row][end] === characterId) {
        end += 1;
      }
      if (characterId && end - start >= 3) {
        const group: BoardPosition[] = [];
        for (let column = start; column < end; column += 1) {
          group.push({ row, column });
          cells.add(positionKey(row, column));
        }
        groups.push(group);
      }
      start = end;
    }
  }

  for (let column = 0; column < cols; column += 1) {
    let start = 0;
    while (start < rows) {
      const characterId = board[start][column];
      let end = start + 1;
      while (end < rows && board[end][column] === characterId) {
        end += 1;
      }
      if (characterId && end - start >= 3) {
        const group: BoardPosition[] = [];
        for (let row = start; row < end; row += 1) {
          group.push({ row, column });
          cells.add(positionKey(row, column));
        }
        groups.push(group);
      }
      start = end;
    }
  }

  return { cells, groups };
}

export function hasMatch(board: BoardGrid): boolean {
  return findMatches(board).cells.size > 0;
}

export function hasPossibleMove(board: BoardGrid): boolean {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;

  const swapCreatesMatch = (
    rowA: number,
    columnA: number,
    rowB: number,
    columnB: number,
  ): boolean => {
    const first = board[rowA][columnA];
    const second = board[rowB][columnB];
    if (first === second) {
      return false;
    }

    board[rowA][columnA] = second;
    board[rowB][columnB] = first;
    try {
      return hasMatch(board);
    } finally {
      board[rowA][columnA] = first;
      board[rowB][columnB] = second;
    }
  };

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      if (column + 1 < cols && swapCreatesMatch(row, column, row, column + 1)) {
        return true;
      }
      if (row + 1 < rows && swapCreatesMatch(row, column, row + 1, column)) {
        return true;
      }
    }
  }

  return false;
}