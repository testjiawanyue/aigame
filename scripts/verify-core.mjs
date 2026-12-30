import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

function createMemoryStorage(initial = {}, options = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (options.failWrites) {
        throw new Error('模拟存储空间不足');
      }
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

function makeTile(characterId, uid) {
  return {
    uid,
    characterId,
    special: null,
    collectible: null,
    obstacle: null,
  };
}

function makeBoard(rows) {
  return rows.map((row, rowIndex) =>
    row.map((characterId, columnIndex) =>
      makeTile(characterId, `test-${rowIndex}-${columnIndex}`),
    ),
  );
}

function makePatternBoard(rows, cols) {
  const ids = ['a', 'b', 'c', 'd'];
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, column) =>
      makeTile(ids[(row + column) % ids.length], `pattern-${row}-${column}`),
    ),
  );
}

function createCycleRandom(values) {
  let index = 0;
  let state = 0x12345678;
  return () => {
    if (index < values.length) {
      const value = values[index];
      index += 1;
      return value;
    }
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}
function findTilePosition(board, uid) {
  for (let row = 0; row < board.length; row += 1) {
    for (let column = 0; column < board[row].length; column += 1) {
      if (board[row][column]?.uid === uid) {
        return { row, column };
      }
    }
  }
  return null;
}
function countObstacles(board, type) {
  return board.flat().filter((tile) => tile?.obstacle?.type === type).length;
}

function countCollectibles(board, itemId) {
  return board.flat().filter((tile) => tile?.collectible === itemId).length;
}

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const {
    ALL_LEVELS,
    CHARACTERS,
    CHAPTERS,
    MAIN_LEVELS,
    ITEMS,
    DAILY_TASKS,
    ACHIEVEMENTS,
    CHALLENGE_LEVELS,
    resolveLevelBoardPool,
    getLevelConfig,
  } = await server.ssrLoadModule('/src/config/index.ts');
  const { validateGameConfig } = await server.ssrLoadModule('/src/config/validate.ts');
  const {
    GameEngine,
    MAX_RESOLVE_ROUNDS,
  } = await server.ssrLoadModule('/src/game/engine/GameEngine.ts');
  const {
    chooseSpecialCreation,
    findEngineMatches,
    hasEnginePossibleMove,
  } = await server.ssrLoadModule('/src/game/engine/MatchEngine.ts');
  const {
    ProgressManager,
  } = await server.ssrLoadModule('/src/game/ProgressManager.ts');
  const {
    SaveService,
    SAVE_STORAGE_KEY,
    SAVE_VERSION,
    AD_DAILY_LIMIT,
    createDefaultSave,
    verifySaveChecksum,
  } = await server.ssrLoadModule('/src/services/SaveService.ts');
  const { RELEASE } = await server.ssrLoadModule('/src/config/release.ts');
  const { InventorySystem } = await server.ssrLoadModule('/src/systems/InventorySystem.ts');
  const { EconomySystem } = await server.ssrLoadModule('/src/systems/EconomySystem.ts');
  const {
    DailyTaskSystem,
    getBeijingDateKey,
  } = await server.ssrLoadModule('/src/systems/DailyTaskSystem.ts');
  const { AchievementSystem } = await server.ssrLoadModule('/src/systems/AchievementSystem.ts');
  const { ChallengeSystem } = await server.ssrLoadModule('/src/systems/ChallengeSystem.ts');
  const { AdRewardSystem } = await server.ssrLoadModule('/src/systems/AdRewardSystem.ts');
  const {
    CloudSaveSystem,
    mergeSaveSnapshots,
    hasMeaningfulProgress,
  } = await server.ssrLoadModule('/src/systems/CloudSaveSystem.ts');
  const {
    LeaderboardSystem,
    sortLeaderboardProfiles,
    normalizeLeaderboardProfile,
  } = await server.ssrLoadModule('/src/systems/LeaderboardSystem.ts');
  const { WebPlatformAdapter } = await server.ssrLoadModule('/src/platform/WebPlatformAdapter.ts');
  const { WechatPlatformAdapter } = await server.ssrLoadModule('/src/platform/WechatPlatformAdapter.ts');
  const { DouyinPlatformAdapter } = await server.ssrLoadModule('/src/platform/DouyinPlatformAdapter.ts');

  // 1. 配置校验与资源存在性。
  assert.deepEqual(validateGameConfig(), [], '配置校验存在错误');
  assert.equal(MAIN_LEVELS.length, 40, '主线关卡总数应为 40');
  assert.equal(CHAPTERS.length, 8, '章节总数应为 8');
  assert.equal(CHARACTERS.length, 14, '人物总数应为 14');
  const tileColors = new Set();
  for (const character of CHARACTERS) {
    assert.ok(
      existsSync(resolve('public', character.image)),
      `人物图片资源缺失: ${character.image}`,
    );
    assert.match(character.tileColor, /^#[0-9a-f]{6}$/i, `${character.name}缺少有效棋子识别色`);
    tileColors.add(character.tileColor.toLowerCase());
  }
  assert.equal(tileColors.size, CHARACTERS.length, '人物棋子识别色应互不重复');
  const liBai = CHARACTERS.find((character) => character.id === 'li_bai');
  const zhugeLiang = CHARACTERS.find((character) => character.id === 'zhuge_liang');
  const colorDistance = (left, right) => {
    const parse = (hex) => [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
    ];
    const a = parse(left);
    const b = parse(right);
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  };
  assert.ok(
    colorDistance(liBai.tileColor, zhugeLiang.tileColor) >= 100,
    '李白与诸葛亮的棋子识别色对比度不足',
  );
  for (const level of MAIN_LEVELS) {
    const pool = resolveLevelBoardPool(level);
    assert.equal(new Set(pool).size, pool.length, `第 ${level.levelId} 关生成池重复`);
    for (const target of level.targets) {
      assert.ok(pool.includes(target.characterId), `第 ${level.levelId} 关生成池缺少目标人物`);
    }
  }

  // 2. 40 个主线关卡每关 1000 组随机种子：初始化、障碍/收集物数量、连续结算和贪心推进。
  for (const level of MAIN_LEVELS.filter((item) => item.levelId <= RELEASE.mainLevelLimit)) {
    let simulatedMoves = 0;
    let maxObservedRounds = 0;
    for (let seed = 1; seed <= 1000; seed += 1) {
      const engine = new GameEngine(level, { seed: seed * 7919 + level.levelId });
      const board = engine.getBoard();
      assert.equal(findEngineMatches(board).length, 0, `关卡 ${level.levelId} 种子 ${seed} 出现初始三连`);
      assert.equal(
        hasEnginePossibleMove(board, level.combosEnabled !== false),
        true,
        `关卡 ${level.levelId} 种子 ${seed} 无可用交换`,
      );

      for (const obstacle of level.obstacles ?? []) {
        assert.equal(
          countObstacles(board, obstacle.type),
          obstacle.count,
          `关卡 ${level.levelId} 障碍数量不符`,
        );
      }
      for (const target of level.itemTargets ?? []) {
        assert.equal(
          countCollectibles(board, target.itemId),
          target.count,
          `关卡 ${level.levelId} 收集物数量不符`,
        );
      }

      // 每组种子至少推进 1 步，并定期做完整贪心对局，覆盖连续消除与自动洗牌。
      const maxSteps = seed % 25 === 0 ? 60 : 1;
      for (let step = 0; step < maxSteps && engine.status === 'playing'; step += 1) {
        const hint = engine.getHintMove();
        assert.ok(hint, `关卡 ${level.levelId} 种子 ${seed} 稳定后缺少有效提示`);
        const beforeMoves = engine.remainingMoves;
        const result = engine.attemptSwap(hint.first, hint.second);
        assert.equal(result.accepted, true, `关卡 ${level.levelId} 提示交换失败`);
        assert.ok(result.summary, '有效交换缺少结算摘要');
        assert.ok(
          result.summary.rounds <= MAX_RESOLVE_ROUNDS,
          `关卡 ${level.levelId} 出现超过上限的连锁`,
        );
        assert.equal(
          engine.remainingMoves,
          result.summary.status === 'playing' ? beforeMoves - 1 : result.summary.remainingMoves,
        );
        maxObservedRounds = Math.max(maxObservedRounds, result.summary.rounds);
        simulatedMoves += 1;

        if (engine.status === 'playing') {
          const stableBoard = engine.getBoard();
          assert.equal(
            findEngineMatches(stableBoard).length,
            0,
            `关卡 ${level.levelId} 结算后仍存在待消除匹配`,
          );
          assert.equal(
            hasEnginePossibleMove(stableBoard, level.combosEnabled !== false),
            true,
            `关卡 ${level.levelId} 稳定后无可用交换`,
          );
        }
      }
    }
    assert.ok(simulatedMoves >= 1000, `关卡 ${level.levelId} 模拟步数不足`);
    assert.ok(maxObservedRounds >= 1, `关卡 ${level.levelId} 未触发消除`);
  }

  // 3. 基础交换规则：无效交换不扣步，有效三消正确计数。
  const baseLevel = {
    levelId: 900,
    chapterId: 'test',
    name: '测试关',
    rows: 5,
    cols: 5,
    moves: 10,
    targets: [{ characterId: 'a', count: 99 }],
    boardPool: ['a', 'b', 'c', 'd', 'e'],
  };
  const tripleBoard = makeBoard([
    ['a', 'b', 'a', 'c', 'd'],
    ['c', 'a', 'd', 'e', 'b'],
    ['d', 'e', 'b', 'a', 'c'],
    ['b', 'd', 'c', 'e', 'a'],
    ['e', 'c', 'e', 'b', 'd'],
  ]);
  const tripleEngine = new GameEngine(baseLevel, { board: tripleBoard, seed: 10 });
  const beforeInvalid = JSON.stringify(tripleEngine.getBoard());
  const invalidResult = tripleEngine.attemptSwap({ row: 3, column: 0 }, { row: 4, column: 0 });
  assert.equal(invalidResult.accepted, false, '无效交换不应被接受');
  assert.equal(tripleEngine.remainingMoves, 10, '无效交换不应扣步');
  assert.equal(tripleEngine.score, 0, '无效交换不应计分');
  assert.equal(JSON.stringify(tripleEngine.getBoard()), beforeInvalid, '无效交换未恢复原位');
  assert.equal(
    tripleEngine.attemptSwap({ row: 0, column: 0 }, { row: 0, column: 2 }).reason,
    'not-adjacent',
    '非相邻交换应被拒绝',
  );

  const validResult = tripleEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(validResult.accepted, true);
  assert.equal(tripleEngine.remainingMoves, 9);
  assert.equal(validResult.summary?.removedByCharacter.a >= 3, true);
  assert.equal(tripleEngine.getTargetProgress()[0].collected, validResult.summary?.removedByCharacter.a);
  assert.ok((validResult.summary?.scoreBreakdown.tiles ?? 0) >= 30);
  assert.equal(validResult.summary?.scoreBreakdown.total, validResult.summary?.scoreGained);

  // 4. 特殊棋子：四连虎符、五连玉玺、L/T 烽火台，生成位置符合规则。
  const tigerBoard = makeBoard([
    ['c', 'a', 'a', 'b', 'a'],
    ['b', 'c', 'd', 'a', 'e'],
    ['e', 'b', 'c', 'd', 'a'],
    ['a', 'e', 'b', 'c', 'd'],
    ['d', 'a', 'e', 'b', 'c'],
  ]);
  const tigerEngine = new GameEngine(baseLevel, { board: tigerBoard, seed: 20 });
  const tigerResult = tigerEngine.attemptSwap({ row: 0, column: 3 }, { row: 1, column: 3 });
  assert.equal(tigerResult.accepted, true);
  assert.deepEqual(tigerResult.summary?.specialsCreated[0], {
    position: { row: 0, column: 3 },
    kind: 'tiger_h',
    characterId: 'a',
  });

  const jadeBoard = makeBoard([
    ['a', 'a', 'b', 'a', 'a'],
    ['c', 'd', 'a', 'e', 'b'],
    ['d', 'e', 'b', 'c', 'a'],
    ['e', 'b', 'c', 'd', 'c'],
    ['b', 'c', 'e', 'a', 'd'],
  ]);
  assert.equal(findEngineMatches(jadeBoard).length, 0, '玉玺测试棋盘初始不应有三连');
  const jadeEngine = new GameEngine(baseLevel, { board: jadeBoard, seed: 21 });
  const jadeResult = jadeEngine.attemptSwap({ row: 0, column: 2 }, { row: 1, column: 2 });
  assert.equal(jadeResult.accepted, true);
  assert.equal(jadeResult.summary?.specialsCreated[0]?.kind, 'jade');
  assert.deepEqual(jadeResult.summary?.specialsCreated[0]?.position, { row: 0, column: 2 });

  const beaconBoard = makeBoard([
    ['c', 'a', 'd', 'e', 'b'],
    ['a', 'b', 'a', 'c', 'd'],
    ['d', 'a', 'e', 'b', 'c'],
    ['e', 'a', 'b', 'c', 'd'],
    ['b', 'c', 'd', 'e', 'a'],
  ]);
  assert.equal(findEngineMatches(beaconBoard).length, 0, '烽火台测试棋盘初始不应有三连');
  const beaconEngine = new GameEngine(baseLevel, { board: beaconBoard, seed: 22 });
  const beaconResult = beaconEngine.attemptSwap({ row: 1, column: 1 }, { row: 0, column: 1 });
  assert.equal(beaconResult.accepted, true);
  assert.equal(beaconResult.summary?.specialsCreated[0]?.kind, 'beacon');
  assert.deepEqual(beaconResult.summary?.specialsCreated[0]?.position, { row: 1, column: 1 });

  // 直接验证生成候选优先级接口。
  const jadeSwapped = jadeBoard.map((row) => row.map((tile) => ({ ...tile })));
  [jadeSwapped[0][2], jadeSwapped[1][2]] = [jadeSwapped[1][2], jadeSwapped[0][2]];
  assert.equal(
    chooseSpecialCreation(jadeSwapped, { row: 0, column: 2 }, { row: 1, column: 2 })?.kind,
    'jade',
  );

  // 5. 特殊棋子触发、递归、去重与 50 分/次。
  const triggerBoard = makeBoard([
    ['a', 'b', 'a', 'c', 'd'],
    ['c', 'a', 'd', 'e', 'b'],
    ['d', 'e', 'b', 'a', 'c'],
    ['b', 'd', 'c', 'e', 'a'],
    ['e', 'c', 'e', 'b', 'd'],
  ]);
  triggerBoard[0][0].special = 'jade';
  triggerBoard[1][0].special = 'tiger_h';
  const triggerEngine = new GameEngine(baseLevel, { board: triggerBoard, seed: 23 });
  const triggerResult = triggerEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(triggerResult.accepted, true);
  assert.equal(triggerResult.summary?.specialsTriggered, 2, '递归触发次数错误');
  assert.equal(triggerResult.summary?.scoreBreakdown.specials, 100, '特殊棋子触发计分错误');
  assert.equal(triggerResult.summary?.specialsCreated.length, 0, '三消不应生成特殊棋子');

  // 6. 收集物与特殊棋子生成位置：携带收集物的格子转为特殊棋子时收集物应保留。
  const collectibleBoard = makeBoard([
    ['c', 'a', 'a', 'b', 'a'],
    ['b', 'c', 'd', 'a', 'e'],
    ['e', 'b', 'c', 'd', 'a'],
    ['a', 'e', 'b', 'c', 'd'],
    ['d', 'a', 'e', 'b', 'c'],
  ]);
  collectibleBoard[1][3].collectible = 'bamboo';
  const collectibleLevel = {
    ...baseLevel,
    boardPool: ['a', 'b', 'c', 'd', 'e'],
    itemTargets: [{ itemId: 'bamboo', count: 1 }],
  };
  const collectibleEngine = new GameEngine(collectibleLevel, { board: collectibleBoard, seed: 24 });
  const collectibleResult = collectibleEngine.attemptSwap({ row: 0, column: 3 }, { row: 1, column: 3 });
  assert.equal(collectibleResult.accepted, true);
  assert.equal(collectibleResult.summary?.specialsCreated[0]?.kind, 'tiger_h');
  const createdTile = collectibleEngine.getCell(0, 3);
  assert.equal(createdTile?.special, 'tiger_h', '特殊棋子未生成在原位置');
  assert.equal(createdTile?.collectible, 'bamboo', '特殊棋子生成格的收集物应保留');
  assert.equal(collectibleResult.summary?.collectiblesCollected, 0, '保留格上的收集物不应提前收集');

  const simpleCollectibleBoard = makeBoard([
    ['a', 'b', 'a', 'c', 'd'],
    ['c', 'a', 'd', 'e', 'b'],
    ['d', 'e', 'b', 'a', 'c'],
    ['b', 'd', 'c', 'e', 'a'],
    ['e', 'c', 'e', 'b', 'd'],
  ]);
  simpleCollectibleBoard[0][0].collectible = 'bamboo';
  const simpleCollectibleEngine = new GameEngine(collectibleLevel, {
    board: simpleCollectibleBoard,
    seed: 25,
  });
  const collected = simpleCollectibleEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(collected.summary?.collectiblesCollected, 1);
  assert.equal(simpleCollectibleEngine.getCollectibleProgress()[0].completed, true);

  // 7. 锁链：被匹配时随棋子移除，邻接消除时只解链并保留棋子。
  const chainMatchedBoard = makeBoard([
    ['a', 'b', 'a', 'c', 'd'],
    ['c', 'a', 'd', 'e', 'b'],
    ['d', 'e', 'b', 'a', 'c'],
    ['b', 'd', 'c', 'e', 'a'],
    ['e', 'c', 'e', 'b', 'd'],
  ]);
  chainMatchedBoard[0][2].obstacle = { type: 'chain', layers: 1 };
  const chainMatchedEngine = new GameEngine(baseLevel, { board: chainMatchedBoard, seed: 26 });
  assert.equal(chainMatchedEngine.attemptSwap({ row: 0, column: 1 }, { row: 0, column: 2 }).reason, 'locked');
  const chainMatched = chainMatchedEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(chainMatched.summary?.chainsBroken, 1);
  assert.ok((chainMatched.summary?.scoreBreakdown.chains ?? 0) >= 20);

  const chainAdjacentBoard = makeBoard([
    ['a', 'b', 'a', 'c', 'd'],
    ['c', 'a', 'd', 'e', 'b'],
    ['d', 'e', 'b', 'a', 'c'],
    ['b', 'd', 'c', 'e', 'a'],
    ['e', 'c', 'e', 'b', 'd'],
  ]);
  chainAdjacentBoard[1][0].obstacle = { type: 'chain', layers: 1 };
  const chainAdjacentEngine = new GameEngine(baseLevel, { board: chainAdjacentBoard, seed: 27 });
  const chainAdjacent = chainAdjacentEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(chainAdjacent.summary?.chainsBroken, 1, '邻接锁链应解除');
  assert.equal(chainAdjacent.summary?.removedByCharacter.c, undefined, '邻接锁链棋子不应被移除');

  // 8. 胜负优先级与星级。
  const winLevel = { ...baseLevel, moves: 1, targets: [{ characterId: 'a', count: 1 }] };
  const winEngine = new GameEngine(winLevel, { board: tripleBoard, seed: 28 });
  const winResult = winEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(winResult.summary?.status, 'won', '最后一步完成目标应优先判胜');
  assert.equal(winEngine.remainingMoves, 0);
  assert.equal(winEngine.stars, 1);

  const loseLevel = { ...baseLevel, moves: 1, targets: [{ characterId: 'a', count: 99 }] };
  const loseEngine = new GameEngine(loseLevel, { board: tripleBoard, seed: 29 });
  const loseResult = loseEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(loseResult.summary?.status, 'lost');
  assert.equal(loseEngine.stars, 0);

  const threeStarLevel = { ...baseLevel, moves: 10, targets: [{ characterId: 'a', count: 1 }] };
  const threeStarEngine = new GameEngine(threeStarLevel, { board: tripleBoard, seed: 30 });
  threeStarEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(threeStarEngine.stars, 3, '高剩余步数应获得 3 星');

  const twoStarLevel = {
    ...baseLevel,
    moves: 10,
    targets: [{ characterId: 'a', count: 1 }],
    twoStarMoves: 8,
    threeStarMoves: 10,
  };
  const twoStarEngine = new GameEngine(twoStarLevel, { board: tripleBoard, seed: 31 });
  twoStarEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(twoStarEngine.stars, 2, '星级阈值覆盖应生效');

  // 9. V1.5 封泥与薄冰：锁止、按轮去重扣层、首次破冰不收集。
  const sealedTripleBoard = makeBoard([
    ['a', 'a', 'a'],
    ['b', 'c', 'b'],
    ['c', 'b', 'c'],
  ]);
  sealedTripleBoard[0][1].obstacle = { type: 'seal', layers: 2 };
  assert.equal(findEngineMatches(sealedTripleBoard).length, 0, '封泥棋子不应参与匹配');
  const sealLockLevel = {
    ...baseLevel,
    rows: 3,
    cols: 3,
    targets: [{ characterId: 'a', count: 99 }],
    boardPool: ['a', 'b', 'c'],
  };
  const sealLockEngine = new GameEngine(sealLockLevel, { board: sealedTripleBoard, seed: 40 });
  assert.equal(
    sealLockEngine.attemptSwap({ row: 0, column: 1 }, { row: 0, column: 0 }).reason,
    'locked',
    '封泥棋子不应允许交换',
  );
  assert.equal(sealLockEngine.remainingMoves, 10, '封泥锁定交换不应扣步');

  const sealAdjacentBoard = makeBoard([
    ['a', 'a', 'b', 'c'],
    ['b', 'c', 'a', 'd'],
    ['c', 'd', 'c', 'b'],
    ['d', 'b', 'd', 'a'],
  ]);
  sealAdjacentBoard[1][1].obstacle = { type: 'seal', layers: 2 };
  const sealUid = sealAdjacentBoard[1][1].uid;
  const sealLevel = {
    ...baseLevel,
    rows: 4,
    cols: 4,
    targets: [{ characterId: 'a', count: 99 }],
    boardPool: ['x', 'y', 'z'],
    combosEnabled: true,
  };
  const sealEngine = new GameEngine(sealLevel, {
    board: sealAdjacentBoard,
    seed: 41,
    random: createCycleRandom([0.05, 0.4, 0.75]),
  });
  const sealMatch = sealEngine.attemptSwap({ row: 0, column: 2 }, { row: 1, column: 2 });
  assert.equal(sealMatch.accepted, true);
  const sealAfterMatchPos = findTilePosition(sealEngine.getBoard(), sealUid);
  assert.ok(sealAfterMatchPos, '相邻消除不应移除封泥棋子');
  const sealAfterMatch = sealEngine.getCell(sealAfterMatchPos.row, sealAfterMatchPos.column);
  assert.equal(sealAfterMatch?.obstacle?.type, 'seal');
  assert.equal(sealAfterMatch?.obstacle?.layers, 1, '相邻消除后封泥应只掉 1 层');
  const sealHammer = sealEngine.useHammer(sealAfterMatchPos);
  assert.equal(sealHammer.accepted, true);
  assert.equal(sealEngine.getCell(sealAfterMatchPos.row, sealAfterMatchPos.column)?.obstacle, null);

  const sealComboBoard = makePatternBoard(5, 5);
  sealComboBoard[1][1].special = 'tiger_h';
  sealComboBoard[1][2].special = 'tiger_h';
  sealComboBoard[2][1].obstacle = { type: 'seal', layers: 2 };
  const sealComboUid = sealComboBoard[2][1].uid;
  const sealComboEngine = new GameEngine(
    { ...sealLevel, rows: 5, cols: 5 },
    {
      board: sealComboBoard,
      seed: 42,
      random: createCycleRandom([0.05, 0.4, 0.75]),
    },
  );
  const sealComboResult = sealComboEngine.attemptSwap(
    { row: 1, column: 1 },
    { row: 1, column: 2 },
  );
  assert.equal(sealComboResult.accepted, true);
  const sealAfterComboPos = findTilePosition(sealComboEngine.getBoard(), sealComboUid);
  assert.ok(sealAfterComboPos, '范围命中后封泥棋子应保留');
  assert.equal(
    sealComboEngine.getCell(sealAfterComboPos.row, sealAfterComboPos.column)?.obstacle?.layers,
    1,
    '同一轮多个命中来源对封泥只能扣 1 层',
  );

  const iceHammerBoard = makePatternBoard(4, 4);
  iceHammerBoard[1][1].obstacle = { type: 'ice', layers: 1 };
  iceHammerBoard[1][1].collectible = 'bamboo';
  const iceHammerUid = iceHammerBoard[1][1].uid;
  const iceLevel = {
    ...baseLevel,
    rows: 4,
    cols: 4,
    targets: [{ characterId: 'a', count: 99 }],
    itemTargets: [{ itemId: 'bamboo', count: 1 }],
    boardPool: ['x', 'y', 'z'],
  };
  const iceHammerEngine = new GameEngine(iceLevel, { board: iceHammerBoard, seed: 43 });
  const iceHammerResult = iceHammerEngine.useHammer({ row: 1, column: 1 });
  assert.equal(iceHammerResult.accepted, true);
  const iceHammerTile = iceHammerEngine.getCell(1, 1);
  assert.equal(iceHammerTile?.uid, iceHammerUid, '锤子破冰不应移除棋子');
  assert.equal(iceHammerTile?.obstacle, null, '锤子应破除 1 层薄冰');
  assert.equal(iceHammerTile?.collectible, 'bamboo', '首次破冰不应收集棋子上的目标');
  assert.equal(iceHammerResult.summary?.collectiblesCollected, 0);
  assert.equal(iceHammerResult.summary?.scoreGained, 0, '首次破冰不计分');
  assert.equal(iceHammerEngine.remainingMoves, 10, '锤子不消耗步数');

  const iceMatchBoard = makeBoard([
    ['a', 'a', 'b', 'c'],
    ['b', 'c', 'a', 'd'],
    ['c', 'd', 'c', 'b'],
    ['d', 'b', 'd', 'a'],
  ]);
  iceMatchBoard[0][0].obstacle = { type: 'ice', layers: 1 };
  iceMatchBoard[0][0].collectible = 'bamboo';
  const iceMatchUid = iceMatchBoard[0][0].uid;
  const iceMatchEngine = new GameEngine(iceLevel, {
    board: iceMatchBoard,
    seed: 44,
    random: createCycleRandom([0.05, 0.4, 0.75]),
  });
  const iceMatchResult = iceMatchEngine.attemptSwap({ row: 0, column: 2 }, { row: 1, column: 2 });
  assert.equal(iceMatchResult.accepted, true);
  const iceAfterMatch = iceMatchEngine.getCell(0, 0);
  assert.equal(iceAfterMatch?.uid, iceMatchUid, '薄冰首次命中应保留棋子');
  assert.equal(iceAfterMatch?.obstacle, null, '薄冰首次命中应破冰');
  assert.equal(iceAfterMatch?.collectible, 'bamboo', '薄冰首次命中不应收集物');
  assert.equal(iceMatchResult.summary?.removedByCharacter.a, 2, '结冰棋子不应计入本轮消除');
  assert.equal(iceMatchResult.summary?.collectiblesCollected, 0);
  const iceSecondHit = iceMatchEngine.useHammer({ row: 0, column: 0 });
  assert.equal(iceSecondHit.accepted, true);
  assert.equal(iceMatchEngine.getCell(0, 0)?.uid === iceMatchUid, false, '破冰后再次消除应移除棋子');
  assert.equal(iceSecondHit.summary?.collectiblesCollected, 1, '第二次消除应收集物');

  const iceCreationBoard = makeBoard([
    ['a', 'a', 'c', 'a', 'd'],
    ['b', 'c', 'a', 'b', 'c'],
    ['c', 'd', 'b', 'c', 'd'],
    ['d', 'b', 'd', 'a', 'b'],
  ]);
  iceCreationBoard[1][2].obstacle = { type: 'ice', layers: 1 };
  const iceCreationUid = iceCreationBoard[1][2].uid;
  const iceCreationLevel = {
    ...baseLevel,
    rows: 4,
    cols: 5,
    targets: [{ characterId: 'a', count: 99 }],
    boardPool: ['x', 'y', 'z'],
  };
  const iceCreationEngine = new GameEngine(iceCreationLevel, {
    board: iceCreationBoard,
    seed: 45,
    random: createCycleRandom([0.05, 0.4, 0.75]),
  });
  const iceCreationResult = iceCreationEngine.attemptSwap(
    { row: 0, column: 2 },
    { row: 1, column: 2 },
  );
  assert.equal(iceCreationResult.accepted, true);
  assert.equal(iceCreationResult.summary?.specialsCreated.length, 0, '薄冰生成位不应生成特殊棋子');
  const iceCreationPos = findTilePosition(iceCreationEngine.getBoard(), iceCreationUid);
  assert.ok(iceCreationPos, '薄冰生成位的棋子应保留');
  assert.equal(
    iceCreationEngine.getCell(iceCreationPos.row, iceCreationPos.column)?.special,
    null,
    '薄冰所在格不应生成特殊棋子',
  );

  // 10. V1.5 特殊棋子组合：双虎符、虎符加玉玺、范围内递归与禁用开关。
  const doubleTigerBoard = makePatternBoard(5, 5);
  doubleTigerBoard[1][1].special = 'tiger_h';
  doubleTigerBoard[1][2].special = 'tiger_h';
  const doubleTigerRangeUids = new Set();
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column < 5; column += 1) {
      if (row === 1 || column === 1 || column === 2) {
        doubleTigerRangeUids.add(doubleTigerBoard[row][column].uid);
      }
    }
  }
  const outsideDoubleTigerUid = doubleTigerBoard[0][0].uid;
  const comboLevel = {
    ...baseLevel,
    rows: 5,
    cols: 5,
    targets: [{ characterId: 'a', count: 99 }],
    boardPool: ['x', 'y', 'z'],
    combosEnabled: true,
  };
  const doubleTigerEngine = new GameEngine(comboLevel, {
    board: doubleTigerBoard,
    seed: 46,
    random: createCycleRandom([0.05, 0.4, 0.75]),
  });
  const doubleTigerResult = doubleTigerEngine.attemptSwap(
    { row: 1, column: 1 },
    { row: 1, column: 2 },
  );
  assert.equal(doubleTigerResult.accepted, true, '双虎符直接交换应有效');
  assert.equal(doubleTigerResult.summary?.comboTriggered, 'double_tiger');
  assert.equal(doubleTigerResult.summary?.remainingMoves, 9);
  assert.equal(doubleTigerResult.summary?.specialsTriggered, 2);
  assert.equal(doubleTigerResult.summary?.scoreBreakdown.specials, 100);
  const doubleTigerBoardAfter = doubleTigerEngine.getBoard();
  assert.equal(
    doubleTigerBoardAfter.flat().some((tile) => doubleTigerRangeUids.has(tile?.uid)),
    false,
    '双虎符应清除两枚虎符所在行和列',
  );
  assert.ok(
    findTilePosition(doubleTigerBoardAfter, outsideDoubleTigerUid),
    '双虎符范围外的棋子不应被范围直接清除',
  );

  const combosOffBoard = makePatternBoard(5, 5);
  combosOffBoard[1][1].special = 'tiger_h';
  combosOffBoard[1][2].special = 'tiger_h';
  const combosOffEngine = new GameEngine(
    { ...comboLevel, combosEnabled: false },
    { board: combosOffBoard, seed: 47 },
  );
  const combosOffBefore = JSON.stringify(combosOffEngine.getBoard());
  const combosOffResult = combosOffEngine.attemptSwap(
    { row: 1, column: 1 },
    { row: 1, column: 2 },
  );
  assert.equal(combosOffResult.accepted, false, '关闭组合时相邻虎符无三连应交换无效');
  assert.equal(combosOffEngine.remainingMoves, 10);
  assert.equal(JSON.stringify(combosOffEngine.getBoard()), combosOffBefore, '无效组合交换应回退');

  const tigerJadeBoard = makePatternBoard(8, 8);
  tigerJadeBoard[3][3].special = 'jade';
  tigerJadeBoard[3][4].special = 'tiger_h';
  tigerJadeBoard[1][1].special = 'beacon';
  const tigerJadeRangeUids = new Set();
  for (let row = 1; row <= 5; row += 1) {
    for (let column = 1; column <= 5; column += 1) {
      tigerJadeRangeUids.add(tigerJadeBoard[row][column].uid);
    }
  }
  const outsideTigerJadeUid = tigerJadeBoard[0][0].uid;
  const tigerJadeEngine = new GameEngine(
    { ...comboLevel, rows: 8, cols: 8 },
    {
      board: tigerJadeBoard,
      seed: 48,
      random: createCycleRandom([0.05, 0.4, 0.75]),
    },
  );
  const tigerJadeResult = tigerJadeEngine.attemptSwap(
    { row: 3, column: 3 },
    { row: 3, column: 4 },
  );
  assert.equal(tigerJadeResult.accepted, true, '虎符加玉玺直接交换应有效');
  assert.equal(tigerJadeResult.summary?.comboTriggered, 'tiger_jade');
  assert.equal(tigerJadeResult.summary?.specialsTriggered, 3, '5×5 范围内的烽火台应继续触发');
  assert.equal(tigerJadeResult.summary?.scoreBreakdown.specials, 150);
  const tigerJadeBoardAfter = tigerJadeEngine.getBoard();
  assert.equal(
    tigerJadeBoardAfter.flat().some((tile) => tigerJadeRangeUids.has(tile?.uid)),
    false,
    '虎符加玉玺应以玉玺原位置清 5×5',
  );
  assert.ok(
    findTilePosition(tigerJadeBoardAfter, outsideTigerJadeUid),
    '虎符加玉玺范围外棋子应保留',
  );
  // 11. V1.5 道具：锤子、洗牌、加步令及每局一次限制。
  const hammerSpecialBoard = makePatternBoard(5, 5);
  hammerSpecialBoard[1][1].special = 'tiger_h';
  hammerSpecialBoard[1][3].special = 'beacon';
  const hammerBeaconUid = hammerSpecialBoard[1][3].uid;
  const hammerSpecialEngine = new GameEngine(comboLevel, {
    board: hammerSpecialBoard,
    seed: 50,
    random: createCycleRandom([0.05, 0.4, 0.75]),
  });
  const hammerSpecialResult = hammerSpecialEngine.useHammer({ row: 1, column: 1 });
  assert.equal(hammerSpecialResult.accepted, true);
  assert.equal(hammerSpecialResult.summary?.specialsTriggered, 0, '锤子不应触发特殊范围');
  assert.ok(
    findTilePosition(hammerSpecialEngine.getBoard(), hammerBeaconUid),
    '锤子不应清除同行其他特殊棋子',
  );
  assert.equal(hammerSpecialEngine.remainingMoves, 10, '锤子不消耗步数');
  assert.equal(
    hammerSpecialEngine.useHammer({ row: 1, column: 3 }).reason,
    'already-used',
    '每局锤子只能使用一次',
  );

  const chainHammerBoard = makePatternBoard(5, 5);
  chainHammerBoard[1][1].obstacle = { type: 'chain', layers: 1 };
  chainHammerBoard[1][2].obstacle = { type: 'chain', layers: 1 };
  const adjacentChainUid = chainHammerBoard[1][2].uid;
  const chainHammerEngine = new GameEngine(comboLevel, {
    board: chainHammerBoard,
    seed: 51,
    random: createCycleRandom([0.05, 0.4, 0.75]),
  });
  const chainHammerResult = chainHammerEngine.useHammer({ row: 1, column: 1 });
  assert.equal(chainHammerResult.accepted, true);
  assert.equal(chainHammerResult.summary?.chainsBroken, 1);
  assert.equal(chainHammerResult.summary?.scoreBreakdown.chains, 20);
  const adjacentChainPos = findTilePosition(chainHammerEngine.getBoard(), adjacentChainUid);
  assert.ok(adjacentChainPos, '锤子不应连带移除相邻锁链棋子');
  assert.equal(
    chainHammerEngine.getCell(adjacentChainPos.row, adjacentChainPos.column)?.obstacle?.type,
    'chain',
    '锤子不应解除相邻锁链',
  );

  const shuffleLevel = {
    ...baseLevel,
    rows: 5,
    cols: 5,
    boardPool: ['a', 'b', 'c', 'd', 'e'],
    combosEnabled: true,
  };
  const shuffleUseBoard = makePatternBoard(5, 5);
  shuffleUseBoard[0][0].obstacle = { type: 'chain', layers: 1 };
  shuffleUseBoard[0][1].obstacle = { type: 'seal', layers: 2 };
  const shuffleChainUid = shuffleUseBoard[0][0].uid;
  const shuffleSealUid = shuffleUseBoard[0][1].uid;
  const shuffleUseEngine = new GameEngine(shuffleLevel, { board: shuffleUseBoard, seed: 52 });
  const shuffleUse = shuffleUseEngine.useShuffle();
  assert.equal(shuffleUse.accepted, true);
  assert.equal(shuffleUseEngine.remainingMoves, 10, '洗牌道具不消耗步数');
  const shuffledUseBoard = shuffleUseEngine.getBoard();
  assert.equal(findEngineMatches(shuffledUseBoard).length, 0, '道具洗牌后不应有三连');
  assert.equal(hasEnginePossibleMove(shuffledUseBoard, true), true, '道具洗牌后应有有效交换');
  assert.equal(shuffledUseBoard[0][0].uid, shuffleChainUid, '洗牌应优先保持锁链原位');
  assert.equal(shuffledUseBoard[0][1].uid, shuffleSealUid, '洗牌应优先保持封泥原位');
  assert.equal(shuffleUseEngine.useShuffle().reason, 'already-used', '每局洗牌只能使用一次');

  const reviveEngine = new GameEngine(loseLevel, { board: tripleBoard, seed: 53 });
  const reviveLose = reviveEngine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
  assert.equal(reviveLose.summary?.status, 'lost');
  const reviveBoardBefore = JSON.stringify(reviveEngine.getBoard());
  const reviveScoreBefore = reviveEngine.score;
  const reviveTargetsBefore = JSON.stringify(reviveEngine.getTargetProgress());
  const reviveResult = reviveEngine.useExtraMoves();
  assert.equal(reviveResult.accepted, true);
  assert.equal(reviveEngine.status, 'playing');
  assert.equal(reviveEngine.remainingMoves, 5);
  assert.equal(reviveEngine.score, reviveScoreBefore, '加步令不应改变分数');
  assert.equal(JSON.stringify(reviveEngine.getBoard()), reviveBoardBefore, '加步令应保留棋盘');
  assert.equal(JSON.stringify(reviveEngine.getTargetProgress()), reviveTargetsBefore);
  assert.equal(reviveEngine.starCap, 2, '加步令后当局最高应为 2 星');
  assert.equal(reviveEngine.useExtraMoves().accepted, false);
  assert.ok(reviveEngine.getUsedItems().includes('extra_moves'));
  // 9. 洗牌保证无三连且存在有效交换。
  for (let index = 0; index < 100; index += 1) {
    const level = getLevelConfig(30);
    const engine = new GameEngine(level, { seed: 1000 + index });
    engine.shuffleBoard();
    const board = engine.getBoard();
    assert.equal(findEngineMatches(board).length, 0, '洗牌后出现三连');
    assert.equal(hasEnginePossibleMove(board, false), true, '洗牌后没有有效交换');
  }

  // 12. 旧版存档迁移到 V2.0 v4：保留进度、校验值、补发已完成章节金币且不重复。
  const legacySave = {
    version: 1,
    unlockedLevel: 2,
    levelRecords: {
      '1': { bestScore: 1200, completed: true },
    },
    settings: { soundEnabled: false },
  };
  const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: JSON.stringify(legacySave) });
  const service = new SaveService({ storage, maxLevelId: 40 });
  const migrated = service.getData();
  assert.equal(SAVE_VERSION, 4);
  assert.equal(migrated.version, 4);
  assert.equal(migrated.unlockedLevel, 2);
  assert.equal(migrated.levelRecords['1'].bestScore, 1200);
  assert.equal(migrated.levelRecords['1'].completed, true);
  assert.equal(migrated.levelRecords['1'].bestStars, 1);
  assert.equal(migrated.settings.soundEnabled, false);
  assert.equal(typeof migrated.settings.vibrationEnabled, 'boolean');
  assert.equal(migrated.coins, 0, '未完成完整章节的旧存档不应补发章节金币');
  assert.equal(Object.keys(migrated.inventory).length, ITEMS.length);
  assert.equal(Object.keys(migrated.dailyTasks.tasks).length, DAILY_TASKS.length);
  assert.equal(Object.keys(migrated.achievements.entries).length, ACHIEVEMENTS.length);
  assert.equal(Object.keys(migrated.challenges).length, CHALLENGE_LEVELS.length);
  assert.ok(storage.snapshot()[`${SAVE_STORAGE_KEY}-backup`], '迁移前应保留备份');

  const v2Records = {};
  for (let levelId = 1; levelId <= 5; levelId += 1) {
    v2Records[String(levelId)] = { bestScore: 1000 + levelId, completed: true, bestStars: 3 };
  }
  const v2Save = {
    version: 2,
    unlockedLevel: 6,
    levelRecords: v2Records,
    chapters: {
      chapter_1: { unlocked: true, rewardClaimed: false },
      chapter_2: { unlocked: true, rewardClaimed: false },
    },
    unlockedCharacters: ['qin_shihuang'],
    settings: { soundEnabled: true, vibrationEnabled: false },
  };
  const v2Storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: JSON.stringify(v2Save) });
  const v2Service = new SaveService({ storage: v2Storage, maxLevelId: 40 });
  const v2Migrated = v2Service.getData();
  assert.equal(v2Migrated.version, 4);
  assert.equal(v2Migrated.coins, 100, 'V1.0 已完成第一章应补发 100 金币');
  assert.equal(v2Migrated.chapters.chapter_1.rewardClaimed, true);
  assert.equal(v2Migrated.settings.vibrationEnabled, false, '迁移不应丢失震动设置');
  const v2Reloaded = new SaveService({ storage: v2Storage, maxLevelId: 40 }).getData();
  assert.equal(v2Reloaded.coins, 100, '重复读取迁移后存档不应重复补发金币');

  // 损坏存档、范围异常值与写入失败兜底。
  const corruptStorage = createMemoryStorage({ [SAVE_STORAGE_KEY]: '{broken' });
  const recovered = new SaveService({ storage: corruptStorage, maxLevelId: 40 }).getData();
  assert.equal(recovered.version, SAVE_VERSION);
  assert.equal(recovered.unlockedLevel, 1);

  const sanitizeStorage = createMemoryStorage();
  const sanitizeService = new SaveService({ storage: sanitizeStorage, maxLevelId: 40 });
  const sanitized = sanitizeService.update({
    coins: -99,
    inventory: { hammer: 99, shuffle: -5, extra_moves: 3 },
    levelRecords: {
      '1': { bestScore: -1, completed: true, bestStars: 99 },
    },
  });
  assert.equal(sanitized.coins, 0, '负金币应修正为 0');
  assert.equal(sanitized.inventory.hammer, 9, '背包数量不得超过上限 9');
  assert.equal(sanitized.inventory.shuffle, 0, '负库存应修正为 0');
  assert.equal(sanitized.inventory.extra_moves, 3);
  assert.equal(sanitized.levelRecords['1'].bestStars, 3, '星级不得超过 3');

  const failingStorage = createMemoryStorage({}, { failWrites: true });
  const failingService = new SaveService({ storage: failingStorage, maxLevelId: 40 });
  const updated = failingService.update({ unlockedLevel: 3 });
  assert.equal(updated.unlockedLevel, 3);

  // 13. 进度、星级、章节与图鉴解锁。
  const progressStorage = createMemoryStorage();
  const progressSave = new SaveService({ storage: progressStorage, maxLevelId: 40 });
  const progress = new ProgressManager(40, progressSave);
  progress.recordResult(1, 900, true, 2);
  progress.recordResult(1, 700, true, 1);
  assert.equal(progress.getBestScore(1), 900, '低分重玩覆盖了最高分');
  assert.equal(progress.getBestStars(1), 2, '低星重玩覆盖了最高星');
  for (let levelId = 2; levelId <= 5; levelId += 1) {
    progress.recordResult(levelId, 1000, true, 3);
  }
  assert.equal(progress.isChapterUnlocked('chapter_2'), true, '通关第 5 关后应解锁第二章');
  assert.equal(progress.isChapterUnlocked('chapter_3'), false, '未通关第 9 关不应解锁第三章');
  assert.equal(progress.isCharacterUnlocked('qin_shihuang'), true, '通关第 5 关后应解锁秦始皇');
  assert.equal(progress.getTotalStars(), 14);
  const reloadedProgress = new ProgressManager(40, new SaveService({ storage: progressStorage, maxLevelId: 40 }));
  assert.equal(reloadedProgress.getBestStars(1), 2, '重开后星级未恢复');
  assert.equal(reloadedProgress.isChapterUnlocked('chapter_2'), true, '重开后章节解锁未恢复');

  // 14. V1.5 金币、背包、商店、满仓折算与章节首次奖励防重。
  const economyStorage = createMemoryStorage();
  const economySave = new SaveService({ storage: economyStorage, maxLevelId: 40 });
  const inventory = new InventorySystem(economySave);
  const economy = new EconomySystem(economySave, inventory);
  assert.equal(economy.getCoins(), 0);
  economy.addCoins(500);
  const hammerPurchase = economy.purchaseItem('hammer');
  assert.equal(hammerPurchase.accepted, true);
  assert.equal(hammerPurchase.coins, 420);
  assert.equal(inventory.getCount('hammer'), 1);
  assert.equal(inventory.getSnapshot().purchases.hammer, 1);
  const rewardGrant = economy.grantReward(50, 'shuffle', 1);
  assert.equal(rewardGrant.coinsAdded, 50);
  assert.equal(inventory.getCount('shuffle'), 1);

  economy.addCoins(2000);
  for (let index = 0; index < 8; index += 1) {
    assert.equal(economy.purchaseItem('hammer').accepted, true);
  }
  assert.equal(inventory.getCount('hammer'), 9);
  const fullPurchase = economy.purchaseItem('hammer');
  assert.equal(fullPurchase.accepted, false, '满背包购买应被禁止');
  assert.equal(fullPurchase.reason, 'inventory-full');
  assert.equal(fullPurchase.coins, 1830, '满背包购买失败不应扣金币');
  assert.equal(inventory.getSnapshot().purchases.hammer, 9);

  const partialFill = inventory.grantItem('shuffle', 8);
  assert.equal(partialFill.added, 8);
  assert.equal(inventory.getCount('shuffle'), 9);
  const overflowReward = inventory.grantItem('shuffle', 2);
  assert.equal(overflowReward.added, 0);
  assert.equal(overflowReward.overflow, 2);
  assert.equal(overflowReward.conversionCoins, 60, '满仓溢出应按商店价格 50% 转金币');
  assert.equal(economy.getCoins(), 1890);
  assert.equal(inventory.consumeItem('shuffle'), true);
  assert.equal(inventory.getCount('shuffle'), 8);
  inventory.recordUse('shuffle');
  assert.equal(inventory.getSnapshot().usage.shuffle, 1);
  assert.equal(economy.spendCoins(999999), false, '余额不足时不得出现负金币');
  assert.equal(economy.getCoins(), 1890);
  assert.equal(economy.spendCoins(1890), true);
  assert.equal(economy.purchaseItem('shuffle').reason, 'insufficient-coins');
  assert.equal(economy.getCoins(), 0);

  const economyReloaded = new SaveService({ storage: economyStorage, maxLevelId: 40 }).getData();
  assert.equal(economyReloaded.coins, 0);
  assert.equal(economyReloaded.inventory.hammer, 9);
  assert.equal(economyReloaded.inventory.shuffle, 8);
  assert.equal(economyReloaded.purchases.hammer, 9);
  assert.equal(economyReloaded.itemUsage.shuffle, 1);

  const chapterStorage = createMemoryStorage();
  const chapterSave = new SaveService({ storage: chapterStorage, maxLevelId: 40 });
  const chapterProgress = new ProgressManager(40, chapterSave);
  const chapterInventory = new InventorySystem(chapterSave);
  const chapterEconomy = new EconomySystem(chapterSave, chapterInventory);
  for (let levelId = 1; levelId <= 5; levelId += 1) {
    chapterProgress.recordResult(levelId, 1000, true, 3);
  }
  const firstChapterSync = chapterEconomy.syncChapterRewards(chapterProgress);
  assert.deepEqual(firstChapterSync.awardedChapterIds, ['chapter_1']);
  assert.equal(firstChapterSync.coinsAwarded, 100);
  assert.equal(chapterEconomy.getCoins(), 100);
  assert.equal(chapterEconomy.syncChapterRewards(chapterProgress).coinsAwarded, 0, '章节金币不得重复发放');
  for (let levelId = 6; levelId <= 9; levelId += 1) {
    chapterProgress.recordResult(levelId, 1000, true, 3);
  }
  const secondChapterSync = chapterEconomy.syncChapterRewards(chapterProgress);
  assert.deepEqual(secondChapterSync.awardedChapterIds, ['chapter_2']);
  assert.equal(secondChapterSync.coinsAwarded, 150);
  assert.equal(chapterEconomy.getCoins(), 250);
  assert.equal(chapterProgress.getChapterState('chapter_2').rewardClaimed, true);

  // 15. V1.5 支线挑战关：解锁、独立记录与首次 100 金币防重。
  assert.equal(RELEASE.challengesEnabled, true);
  const challengeStorage = createMemoryStorage();
  const challengeSave = new SaveService({ storage: challengeStorage, maxLevelId: 40 });
  const challengeProgress = new ProgressManager(40, challengeSave);
  const challenges = new ChallengeSystem(challengeSave);
  assert.equal(challenges.isUnlocked(101, challengeProgress), false);
  for (let levelId = 1; levelId <= 10; levelId += 1) {
    challengeProgress.recordResult(levelId, 1000, true, 3);
  }
  assert.equal(challenges.isUnlocked(101, challengeProgress), true);
  assert.equal(challenges.isUnlocked(103, challengeProgress), false);
  const firstChallenge = challenges.recordResult(101, 1500, true);
  assert.equal(firstChallenge.accepted, true);
  assert.equal(firstChallenge.coinsAwarded, 100);
  assert.equal(firstChallenge.state.cleared, true);
  assert.equal(firstChallenge.state.bestScore, 1500);
  const repeatedChallenge = challenges.recordResult(101, 900, true);
  assert.equal(repeatedChallenge.coinsAwarded, 0, '挑战关首次奖励不得重复');
  assert.equal(repeatedChallenge.state.bestScore, 1500, '低分重玩不应覆盖挑战最高分');
  assert.equal(challengeSave.getData().coins, 100);
  assert.equal(challengeProgress.isCompleted(101), false, '挑战关不应写入主线通关记录');
  const challengeReloaded = new ChallengeSystem(
    new SaveService({ storage: challengeStorage, maxLevelId: 40 }),
  );
  assert.equal(challengeReloaded.getState(101).cleared, true);
  assert.equal(challengeReloaded.recordResult(1, 100, true).accepted, false);
  // 16. V1.5 每日任务：北京时间刷新、进度持久化、领取防重和每日 200 上限。
  let dailyNow = new Date('2026-12-29T15:59:59.000Z');
  assert.equal(getBeijingDateKey(dailyNow), '2026-12-29');
  assert.equal(getBeijingDateKey(new Date('2026-12-29T16:00:00.000Z')), '2026-12-30');
  const dailyStorage = createMemoryStorage();
  const dailySave = new SaveService({ storage: dailyStorage, maxLevelId: 40 });
  const dailyTasks = new DailyTaskSystem(dailySave, () => dailyNow);
  const initialDaily = dailyTasks.getState();
  assert.equal(initialDaily.date, '2026-12-29');
  assert.equal(initialDaily.tasks.length, 3);
  assert.equal(initialDaily.maxCoins, 200);

  const ineligibleDaily = dailyTasks.recordGameplay({
    levelId: 41,
    won: true,
    removedCharacters: 99,
    chainsBroken: 99,
    extraChains: 99,
  });
  assert.equal(ineligibleDaily.tasks.every((task) => task.progress === 0), true);

  dailyTasks.recordGameplay({
    levelId: 1,
    won: true,
    removedCharacters: 25,
    chainsBroken: 4,
    extraChains: 1,
  });
  const secondDaily = dailyTasks.recordGameplay({
    levelId: 101,
    won: true,
    removedCharacters: 15,
    chainsBroken: 2,
    extraChains: 2,
  });
  assert.equal(secondDaily.allCompleted, true, '三项任务应累计完成');
  assert.equal(secondDaily.tasks.find((task) => task.id === 'clear_levels').progress, 2);
  assert.equal(secondDaily.tasks.find((task) => task.id === 'eliminate_characters').progress, 40);
  assert.equal(secondDaily.tasks.find((task) => task.id === 'locks_or_chains').extraChains, 3);

  assert.equal(dailyTasks.claimTask('clear_levels').coinsAdded, 50);
  assert.equal(dailyTasks.claimTask('clear_levels').reason, 'already-claimed');
  assert.equal(dailyTasks.claimTask('eliminate_characters').coinsAdded, 50);
  assert.equal(dailyTasks.claimTask('locks_or_chains').coinsAdded, 50);
  assert.equal(dailyTasks.claimCompletionBonus().coinsAdded, 50);
  assert.equal(dailyTasks.claimCompletionBonus().reason, 'already-claimed');
  assert.equal(dailyTasks.claimCompletionBonus().accepted, false);
  assert.equal(dailyTasks.getState().claimedCoins, 200, '每日任务总奖励不得超过 200');
  assert.equal(dailySave.getData().coins, 200);

  const reloadedDailySave = new SaveService({ storage: dailyStorage, maxLevelId: 40 });
  const reloadedDaily = new DailyTaskSystem(reloadedDailySave, () => dailyNow);
  const reloadedDailyView = reloadedDaily.getState();
  assert.equal(reloadedDailyView.claimedCoins, 200, '重开后每日领取状态应保留');
  assert.equal(reloadedDailyView.tasks.every((task) => task.claimed), true);

  dailyNow = new Date('2026-12-29T16:00:00.000Z');
  const rolledDaily = dailyTasks.getState();
  assert.equal(rolledDaily.date, '2026-12-30', '北京时间 00:00 应刷新每日任务');
  assert.equal(rolledDaily.claimedCoins, 0);
  assert.equal(rolledDaily.tasks.every((task) => task.progress === 0), true);
  assert.equal(dailySave.getData().coins, 200, '跨日刷新不应扣除已有金币');

  // 17. V1.5 成就：旧存档补算、累计进度、领取防重与满仓道具折算。
  const achievementStorage = createMemoryStorage();
  const achievementSave = new SaveService({ storage: achievementStorage, maxLevelId: 40 });
  const achievementInventory = new InventorySystem(achievementSave);
  const achievementEconomy = new EconomySystem(achievementSave, achievementInventory);
  const achievements = new AchievementSystem(achievementSave);
  const achievementProgress = new ProgressManager(40, achievementSave);
  for (let levelId = 1; levelId <= 18; levelId += 1) {
    achievementProgress.recordResult(levelId, 1000, true, 3);
  }
  achievements.refreshFromProgress(achievementProgress);
  assert.equal(achievements.getAll().length, 8);
  assert.equal(achievements.getView('first_steps').unlocked, true);
  assert.equal(achievements.getView('ten_stars').unlocked, true);
  assert.equal(achievements.getView('four_cards').unlocked, true);
  assert.equal(achievements.getView('thirty_stars').unlocked, true);
  assert.equal(achievements.getView('eight_cards').unlocked, false);
  assert.equal(achievements.getView('long_scroll').unlocked, false);

  const firstAchievementClaim = achievements.claim('first_steps', achievementEconomy);
  assert.equal(firstAchievementClaim.accepted, true);
  assert.equal(firstAchievementClaim.reward.coinsAdded, 50);
  assert.equal(achievements.claim('first_steps', achievementEconomy).reason, 'already-claimed');
  assert.equal(achievementEconomy.getCoins(), 50, '成就奖励不得重复领取');

  achievements.recordCombat({ locksBroken: 100, maxRounds: 4 });
  assert.equal(achievements.getView('chain_breaker').unlocked, true);
  assert.equal(achievements.getView('chain_master').unlocked, true);
  assert.equal(achievementSave.getData().achievements.locksBroken, 100);
  assert.equal(achievementSave.getData().achievements.maxChain, 4);

  achievementInventory.grantItem('shuffle', 9);
  assert.equal(achievementInventory.isFull('shuffle'), true);
  const chainBreakerClaim = achievements.claim('chain_breaker', achievementEconomy);
  assert.equal(chainBreakerClaim.accepted, true);
  assert.equal(chainBreakerClaim.reward.coinsAdded, 110, '80 金币加满仓洗牌折算 30 金币');
  assert.equal(chainBreakerClaim.reward.itemAdded, 0);
  assert.equal(achievementInventory.getCount('shuffle'), 9);
  assert.equal(achievementEconomy.getCoins(), 160);
  assert.equal(achievements.claim('chain_breaker', achievementEconomy).accepted, false);
  assert.equal(achievements.claim('chain_master', achievementEconomy).reward.coinsAdded, 80);
  assert.equal(achievementEconomy.getCoins(), 240);

  achievements.recordCombat({ locksBroken: 5, maxRounds: 2 });
  assert.equal(achievementSave.getData().achievements.maxChain, 4, '较低连锁不应覆盖最高连锁');
  assert.equal(achievements.getView('chain_master').progress, 4);
  assert.equal(achievementSave.getData().achievements.locksBroken, 105);

  for (let levelId = 19; levelId <= 30; levelId += 1) {
    achievementProgress.recordResult(levelId, 1000, true, 3);
  }
  achievements.refreshFromProgress(achievementProgress);
  assert.equal(achievements.getView('eight_cards').unlocked, true);
  assert.equal(achievements.getView('long_scroll').unlocked, true);
  const longScrollClaim = achievements.claim('long_scroll', achievementEconomy);
  assert.equal(longScrollClaim.accepted, true);
  assert.equal(longScrollClaim.reward.coinsAdded, 120);
  assert.equal(achievementInventory.getCount('hammer'), 1);
  assert.equal(achievements.claim('long_scroll', achievementEconomy).accepted, false);

  const reloadedAchievements = new AchievementSystem(
    new SaveService({ storage: achievementStorage, maxLevelId: 40 }),
  );
  assert.equal(reloadedAchievements.getView('long_scroll').claimed, true, '重开后成就领取状态应保留');
  assert.equal(reloadedAchievements.getView('chain_breaker').claimed, true);

  const achievementMigrationStorage = createMemoryStorage();
  const achievementMigrationSave = new SaveService({
    storage: achievementMigrationStorage,
    maxLevelId: 40,
  });
  const directProgress = new ProgressManager(40, achievementMigrationSave);
  for (let levelId = 1; levelId <= 5; levelId += 1) {
    directProgress.recordResult(levelId, 1000, true, 3);
  }
  const directAchievements = new AchievementSystem(achievementMigrationSave);
  directAchievements.refreshFromProgress(directProgress);
  assert.equal(directAchievements.getView('first_steps').unlocked, true);
  assert.equal(directAchievements.getView('ten_stars').unlocked, true);
  assert.equal(directAchievements.getView('four_cards').unlocked, false);
  assert.equal(achievementMigrationSave.getData().achievements.locksBroken, 0, '旧存档行为数据应从 0 开始');
  // 17. V2.0 内容开放边界：40 关、8 章、14 人，31～40 关显式生成池。
  assert.equal(RELEASE.stage, 'V2.0');
  assert.equal(RELEASE.mainLevelLimit, 40);
  assert.equal(RELEASE.chapterLimit, 8);
  assert.equal(RELEASE.characterLimit, 14);
  assert.equal(RELEASE.platformEnabled, true);
  assert.equal(CHARACTERS.length, 14);
  for (let levelId = 31; levelId <= 40; levelId += 1) {
    const level = MAIN_LEVELS.find((item) => item.levelId === levelId);
    assert.ok(level, `第 ${levelId} 关缺失`);
    assert.ok(Array.isArray(level.boardPool), `第 ${levelId} 关缺少显式生成池`);
    assert.ok(
      level.boardPool.length === 7 || level.boardPool.length === 8,
      `第 ${levelId} 关生成池人数应为 7 或 8`,
    );
    assert.equal(new Set(level.boardPool).size, level.boardPool.length);
    for (const target of level.targets) {
      assert.ok(
        level.boardPool.includes(target.characterId),
        `第 ${levelId} 关目标人物 ${target.characterId} 不在显式生成池`,
      );
    }
  }

  // 18. V2.0 激励视频：失败场景零副作用、成功 +5 步、二选一、1 星上限与每日 5 次。
  function cloneTripleBoard() {
    return JSON.parse(JSON.stringify(tripleBoard));
  }
  function makeLostEngine(seed) {
    const engine = new GameEngine(loseLevel, {
      board: cloneTripleBoard(),
      seed,
    });
    const result = engine.attemptSwap({ row: 0, column: 1 }, { row: 1, column: 1 });
    assert.equal(result.accepted, true);
    assert.equal(result.summary?.status, 'lost');
    assert.equal(engine.status, 'lost');
    assert.equal(engine.remainingMoves, 0);
    return engine;
  }

  let adNow = new Date('2026-12-29T15:00:00.000Z');
  const adPlatform = new WebPlatformAdapter({
    mock: true,
    storage: createMemoryStorage(),
    adDelayMs: 0,
    now: () => adNow,
  });
  const adSave = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
    now: () => adNow,
  });
  const adSystem = new AdRewardSystem(adSave, adPlatform, () => adNow);
  assert.equal(adSystem.getView().dailyLimit, AD_DAILY_LIMIT);
  assert.equal(adSystem.getView().remainingToday, 5);

  const failureScenarios = ['closed-early', 'load-failed', 'no-inventory', 'callback-error'];
  let expectedFailedCount = 0;
  for (let index = 0; index < failureScenarios.length; index += 1) {
    const outcome = failureScenarios[index];
    adPlatform.setAdScenario(outcome);
    const engine = makeLostEngine(600 + index);
    const boardBefore = JSON.stringify(engine.getBoard());
    const scoreBefore = engine.score;
    const targetsBefore = JSON.stringify(engine.getTargetProgress());
    const coinsBefore = adSave.getData().coins;
    const inventoryBefore = JSON.stringify(adSave.getData().inventory);
    const result = await adSystem.watchAndRevive(engine);
    expectedFailedCount += 1;
    assert.equal(result.accepted, false, `${outcome} 不应发放复活奖励`);
    assert.equal(result.reason, outcome, `${outcome} 原因码不正确`);
    assert.equal(result.movesAdded, 0);
    assert.equal(engine.status, 'lost', `${outcome} 后棋局状态被修改`);
    assert.equal(engine.remainingMoves, 0, `${outcome} 后步数被修改`);
    assert.equal(JSON.stringify(engine.getBoard()), boardBefore, `${outcome} 后棋盘被修改`);
    assert.equal(engine.score, scoreBefore, `${outcome} 后分数被修改`);
    assert.equal(JSON.stringify(engine.getTargetProgress()), targetsBefore);
    const afterFailure = adSave.getData();
    assert.equal(afterFailure.ads.failedCount, expectedFailedCount, `${outcome} 失败统计未累加`);
    assert.equal(afterFailure.ads.watchedToday, 0, `${outcome} 不应计入观看次数`);
    assert.equal(afterFailure.ads.totalWatched, 0);
    assert.equal(afterFailure.ads.revivedCount, 0);
    assert.equal(afterFailure.coins, coinsBefore, `${outcome} 不应修改金币`);
    assert.equal(JSON.stringify(afterFailure.inventory), inventoryBefore, `${outcome} 不应修改库存`);
  }

  adPlatform.setAdScenario('completed');
  const adSuccessEngine = makeLostEngine(700);
  const successBoardBefore = JSON.stringify(adSuccessEngine.getBoard());
  const successScoreBefore = adSuccessEngine.score;
  const successTargetsBefore = JSON.stringify(adSuccessEngine.getTargetProgress());
  const adSuccessResult = await adSystem.watchAndRevive(adSuccessEngine);
  assert.equal(adSuccessResult.accepted, true, '完整观看后应成功复活');
  assert.equal(adSuccessResult.reason, 'ok');
  assert.equal(adSuccessResult.movesAdded, 5);
  assert.equal(adSuccessEngine.status, 'playing', '广告复活后应恢复可玩');
  assert.equal(adSuccessEngine.remainingMoves, 5, '广告复活应增加 5 步');
  assert.equal(adSuccessEngine.score, successScoreBefore, '广告复活不应修改分数');
  assert.equal(JSON.stringify(adSuccessEngine.getBoard()), successBoardBefore, '广告复活应保留棋盘');
  assert.equal(
    JSON.stringify(adSuccessEngine.getTargetProgress()),
    successTargetsBefore,
    '广告复活应保留目标进度',
  );
  assert.equal(adSuccessEngine.starCap, 1, '广告复活当局最高应为 1 星');
  assert.equal(adSuccessEngine.isAdReviveUsed(), true);
  assert.equal(adSuccessEngine.canUseAdRevive(), false);
  assert.equal(adSuccessEngine.useExtraMoves().accepted, false, '广告复活后不得再用加步令');
  assert.equal(adSuccessEngine.getUsedItems().includes('extra_moves'), false);
  const adAfterSuccess = adSave.getData();
  assert.equal(adAfterSuccess.ads.watchedToday, 1);
  assert.equal(adAfterSuccess.ads.totalWatched, 1);
  assert.equal(adAfterSuccess.ads.completedCount, 1);
  assert.equal(adAfterSuccess.ads.revivedCount, 1);
  assert.equal(adAfterSuccess.ads.failedCount, expectedFailedCount);
  assert.ok(adAfterSuccess.ads.lastWatchedAt.length > 0);

  adSuccessEngine.collectedCharacters.set('a', 99);
  const adWinningHint = adSuccessEngine.getHintMove();
  assert.ok(adWinningHint, '广告复活后缺少有效提示');
  const adWinningSwap = adSuccessEngine.attemptSwap(adWinningHint.first, adWinningHint.second);
  assert.equal(adWinningSwap.accepted, true);
  assert.equal(adSuccessEngine.status, 'won');
  assert.equal(adSuccessEngine.stars, 1, '广告复活通关最高 1 星');

  adSave.update({
    ads: {
      ...adSave.getData().ads,
      watchedToday: AD_DAILY_LIMIT,
    },
  });
  const dailyLimitEngine = makeLostEngine(701);
  const failedBeforeDailyLimit = adSave.getData().ads.failedCount;
  const dailyLimitResult = await adSystem.watchAndRevive(dailyLimitEngine);
  assert.equal(dailyLimitResult.accepted, false);
  assert.equal(dailyLimitResult.reason, 'daily-limit', '每日达到 5 次后应拦截');
  assert.equal(dailyLimitEngine.status, 'lost');
  assert.equal(dailyLimitEngine.remainingMoves, 0);
  assert.equal(adSave.getData().ads.failedCount, failedBeforeDailyLimit, '每日上限拦截不应记作广告失败');

  adNow = new Date('2026-12-29T16:01:00.000Z');
  assert.equal(adSystem.getView().remainingToday, 5, '北京时间次日应刷新广告额度');
  const nextDayEngine = makeLostEngine(702);
  const nextDayResult = await adSystem.watchAndRevive(nextDayEngine);
  assert.equal(nextDayResult.accepted, true, '次日广告额度应恢复可用');
  assert.equal(adSave.getData().ads.watchedToday, 1);

  const itemFirstEngine = makeLostEngine(703);
  assert.equal(itemFirstEngine.useExtraMoves().accepted, true);
  assert.equal(itemFirstEngine.canUseAdRevive(), false, '使用加步令后不得再使用广告复活');
  itemFirstEngine.remainingMovesValue = 0;
  itemFirstEngine.statusValue = 'lost';
  const itemFirstBlocked = await adSystem.watchAndRevive(itemFirstEngine);
  assert.equal(itemFirstBlocked.accepted, false);
  assert.equal(itemFirstBlocked.reason, 'not-eligible');

  // 19. V2.0 云存档合并：进度取并集，金币/库存/购买取更新时间较新版本，任务同日合并防重。
  const mergeLocalSeed = createDefaultSave();
  mergeLocalSeed.updatedAt = '2026-12-20T00:00:00.000Z';
  mergeLocalSeed.cloudVersion = 2;
  mergeLocalSeed.unlockedLevel = 3;
  mergeLocalSeed.levelRecords = {
    '1': { bestScore: 1000, completed: true, bestStars: 2 },
    '2': { bestScore: 1200, completed: true, bestStars: 1 },
  };
  mergeLocalSeed.coins = 10;
  mergeLocalSeed.inventory = { ...mergeLocalSeed.inventory, hammer: 1, extra_moves: 2 };
  mergeLocalSeed.purchases = { ...mergeLocalSeed.purchases, hammer: 1 };
  mergeLocalSeed.settings = { soundEnabled: false, vibrationEnabled: true };
  mergeLocalSeed.unlockedCharacters = ['qin_shihuang'];
  mergeLocalSeed.achievements.locksBroken = 12;
  mergeLocalSeed.achievements.maxChain = 2;
  mergeLocalSeed.achievements.entries.first_steps = { progress: 3, unlocked: true, claimed: true };
  mergeLocalSeed.challenges['101'] = { cleared: true, bestScore: 900, rewardClaimed: true };
  mergeLocalSeed.dailyTasks = {
    date: '2026-12-29',
    tasks: {
      clear_levels: { progress: 2, extraChains: 0, claimed: true },
      eliminate_characters: { progress: 2, extraChains: 0, claimed: false },
      locks_or_chains: { progress: 5, extraChains: 1, claimed: false },
    },
    bonusClaimed: false,
    claimedCoins: 50,
  };
  mergeLocalSeed.leaderboard.reachedStarsAt = '2026-12-20T00:00:00.000Z';

  const mergeCloudSeed = createDefaultSave();
  mergeCloudSeed.updatedAt = '2026-12-25T00:00:00.000Z';
  mergeCloudSeed.cloudVersion = 4;
  mergeCloudSeed.unlockedLevel = 5;
  mergeCloudSeed.levelRecords = {
    '2': { bestScore: 1500, completed: true, bestStars: 3 },
    '3': { bestScore: 1800, completed: true, bestStars: 3 },
  };
  mergeCloudSeed.coins = 500;
  mergeCloudSeed.inventory = { ...mergeCloudSeed.inventory, hammer: 0, shuffle: 3 };
  mergeCloudSeed.purchases = { ...mergeCloudSeed.purchases, shuffle: 2 };
  mergeCloudSeed.settings = { soundEnabled: true, vibrationEnabled: false };
  mergeCloudSeed.unlockedCharacters = ['li_bai', 'qin_shihuang'];
  mergeCloudSeed.achievements.locksBroken = 20;
  mergeCloudSeed.achievements.maxChain = 4;
  mergeCloudSeed.achievements.entries.ten_stars = { progress: 10, unlocked: true, claimed: true };
  mergeCloudSeed.challenges['102'] = { cleared: true, bestScore: 1300, rewardClaimed: false };
  mergeCloudSeed.dailyTasks = {
    date: '2026-12-29',
    tasks: {
      clear_levels: { progress: 1, extraChains: 0, claimed: false },
      eliminate_characters: { progress: 40, extraChains: 0, claimed: false },
      locks_or_chains: { progress: 10, extraChains: 0, claimed: false },
    },
    bonusClaimed: false,
    claimedCoins: 0,
  };
  mergeCloudSeed.leaderboard.reachedStarsAt = '2026-12-25T00:00:00.000Z';

  const mergedSnapshot = mergeSaveSnapshots(mergeLocalSeed, mergeCloudSeed, {
    now: '2026-12-30T00:00:00.000Z',
    deviceId: 'dev_merge_test',
    accountId: 'mock_user_001',
    reason: 'merged',
  });
  assert.equal(mergedSnapshot.version, SAVE_VERSION);
  assert.equal(mergedSnapshot.unlockedLevel, 5, '合并后关卡解锁应取更高值');
  assert.equal(mergedSnapshot.levelRecords['1']?.completed, true, '合并后应保留本地关卡记录');
  assert.equal(mergedSnapshot.levelRecords['2']?.bestScore, 1500, '同关最高分应取较大值');
  assert.equal(mergedSnapshot.levelRecords['2']?.bestStars, 3, '同关最高星应取较大值');
  assert.equal(mergedSnapshot.levelRecords['3']?.completed, true, '合并后应保留云端关卡记录');
  assert.deepEqual(mergedSnapshot.unlockedCharacters, ['li_bai', 'qin_shihuang']);
  assert.equal(mergedSnapshot.coins, 500, '金币应采用更新时间较新的云端存档');
  assert.equal(mergedSnapshot.inventory.shuffle, 3, '库存应采用更新时间较新的云端存档');
  assert.equal(mergedSnapshot.inventory.hammer, 0);
  assert.equal(mergedSnapshot.purchases.shuffle, 2, '购买记录应采用更新时间较新的云端存档');
  assert.equal(mergedSnapshot.settings.soundEnabled, true, '设置应采用更新时间较新的云端存档');
  assert.equal(mergedSnapshot.achievements.locksBroken, 20);
  assert.equal(mergedSnapshot.achievements.entries.first_steps?.claimed, true);
  assert.equal(mergedSnapshot.achievements.entries.ten_stars?.claimed, true);
  assert.equal(mergedSnapshot.challenges['101']?.cleared, true);
  assert.equal(mergedSnapshot.challenges['102']?.cleared, true);
  assert.equal(mergedSnapshot.dailyTasks.tasks.clear_levels.claimed, true, '同日任务领取状态应保留');
  assert.equal(mergedSnapshot.dailyTasks.tasks.clear_levels.progress, 2);
  assert.equal(mergedSnapshot.dailyTasks.tasks.eliminate_characters.progress, 40);
  assert.equal(mergedSnapshot.dailyTasks.tasks.locks_or_chains.progress, 10);
  assert.equal(mergedSnapshot.dailyTasks.claimedCoins, 50, '同日任务防重复领取后金币数应为 50');
  assert.ok(mergedSnapshot.cloudVersion > Math.max(2, 4), '合并后 cloudVersion 必须递增');
  assert.equal(verifySaveChecksum(mergedSnapshot), true, '合并后 checksum 应有效');
  assert.equal(mergedSnapshot.cloud.conflicts.length, 1);
  assert.equal(mergedSnapshot.cloud.conflicts[0].reason, 'merged');
  assert.equal(mergedSnapshot.updatedAt, '2026-12-30T00:00:00.000Z');

  // 20. 云存档系统：本地空读取云端、离线待上传重试、损坏云端保护与写入失败不阻塞。
  let adoptNow = new Date('2026-12-30T09:00:00.000Z');
  const adoptSave = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
    now: () => adoptNow,
  });
  const adoptPlatform = new WebPlatformAdapter({
    mock: true,
    storage: createMemoryStorage(),
    adDelayMs: 0,
    now: () => adoptNow,
  });
  const adoptCloudSeed = createDefaultSave();
  adoptCloudSeed.updatedAt = '2026-12-24T09:00:00.000Z';
  adoptCloudSeed.cloudVersion = 3;
  adoptCloudSeed.unlockedLevel = 4;
  adoptCloudSeed.levelRecords = {
    '1': { bestScore: 1100, completed: true, bestStars: 2 },
    '2': { bestScore: 1200, completed: true, bestStars: 3 },
    '3': { bestScore: 1300, completed: true, bestStars: 1 },
  };
  adoptCloudSeed.coins = 321;
  const adoptBuilder = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
    now: () => adoptNow,
  });
  const adoptCloudSnapshot = adoptBuilder.finalizeMergedData(adoptCloudSeed);
  assert.equal(verifySaveChecksum(adoptCloudSnapshot), true);
  const adoptWrite = await adoptPlatform.writeCloudSave('mock_user_001', adoptCloudSnapshot);
  assert.equal(adoptWrite.ok, true);

  const adoptSystem = new CloudSaveSystem(adoptSave, adoptPlatform, {
    now: () => adoptNow,
    autoSyncDelayMs: 60000,
  });
  const adoptResult = await adoptSystem.initialize();
  assert.equal(adoptResult.ok, true, '首次登录本地无进度时应读取云端');
  assert.equal(adoptResult.status, 'success');
  assert.ok(adoptResult.message.includes('读取云端'));
  let adoptedData = adoptSave.getData();
  assert.equal(adoptedData.unlockedLevel, 4, '应导入云端解锁进度');
  assert.equal(adoptedData.levelRecords['2']?.bestStars, 3, '应导入云端星级');
  assert.equal(adoptedData.coins, 321, '应导入云端金币');
  assert.equal(adoptedData.accountId, 'mock_user_001');
  assert.equal(adoptedData.cloud.pendingUpload, false);
  assert.equal(adoptedData.cloud.lastSyncStatus, 'success');
  assert.equal(adoptSystem.getView().loginStatus, 'logged-in');
  assert.equal(adoptSystem.getDebugState().initialized, true);

  adoptPlatform.setCloudScenario('read-failed');
  const readFailedResult = await adoptSystem.syncNow('manual');
  assert.equal(readFailedResult.ok, false);
  assert.equal(readFailedResult.status, 'failed');
  assert.equal(adoptSave.getData().coins, 321, '云端读取失败不得破坏本地存档');
  assert.equal(adoptSave.getData().cloud.pendingUpload, true, '读取失败应标记待上传');
  adoptPlatform.setCloudScenario('none');
  const readRecoveredResult = await adoptSystem.syncNow('manual');
  assert.equal(readRecoveredResult.ok, true, '云端恢复后应可重新同步');
  assert.equal(adoptSave.getData().cloud.pendingUpload, false);

  adoptPlatform.setNetworkOnline(false);
  adoptNow = new Date('2026-12-30T10:00:00.000Z');
  adoptSave.update({ coins: 400 });
  assert.equal(adoptSave.getData().cloud.pendingUpload, true, '本地变化后应标记待上传');
  const offlineResult = await adoptSystem.syncNow('manual');
  assert.equal(offlineResult.ok, false);
  assert.equal(offlineResult.status, 'offline');
  assert.equal(adoptSave.getData().coins, 400, '离线时应保留本地新进度');
  assert.equal(adoptSave.getData().cloud.pendingUpload, true, '离线后应保持待上传');
  adoptPlatform.setNetworkOnline(true);
  const retryResult = await adoptSystem.syncNow('manual');
  assert.equal(retryResult.ok, true, '联网重试后应同步成功');
  assert.equal(adoptSave.getData().cloud.pendingUpload, false);
  assert.equal(adoptSave.getData().coins, 400, '重试后本地新进度应保留');
  const syncedCloud = await adoptPlatform.readCloudSave('mock_user_001');
  assert.equal(syncedCloud.ok, true);
  assert.ok(syncedCloud.data, '重试后云端应存在存档');
  assert.equal(verifySaveChecksum(syncedCloud.data), true, '上传云端前应重算有效 checksum');
  assert.equal(syncedCloud.data.coins, 400);
  adoptSystem.dispose();

  // 20.1 云端损坏校验值不得覆盖本地。
  const corruptLocalSave = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
    now: () => adoptNow,
  });
  corruptLocalSave.update({
    coins: 77,
    levelRecords: { '1': { bestScore: 900, completed: true, bestStars: 2 } },
    unlockedLevel: 2,
  });
  const corruptPlatform = new WebPlatformAdapter({
    mock: true,
    storage: createMemoryStorage(),
    adDelayMs: 0,
    now: () => adoptNow,
  });
  const corruptCloudSeed = createDefaultSave();
  corruptCloudSeed.updatedAt = '2026-12-25T09:00:00.000Z';
  corruptCloudSeed.cloudVersion = 3;
  corruptCloudSeed.coins = 999;
  corruptCloudSeed.levelRecords = { '7': { bestScore: 5000, completed: true, bestStars: 3 } };
  corruptCloudSeed.unlockedLevel = 8;
  const corruptCloudSnapshot = adoptBuilder.finalizeMergedData(corruptCloudSeed);
  const tamperedCloud = { ...corruptCloudSnapshot, coins: 123456 };
  assert.equal(verifySaveChecksum(tamperedCloud), false);
  await corruptPlatform.writeCloudSave('mock_user_001', tamperedCloud);
  const corruptSystem = new CloudSaveSystem(corruptLocalSave, corruptPlatform, {
    now: () => adoptNow,
    autoSyncDelayMs: 60000,
  });
  const corruptResult = await corruptSystem.initialize();
  assert.equal(corruptResult.ok, false, '云端校验失败时不应导入');
  assert.equal(corruptResult.status, 'failed');
  assert.ok(corruptResult.message.includes('校验失败'));
  assert.equal(corruptLocalSave.getData().coins, 77, '损坏云端不得覆盖本地金币');
  assert.equal(corruptLocalSave.getData().unlockedLevel, 2, '损坏云端不得覆盖本地进度');
  assert.equal(corruptLocalSave.getData().levelRecords['7'], undefined);
  assert.equal(corruptLocalSave.getData().cloud.pendingUpload, true);
  corruptSystem.dispose();

  // 20.2 云端写入失败不阻塞本地，恢复后可重试。
  const writeFailSave = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
    now: () => adoptNow,
  });
  writeFailSave.update({
    coins: 55,
    levelRecords: { '1': { bestScore: 800, completed: true, bestStars: 1 } },
    unlockedLevel: 2,
  });
  const writeFailPlatform = new WebPlatformAdapter({
    mock: true,
    storage: createMemoryStorage(),
    adDelayMs: 0,
    now: () => adoptNow,
  });
  writeFailPlatform.setCloudScenario('write-failed');
  const writeFailSystem = new CloudSaveSystem(writeFailSave, writeFailPlatform, {
    now: () => adoptNow,
    autoSyncDelayMs: 60000,
  });
  const writeFailResult = await writeFailSystem.initialize();
  assert.equal(writeFailResult.ok, false);
  assert.equal(writeFailResult.status, 'failed');
  assert.equal(writeFailSave.getData().coins, 55, '云端写入失败时本地进度应可用');
  assert.equal(writeFailSave.getData().cloud.pendingUpload, true);
  writeFailPlatform.setCloudScenario('none');
  const writeRetryResult = await writeFailSystem.syncNow('manual');
  assert.equal(writeRetryResult.ok, true, '写入失败后联网重试应成功');
  assert.equal(writeFailSave.getData().cloud.pendingUpload, false);
  const writeRetryCloud = await writeFailPlatform.readCloudSave('mock_user_001');
  assert.equal(writeRetryCloud.ok, true);
  assert.equal(writeRetryCloud.data?.coins, 55);
  writeFailSystem.dispose();

  // 20.3 本地与云端均有进度时经系统合并后上传并记录冲突。
  const sysMergeNow = new Date('2026-12-30T12:00:00.000Z');
  const sysMergeSave = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  });
  sysMergeSave.update({
    coins: 100,
    unlockedLevel: 2,
    levelRecords: { '1': { bestScore: 1000, completed: true, bestStars: 2 } },
  });
  const sysMergePlatform = new WebPlatformAdapter({
    mock: true,
    storage: createMemoryStorage(),
    adDelayMs: 0,
    now: () => sysMergeNow,
  });
  const sysMergeCloudSeed = createDefaultSave();
  sysMergeCloudSeed.updatedAt = '2026-12-25T12:00:00.000Z';
  sysMergeCloudSeed.cloudVersion = 2;
  sysMergeCloudSeed.coins = 250;
  sysMergeCloudSeed.unlockedLevel = 3;
  sysMergeCloudSeed.levelRecords = { '2': { bestScore: 2200, completed: true, bestStars: 3 } };
  const sysMergeCloudSnapshot = adoptBuilder.finalizeMergedData(sysMergeCloudSeed);
  await sysMergePlatform.writeCloudSave('mock_user_001', sysMergeCloudSnapshot);
  const sysMergeSystem = new CloudSaveSystem(sysMergeSave, sysMergePlatform, {
    now: () => sysMergeNow,
    autoSyncDelayMs: 60000,
  });
  const sysMergeResult = await sysMergeSystem.initialize();
  assert.equal(sysMergeResult.ok, true, '双端有进度时应完成合并上传');
  assert.ok(sysMergeResult.message.includes('合并'), '合并结果提示应说明冲突已合并');
  const sysMergedData = sysMergeSave.getData();
  assert.equal(sysMergedData.levelRecords['1']?.completed, true);
  assert.equal(sysMergedData.levelRecords['2']?.completed, true);
  assert.equal(sysMergedData.coins, 250, '合并应采用更新时间较新的云端资源');
  assert.ok(sysMergedData.cloudVersion > 2, '系统合并后 cloudVersion 应递增');
  assert.ok(
    sysMergedData.cloud.conflicts.some((record) => record.reason === 'merged'),
    '系统合并应记录冲突原因',
  );
  const sysMergeCloudRead = await sysMergePlatform.readCloudSave('mock_user_001');
  assert.equal(sysMergeCloudRead.ok, true);
  assert.equal(verifySaveChecksum(sysMergeCloudRead.data), true, '系统合并上传后校验值应有效');
  assert.equal(sysMergeCloudRead.data?.coins, 250);
  sysMergeSystem.dispose();

  // 21. V2.0 好友排行榜：排序公平、最小字段集、未授权不展示伪造榜单。
  const normalizedProfile = normalizeLeaderboardProfile(
    {
      id: 'player_x',
      nickname: '  测试名  ',
      avatarUrl: 'https://example.invalid/a.png',
      totalStars: 999,
      clearedLevels: 99,
      reachedStarsAt: '2026-12-20T00:00:00.000Z',
      rawScore: 999999,
    },
    'fallback',
  );
  assert.equal(normalizedProfile.nickname, '测试名');
  assert.equal(normalizedProfile.totalStars, 120, '累计星数应封顶 120');
  assert.equal(normalizedProfile.clearedLevels, 40, '通关数应封顶 40');
  assert.equal('rawScore' in normalizedProfile, false, '排行榜不得保留单局原始分数');
  const sortedProfiles = sortLeaderboardProfiles([
    {
      id: 'a',
      nickname: '甲',
      avatarUrl: '',
      totalStars: 30,
      clearedLevels: 10,
      reachedStarsAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'b',
      nickname: '乙',
      avatarUrl: '',
      totalStars: 30,
      clearedLevels: 10,
      reachedStarsAt: '2026-11-01T00:00:00.000Z',
    },
    {
      id: 'c',
      nickname: '丙',
      avatarUrl: '',
      totalStars: 30,
      clearedLevels: 12,
      reachedStarsAt: '2026-12-05T00:00:00.000Z',
    },
    {
      id: 'd',
      nickname: '丁',
      avatarUrl: '',
      totalStars: 31,
      clearedLevels: 1,
      reachedStarsAt: '2026-12-06T00:00:00.000Z',
    },
  ]);
  assert.deepEqual(
    sortedProfiles.map((entry) => entry.id),
    ['d', 'c', 'b', 'a'],
    '应依次按星数、通关数、更早达到时间排序',
  );

  const leaderboardPlatform = new WebPlatformAdapter({
    mock: true,
    storage: createMemoryStorage(),
    adDelayMs: 0,
  });
  const leaderboardSave = new SaveService({
    storage: createMemoryStorage(),
    maxLevelId: 40,
  });
  leaderboardSave.update({
    unlockedLevel: 6,
    levelRecords: Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [
        String(index + 1),
        { bestScore: 1000 + index, completed: true, bestStars: 3 },
      ]),
    ),
  });
  const mockIdentity = {
    accountId: 'mock_user_001',
    nickname: '测试玩家',
    avatarUrl: '',
  };
  const leaderboard = new LeaderboardSystem(
    leaderboardSave,
    leaderboardPlatform,
    () => mockIdentity,
  );
  leaderboardPlatform.setFriendsAuthorized(false);
  assert.equal(leaderboard.canOfferEntry(), false);
  const unauthorizedState = await leaderboard.refresh();
  assert.equal(unauthorizedState.available, false, '未授权时不得展示排行榜');
  assert.equal(unauthorizedState.entries.length, 0, '未授权时不得返回伪造数据');
  assert.equal(unauthorizedState.message, '当前平台暂不支持');

  leaderboardPlatform.setFriendsAuthorized(true);
  leaderboardPlatform.setFriends([
    {
      id: 'friend_a',
      nickname: '甲',
      avatarUrl: '',
      totalStars: 30,
      clearedLevels: 10,
      reachedStarsAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'friend_b',
      nickname: '乙',
      avatarUrl: '',
      totalStars: 30,
      clearedLevels: 10,
      reachedStarsAt: '2026-11-01T00:00:00.000Z',
    },
    {
      id: 'friend_c',
      nickname: '丙',
      avatarUrl: '',
      totalStars: 30,
      clearedLevels: 12,
      reachedStarsAt: '2026-12-05T00:00:00.000Z',
    },
  ]);
  assert.equal(leaderboard.canOfferEntry(), true);
  const readyState = await leaderboard.refresh();
  assert.equal(readyState.available, true);
  assert.equal(readyState.entries.length, 4, '排行榜应包含 3 位好友与当前玩家');
  assert.deepEqual(
    readyState.entries.map((entry) => entry.id),
    ['friend_c', 'friend_b', 'friend_a', 'mock_user_001'],
  );
  assert.equal(readyState.entries[3].isSelf, true, '当前玩家应被标记');
  assert.equal(readyState.entries[3].totalStars, 15, '当前玩家星数应从本地存档计算');
  assert.equal(readyState.entries[3].clearedLevels, 5);
  assert.equal(
    readyState.entries.every((entry) => !('rawScore' in entry)),
    true,
  );

  const unsupportedPlatform = new WebPlatformAdapter({
    mock: false,
    storage: createMemoryStorage(),
  });
  const unsupportedBoard = new LeaderboardSystem(
    leaderboardSave,
    unsupportedPlatform,
    () => mockIdentity,
  );
  const unsupportedState = await unsupportedBoard.refresh();
  assert.equal(unsupportedState.available, false);
  assert.equal(unsupportedState.message, '当前平台暂不支持');
  assert.equal(hasMeaningfulProgress(adoptSave.getData()), true);
  // 22. 微信/抖音小游戏适配器：能力缺失自动降级，Mock 宿主可完成登录、云存档、广告和好友榜。
  for (const AdapterClass of [WechatPlatformAdapter, DouyinPlatformAdapter]) {
    const emptyHost = new AdapterClass({}, {});
    const capabilities = emptyHost.getCapabilities();
    assert.equal(capabilities.login, false);
    assert.equal(capabilities.cloudSave, false);
    assert.equal(capabilities.rewardAd, false);
    assert.equal(capabilities.friendsLeaderboard, false);
    assert.equal(emptyHost.getFriendAccess(), 'unavailable');
    const emptyLogin = await emptyHost.login();
    assert.equal(emptyLogin.ok, false);
    assert.ok(emptyLogin.error.includes('暂不支持'));
    const emptyRead = await emptyHost.readCloudSave('acc');
    assert.equal(emptyRead.ok, false);
    const emptyWrite = await emptyHost.writeCloudSave('acc', {});
    assert.equal(emptyWrite.ok, false);
    const emptyAd = await emptyHost.showRewardedVideo();
    assert.equal(emptyAd.ok, false);
    assert.equal(emptyAd.outcome, 'unavailable');
    const emptyBoard = await emptyHost.getFriendsLeaderboard('acc');
    assert.equal(emptyBoard.ok, false);
    assert.equal(emptyBoard.reason, 'unavailable');
  }

  let wechatCloudRecord = null;
  let wechatAdEnded = true;
  const wechatHost = {
    cloud: {
      callFunction: ({ success }) => success({ result: { openid: 'wx_openid_001' } }),
      database: () => ({
        collection: () => ({
          doc: () => ({
            get: async () => ({ data: wechatCloudRecord }),
            set: async ({ data }) => {
              wechatCloudRecord = data;
              return {};
            },
          }),
        }),
      }),
    },
    createRewardedVideoAd: () => {
      let closeListener = null;
      return {
        onClose: (listener) => {
          closeListener = listener;
        },
        offClose: () => {},
        onError: () => {},
        offError: () => {},
        show: async () => {
          queueMicrotask(() => closeListener?.({ isEnded: wechatAdEnded }));
        },
      };
    },
    setUserCloudStorage: ({ success }) => success({}),
    getFriendCloudStorage: ({ success }) =>
      success({
        data: [
          {
            openid: 'friend_wx_1',
            nickname: '平台好友',
            kvDataList: [
              {
                key: 'history_match_leaderboard_v2',
                value: JSON.stringify({
                  id: 'friend_wx_1',
                  nickname: '长安故人',
                  totalStars: 77,
                  clearedLevels: 26,
                  reachedStarsAt: '2026-12-20T00:00:00.000Z',
                }),
              },
            ],
          },
        ],
      }),
  };
  const wechat = new WechatPlatformAdapter(wechatHost, { adUnitId: 'ad-unit-test' });
  assert.equal(wechat.name, 'wechat');
  assert.deepEqual(wechat.getCapabilities(), {
    login: true,
    cloudSave: true,
    rewardAd: true,
    friendsLeaderboard: true,
  });
  const wechatLogin = await wechat.login();
  assert.equal(wechatLogin.ok, true);
  assert.equal(wechatLogin.identity?.accountId, 'wx_openid_001');
  const wechatWrite = await wechat.writeCloudSave('wx_openid_001', {
    version: SAVE_VERSION,
    cloudVersion: 6,
    updatedAt: '2026-12-30T00:00:00.000Z',
    data: { coins: 88 },
  });
  assert.equal(wechatWrite.ok, true);
  assert.equal(wechatWrite.cloudVersion, 6);
  const wechatRead = await wechat.readCloudSave('wx_openid_001');
  assert.equal(wechatRead.ok, true);
  assert.equal(wechatRead.data?.cloudVersion, 6);
  assert.equal(wechatRead.data?.data?.coins, 88);
  const wechatAdCompleted = await wechat.showRewardedVideo();
  assert.equal(wechatAdCompleted.ok, true);
  assert.equal(wechatAdCompleted.outcome, 'completed');
  wechatAdEnded = false;
  const wechatAdClosed = await wechat.showRewardedVideo();
  assert.equal(wechatAdClosed.ok, false);
  assert.equal(wechatAdClosed.outcome, 'closed-early');
  const wechatBoard = await wechat.getFriendsLeaderboard('wx_openid_001', {
    id: 'wx_openid_001',
    nickname: '测试玩家',
    avatarUrl: '',
    totalStars: 15,
    clearedLevels: 5,
    reachedStarsAt: '2026-12-29T00:00:00.000Z',
  });
  assert.equal(wechatBoard.ok, true);
  assert.equal(wechatBoard.entries.length, 1);
  assert.equal(wechatBoard.entries[0].nickname, '长安故人');
  assert.equal(wechatBoard.entries[0].totalStars, 77);
  assert.equal(wechatBoard.entries[0].clearedLevels, 26);
  assert.equal(wechat.getFriendAccess(), 'ready');

  const douyinEmpty = new DouyinPlatformAdapter({}, {});
  assert.equal(douyinEmpty.name, 'douyin');
  assert.equal(douyinEmpty.isCapabilityAvailable('rewardAd'), false);
  console.log('V2.0 核心规则验收通过：');
  console.log('- 配置：40 主线、6 试炼、8 章节、14 人物，31～40 关显式 7/8 人生成池');
  console.log('- 棋盘模拟：40 个主线关卡每关 1000 组随机种子，零初始三连、零死局');
  console.log('- 规则：交换、连锁、计分、虎符/玉玺/烽火台、锁链、收集物、星级、胜负');
  console.log('- 洗牌：100 轮随机洗牌均无立即三连且存在有效交换');
  console.log('- 存档：v1～v3 → v4 迁移、备份、校验值、异常回退与离线可用');
  console.log('- 激励视频：失败场景零副作用、成功 +5 步、二选一、1 星上限、每日 5 次');
  console.log('- 云存档：双端合并规则、离线待上传重试、损坏云端保护、冲突记录');
  console.log('- 好友排行榜：星级/通关数/达到时间排序、最小字段集、未授权不展示伪造数据');
  console.log('- 平台适配：微信/抖音能力缺失自动降级，Mock 宿主登录/云存档/广告/好友榜');
  console.log(`- 模拟中最大消除轮次：${MAX_RESOLVE_ROUNDS}（上限保护启用）`);
} finally {
  await server.close();
}


