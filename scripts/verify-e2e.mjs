import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'vite';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createServer as createNetServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const GAME_WIDTH = 750;
const GAME_HEIGHT = 1334;
const SAVE_STORAGE_KEY = 'history-match-game-save';

function findBrowserPath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function getFreePort() {
  const server = createNetServer();
  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolvePromise) => server.close(resolvePromise));
  return port;
}

function removeTempDirectory(directory) {
  const tempRoot = resolve(tmpdir());
  const resolvedDirectory = resolve(directory);
  if (!resolvedDirectory.startsWith(tempRoot + sep)) {
    throw new Error(`拒绝清理临时目录之外的路径：${resolvedDirectory}`);
  }
  rmSync(resolvedDirectory, { recursive: true, force: true });
}

class CdpClient {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl;
    this.socket = null;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.socket = new WebSocket(this.webSocketUrl);
    await new Promise((resolvePromise, rejectPromise) => {
      this.socket.addEventListener('open', resolvePromise, { once: true });
      this.socket.addEventListener('error', rejectPromise, { once: true });
    });
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(
        typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'),
      );
      if (message.id && this.pending.has(message.id)) {
        const { resolvePromise, rejectPromise } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) {
          rejectPromise(new Error(message.error.message));
        } else {
          resolvePromise(message.result);
        }
      }
      if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) {
          listener(message.params);
        }
      }
    });
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  once(method) {
    return new Promise((resolvePromise) => {
      const listener = (params) => {
        const listeners = this.listeners.get(method) ?? [];
        const index = listeners.indexOf(listener);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
        resolvePromise(params);
      };
      this.on(method, listener);
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolvePromise, rejectPromise });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket?.close();
  }
}

const browserPath = findBrowserPath();
if (!browserPath) {
  console.log('未检测到 Chrome 或 Edge，跳过浏览器端验收。');
  process.exit(0);
}

const vitePort = await getFreePort();
const debugPort = await getFreePort();
const tempRoot = resolve(tmpdir());
const profileDirectory = mkdtempSync(join(tempRoot, 'history-match-e2e-'));
let viteServer;
let chromeProcess;
let cdp;
let exitCode = 0;

try {
  viteServer = await createServer({
    server: { host: '127.0.0.1', port: vitePort, strictPort: true },
    logLevel: 'silent',
  });
  await viteServer.listen();
  const baseUrl = `http://127.0.0.1:${vitePort}/`;

  chromeProcess = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--mute-audio',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDirectory}`,
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true },
  );

  let browserVersion = null;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      browserVersion = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
      break;
    } catch {
      await sleep(100);
    }
  }
  assert.ok(browserVersion, '无法连接浏览器调试端口');

  const pageInfo = await (
    await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(baseUrl)}`, {
      method: 'PUT',
    })
  ).json();
  cdp = new CdpClient(pageInfo.webSocketDebuggerUrl);
  await cdp.connect();

  const runtimeErrors = [];
  cdp.on('Runtime.exceptionThrown', (params) => {
    runtimeErrors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
  });
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      runtimeErrors.push(params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry.level === 'error') {
      runtimeErrors.push(params.entry.text);
    }
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 1,
  });

  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`页面脚本执行失败：${detail}`);
    }
    return result.result.value;
  }

  async function waitFor(expression, description, timeout = 12000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
      if (await evaluate(expression)) {
        return;
      }
      await sleep(80);
    }
    const activeScenes = await evaluate(
      `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).map((scene) => scene.scene.key) ?? []`,
    );
    throw new Error(`等待超时：${description}（当前场景：${activeScenes.join(', ')}）`);
  }

  async function reloadPage() {
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
  }

  async function getCanvasRect() {
    return evaluate(`(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    })()`);
  }

  async function tapGame(gameX, gameY, useTouch = false) {
    const rect = await getCanvasRect();
    assert.ok(rect, '游戏画布不存在');
    const x = rect.left + (gameX / GAME_WIDTH) * rect.width;
    const y = rect.top + (gameY / GAME_HEIGHT) * rect.height;

    if (useTouch) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
      });
      await sleep(45);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
      await sleep(35);
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
    }
    await sleep(70);
  }

  async function getGameSnapshot() {
    return evaluate(`(() => {
      const game = window.__HISTORY_MATCH_GAME__;
      if (!game) return null;
      const scene = game.scene.getScene('GameScene');
      if (!scene || !scene.sys.isActive()) return null;
      const board = scene.board;
      const rows = board.length;
      const cols = board[0]?.length ?? 0;
      const hasMatchIn = (grid) => {
        for (let row = 0; row < grid.length; row += 1) {
          for (let column = 0; column + 2 < grid[row].length; column += 1) {
            const value = grid[row][column];
            if (value && value === grid[row][column + 1] && value === grid[row][column + 2]) {
              return true;
            }
          }
        }
        for (let row = 0; row + 2 < grid.length; row += 1) {
          for (let column = 0; column < grid[row].length; column += 1) {
            const value = grid[row][column];
            if (value && value === grid[row + 1][column] && value === grid[row + 2][column]) {
              return true;
            }
          }
        }
        return false;
      };
      let playable = false;
      for (let row = 0; row < rows && !playable; row += 1) {
        for (let column = 0; column < cols && !playable; column += 1) {
          for (const [dr, dc] of [[0, 1], [1, 0]]) {
            const nextRow = row + dr;
            const nextColumn = column + dc;
            if (nextRow >= rows || nextColumn >= cols || board[row][column] === board[nextRow][nextColumn]) {
              continue;
            }
            const swapped = board.map((line) => [...line]);
            [swapped[row][column], swapped[nextRow][nextColumn]] = [
              swapped[nextRow][nextColumn],
              swapped[row][column],
            ];
            if (hasMatchIn(swapped)) {
              playable = true;
              break;
            }
          }
        }
      }
      const tileMap = new Map(
        scene.tiles.map((tile) => [tile.position.row + ':' + tile.position.column, tile.character.id]),
      );
      const synced = board.every((line, row) =>
        line.every((value, column) => tileMap.get(row + ':' + column) === value),
      );
      return {
        levelId: scene.levelId,
        moves: scene.levelManager.remainingMoves,
        score: scene.levelManager.score,
        status: scene.levelManager.status,
        isResolving: scene.isResolving,
        isPaused: scene.isPaused,
        overlayCount: scene.pauseOverlayObjects.length,
        rows,
        cols,
        tileCount: scene.tiles.length,
        full: board.every((line) => line.every(Boolean)),
        stable: !hasMatchIn(board),
        playable,
        synced,
        boardKey: board.flat().join('|'),
        collected: scene.levelManager.getTargetProgress(),
      };
    })()`);
  }

  async function waitForGameIdle(levelId, description, timeout = 15000) {
    await waitFor(
      `(() => {
        const game = window.__HISTORY_MATCH_GAME__;
        if (!game) return false;
        const scene = game.scene.getScene('GameScene');
        return Boolean(
          scene &&
          scene.sys.isActive() &&
          scene.levelId === ${levelId} &&
          !scene.isResolving &&
          !scene.isPaused &&
          scene.levelManager.status === 'playing'
        );
      })()`,
      description,
      timeout,
    );
  }

  async function findSwapCandidates() {
    return evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
      const board = scene.board;
      const rows = board.length;
      const cols = board[0]?.length ?? 0;
      const hasMatchIn = (grid) => {
        for (let row = 0; row < grid.length; row += 1) {
          for (let column = 0; column + 2 < grid[row].length; column += 1) {
            const value = grid[row][column];
            if (value && value === grid[row][column + 1] && value === grid[row][column + 2]) return true;
          }
        }
        for (let row = 0; row + 2 < grid.length; row += 1) {
          for (let column = 0; column < grid[row].length; column += 1) {
            const value = grid[row][column];
            if (value && value === grid[row + 1][column] && value === grid[row + 2][column]) return true;
          }
        }
        return false;
      };
      const center = (row, column) => {
        const tile = scene.tiles.find(
          (item) => item.position.row === row && item.position.column === column,
        );
        return tile ? { x: tile.container.x, y: tile.container.y } : null;
      };
      let valid = null;
      let invalid = null;
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < cols; column += 1) {
          for (const [dr, dc] of [[0, 1], [1, 0]]) {
            const nextRow = row + dr;
            const nextColumn = column + dc;
            if (
              nextRow >= rows ||
              nextColumn >= cols ||
              board[row][column] === board[nextRow][nextColumn]
            ) {
              continue;
            }
            const swapped = board.map((line) => [...line]);
            [swapped[row][column], swapped[nextRow][nextColumn]] = [
              swapped[nextRow][nextColumn],
              swapped[row][column],
            ];
            const candidate = {
              first: { row, column },
              second: { row: nextRow, column: nextColumn },
              firstPoint: center(row, column),
              secondPoint: center(nextRow, nextColumn),
            };
            if (!candidate.firstPoint || !candidate.secondPoint) continue;
            if (hasMatchIn(swapped) && !valid) valid = candidate;
            if (!hasMatchIn(swapped) && !invalid) invalid = candidate;
          }
        }
      }
      return { valid, invalid };
    })()`);
  }

  async function getActiveSceneKeys() {
    return evaluate(
      `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).map((scene) => scene.scene.key) ?? []`,
    );
  }

  async function readSave() {
    return evaluate(`(() => {
      const raw = localStorage.getItem(${JSON.stringify(SAVE_STORAGE_KEY)});
      return raw ? JSON.parse(raw) : null;
    })()`);
  }

  // 1. 首页与移动端画布适配
  await waitFor(
    `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).some((scene) => scene.scene.key === 'HomeScene')`,
    '进入首页',
  );
  await evaluate(`localStorage.clear()`);
  await reloadPage();
  await waitFor(
    `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).some((scene) => scene.scene.key === 'HomeScene')`,
    '清空存档后重新进入首页',
  );

  const homeState = await evaluate(`(() => {
    const game = window.__HISTORY_MATCH_GAME__;
    const home = game.scene.getScene('HomeScene');
    const previewCharacters = new Set(['秦', '汉', '诸', '曹', '李', '武']);
    const previewTexts = home.children.list
      .filter((item) => item.type === 'Text' && item.y > 400 && item.y < 760 && previewCharacters.has(item.text))
      .map((item) => ({ text: item.text, x: item.x, y: item.y }));
    const requiredTextures = ['qin_shihuang', 'han_wudi', 'zhuge_liang', 'cao_cao', 'li_bai', 'wu_zetian'];
    return {
      title: document.title,
      previewTexts,
      missingTextures: requiredTextures.filter((key) => !game.textures.exists(key)),
    };
  })()`);
  assert.equal(homeState.title, '历史人物三消');
  assert.deepEqual(homeState.missingTextures, []);
  assert.equal(homeState.previewTexts.length, 9, '首页展示棋盘应包含 9 个人物文字');

  const previewRows = new Map();
  for (const item of homeState.previewTexts) {
    const rowKey = Math.round(item.y);
    const row = previewRows.get(rowKey) ?? [];
    row.push(item);
    previewRows.set(rowKey, row);
  }
  const previewGrid = [...previewRows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, items]) => items.sort((a, b) => a.x - b.x).map((item) => item.text));
  assert.equal(previewGrid.length, 3, '首页展示棋盘应为 3 行');
  assert.ok(previewGrid.every((row) => row.length === 3), '首页展示棋盘应为 3 列');
  for (const row of previewGrid) {
    assert.ok(new Set(row).size >= 2, `首页展示棋盘出现横向三连：${row.join('')}`);
  }
  for (let column = 0; column < 3; column += 1) {
    const columnValues = previewGrid.map((row) => row[column]);
    assert.ok(new Set(columnValues).size >= 2, `首页展示棋盘出现纵向三连：${columnValues.join('')}`);
  }

  const initialRect = await getCanvasRect();
  assert.ok(initialRect, '首页画布不存在');
  assert.ok(initialRect.left >= -1 && initialRect.top >= -1, '画布超出视口左上边界');
  assert.ok(initialRect.left + initialRect.width <= 391, '画布超出视口右边界');
  assert.ok(initialRect.top + initialRect.height <= 845, '画布超出视口下边界');

  // 2. 首页 → 第一关，校验棋盘初始状态
  await tapGame(375, 916);
  await waitForGameIdle(1, '进入第 1 关');

  const initialGame = await getGameSnapshot();
  assert.equal(initialGame.rows, 6);
  assert.equal(initialGame.cols, 6);
  assert.equal(initialGame.tileCount, 36);
  assert.equal(initialGame.moves, 20);
  assert.equal(initialGame.score, 0);
  assert.equal(initialGame.full, true);
  assert.equal(initialGame.stable, true, '初始棋盘出现三连');
  assert.equal(initialGame.playable, true, '初始棋盘没有有效交换');
  assert.equal(initialGame.synced, true, '初始棋盘与可见人物不一致');

  // 3. 无效交换不扣步、不改变棋盘
  const candidates = await findSwapCandidates();
  assert.ok(candidates.valid, '未找到有效交换');
  assert.ok(candidates.invalid, '未找到无效交换');

  await tapGame(candidates.invalid.firstPoint.x, candidates.invalid.firstPoint.y);
  await tapGame(candidates.invalid.secondPoint.x, candidates.invalid.secondPoint.y);
  await sleep(650);
  await waitForGameIdle(1, '无效交换还原完成');

  const afterInvalid = await getGameSnapshot();
  assert.equal(afterInvalid.moves, 20, '无效交换不应扣除步数');
  assert.equal(afterInvalid.score, 0, '无效交换不应得分');
  assert.equal(afterInvalid.boardKey, initialGame.boardKey, '无效交换后棋盘未恢复');
  assert.equal(afterInvalid.stable, true);
  assert.equal(afterInvalid.synced, true);

  // 4. 有效交换（触摸）触发消除、补充并稳定
  await tapGame(candidates.valid.firstPoint.x, candidates.valid.firstPoint.y, true);
  await tapGame(candidates.valid.secondPoint.x, candidates.valid.secondPoint.y, true);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
      return scene &&
        scene.sys.isActive() &&
        !scene.isResolving &&
        scene.levelManager.remainingMoves === 19 &&
        scene.levelManager.score > 0;
    })()`,
    '有效交换结算完成',
    20000,
  );

  const afterValid = await getGameSnapshot();
  assert.equal(afterValid.moves, 19, '有效交换应只扣 1 步');
  assert.ok(afterValid.score >= 30, '有效交换后得分异常');
  assert.equal(afterValid.full, true, '消除补充后棋盘未填满');
  assert.equal(afterValid.tileCount, 36, '消除补充后棋子数量异常');
  assert.equal(afterValid.stable, true, '消除结算后仍存在横竖三连');
  assert.equal(afterValid.playable, true, '消除结算后无可玩交换');
  assert.equal(afterValid.synced, true, '消除结算后棋盘与可见人物不一致');

  // 5. 暂停、继续与重新开始
  await tapGame(200, 1232);
  await waitFor(
    `window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').isPaused === true`,
    '打开暂停菜单',
  );
  const pausedState = await getGameSnapshot();
  assert.ok(pausedState.overlayCount >= 7, '暂停遮罩未完整创建');
  assert.equal(pausedState.moves, afterValid.moves);
  assert.equal(pausedState.score, afterValid.score);

  await tapGame(375, 626);
  await waitFor(
    `window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').isPaused === false`,
    '继续游戏',
  );
  const resumedState = await getGameSnapshot();
  assert.equal(resumedState.moves, afterValid.moves, '继续游戏后步数发生变化');
  assert.equal(resumedState.score, afterValid.score, '继续游戏后分数发生变化');
  assert.equal(resumedState.overlayCount, 0);

  await tapGame(200, 1232);
  await waitFor(
    `window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').isPaused === true`,
    '再次打开暂停菜单',
  );
  await tapGame(375, 734);
  await waitForGameIdle(1, '暂停菜单重新开始本关');

  const restartedState = await getGameSnapshot();
  assert.equal(restartedState.moves, 20, '重新开始后步数未重置');
  assert.equal(restartedState.score, 0, '重新开始后分数未重置');
  assert.equal(restartedState.stable, true);
  assert.equal(restartedState.playable, true);

  // 6. 失败结算与重新开始
  // 为缩短浏览器验收时间，仅将步数与收集进度调整到失败边界；
  // 后续交换、消除、胜负判定、场景跳转和重新开始仍走真实流程。
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    scene.tweens.timeScale = 3;
    scene.levelManager.remainingMovesValue = 1;
    scene.levelManager.collectedByCharacter.set('qin_shihuang', -100);
    return true;
  })()`);
  const failureCandidate = (await findSwapCandidates()).valid;
  assert.ok(failureCandidate, '失败流程未找到有效交换');
  await tapGame(failureCandidate.firstPoint.x, failureCandidate.firstPoint.y);
  await tapGame(failureCandidate.secondPoint.x, failureCandidate.secondPoint.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('ResultScene');
      return scene && scene.sys.isActive() && scene.status === 'lost' && scene.levelId === 1;
    })()`,
    '进入失败结算',
    20000,
  );

  const failedSave = await readSave();
  assert.equal(failedSave.unlockedLevel, 1, '失败不应解锁下一关');
  assert.equal(failedSave.levelRecords['1']?.completed, false, '失败不应标记通关');

  await tapGame(375, 842);
  await waitForGameIdle(1, '失败后重新开始');
  const afterFailureRestart = await getGameSnapshot();
  assert.equal(afterFailureRestart.moves, 20);
  assert.equal(afterFailureRestart.score, 0);

  // 7. 通关结算、解锁下一关并写入最高分
  // 将目标进度调整到完成边界；后续交换、结算、解锁与存档仍走真实流程。
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    scene.tweens.timeScale = 3;
    scene.levelManager.collectedByCharacter.set('qin_shihuang', 8);
    return true;
  })()`);
  const winCandidate = (await findSwapCandidates()).valid;
  assert.ok(winCandidate, '通关流程未找到有效交换');
  await tapGame(winCandidate.firstPoint.x, winCandidate.firstPoint.y);
  await tapGame(winCandidate.secondPoint.x, winCandidate.secondPoint.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('ResultScene');
      return scene && scene.sys.isActive() && scene.status === 'won' && scene.levelId === 1;
    })()`,
    '进入通关结算',
    20000,
  );

  const wonSave = await readSave();
  assert.equal(wonSave.unlockedLevel, 2, '通关后未解锁第 2 关');
  assert.equal(wonSave.levelRecords['1']?.completed, true, '通关后未保存完成状态');
  assert.ok(wonSave.levelRecords['1']?.bestScore > 0, '通关后未保存最高分');

  // 8. 下一关、关卡列表与锁定关卡
  await tapGame(375, 804);
  await waitForGameIdle(2, '进入第 2 关');
  const levelTwoState = await getGameSnapshot();
  assert.equal(levelTwoState.levelId, 2);
  assert.equal(levelTwoState.moves, 22);
  assert.equal(levelTwoState.stable, true);
  assert.equal(levelTwoState.playable, true);
  assert.equal(levelTwoState.synced, true);

  await tapGame(525, 1232);
  await waitFor(
    `window.__HISTORY_MATCH_GAME__.scene.getScenes(true).some((scene) => scene.scene.key === 'LevelScene')`,
    '返回关卡选择',
  );
  const levelSceneTexts = await evaluate(`(() => {
    const collectTexts = (list) => {
      const result = [];
      for (const item of list) {
        if (item.type === 'Text') result.push(item.text);
        if (Array.isArray(item.list)) result.push(...collectTexts(item.list));
      }
      return result;
    };
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('LevelScene');
    return collectTexts(scene.children.list);
  })()`);
  assert.ok(levelSceneTexts.some((text) => text.includes('第 1 关')), '关卡列表缺少第 1 关');
  assert.ok(levelSceneTexts.some((text) => text.includes('第 2 关')), '关卡列表缺少第 2 关');
  assert.ok(levelSceneTexts.some((text) => text.includes('第 3 关')), '关卡列表缺少第 3 关');
  assert.ok(levelSceneTexts.includes('已通关'), '关卡列表未显示已通关状态');
  assert.ok(levelSceneTexts.includes('未解锁'), '关卡列表未显示未解锁状态');

  // 点击未解锁的第 3 关卡片，不应进入游戏。
  await tapGame(375, 775);
  await sleep(350);
  assert.deepEqual(await getActiveSceneKeys(), ['LevelScene'], '未解锁关卡被错误进入');
  const lockedHint = await evaluate(
    `window.__HISTORY_MATCH_GAME__.scene.getScene('LevelScene').hintText.text`,
  );
  assert.ok(lockedHint.includes('解锁第 3 关'), '锁定关卡点击后缺少提示');

  // 点击已解锁的第 2 关卡片可以进入。
  await tapGame(375, 549);
  await waitForGameIdle(2, '从关卡列表进入第 2 关');

  // 直接尝试启动未解锁关卡，应被游戏场景守卫拦截回关卡列表。
  await tapGame(525, 1232);
  await waitFor(
    `window.__HISTORY_MATCH_GAME__.scene.getScenes(true).some((scene) => scene.scene.key === 'LevelScene')`,
    '再次返回关卡列表',
  );
  await evaluate(`(() => {
    window.__HISTORY_MATCH_GAME__.scene.start('GameScene', { levelId: 3 });
    return true;
  })()`);
  await sleep(500);
  assert.deepEqual(await getActiveSceneKeys(), ['LevelScene'], '未解锁关卡绕过守卫进入');

  // 9. 刷新页面后恢复进度，首页开始游戏进入当前可继续关卡
  await reloadPage();
  await waitFor(
    `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).some((scene) => scene.scene.key === 'HomeScene')`,
    '刷新后恢复首页',
  );
  const reloadedSave = await readSave();
  assert.equal(reloadedSave.unlockedLevel, 2, '刷新后未恢复解锁进度');
  assert.equal(reloadedSave.levelRecords['1']?.completed, true, '刷新后未恢复通关状态');

  await tapGame(375, 916);
  await waitForGameIdle(2, '刷新后开始游戏恢复第 2 关');

  // 10. 小屏手机画布适配
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 360,
    height: 640,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await sleep(450);
  const smallRect = await getCanvasRect();
  assert.ok(smallRect, '小屏画布不存在');
  assert.ok(smallRect.left >= -1 && smallRect.top >= -1, '小屏画布超出左上边界');
  assert.ok(smallRect.left + smallRect.width <= 361, '小屏画布超出右边界');
  assert.ok(smallRect.top + smallRect.height <= 641, '小屏画布超出下边界');
  assert.ok(smallRect.width > 300 && smallRect.height > 500, '小屏画布尺寸异常');

  assert.deepEqual(runtimeErrors, [], `浏览器运行时出现错误：${runtimeErrors.join(' | ')}`);

  console.log('浏览器端验收通过：');
  console.log(`- 浏览器：${browserVersion.Browser}`);
  console.log('- 首页：标题、6 个人物资源、展示棋盘无横竖三连');
  console.log('- 初始棋盘：6×6、36 棋子、无三连、存在有效交换、棋盘与可见人物一致');
  console.log('- 无效交换：自动还原、不扣步、不加分');
  console.log('- 有效交换（触摸）：扣 1 步、计分、补充、连锁后稳定且无残留三连');
  console.log('- 暂停/继续/重新开始：状态与遮罩行为正确');
  console.log('- 失败结算：正确进入失败页且不解锁下一关');
  console.log('- 通关结算：写入最高分、解锁第 2 关');
  console.log('- 关卡流程：下一关、已解锁进入、未解锁拦截');
  console.log('- 本地存档：刷新页面后恢复解锁与通关状态');
  console.log('- 移动端适配：390×844 与 360×640 画布均无溢出');
  console.log('- 浏览器控制台错误：0');
} catch (error) {
  exitCode = 1;
  console.error('浏览器端验收失败：');
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  cdp?.close();
  if (chromeProcess && !chromeProcess.killed) {
    chromeProcess.kill();
  }
  await sleep(250);
  try {
    removeTempDirectory(profileDirectory);
  } catch (error) {
    console.warn('临时浏览器目录清理失败：', error instanceof Error ? error.message : error);
  }
  if (viteServer) {
    await viteServer.close();
  }
}

if (exitCode !== 0) {
  process.exit(exitCode);
}
