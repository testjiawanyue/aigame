import assert from 'node:assert/strict';
import { createServer } from 'vite';

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function createMemoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    snapshot() {
      return Object.fromEntries(values);
    },
  };
}

function countRemoved(summary) {
  return Object.values(summary.removedByCharacter).reduce((sum, count) => sum + count, 0);
}

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const {
    areAdjacent,
    cloneBoard,
    createBoard,
    reshuffleBoard,
    swapCells,
  } = await server.ssrLoadModule('/src/game/Board.ts');
  const {
    findMatches,
    hasMatch,
    hasPossibleMove,
  } = await server.ssrLoadModule('/src/game/MatchFinder.ts');
  const {
    collapseAndRefill,
    resolveBoard,
    MAX_CHAIN_STEPS,
  } = await server.ssrLoadModule('/src/game/MatchResolver.ts');
  const { CHARACTER_IDS, LEVELS } = await server.ssrLoadModule('/src/config/index.ts');
  const { LevelManager } = await server.ssrLoadModule('/src/game/LevelManager.ts');
  const {
    ProgressManager,
    progressManager,
  } = await server.ssrLoadModule('/src/game/ProgressManager.ts');
  const {
    SaveService,
    SAVE_STORAGE_KEY,
    SAVE_VERSION,
  } = await server.ssrLoadModule('/src/services/SaveService.ts');
  const {
    ScoreManager,
    calculateStepScore,
  } = await server.ssrLoadModule('/src/game/ScoreManager.ts');
  const { HOME_PREVIEW_ROWS } = await server.ssrLoadModule('/src/config/homePreview.ts');

  // 0. 首页展示棋盘：横竖方向均不能出现三连。
  assert.equal(findMatches(HOME_PREVIEW_ROWS).cells.size, 0, '首页展示棋盘出现三连');

  // 1. 棋盘生成：1000 次随机生成，无初始三连且必有有效交换。
  const counts = Object.fromEntries(CHARACTER_IDS.map((id) => [id, 0]));
  const generationRandom = mulberry32(20261229);
  let generatedCells = 0;

  for (let index = 0; index < 1000; index += 1) {
    const board = createBoard({
      rows: 6,
      cols: 6,
      characterIds: CHARACTER_IDS,
      random: generationRandom,
    });
    assert.equal(board.length, 6);
    assert.ok(board.every((row) => row.length === 6));
    assert.equal(hasMatch(board), false, `第 ${index} 个棋盘出现初始三连`);
    assert.equal(hasPossibleMove(board), true, `第 ${index} 个棋盘没有有效交换`);

    for (const row of board) {
      for (const characterId of row) {
        generatedCells += 1;
        counts[characterId] += 1;
      }
    }
  }

  assert.equal(generatedCells, 36000);
  assert.ok(Object.values(counts).every((count) => count > 5000));

  const fallbackBoard = createBoard({
    rows: 6,
    cols: 6,
    characterIds: CHARACTER_IDS,
    maxAttempts: 0,
  });
  assert.equal(hasMatch(fallbackBoard), false);
  assert.equal(hasPossibleMove(fallbackBoard), true);

  // 最小 3×3 棋盘兜底也必须无三连且存在有效交换。
  const fallbackBoard3x3 = createBoard({
    rows: 3,
    cols: 3,
    characterIds: CHARACTER_IDS,
    maxAttempts: 0,
  });
  assert.equal(hasMatch(fallbackBoard3x3), false, '3×3 兜底棋盘出现三连');
  assert.equal(hasPossibleMove(fallbackBoard3x3), true, '3×3 兜底棋盘没有有效交换');

  // 1.1 死局重排：无有效交换时自动重排，保证无三连且至少存在一次有效交换。
  const deadBoard = CHARACTER_IDS.map((_, row) =>
    CHARACTER_IDS.map((_, column) => CHARACTER_IDS[(row + column) % CHARACTER_IDS.length]),
  );
  assert.equal(hasMatch(deadBoard), false);
  assert.equal(hasPossibleMove(deadBoard), false);

  const deadBoardBeforeShuffle = cloneBoard(deadBoard);
  const shuffledBoard = reshuffleBoard({
    board: deadBoard,
    characterIds: CHARACTER_IDS,
    random: mulberry32(29),
  });
  assert.equal(hasMatch(shuffledBoard), false, '重排后出现三连');
  assert.equal(hasPossibleMove(shuffledBoard), true, '重排后仍无有效交换');
  assert.deepEqual(deadBoard, deadBoardBeforeShuffle, '重排不应修改原棋盘');
  assert.deepEqual(
    shuffledBoard.flat().sort(),
    deadBoard.flat().sort(),
    '重排应优先保留当前人物及数量',
  );

  // 随机种子重排压力验证：所有结果都必须可玩且无三连。
  for (let seed = 0; seed < 200; seed += 1) {
    const candidate = reshuffleBoard({
      board: deadBoard,
      characterIds: CHARACTER_IDS,
      random: mulberry32(seed + 1000),
    });
    assert.equal(hasMatch(candidate), false, `第 ${seed} 次重排后出现三连`);
    assert.equal(hasPossibleMove(candidate), true, `第 ${seed} 次重排后仍无有效交换`);
  }

  // 重排次数耗尽时使用新棋盘兜底，仍保证可玩。
  const reshuffleFallback = reshuffleBoard({
    board: deadBoard,
    characterIds: CHARACTER_IDS,
    random: mulberry32(31),
    maxAttempts: 0,
  });
  assert.equal(hasMatch(reshuffleFallback), false);
  assert.equal(hasPossibleMove(reshuffleFallback), true);

  // 2. 匹配检测：横向、纵向、4 连、交叉去重。
  const matchSample = [
    ['A', 'A', 'A', 'A'],
    ['B', 'C', 'A', 'B'],
    ['A', 'A', 'A', 'B'],
    ['C', 'D', 'A', 'C'],
  ];
  const matchResult = findMatches(matchSample);
  assert.equal(matchResult.cells.size, 9);
  assert.equal(matchResult.groups.length, 3);
  assert.ok(matchResult.cells.has('0:0'));
  assert.ok(matchResult.cells.has('0:3'));
  assert.ok(matchResult.cells.has('2:0'));
  assert.ok(matchResult.cells.has('2:2'));
  assert.ok(matchResult.cells.has('3:2'));

  // 2.1 4 连结算：横向和纵向均一次消除全部 4 个，并最终稳定。
  const horizontalFourBoard = [
    ['A', 'A', 'A', 'A'],
    ['B', 'C', 'D', 'B'],
    ['C', 'D', 'B', 'C'],
    ['D', 'B', 'C', 'D'],
  ];
  const horizontalFourResult = resolveBoard(
    horizontalFourBoard,
    ['A', 'B', 'C', 'D'],
    mulberry32(17),
  );
  assert.equal(horizontalFourResult.valid, true);
  assert.equal(horizontalFourResult.steps[0].removed.length, 4);
  assert.ok(horizontalFourResult.steps[0].removed.every((cell) => cell.row === 0));
  assert.equal(hasMatch(horizontalFourResult.finalBoard), false);

  const verticalFourBoard = [
    ['A', 'B', 'C', 'D'],
    ['A', 'C', 'D', 'B'],
    ['A', 'D', 'B', 'C'],
    ['A', 'B', 'C', 'D'],
  ];
  const verticalFourResult = resolveBoard(
    verticalFourBoard,
    ['A', 'B', 'C', 'D'],
    mulberry32(19),
  );
  assert.equal(verticalFourResult.valid, true);
  assert.equal(verticalFourResult.steps[0].removed.length, 4);
  assert.ok(verticalFourResult.steps[0].removed.every((cell) => cell.column === 0));
  assert.equal(hasMatch(verticalFourResult.finalBoard), false);

  // 3. 相邻判断、复制与交换。
  const original = [
    ['A', 'B'],
    ['C', 'D'],
  ];
  const cloned = cloneBoard(original);
  swapCells(cloned, { row: 0, column: 0 }, { row: 0, column: 1 });
  assert.deepEqual(original, [['A', 'B'], ['C', 'D']]);
  assert.deepEqual(cloned, [['B', 'A'], ['C', 'D']]);
  assert.equal(areAdjacent({ row: 0, column: 0 }, { row: 0, column: 1 }), true);
  assert.equal(areAdjacent({ row: 0, column: 0 }, { row: 1, column: 0 }), true);
  assert.equal(areAdjacent({ row: 0, column: 0 }, { row: 1, column: 1 }), false);
  assert.equal(areAdjacent({ row: 0, column: 0 }, { row: 0, column: 0 }), false);

  // 4. 重力与补充：保留原有方块顺序，顶部补满。
  const gravityBoard = [
    ['A', '', 'C'],
    ['B', '', 'A'],
    ['', 'B', 'B'],
  ];
  const gravity = collapseAndRefill(gravityBoard, ['A', 'B', 'C'], mulberry32(7));
  assert.deepEqual(gravity.board.map((row) => row.length), [3, 3, 3]);
  assert.ok(gravity.board.every((row) => row.every(Boolean)));
  assert.equal(gravity.board[1][0], 'A');
  assert.equal(gravity.board[2][0], 'B');
  assert.equal(gravity.board[0][2], 'C');
  assert.equal(gravity.board[1][2], 'A');
  assert.equal(gravity.board[2][2], 'B');
  assert.equal(gravity.movements.length, 2);
  assert.equal(gravity.spawns.length, 3);

  // 5. 无匹配棋盘：无效交换，不产生消除步骤。
  const stableBoard = [
    ['A', 'B', 'C', 'A'],
    ['B', 'C', 'A', 'B'],
    ['C', 'A', 'B', 'C'],
    ['A', 'B', 'C', 'A'],
  ];
  const invalidResult = resolveBoard(stableBoard, ['A', 'B', 'C'], mulberry32(3));
  assert.equal(invalidResult.valid, false);
  assert.equal(invalidResult.steps.length, 0);
  assert.equal(invalidResult.totalRemoved, 0);
  assert.deepEqual(invalidResult.finalBoard, stableBoard);

  // 6. 有效交换：兜底棋盘的 (0,0) 与 (0,1) 交换后形成横向三连。
  const validSwapBoard = cloneBoard(fallbackBoard);
  swapCells(validSwapBoard, { row: 0, column: 0 }, { row: 0, column: 1 });
  const beforeResolve = cloneBoard(validSwapBoard);
  const validResult = resolveBoard(validSwapBoard, CHARACTER_IDS, mulberry32(11));
  assert.equal(validResult.valid, true);
  assert.ok(validResult.steps.length >= 1);
  assert.deepEqual(validSwapBoard, beforeResolve);
  assert.ok(validResult.steps[0].removed.some((cell) => cell.row === 0 && cell.column === 1));
  assert.ok(validResult.steps[0].removed.some((cell) => cell.row === 0 && cell.column === 2));
  assert.ok(validResult.steps[0].removed.some((cell) => cell.row === 0 && cell.column === 3));
  assert.equal(hasMatch(validResult.finalBoard), false);
  assert.equal(validResult.totalRemoved, countRemoved(validResult));
  assert.equal(validResult.maxChain, validResult.steps.length);

  // 6.1 随机棋盘全部有效交换模拟：任何有效交换都必须至少消除 3 个并最终稳定。
  let fuzzValidSwaps = 0;
  for (let boardIndex = 0; boardIndex < 150; boardIndex += 1) {
    const randomBoard = createBoard({
      rows: 6,
      cols: 6,
      characterIds: CHARACTER_IDS,
      random: mulberry32(boardIndex + 5000),
    });
    for (let row = 0; row < 6; row += 1) {
      for (let column = 0; column < 6; column += 1) {
        const adjacentPositions = [
          { row, column: column + 1 },
          { row: row + 1, column },
        ];

        for (const adjacent of adjacentPositions) {
          if (adjacent.row >= 6 || adjacent.column >= 6) {
            continue;
          }

          const swappedBoard = cloneBoard(randomBoard);
          swapCells(swappedBoard, { row, column }, adjacent);
          const result = resolveBoard(swappedBoard, CHARACTER_IDS, mulberry32(boardIndex + 101));
          if (!result.valid) {
            continue;
          }

          fuzzValidSwaps += 1;
          assert.ok(result.totalRemoved >= 3, '有效交换后消除数量不足 3 个');
          assert.equal(hasMatch(result.finalBoard), false, '有效交换结算后仍存在三连');
          assert.equal(result.totalRemoved, countRemoved(result));
        }
      }
    }
  }
  assert.ok(fuzzValidSwaps > 0);

  // 7. 连锁消除：固定种子产生 5 连锁，共消除 18 个，并最终稳定。
  const cascadeSeed = 1;
  const cascadeBoard = createBoard({
    rows: 6,
    cols: 6,
    characterIds: CHARACTER_IDS,
    random: mulberry32(cascadeSeed),
  });
  swapCells(cascadeBoard, { row: 1, column: 2 }, { row: 1, column: 3 });
  const cascadeResult = resolveBoard(
    cascadeBoard,
    CHARACTER_IDS,
    mulberry32(cascadeSeed ^ 0x9e3779b9),
  );

  assert.equal(cascadeResult.valid, true);
  assert.equal(cascadeResult.maxChain, 5);
  assert.equal(cascadeResult.steps.length, 5);
  assert.equal(cascadeResult.totalRemoved, 18);
  assert.equal(cascadeResult.totalRemoved, countRemoved(cascadeResult));
  assert.deepEqual(cascadeResult.steps.map((step) => step.chain), [1, 2, 3, 4, 5]);
  assert.deepEqual(
    cascadeResult.steps.map((step) => step.removed.length),
    [3, 3, 6, 3, 3],
  );
  assert.ok(
    cascadeResult.steps.every(
      (step) => step.gravity.spawns.length === step.removed.length,
    ),
  );
  assert.equal(hasMatch(cascadeResult.finalBoard), false);
  assert.ok(cascadeResult.finalBoard.every((row) => row.length === 6 && row.every(Boolean)));

  // 极端随机源连续补充相同人物时，连锁必须有上限并保证最终稳定。
  const endlessRandomBoard = [
    ['A', 'A', 'A', 'B'],
    ['C', 'D', 'E', 'F'],
    ['B', 'C', 'D', 'E'],
    ['D', 'E', 'F', 'C'],
  ];
  const endlessRandomResult = resolveBoard(
    endlessRandomBoard,
    ['A', 'B', 'C', 'D', 'E', 'F'],
    () => 0,
    8,
  );
  assert.equal(endlessRandomResult.valid, true);
  assert.equal(hasMatch(endlessRandomResult.finalBoard), false, '极端随机连锁结束后仍有三连');
  assert.ok(
    endlessRandomResult.steps.length <= 16,
    '极端随机连锁超过硬上限，存在卡死风险',
  );
  assert.ok(Number.isFinite(MAX_CHAIN_STEPS) && MAX_CHAIN_STEPS > 0);

  // 8. 关卡规则：分数统计、步数管理、收集目标与胜负判定。
  assert.equal(LEVELS.length, 3);
  assert.deepEqual(LEVELS.map((level) => level.moves), [20, 22, 20]);

  assert.equal(calculateStepScore(3, 1), 30);
  assert.equal(calculateStepScore(6, 2), 120);
  assert.equal(calculateStepScore(0, 3), 0);

  const scoreManager = new ScoreManager();
  assert.equal(scoreManager.score, 0);
  assert.equal(scoreManager.addRemoval(3, 1), 30);
  assert.equal(scoreManager.addRemoval(6, 2), 120);
  assert.equal(scoreManager.score, 150);
  scoreManager.reset();
  assert.equal(scoreManager.score, 0);

  const levelOne = LEVELS[0];
  const levelManager = new LevelManager(levelOne);
  assert.equal(levelManager.remainingMoves, levelOne.moves);
  assert.equal(levelManager.score, 0);
  assert.equal(levelManager.status, 'playing');
  assert.deepEqual(levelManager.getTargetProgress(), [
    {
      characterId: 'qin_shihuang',
      required: 8,
      collected: 0,
      completed: false,
    },
  ]);

  // 无效交换不扣步；有效交换只扣 1 步，所有被消除人物都计分，但只累计目标人物。
  levelManager.consumeMove();
  assert.equal(levelManager.remainingMoves, levelOne.moves - 1);
  assert.equal(levelManager.recordRemovals({ qin_shihuang: 3, li_bai: 2 }, 1), 50);
  assert.equal(levelManager.score, 50);
  assert.equal(levelManager.getTargetProgress()[0].collected, 3);
  assert.equal(levelManager.finishTurn(), 'playing');

  // 连锁消除按连锁层数倍率计分，目标完成后立即判定胜利。
  assert.equal(levelManager.recordRemovals({ qin_shihuang: 5 }, 2), 100);
  assert.equal(levelManager.score, 150);
  assert.equal(levelManager.getTargetProgress()[0].collected, 8);
  assert.equal(levelManager.getTargetProgress()[0].completed, true);
  assert.equal(levelManager.finishTurn(), 'won');
  assert.equal(levelManager.recordRemovals({ qin_shihuang: 3 }, 1), 0, '胜利后不应继续计分');

  // 最后一步完成目标时优先判胜，而不是判负。
  const lastMoveWin = new LevelManager(levelOne);
  for (let move = 0; move < levelOne.moves - 1; move += 1) {
    lastMoveWin.consumeMove();
  }
  lastMoveWin.consumeMove();
  assert.equal(lastMoveWin.remainingMoves, 0);
  lastMoveWin.recordRemovals({ qin_shihuang: 8 }, 2);
  assert.equal(lastMoveWin.score, 160);
  assert.equal(lastMoveWin.finishTurn(), 'won');

  // 步数耗尽且目标未完成时判定失败。
  const failedLevel = new LevelManager(levelOne);
  for (let move = 0; move < levelOne.moves; move += 1) {
    failedLevel.consumeMove();
  }
  assert.equal(failedLevel.remainingMoves, 0);
  assert.equal(failedLevel.finishTurn(), 'lost');
  assert.equal(failedLevel.recordRemovals({ qin_shihuang: 8 }, 1), 0, '失败后不应继续计分');

  // 多目标关卡：完成一个目标后继续游戏，全部完成后才胜利。
  const multiTargetManager = new LevelManager(LEVELS[1]);
  multiTargetManager.consumeMove();
  assert.equal(multiTargetManager.recordRemovals({ zhuge_liang: 8, li_bai: 3 }, 1), 110);
  assert.deepEqual(
    multiTargetManager.getTargetProgress().map((target) => target.completed),
    [true, false],
  );
  assert.equal(multiTargetManager.finishTurn(), 'playing');
  multiTargetManager.recordRemovals({ cao_cao: 8 }, 2);
  assert.equal(multiTargetManager.score, 270);
  assert.deepEqual(
    multiTargetManager.getTargetProgress().map((target) => target.completed),
    [true, true],
  );
  assert.equal(multiTargetManager.finishTurn(), 'won');

  multiTargetManager.reset();
  assert.equal(multiTargetManager.remainingMoves, LEVELS[1].moves);
  assert.equal(multiTargetManager.score, 0);
  assert.equal(multiTargetManager.status, 'playing');
  assert.ok(
    multiTargetManager.getTargetProgress().every((target) => target.collected === 0),
  );

  // 9. 页面流程进度：默认只解锁第 1 关，胜利解锁下一关，最高分只保留更高成绩。
  const flowProgress = new ProgressManager(3);
  assert.equal(flowProgress.unlockedLevel, 1);
  assert.equal(flowProgress.isLevelUnlocked(1), true);
  assert.equal(flowProgress.isLevelUnlocked(2), false);
  assert.equal(flowProgress.isLevelUnlocked(0), false);
  assert.equal(flowProgress.isLevelUnlocked(4), false);
  assert.equal(flowProgress.getResumeLevelId(), 1);
  assert.equal(flowProgress.getNextLevelId(1), 2);
  assert.equal(flowProgress.getNextLevelId(3), null);
  assert.deepEqual(flowProgress.getRecord(1), { bestScore: 0, completed: false });

  flowProgress.recordResult(1, 120, false);
  assert.equal(flowProgress.unlockedLevel, 1);
  assert.equal(flowProgress.getBestScore(1), 120);
  assert.equal(flowProgress.isCompleted(1), false);

  flowProgress.recordResult(1, 90, true);
  assert.equal(flowProgress.unlockedLevel, 2);
  assert.equal(flowProgress.getBestScore(1), 120, '较低成绩不应覆盖最高分');
  assert.equal(flowProgress.isCompleted(1), true);

  flowProgress.recordResult(1, 200, true);
  assert.equal(flowProgress.getBestScore(1), 200);

  flowProgress.recordResult(2, 300, true);
  assert.equal(flowProgress.unlockedLevel, 3);
  flowProgress.recordResult(3, 400, true);
  assert.equal(flowProgress.unlockedLevel, 3, '最后一关不会解锁不存在的第 4 关');
  assert.equal(flowProgress.getResumeLevelId(), 3);

  flowProgress.recordResult(4, 999, true);
  assert.equal(flowProgress.getBestScore(4), 0, '不存在的关卡不应写入记录');

  flowProgress.reset();
  assert.equal(flowProgress.unlockedLevel, 1);
  assert.equal(flowProgress.getBestScore(1), 0);
  assert.equal(flowProgress.isCompleted(1), false);

  progressManager.reset();
  progressManager.recordResult(1, 60, true);
  assert.equal(progressManager.unlockedLevel, 2);
  progressManager.reset();
  assert.equal(progressManager.unlockedLevel, 1);

  // 10. 本地存档：首次创建、进度恢复、最高分、异常存档和存储不可用兜底。
  const saveStorage = createMemoryStorage();
  const saveService = new SaveService({ storage: saveStorage, maxLevelId: 3 });
  const defaultSave = {
    version: SAVE_VERSION,
    unlockedLevel: 1,
    levelRecords: {},
    settings: { soundEnabled: true },
  };

  assert.deepEqual(saveService.getData(), defaultSave);
  assert.ok(saveStorage.getItem(SAVE_STORAGE_KEY), '首次启动应自动写入默认存档');
  assert.deepEqual(JSON.parse(saveStorage.getItem(SAVE_STORAGE_KEY)), defaultSave);

  // 通过新的 ProgressManager 实例模拟关闭浏览器后重新进入。
  const firstSession = new ProgressManager(
    3,
    new SaveService({ storage: saveStorage, maxLevelId: 3 }),
  );
  firstSession.recordResult(1, 120, false);
  firstSession.recordResult(1, 90, true);
  firstSession.recordResult(1, 200, true);

  const secondSession = new ProgressManager(
    3,
    new SaveService({ storage: saveStorage, maxLevelId: 3 }),
  );
  assert.equal(secondSession.unlockedLevel, 2);
  assert.equal(secondSession.getBestScore(1), 200, '最高分应恢复且只保留更高成绩');
  assert.equal(secondSession.isCompleted(1), true);
  assert.equal(secondSession.getResumeLevelId(), 2);

  const savedJson = JSON.parse(saveStorage.getItem(SAVE_STORAGE_KEY));
  assert.equal(savedJson.version, SAVE_VERSION);
  assert.equal(savedJson.unlockedLevel, 2);
  assert.deepEqual(savedJson.levelRecords['1'], { bestScore: 200, completed: true });

  secondSession.recordResult(2, 300, true);
  const thirdSession = new ProgressManager(
    3,
    new SaveService({ storage: saveStorage, maxLevelId: 3 }),
  );
  assert.equal(thirdSession.unlockedLevel, 3);
  assert.equal(thirdSession.getBestScore(2), 300);

  thirdSession.reset();
  const resetSession = new ProgressManager(
    3,
    new SaveService({ storage: saveStorage, maxLevelId: 3 }),
  );
  assert.equal(resetSession.unlockedLevel, 1);
  assert.equal(resetSession.getBestScore(1), 0);
  assert.equal(resetSession.isCompleted(1), false);

  // 设置项应被保留，并随存档恢复。
  const soundService = new SaveService({ storage: saveStorage, maxLevelId: 3 });
  soundService.setSoundEnabled(false);
  const reloadedSound = new SaveService({ storage: saveStorage, maxLevelId: 3 });
  assert.equal(reloadedSound.getData().settings.soundEnabled, false);
  reloadedSound.resetProgress();
  assert.equal(reloadedSound.getData().settings.soundEnabled, false);
  assert.equal(reloadedSound.getData().unlockedLevel, 1);
  reloadedSound.reset();
  assert.equal(reloadedSound.getData().settings.soundEnabled, true);

  // 损坏 JSON 应回退默认存档并自动修复。
  const brokenStorage = createMemoryStorage({ [SAVE_STORAGE_KEY]: '{broken-json' });
  const brokenService = new SaveService({ storage: brokenStorage, maxLevelId: 3 });
  assert.deepEqual(brokenService.getData(), defaultSave);
  assert.deepEqual(JSON.parse(brokenStorage.getItem(SAVE_STORAGE_KEY)), defaultSave);

  // 非法字段应被清洗，不能导致游戏无法启动。
  const malformedStorage = createMemoryStorage({
    [SAVE_STORAGE_KEY]: JSON.stringify({
      version: 1,
      unlockedLevel: 99,
      levelRecords: {
        1: { bestScore: -20, completed: 'yes' },
        2: { bestScore: 12.9, completed: true },
        9: { bestScore: 500, completed: true },
      },
      settings: { soundEnabled: 'no' },
    }),
  });
  const malformedData = new SaveService({
    storage: malformedStorage,
    maxLevelId: 3,
  }).getData();
  assert.equal(malformedData.unlockedLevel, 3);
  assert.deepEqual(malformedData.levelRecords['1'], { bestScore: 0, completed: false });
  assert.deepEqual(malformedData.levelRecords['2'], { bestScore: 12, completed: true });
  assert.equal(malformedData.levelRecords['9'], undefined);
  assert.equal(malformedData.settings.soundEnabled, true);

  const wrongVersionStorage = createMemoryStorage({
    [SAVE_STORAGE_KEY]: JSON.stringify({
      version: 99,
      unlockedLevel: 3,
      levelRecords: {},
      settings: { soundEnabled: false },
    }),
  });
  assert.deepEqual(
    new SaveService({ storage: wrongVersionStorage, maxLevelId: 3 }).getData(),
    defaultSave,
  );

  // LocalStorage 抛异常时，游戏仍应可运行并保留内存进度。
  const throwingStorage = {
    getItem() {
      throw new Error('读取失败');
    },
    setItem() {
      throw new Error('写入失败');
    },
    removeItem() {
      throw new Error('删除失败');
    },
  };
  const resilientService = new SaveService({ storage: throwingStorage, maxLevelId: 3 });
  assert.deepEqual(resilientService.getData(), defaultSave);
  const resilientProgress = new ProgressManager(3, resilientService);
  resilientProgress.recordResult(1, 60, true);
  assert.equal(resilientProgress.unlockedLevel, 2);
  assert.equal(resilientProgress.getBestScore(1), 60);

  console.log('核心算法校验通过：');
  console.log(`- 随机棋盘生成：1000 个棋盘，36000 个格子`);
  console.log('- 首页展示棋盘：无横向或纵向三连');
  console.log('- 初始三连：0；无有效交换：0');
  console.log('- 死局自动重排：200 次重排均无三连且存在有效交换');
  console.log('- 3×3 最小棋盘兜底：无三连且存在有效交换');
  console.log('- 匹配检测：横向、纵向、4 连、交叉去重通过');
  console.log('- 4 连结算：横向、纵向均完整消除并最终稳定');
  console.log(`- 有效交换批量模拟：${fuzzValidSwaps} 次均至少消除 3 个并最终稳定`);
  console.log('- 相邻判断与交换：通过');
  console.log('- 重力下落与顶部补充：通过');
  console.log('- 无效交换：0 次消除、棋盘保持不变');
  console.log('- 有效交换：正确触发消除并最终稳定');
  console.log('- 连锁消除：5 连锁，共消除 18 个人物');
  console.log('- 极端随机连锁保护：有上限且最终无三连');
  console.log('- 关卡规则：步数、计分、收集目标、胜利与失败判定通过');
  console.log('- 页面流程：关卡解锁、最高分记录、重置与返回关卡通过');
  console.log('- 本地存档：首次创建、进度恢复、异常清洗与存储不可用兜底通过');
} finally {
  await server.close();
}