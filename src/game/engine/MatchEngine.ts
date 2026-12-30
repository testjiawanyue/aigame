import type {
  BoardPosition,
  EngineBoard,
  EngineTile,
  SpecialKind,
} from '../../types/game';

export type MatchDirection = 'horizontal' | 'vertical';

export interface EngineMatchGroup {
  characterId: string;
  direction: MatchDirection;
  cells: BoardPosition[];
}

export interface SpecialCreation {
  position: BoardPosition;
  kind: SpecialKind;
  characterId: string;
}

export interface SpecialCombo {
  kind: 'double_tiger' | 'tiger_jade';
  first: BoardPosition;
  second: BoardPosition;
}

export interface ValidMove {
  first: BoardPosition;
  second: BoardPosition;
  combo: SpecialCombo | null;
}

export function positionKey(row: number, column: number): string {
  return `${row}:${column}`;
}

export function parsePositionKey(key: string): BoardPosition {
  const [row, column] = key.split(':').map(Number);
  return { row, column };
}

export function areAdjacent(first: BoardPosition, second: BoardPosition): boolean {
  return Math.abs(first.row - second.row) + Math.abs(first.column - second.column) === 1;
}

export function isInsideBoard(board: EngineBoard, position: BoardPosition): boolean {
  return (
    position.row >= 0 &&
    position.row < board.length &&
    position.column >= 0 &&
    position.column < (board[0]?.length ?? 0)
  );
}

export function isTileMatchable(tile: EngineTile | null): tile is EngineTile {
  return tile !== null && tile.obstacle?.type !== 'seal';
}

export function isSwappableTile(tile: EngineTile | null): tile is EngineTile {
  return tile !== null && tile.obstacle?.type !== 'chain' && tile.obstacle?.type !== 'seal';
}

export function findEngineMatches(board: EngineBoard): EngineMatchGroup[] {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const groups: EngineMatchGroup[] = [];

  for (let row = 0; row < rows; row += 1) {
    let start = 0;
    while (start < cols) {
      const firstTile = board[row][start];
      if (!isTileMatchable(firstTile)) {
        start += 1;
        continue;
      }
      const characterId = firstTile.characterId;
      let end = start + 1;
      while (end < cols) {
        const tile = board[row][end];
        if (!isTileMatchable(tile) || tile.characterId !== characterId) {
          break;
        }
        end += 1;
      }
      if (end - start >= 3) {
        const cells: BoardPosition[] = [];
        for (let column = start; column < end; column += 1) {
          cells.push({ row, column });
        }
        groups.push({ characterId, direction: 'horizontal', cells });
      }
      start = end;
    }
  }

  for (let column = 0; column < cols; column += 1) {
    let start = 0;
    while (start < rows) {
      const firstTile = board[start][column];
      if (!isTileMatchable(firstTile)) {
        start += 1;
        continue;
      }
      const characterId = firstTile.characterId;
      let end = start + 1;
      while (end < rows) {
        const tile = board[end][column];
        if (!isTileMatchable(tile) || tile.characterId !== characterId) {
          break;
        }
        end += 1;
      }
      if (end - start >= 3) {
        const cells: BoardPosition[] = [];
        for (let row = start; row < end; row += 1) {
          cells.push({ row, column });
        }
        groups.push({ characterId, direction: 'vertical', cells });
      }
      start = end;
    }
  }

  return groups;
}

export function collectMatchPositions(groups: readonly EngineMatchGroup[]): Set<string> {
  const positions = new Set<string>();
  for (const group of groups) {
    for (const cell of group.cells) {
      positions.add(positionKey(cell.row, cell.column));
    }
  }
  return positions;
}

export function groupIncludesPosition(
  group: EngineMatchGroup,
  position: BoardPosition,
): boolean {
  return group.cells.some(
    (cell) => cell.row === position.row && cell.column === position.column,
  );
}

export function hasEngineMatch(board: EngineBoard): boolean {
  return findEngineMatches(board).length > 0;
}

export function getSpecialCombo(
  first: EngineTile | null,
  second: EngineTile | null,
): SpecialCombo['kind'] | null {
  if (!first || !second || !first.special || !second.special) {
    return null;
  }

  const firstIsTiger = first.special === 'tiger_h' || first.special === 'tiger_v';
  const secondIsTiger = second.special === 'tiger_h' || second.special === 'tiger_v';
  if (firstIsTiger && secondIsTiger) {
    return 'double_tiger';
  }

  const firstIsJade = first.special === 'jade';
  const secondIsJade = second.special === 'jade';
  if ((firstIsTiger && secondIsJade) || (firstIsJade && secondIsTiger)) {
    return 'tiger_jade';
  }

  return null;
}

/**
 * 检查棋盘是否至少存在一步有效交换。传入地址时仅用于内部临时交换，函数返回前恢复。
 */
export function findValidMoves(
  board: EngineBoard,
  combosEnabled = false,
): ValidMove[] {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const moves: ValidMove[] = [];

  const inspect = (first: BoardPosition, second: BoardPosition): ValidMove | null => {
    const tileA = board[first.row][first.column];
    const tileB = board[second.row][second.column];
    if (!isSwappableTile(tileA) || !isSwappableTile(tileB)) {
      return null;
    }

    const comboKind = combosEnabled ? getSpecialCombo(tileA, tileB) : null;
    if (comboKind) {
      return { first, second, combo: { kind: comboKind, first, second } };
    }
    if (tileA.characterId === tileB.characterId) {
      return null;
    }

    board[first.row][first.column] = tileB;
    board[second.row][second.column] = tileA;
    try {
      const groups = findEngineMatches(board);
      const includesSwap = groups.some(
        (group) => groupIncludesPosition(group, first) || groupIncludesPosition(group, second),
      );
      return includesSwap ? { first, second, combo: null } : null;
    } finally {
      board[first.row][first.column] = tileA;
      board[second.row][second.column] = tileB;
    }
  };

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      const current = { row, column };
      if (column + 1 < cols) {
        const move = inspect(current, { row, column: column + 1 });
        if (move) {
          moves.push(move);
        }
      }
      if (row + 1 < rows) {
        const move = inspect(current, { row: row + 1, column });
        if (move) {
          moves.push(move);
        }
      }
    }
  }

  return moves;
}

export function hasEnginePossibleMove(board: EngineBoard, combosEnabled = false): boolean {
  return findValidMoves(board, combosEnabled).length > 0;
}

function cellInSwap(
  cell: BoardPosition,
  first: BoardPosition,
  second: BoardPosition,
): 'second' | 'first' | null {
  if (cell.row === second.row && cell.column === second.column) {
    return 'second';
  }
  if (cell.row === first.row && cell.column === first.column) {
    return 'first';
  }
  return null;
}

function swapPriority(
  cell: BoardPosition,
  first: BoardPosition,
  second: BoardPosition,
): number {
  const role = cellInSwap(cell, first, second);
  return role === 'second' ? 0 : role === 'first' ? 1 : 2;
}

function sortCandidatePositions(
  positions: BoardPosition[],
  first: BoardPosition,
  second: BoardPosition,
): BoardPosition[] {
  return [...positions].sort((a, b) => {
    const priority = swapPriority(a, first, second) - swapPriority(b, first, second);
    if (priority !== 0) {
      return priority;
    }
    return a.row - b.row || a.column - b.column;
  });
}

/**
 * 按 玉玺 > 烽火台 > 虎符 的优先级，为一次玩家直接交换选择唯一特殊棋子生成位置。
 * 该函数只在首个消除轮次调用，自动连锁不会调用。
 */
export function chooseSpecialCreation(
  board: EngineBoard,
  first: BoardPosition,
  second: BoardPosition,
): SpecialCreation | null {
  const groups = findEngineMatches(board);
  const horizontal = groups.filter((group) => group.direction === 'horizontal');
  const vertical = groups.filter((group) => group.direction === 'vertical');

  const jadePositions = new Map<string, BoardPosition>();
  for (const group of groups) {
    if (group.cells.length < 5) {
      continue;
    }
    for (const cell of group.cells) {
      if (cellInSwap(cell, first, second)) {
        jadePositions.set(positionKey(cell.row, cell.column), cell);
      }
    }
  }
  if (jadePositions.size > 0) {
    const position = sortCandidatePositions([...jadePositions.values()], first, second)[0];
    return {
      position,
      kind: 'jade',
      characterId: board[position.row][position.column]?.characterId ?? '',
    };
  }

  const beaconPositions = new Map<string, BoardPosition>();
  for (const horizontalGroup of horizontal) {
    for (const verticalGroup of vertical) {
      if (horizontalGroup.characterId !== verticalGroup.characterId) {
        continue;
      }
      for (const horizontalCell of horizontalGroup.cells) {
        const intersection = verticalGroup.cells.find(
          (verticalCell) =>
            verticalCell.row === horizontalCell.row &&
            verticalCell.column === horizontalCell.column,
        );
        if (intersection) {
          beaconPositions.set(positionKey(intersection.row, intersection.column), intersection);
        }
      }
    }
  }
  if (beaconPositions.size > 0) {
    const position = sortCandidatePositions([...beaconPositions.values()], first, second)[0];
    return {
      position,
      kind: 'beacon',
      characterId: board[position.row][position.column]?.characterId ?? '',
    };
  }

  const tigerPositions = new Map<string, { position: BoardPosition; kind: 'tiger_h' | 'tiger_v' }>();
  for (const group of groups) {
    if (group.cells.length < 4) {
      continue;
    }
    for (const cell of group.cells) {
      if (!cellInSwap(cell, first, second)) {
        continue;
      }
      tigerPositions.set(positionKey(cell.row, cell.column), {
        position: cell,
        kind: group.direction === 'horizontal' ? 'tiger_h' : 'tiger_v',
      });
    }
  }
  if (tigerPositions.size > 0) {
    const candidates = [...tigerPositions.values()];
    candidates.sort((a, b) => {
      const priority =
        swapPriority(a.position, first, second) - swapPriority(b.position, first, second);
      if (priority !== 0) {
        return priority;
      }
      return a.position.row - b.position.row || a.position.column - b.position.column;
    });
    const chosen = candidates[0];
    return {
      position: chosen.position,
      kind: chosen.kind,
      characterId: board[chosen.position.row][chosen.position.column]?.characterId ?? '',
    };
  }

  return null;
}
