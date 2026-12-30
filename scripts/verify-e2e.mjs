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
        if (message.error) rejectPromise(new Error(message.error.message));
        else resolvePromise(message.result);
      }
      if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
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
        if (index >= 0) listeners.splice(index, 1);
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
const profileDirectory = mkdtempSync(join(resolve(tmpdir()), 'history-match-e2e-'));
let viteServer;
let chromeProcess;
let cdp;
let error = null;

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
    if (params.entry.level === 'error') runtimeErrors.push(params.entry.text);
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
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });

  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        `页面脚本执行失败：${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`,
      );
    }
    return result.result.value;
  }

  async function waitFor(expression, description, timeout = 12000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
      if (await evaluate(expression)) return;
      await sleep(90);
    }
    const scenes = await evaluate(
      `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).map((scene) => scene.scene.key) ?? []`,
    );
    throw new Error(`等待超时：${description}（当前场景：${scenes.join(', ')}）`);
  }

  async function reloadPage() {
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
  }

  async function reloadToHome() {
    await reloadPage();
    await waitScene('BootScene');
    await sleep(220);
    await tapGame(375, 632);
    await waitScene('HomeScene');
  }

  async function getCanvasRect() {
    return evaluate(`(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    })()`);
  }

  async function tapGame(gameX, gameY, useTouch = true) {
    const rect = await getCanvasRect();
    assert.ok(rect, '游戏画布不存在');
    const x = rect.left + (gameX / GAME_WIDTH) * rect.width;
    const y = rect.top + (gameY / GAME_HEIGHT) * rect.height;
    if (useTouch) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
      });
      await sleep(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await sleep(30);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }
    await sleep(80);
  }

  async function activeScenes() {
    return evaluate(
      `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).map((scene) => scene.scene.key) ?? []`,
    );
  }

  async function waitScene(key, timeout = 10000) {
    await waitFor(
      `window.__HISTORY_MATCH_GAME__?.scene.getScenes(true).some((scene) => scene.scene.key === ${JSON.stringify(key)})`,
      `进入 ${key}`,
      timeout,
    );
  }

  async function collectTexts(sceneKey) {
    return evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene(${JSON.stringify(sceneKey)});
      if (!scene) return [];
      const texts = [];
      const walk = (list) => {
        for (const item of list ?? []) {
          if (typeof item.text === 'string' && item.text.length > 0) texts.push(item.text);
          if (Array.isArray(item.list)) walk(item.list);
        }
      };
      walk(scene.children.list);
      return texts;
    })()`);
  }

  async function collectTextBoxes(sceneKey, minDepth = 0) {
    return evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene(${JSON.stringify(sceneKey)});
      if (!scene) return [];
      const boxes = [];
      const walk = (item, inheritedDepth) => {
        if (!item || item.active === false) return;
        const ownDepth = typeof item.depth === 'number' ? item.depth : 0;
        const depth = Math.max(inheritedDepth, ownDepth);
        if (
          depth >= ${minDepth} &&
          typeof item.text === 'string' &&
          item.text.length > 0 &&
          typeof item.getBounds === 'function'
        ) {
          const bounds = item.getBounds();
          boxes.push({
            text: item.text,
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            right: bounds.right,
            bottom: bounds.bottom,
            depth,
          });
        }
        if (Array.isArray(item.list)) {
          for (const child of item.list) walk(child, depth);
        }
      };
      for (const item of scene.children.list) walk(item, 0);
      return boxes;
    })()`);
  }

  async function assertTextBoxesWithin(sceneKey, minDepth, rect, label) {
    const boxes = await collectTextBoxes(sceneKey, minDepth);
    assert.ok(boxes.length > 0, `${label}中未找到可见文案`);
    const tolerance = 2;
    for (const box of boxes) {
      assert.ok(
        box.x >= rect.x - tolerance && box.right <= rect.x + rect.width + tolerance,
        `${label}文案横向超出：${box.text}（${box.x.toFixed(1)}～${box.right.toFixed(1)}，面板 ${rect.x}～${rect.x + rect.width}）`,
      );
      assert.ok(
        box.y >= rect.y - tolerance && box.bottom <= rect.y + rect.height + tolerance,
        `${label}文案纵向超出：${box.text}（${box.y.toFixed(1)}～${box.bottom.toFixed(1)}，面板 ${rect.y}～${rect.y + rect.height}）`,
      );
    }
    return boxes;
  }

  async function gameDebugState() {
    return evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene('GameScene');
      return scene?.getDebugState ? scene.getDebugState() : null;
    })()`);
  }

  async function sceneDebugState(sceneKey) {
    return evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene(${JSON.stringify(sceneKey)});
      return scene?.getDebugState ? scene.getDebugState() : null;
    })()`);
  }

  async function sceneButtonPosition(sceneKey, method, arg) {
    return evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene(${JSON.stringify(sceneKey)});
      if (!scene || typeof scene.${method} !== 'function') return null;
      return scene.${method}(${JSON.stringify(arg)});
    })()`);
  }

  async function dismissTutorialIfOpen() {
    const state = await gameDebugState();
    if (state?.tutorialOpen) {
      const tutorialBoxes = await assertTextBoxesWithin(
        'GameScene',
        260,
        { x: 84, y: 300, width: 582, height: 620 },
        '新机制提示弹窗',
      );
      const tutorialBody = tutorialBoxes
        .filter((box) => box.text !== '新机制提示' && box.text !== '知道了，开始挑战')
        .sort((left, right) => right.height - left.height)[0];
      assert.ok(tutorialBody, '新机制提示弹窗缺少正文');
      assert.ok(tutorialBody.bottom <= 778, '新机制提示正文覆盖确认按钮');
      await tapGame(375, 822);
      await waitFor(
        `!window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').getDebugState().tutorialOpen`,
        '关闭新机制提示',
      );
    }
  }

  async function readSave() {
    return evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(SAVE_STORAGE_KEY)}) || 'null')`);
  }

  // 1. V2.0 启动页、隐私政策与首页入口。
  await waitScene('BootScene');
  await sleep(200);
  let bootTexts = await collectTexts('BootScene');
  assert.ok(bootTexts.includes('历史人物三消'), '启动页缺少标题');
  assert.ok(bootTexts.some((text) => text.includes('开始游戏')), '启动页缺少开始游戏按钮');
  assert.ok(bootTexts.some((text) => text.includes('隐私政策')), '启动页缺少隐私政策入口');
  assert.ok(bootTexts.some((text) => text.includes('V2.0')), '启动页未显示 V2.0 版本');
  await tapGame(375, 990);
  await waitScene('PrivacyScene');
  let privacyTexts = await collectTexts('PrivacyScene');
  assert.ok(privacyTexts.includes('隐私政策与数据说明'), '隐私政策页面标题缺失');
  assert.ok(privacyTexts.some((text) => text.includes('本地数据')), '隐私政策缺少本地数据说明');
  assert.ok(privacyTexts.some((text) => text.includes('激励视频')), '隐私政策缺少广告说明');
  assert.ok(privacyTexts.some((text) => text.includes('好友排行榜')), '隐私政策缺少排行榜说明');
  await tapGame(375, 1190);
  await waitScene('HomeScene');

  // 验证启动页“开始游戏”入口并进入首页。
  await reloadToHome();
  let homeTexts = await collectTexts('HomeScene');
  assert.ok(homeTexts.some((text) => text.includes('历史人物三消')), '首页缺少标题');
  assert.ok(homeTexts.some((text) => text.includes('0 / 40')), '首页主线进度未显示 0 / 40');
  assert.ok(homeTexts.includes('人物图鉴'), '首页缺少人物图鉴入口');
  assert.ok(homeTexts.some((text) => text.includes('继续闯关 · 第 1 关')), '首页缺少继续游戏入口');
  assert.ok(homeTexts.some((text) => text.includes('云存档/平台')), '首页缺少云存档/平台入口');
  assert.ok(homeTexts.some((text) => text.includes('好友排行')), '首页缺少好友排行榜入口');
  assert.ok(homeTexts.some((text) => text.includes('隐私政策')), '首页缺少隐私政策入口');
  const homeFeatureBoxes = await collectTextBoxes('HomeScene');
  for (const featureCopy of [
    '玩法说明',
    '交换相邻',
    '三连消除',
    '收集通关',
    '点击两个相邻人物互换位置',
    '三个相同人物连成一线即可消除',
    '完成关卡目标，收集人物图鉴',
  ]) {
    const box = homeFeatureBoxes.find((item) => item.text === featureCopy);
    assert.ok(box, `首页缺少玩法说明文案：${featureCopy}`);
    assert.ok(
      box.x >= 65 && box.right <= 685 && box.y >= 444 && box.bottom <= 780,
      `首页玩法说明文案超出卡片区域：${featureCopy}`,
    );
  }

  // 2. 章节地图与关卡准备页。
  await tapGame(375, 856);
  await waitScene('LevelScene');
  let levelTexts = await collectTexts('LevelScene');
  assert.ok(levelTexts.some((text) => text.includes('章节地图')), '未进入章节地图');
  assert.ok(levelTexts.some((text) => text.includes('秦风初章')), '第一章未显示');
  assert.ok(levelTexts.includes('初识华夏'), '第 1 关节点缺失');
  assert.ok(levelTexts.includes('未解锁'), '锁定关卡状态缺失');

  // 用九目标关卡检查最长准备页文案不会覆盖开始按钮。
  await evaluate(`(async () => {
    const { getLevelConfig } = await import('/src/config/index.ts');
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('LevelScene');
    scene.openLevelPrep(getLevelConfig(29));
    return true;
  })()`);
  await sleep(120);
  let prepBoxes = await assertTextBoxesWithin(
    'LevelScene',
    200,
    { x: 70, y: 184, width: 610, height: 892 },
    '多目标关卡准备弹窗',
  );
  const prepContentBoxes = prepBoxes.filter(
    (box) => box.text !== '开始挑战' && box.text !== '返回地图',
  );
  assert.ok(
    prepContentBoxes.every((box) => box.bottom <= 821),
    '关卡准备页正文覆盖开始挑战按钮',
  );
  await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('LevelScene').closeModal()`);
  await sleep(80);

  await tapGame(136, 552);
  await sleep(250);
  levelTexts = await collectTexts('LevelScene');
  assert.ok(levelTexts.some((text) => text.includes('第 1 关 · 初识华夏')), '关卡准备页信息缺失');
  assert.ok(levelTexts.includes('开始挑战'), '关卡准备页缺少开始按钮');
  await assertTextBoxesWithin(
    'LevelScene',
    200,
    { x: 70, y: 184, width: 610, height: 892 },
    '第 1 关准备弹窗',
  );
  await tapGame(375, 868);
  await waitScene('GameScene');
  await dismissTutorialIfOpen();

  // 3. 初始 6×6 棋盘、无三连、有解、36 枚棋子。
  let state = await gameDebugState();
  assert.equal(state.levelId, 1);
  assert.equal(state.rows, 6);
  assert.equal(state.cols, 6);
  assert.equal(state.moves, 30);
  assert.equal(state.board.flat().filter(Boolean).length, 36, '6×6 棋盘棋子数量错误');
  const initialAnalysis = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const board = scene.engine.getBoard();
    const hasMatch = (grid) => {
      for (let r = 0; r < grid.length; r += 1) {
        for (let c = 0; c + 2 < grid[r].length; c += 1) {
          const t = grid[r][c];
          if (t?.obstacle?.type === 'seal') continue;
          if (t && grid[r][c + 1]?.characterId === t.characterId && grid[r][c + 2]?.characterId === t.characterId) return true;
        }
      }
      for (let c = 0; c < grid[0].length; c += 1) {
        for (let r = 0; r + 2 < grid.length; r += 1) {
          const t = grid[r][c];
          if (t?.obstacle?.type === 'seal') continue;
          if (t && grid[r + 1][c]?.characterId === t.characterId && grid[r + 2][c]?.characterId === t.characterId) return true;
        }
      }
      return false;
    };
    return { match: hasMatch(board), hasHint: Boolean(scene.engine.getHintMove()) };
  })()`);
  assert.equal(initialAnalysis.match, false, '初始棋盘存在三连');
  assert.equal(initialAnalysis.hasHint, true, '初始棋盘没有有效交换');

  // 4. 无效交换：通过真实触摸输入验证回退、不扣步、不计分。
  const invalidMove = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const board = scene.engine.getBoard();
    const hasMatch = (grid) => {
      for (let r = 0; r < grid.length; r += 1) {
        for (let c = 0; c + 2 < grid[r].length; c += 1) {
          if (grid[r][c] && grid[r][c + 1]?.characterId === grid[r][c].characterId && grid[r][c + 2]?.characterId === grid[r][c].characterId) return true;
        }
      }
      for (let c = 0; c < grid[0].length; c += 1) {
        for (let r = 0; r + 2 < grid.length; r += 1) {
          if (grid[r][c] && grid[r + 1][c]?.characterId === grid[r][c].characterId && grid[r + 2][c]?.characterId === grid[r][c].characterId) return true;
        }
      }
      return false;
    };
    for (let r = 0; r < board.length; r += 1) {
      for (let c = 0; c < board[r].length; c += 1) {
        for (const [dr, dc] of [[0,1],[1,0]]) {
          const nr = r + dr, nc = c + dc;
          if (nr >= board.length || nc >= board[0].length) continue;
          const copy = board.map((line) => line.map((tile) => tile ? { ...tile } : null));
          [copy[r][c], copy[nr][nc]] = [copy[nr][nc], copy[r][c]];
          if (!hasMatch(copy) && board[r][c]?.characterId !== board[nr][nc]?.characterId) {
            return { a: scene.getCellCenterForTest(r, c), b: scene.getCellCenterForTest(nr, nc) };
          }
        }
      }
    }
    return null;
  })()`);
  assert.ok(invalidMove, '未找到可验证的无效交换');
  const beforeInvalidState = await gameDebugState();
  await tapGame(invalidMove.a.x, invalidMove.a.y);
  await tapGame(invalidMove.b.x, invalidMove.b.y);
  await sleep(260);
  state = await gameDebugState();
  assert.equal(state.moves, beforeInvalidState.moves, '无效交换扣除了步数');
  assert.equal(state.score, beforeInvalidState.score, '无效交换增加了分数');
  const invalidHint = await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').hintText.text`);
  assert.ok(invalidHint.includes('不会形成三连'), '无效交换缺少回退提示');

  // 5. 有效交换（触摸）：扣步、计分、棋盘稳定且目标进度更新。
  const hintMove = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const hint = scene.engine.getHintMove();
    return hint ? { a: scene.getCellCenterForTest(hint.first.row, hint.first.column), b: scene.getCellCenterForTest(hint.second.row, hint.second.column) } : null;
  })()`);
  assert.ok(hintMove, '有效交换前缺少提示');
  await tapGame(hintMove.a.x, hintMove.a.y);
  await tapGame(hintMove.b.x, hintMove.b.y);
  await sleep(520);
  state = await gameDebugState();
  assert.equal(state.moves, beforeInvalidState.moves - 1, '有效交换未扣 1 步');
  assert.ok(state.score > 0, '有效交换未计分');
  const afterValid = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const board = scene.engine.getBoard();
    const hasRawMatch = board.some((row) => row.some((_, c) => c + 2 < row.length && row[c] && row[c + 1]?.characterId === row[c].characterId && row[c + 2]?.characterId === row[c].characterId))
      || board[0].some((_, c) => board.some((__, r) => r + 2 < board.length && board[r][c] && board[r + 1][c]?.characterId === board[r][c].characterId && board[r + 2][c]?.characterId === board[r][c].characterId));
    return { hasRawMatch, hasHint: Boolean(scene.engine.getHintMove()) };
  })()`);
  assert.equal(afterValid.hasRawMatch, false, '有效交换后残留三连');
  assert.equal(afterValid.hasHint, true, '有效交换后棋盘无解');

  // 6. 暂停与规则帮助。
  await tapGame(568, 1138);
  await sleep(200);
  state = await gameDebugState();
  assert.equal(state.paused, true, '暂停按钮未暂停游戏');
  let gameTexts = await collectTexts('GameScene');
  assert.ok(gameTexts.includes('游戏暂停'), '暂停面板未显示');
  await assertTextBoxesWithin(
    'GameScene',
    200,
    { x: 155, y: 336, width: 440, height: 744 },
    '暂停弹窗',
  );
  await tapGame(375, 736);
  await sleep(220);
  gameTexts = await collectTexts('GameScene');
  assert.ok(gameTexts.some((text) => text.includes('虎符') && text.includes('玉玺')), '规则帮助内容缺失');
  let helpBoxes = await assertTextBoxesWithin(
    'GameScene',
    200,
    { x: 64, y: 108, width: 622, height: 1020 },
    '规则帮助弹窗第 1 页',
  );
  let helpBody = helpBoxes.find((box) => box.text.includes('基础：'));
  assert.ok(helpBody && helpBody.bottom <= 920, '规则帮助第 1 页正文覆盖翻页按钮');
  await tapGame(555, 954);
  await sleep(140);
  helpBoxes = await assertTextBoxesWithin(
    'GameScene',
    200,
    { x: 64, y: 108, width: 622, height: 1020 },
    '规则帮助弹窗第 2 页',
  );
  helpBody = helpBoxes.find((box) => box.text.includes('封泥：'));
  assert.ok(helpBody && helpBody.bottom <= 920, '规则帮助第 2 页正文覆盖翻页按钮');
  await tapGame(555, 954);
  await sleep(140);
  helpBoxes = await assertTextBoxesWithin(
    'GameScene',
    200,
    { x: 64, y: 108, width: 622, height: 1020 },
    '规则帮助弹窗第 3 页',
  );
  helpBody = helpBoxes.find((box) => box.text.includes('道具：'));
  assert.ok(helpBody && helpBody.bottom <= 920, '规则帮助第 3 页正文覆盖翻页按钮');
  await tapGame(375, 1050);
  await sleep(180);
  state = await gameDebugState();
  assert.equal(state.paused, false, '关闭规则帮助后未恢复游戏');

  // 7. 通过 UI 贪心推进直至通关，验证结算、星级与存档。
  for (let step = 0; step < 30; step += 1) {
    const scenes = await activeScenes();
    if (scenes.includes('ResultScene')) break;
    const move = await evaluate(`(() => {
      const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
      const hint = scene.engine.getHintMove();
      return hint ? { a: scene.getCellCenterForTest(hint.first.row, hint.first.column), b: scene.getCellCenterForTest(hint.second.row, hint.second.column) } : null;
    })()`);
    assert.ok(move, '贪心推进时缺少可行交换');
    await tapGame(move.a.x, move.a.y);
    await tapGame(move.b.x, move.b.y);
    await sleep(520);
  }
  await waitScene('ResultScene');
  const resultTexts = await collectTexts('ResultScene');
  assert.ok(resultTexts.includes('恭喜通关'), '通关后未进入胜利结算');
  assert.ok(resultTexts.some((text) => text.includes('星评价')), '胜利结算缺少星级');
  assert.ok(resultTexts.includes('下一关'), '胜利结算缺少下一关按钮');
  const savedAfterWin = await readSave();
  assert.equal(savedAfterWin.version, 4, 'V2.0 存档版本应为 4');
  assert.ok(savedAfterWin.coins >= 0, '存档缺少金币字段');
  assert.equal(savedAfterWin.levelRecords['1']?.completed, true, '通关后未写入完成状态');
  assert.ok(savedAfterWin.levelRecords['1']?.bestStars >= 1, '通关后未写入星级');
  assert.equal(savedAfterWin.unlockedLevel, 2, '通关第 1 关后未解锁第 2 关');

  // 8. 下一关与未解锁关卡拦截。
  await tapGame(375, 878);
  await waitScene('GameScene');
  await dismissTutorialIfOpen();
  state = await gameDebugState();
  assert.equal(state.levelId, 2, '下一关按钮未进入第 2 关');
  assert.equal(state.moves, 29, '第 2 关步数配置未生效');

  await tapGame(70, 58);
  await sleep(180);
  await tapGame(375, 924);
  await waitScene('LevelScene');
  await sleep(250);
  await tapGame(454, 552);
  await sleep(180);
  const lockedHint = await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('LevelScene').hintText.text`);
  assert.ok(lockedHint.includes('解锁第 3 关'), '锁定关卡未给出解锁条件提示');

  // 9. 图鉴锁定状态。
  await tapGame(188, 1010);
  await waitScene('EncyclopediaScene');
  let encyclopediaTexts = await collectTexts('EncyclopediaScene');
  assert.ok(encyclopediaTexts.includes('姓名未知'), '未解锁人物未显示未知剪影');
  await tapGame(196, 394);
  await sleep(180);
  const galleryHint = await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('EncyclopediaScene').hintText.text`);
  assert.ok(galleryHint.includes('通关第 5 关'), '锁定人物未提示解锁条件');

  // 10. 刷新后恢复 V1.0 存档。
  await reloadToHome();
  const reloaded = await readSave();
  assert.equal(reloaded.unlockedLevel, 2, '刷新后关卡解锁丢失');
  assert.equal(reloaded.levelRecords['1']?.completed, true, '刷新后通关记录丢失');

  // 11. V0.1 存档升级入口：载入旧版存档后刷新，检查迁移与图鉴解锁。
  await evaluate(`localStorage.setItem(${JSON.stringify(SAVE_STORAGE_KEY)}, JSON.stringify({
    version: 1,
    unlockedLevel: 6,
    levelRecords: {
      '1': { bestScore: 900, completed: true },
      '2': { bestScore: 1000, completed: true },
      '3': { bestScore: 1100, completed: true },
      '4': { bestScore: 1200, completed: true },
      '5': { bestScore: 1300, completed: true }
    },
    settings: { soundEnabled: true }
  }))`);
  await reloadToHome();
  homeTexts = await collectTexts('HomeScene');
  assert.ok(homeTexts.some((text) => text.includes('5 / 40')), '旧存档迁移后主线进度未恢复');
  const migrated = await readSave();
  assert.equal(migrated.version, 4, '旧存档未迁移为 V2.0 版本');
  assert.equal(migrated.coins, 100, '旧存档已完成章节未补发章节金币');
  assert.equal(migrated.chapters.chapter_1?.rewardClaimed, true, '迁移后章节奖励未标记防重');
  assert.equal(migrated.levelRecords['5']?.bestStars, 1, '旧存档通关记录未补 1 星');
  assert.ok(
    await evaluate(`localStorage.getItem(${JSON.stringify(SAVE_STORAGE_KEY + '-backup')}) !== null`),
    '旧存档迁移未保存备份',
  );

  await tapGame(535, 1056);
  await waitScene('EncyclopediaScene');
  encyclopediaTexts = await collectTexts('EncyclopediaScene');
  assert.ok(encyclopediaTexts.includes('秦始皇'), '通关第 5 关后秦始皇图鉴未解锁');
  await tapGame(196, 394);
  await sleep(220);
  encyclopediaTexts = await collectTexts('EncyclopediaScene');
  assert.ok(encyclopediaTexts.some((text) => text.includes('知识卡')), '人物详情缺少知识卡');
  assert.ok(encyclopediaTexts.some((text) => text.includes('史记·秦始皇本纪')), '知识卡缺少来源');
  assert.ok(encyclopediaTexts.some((text) => text.includes('内容标签：史实')), '知识卡缺少内容标签');
  let characterBoxes = await assertTextBoxesWithin(
    'EncyclopediaScene',
    200,
    { x: 54, y: 128, width: 642, height: 1020 },
    '秦始皇知识卡弹窗',
  );
  assert.ok(
    characterBoxes
      .filter((box) => box.text !== '关闭知识卡')
      .every((box) => box.bottom <= 1008),
    '知识卡正文覆盖关闭按钮',
  );

  // 使用带说明、来源和事实条目的最长人物卡检查动态排版。
  await evaluate(`(async () => {
    const { CHARACTERS } = await import('/src/config/index.ts');
    const character = CHARACTERS.find((item) => item.id === 'zhuge_liang');
    window.__HISTORY_MATCH_GAME__.scene.getScene('EncyclopediaScene').openCharacterDetail(character);
    return true;
  })()`);
  await sleep(120);
  characterBoxes = await assertTextBoxesWithin(
    'EncyclopediaScene',
    200,
    { x: 54, y: 128, width: 642, height: 1020 },
    '诸葛亮知识卡弹窗',
  );
  assert.ok(characterBoxes.some((box) => box.text.includes('说明：')), '知识卡未显示说明文本');
  assert.ok(
    characterBoxes
      .filter((box) => box.text !== '关闭知识卡')
      .every((box) => box.bottom <= 1008),
    '长知识卡正文覆盖关闭按钮',
  );
  await tapGame(375, 1048);
  await sleep(160);
  await tapGame(375, 1082);
  await waitScene('HomeScene');

  // 12. 第二章与 8×8 棋盘加载。
  await tapGame(375, 856);
  await waitScene('LevelScene');
  levelTexts = await collectTexts('LevelScene');
  assert.ok(levelTexts.some((text) => text.includes('大汉雄风')), '通关第 5 关后第二章未解锁显示');
  await tapGame(136, 552);
  await sleep(220);
  await tapGame(375, 868);
  await waitScene('GameScene');
  await dismissTutorialIfOpen();
  state = await gameDebugState();
  assert.equal(state.levelId, 6, '未进入第 6 关');
  assert.equal(state.rows, 8, '第 6 关棋盘不是 8 行');
  assert.equal(state.cols, 8, '第 6 关棋盘不是 8 列');
  assert.equal(state.board.flat().filter(Boolean).length, 64, '8×8 棋盘棋子数量错误');
  assert.ok(state.tileSize >= 70 && state.tileSize <= 78, '8×8 棋盘棋子尺寸异常');
  const targets = await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').engine.getTargetProgress()`);
  assert.equal(targets.length, 2, '第 6 关未加载双人物目标');

  // 13. 返回首页并检查 V1.5 入口与章节奖励金币。
  await tapGame(568, 1138);
  await sleep(200);
  await tapGame(375, 924);
  await waitScene('LevelScene');
  await tapGame(562, 1010);
  await waitScene('HomeScene');
  homeTexts = await collectTexts('HomeScene');
  assert.ok(homeTexts.some((text) => text.includes('金币：100')), '首页未显示迁移补发的章节奖励金币');
  assert.ok(homeTexts.includes('商店'), '首页缺少商店入口');
  assert.ok(homeTexts.includes('每日任务'), '首页缺少每日任务入口');
  assert.ok(homeTexts.includes('成就'), '首页缺少成就入口');
  assert.ok(homeTexts.includes('支线挑战'), '首页缺少支线挑战入口');
  let saveSnapshot = await readSave();
  assert.equal(saveSnapshot.coins, 100, '章节奖励金币未写入存档');

  // 注入金币用于商店购买验收。
  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.economySystem.addCoins(500)`);

  // 14. 商店购买、余额不足拦截与存档持久化。
  await tapGame(132, 962);
  await waitScene('ShopScene');
  let shopTexts = await collectTexts('ShopScene');
  assert.ok(shopTexts.some((text) => text.includes('道具商店')), '未显示道具商店页面');
  assert.ok(shopTexts.some((text) => text.includes('金币：600')), '商店未显示当前金币');
  for (const label of ['锤子', '洗牌', '加步令']) {
    assert.ok(shopTexts.some((text) => text.includes(label)), `商店缺少道具：${label}`);
  }

  const hammerButton = await sceneButtonPosition('ShopScene', 'getBuyButtonPosition', 'hammer');
  assert.ok(hammerButton, '未获取到锤子购买按钮坐标');
  await tapGame(hammerButton.x, hammerButton.y);
  await sleep(180);
  await tapGame(hammerButton.x, hammerButton.y);
  await sleep(180);
  let shopState = await sceneDebugState('ShopScene');
  assert.equal(shopState.coins, 440, '购买两次锤子后金币不正确');
  assert.equal(shopState.inventory.hammer, 2, '购买两次锤子后库存不正确');
  saveSnapshot = await readSave();
  assert.equal(saveSnapshot.coins, 440, '商店购买金币未写入存档');
  assert.equal(saveSnapshot.inventory.hammer, 2, '商店购买库存未写入存档');
  assert.equal(saveSnapshot.purchases.hammer, 2, '商店购买次数未写入存档');

  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.saveService.update({ coins: 10 })`);
  const shuffleButton = await sceneButtonPosition('ShopScene', 'getBuyButtonPosition', 'shuffle');
  await tapGame(shuffleButton.x, shuffleButton.y);
  await sleep(200);
  shopState = await sceneDebugState('ShopScene');
  assert.equal(shopState.inventory.shuffle, 0, '金币不足时仍购买了洗牌');
  assert.ok(shopState.hint.includes('金币不足'), '金币不足时缺少提示');

  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.economySystem.addCoins(500)`);
  await tapGame(shuffleButton.x, shuffleButton.y);
  await sleep(180);
  const extraMovesButton = await sceneButtonPosition('ShopScene', 'getBuyButtonPosition', 'extra_moves');
  await tapGame(extraMovesButton.x, extraMovesButton.y);
  await sleep(180);
  shopState = await sceneDebugState('ShopScene');
  assert.equal(shopState.coins, 350, '购买洗牌与加步令后金币不正确');
  assert.equal(shopState.inventory.shuffle, 1, '洗牌库存不正确');
  assert.equal(shopState.inventory.extra_moves, 1, '加步令库存不正确');

  await tapGame(375, 1110);
  await waitScene('HomeScene');

  // 15. 每日任务：进度累计、领取、防重与全部完成奖励。
  await tapGame(294, 962);
  await waitScene('DailyScene');
  let dailyTexts = await collectTexts('DailyScene');
  assert.ok(dailyTexts.some((text) => text.includes('每日任务')), '未显示每日任务页面');
  assert.ok(dailyTexts.some((text) => text.includes('通关任意关卡 2 次')), '每日任务缺少通关任务');
  assert.ok(dailyTexts.some((text) => text.includes('累计消除任意历史人物 40 个')), '每日任务缺少消除任务');
  assert.ok(dailyTexts.some((text) => text.includes('破除 10 个锁链')), '每日任务缺少锁链/连锁任务');

  await evaluate(`(() => {
    const daily = window.__HISTORY_MATCH_CONTEXT__.dailyTaskSystem;
    for (let i = 0; i < 2; i += 1) {
      daily.recordGameplay({ levelId: 1, won: true, removedCharacters: 40, chainsBroken: 10, extraChains: 0 });
    }
    return daily.getState().allCompleted;
  })()`);

  for (const taskId of ['clear_levels', 'eliminate_characters', 'locks_or_chains']) {
    const pos = await sceneButtonPosition('DailyScene', 'getClaimButtonPosition', taskId);
    assert.ok(pos, `未获取到任务领取按钮：${taskId}`);
    await tapGame(pos.x, pos.y);
    await sleep(170);
  }
  let dailyState = await sceneDebugState('DailyScene');
  assert.equal(dailyState.claimedCoins, 150, '领取三项每日任务后累计金币不正确');
  assert.equal(dailyState.coins, 500, '领取三项每日任务后金币余额不正确');
  assert.ok(dailyState.tasks.every((task) => task.claimed), '每日任务领取状态未更新');

  const firstTaskPos = await sceneButtonPosition('DailyScene', 'getClaimButtonPosition', 'clear_levels');
  await tapGame(firstTaskPos.x, firstTaskPos.y);
  await sleep(170);
  dailyState = await sceneDebugState('DailyScene');
  assert.equal(dailyState.coins, 500, '重复领取每日任务导致重复发放金币');
  assert.ok(dailyState.hint.includes('已领取'), '重复领取每日任务缺少提示');

  const bonusPos = await sceneButtonPosition('DailyScene', 'getClaimButtonPosition', 'bonus');
  await tapGame(bonusPos.x, bonusPos.y);
  await sleep(170);
  dailyState = await sceneDebugState('DailyScene');
  assert.equal(dailyState.claimedCoins, 200, '全部完成奖励未计入每日上限');
  assert.equal(dailyState.coins, 550, '全部完成奖励未发放金币');
  assert.equal(dailyState.bonusClaimed, true, '全部完成奖励状态未记录');

  await tapGame(375, 1110);
  await waitScene('HomeScene');

  // 16. 成就：解锁领取、金币发放与防重。
  await tapGame(456, 962);
  await waitScene('AchievementScene');
  let achievementTexts = await collectTexts('AchievementScene');
  assert.ok(achievementTexts.some((text) => text.includes('成就')), '未显示成就页面');
  assert.ok(achievementTexts.includes('初出茅庐'), '成就页缺少初出茅庐');
  assert.ok(achievementTexts.includes('华夏长卷'), '成就页缺少华夏长卷');

  let achievementState = await sceneDebugState('AchievementScene');
  const firstAchievement = achievementState.achievements.find((item) => item.id === 'first_steps');
  assert.ok(firstAchievement?.unlocked, '通关 5 关后初出茅庐成就未解锁');
  assert.equal(firstAchievement.claimed, false, '初出茅庐成就初始不应已领取');

  const firstAchievementPos = await sceneButtonPosition('AchievementScene', 'getClaimButtonPosition', 'first_steps');
  await tapGame(firstAchievementPos.x, firstAchievementPos.y);
  await sleep(190);
  achievementState = await sceneDebugState('AchievementScene');
  assert.equal(achievementState.coins, 600, '领取初出茅庐成就后金币不正确');
  assert.equal(
    achievementState.achievements.find((item) => item.id === 'first_steps')?.claimed,
    true,
    '成就领取状态未更新',
  );

  await tapGame(firstAchievementPos.x, firstAchievementPos.y);
  await sleep(170);
  achievementState = await sceneDebugState('AchievementScene');
  assert.equal(achievementState.coins, 600, '重复领取成就导致重复发放金币');
  assert.ok(achievementState.hint.includes('已领取'), '重复领取成就缺少提示');

  const lockedAchievementPos = await sceneButtonPosition('AchievementScene', 'getClaimButtonPosition', 'long_scroll');
  await tapGame(lockedAchievementPos.x, lockedAchievementPos.y);
  await sleep(170);
  achievementState = await sceneDebugState('AchievementScene');
  assert.equal(
    achievementState.achievements.find((item) => item.id === 'long_scroll')?.claimed,
    false,
    '未解锁成就被领取',
  );
  assert.ok(achievementState.hint.includes('尚未达成'), '未解锁成就缺少提示');

  await tapGame(375, 1160);
  await waitScene('HomeScene');

  // 17. 主线推进至第 10 关后解锁支线挑战 101。
  await evaluate(`(() => {
    const ctx = window.__HISTORY_MATCH_CONTEXT__;
    for (let levelId = 6; levelId <= 10; levelId += 1) {
      ctx.progressManager.recordResult(levelId, 1500, true, 2);
    }
    ctx.economySystem.syncChapterRewards(ctx.progressManager);
    ctx.achievementSystem.refreshFromProgress(ctx.progressManager);
    return ctx.economySystem.getCoins();
  })()`);

  await tapGame(618, 962);
  await waitScene('ChallengeScene');
  let challengeTexts = await collectTexts('ChallengeScene');
  assert.ok(challengeTexts.some((text) => text.includes('支线挑战')), '未显示支线挑战页面');
  assert.ok(challengeTexts.includes('封泥初试'), '挑战页缺少封泥初试');
  assert.ok(challengeTexts.includes('长卷终试'), '挑战页缺少长卷终试');

  let challengeState = await sceneDebugState('ChallengeScene');
  assert.equal(challengeState.challenges.length, 6, '挑战关数量不是 6');
  assert.equal(
    challengeState.challenges.find((item) => item.levelId === 101)?.unlocked,
    true,
    '完成第 10 关后挑战 101 未解锁',
  );
  assert.equal(
    challengeState.challenges.find((item) => item.levelId === 103)?.unlocked,
    false,
    '未完成第 20 关时挑战 103 不应解锁',
  );
  assert.equal(challengeState.coins, 750, '章节奖励结算后金币不正确');

  const lockedChallengePos = await sceneButtonPosition('ChallengeScene', 'getStartButtonPosition', 103);
  await tapGame(lockedChallengePos.x, lockedChallengePos.y);
  await sleep(180);
  challengeState = await sceneDebugState('ChallengeScene');
  assert.ok(challengeState.hint.includes('完成第 20 关'), '锁定挑战未提示解锁条件');

  const challenge101Pos = await sceneButtonPosition('ChallengeScene', 'getStartButtonPosition', 101);
  await tapGame(challenge101Pos.x, challenge101Pos.y);
  await waitScene('GameScene');
  await dismissTutorialIfOpen();
  state = await gameDebugState();
  assert.equal(state.levelId, 101, '未进入挑战关 101');
  assert.equal(state.rows, 8, '挑战关 101 棋盘行数错误');
  assert.equal(state.cols, 8, '挑战关 101 棋盘列数错误');
  assert.deepEqual(state.usedItems, [], '挑战关开局不应有已用道具');
  assert.equal(state.inventory.hammer, 2, '进入挑战关时锤子库存不正确');
  assert.equal(state.inventory.shuffle, 1, '进入挑战关时洗牌库存不正确');

  // 18. 局内道具：锤子选格与洗牌，均不消耗步数且每局一次。
  const beforeHammer = await gameDebugState();
  await tapGame(140, 1046);
  await sleep(160);
  state = await gameDebugState();
  assert.equal(state.hammerMode, true, '点击锤子后未进入选格模式');

  const hammerTarget = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const board = scene.engine.getBoard();
    for (let r = 0; r < board.length; r += 1) {
      for (let c = 0; c < board[r].length; c += 1) {
        const tile = board[r][c];
        if (tile && !tile.obstacle) {
          return scene.getCellCenterForTest(r, c);
        }
      }
    }
    return null;
  })()`);
  assert.ok(hammerTarget, '未找到可敲除的普通格子');
  await tapGame(hammerTarget.x, hammerTarget.y);
  await sleep(460);
  state = await gameDebugState();
  assert.equal(state.hammerMode, false, '锤子使用后未退出选格模式');
  assert.ok(state.usedItems.includes('hammer'), '锤子使用后未记录已用');
  assert.equal(state.inventory.hammer, 1, '锤子使用后库存未扣减');
  assert.equal(state.moves, beforeHammer.moves, '使用锤子消耗了步数');
  assert.equal(state.status, 'playing', '锤子使用后挑战状态异常');

  await tapGame(140, 1046);
  await sleep(140);
  const reusedHammerHint = await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').hintText.text`);
  assert.ok(reusedHammerHint.includes('已使用过锤子'), '重复使用锤子未拦截');

  const boardBeforeShuffle = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    return scene.engine.getBoard().map((row) => row.map((tile) => tile?.uid ?? '').join(',')).join('|');
  })()`);
  const beforeShuffle = await gameDebugState();
  await tapGame(375, 1046);
  await sleep(420);
  state = await gameDebugState();
  assert.ok(state.usedItems.includes('shuffle'), '洗牌使用后未记录已用');
  assert.equal(state.inventory.shuffle, 0, '洗牌使用后库存未扣减');
  assert.equal(state.moves, beforeShuffle.moves, '使用洗牌消耗了步数');
  const boardAfterShuffle = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    return scene.engine.getBoard().map((row) => row.map((tile) => tile?.uid ?? '').join(',')).join('|');
  })()`);
  assert.notEqual(boardAfterShuffle, boardBeforeShuffle, '洗牌后棋盘未发生变化');

  // 19. 失败页使用加步令继续同一局。
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    scene.engine.remainingMovesValue = 1;
    return true;
  })()`);
  const finalMove = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const hint = scene.engine.getHintMove();
    return hint ? { a: scene.getCellCenterForTest(hint.first.row, hint.first.column), b: scene.getCellCenterForTest(hint.second.row, hint.second.column) } : null;
  })()`);
  assert.ok(finalMove, '失败前缺少有效交换');
  await tapGame(finalMove.a.x, finalMove.a.y);
  await tapGame(finalMove.b.x, finalMove.b.y);
  await sleep(760);
  await waitScene('ResultScene');
  let resultState = await sceneDebugState('ResultScene');
  assert.equal(resultState.status, 'lost', '耗尽步数后未进入失败结算');
  assert.equal(resultState.canRevive, true, '持有加步令时失败页未提供复活选项');
  let v15ResultTexts = await collectTexts('ResultScene');
  assert.ok(v15ResultTexts.includes('挑战失败'), '未显示挑战失败标题');
  assert.ok(v15ResultTexts.some((text) => text.includes('使用加步令 +5 步')), '失败页缺少加步令按钮');
  assert.ok(v15ResultTexts.some((text) => text.includes('支线挑战')), '挑战关结算页章节名错误');

  const challengeScoreBeforeRevive = await evaluate(`window.__HISTORY_MATCH_CONTEXT__.saveService.getData().challenges['101'].bestScore`);
  const challengeReviveButton = await sceneButtonPosition('ResultScene', 'getButtonPosition', 'extra_moves');
  assert.ok(challengeReviveButton, '失败页缺少加步令按钮坐标');
  await tapGame(challengeReviveButton.x, challengeReviveButton.y);
  await waitScene('GameScene');
  await sleep(320);
  state = await gameDebugState();
  assert.equal(state.levelId, 101, '加步令继续后未回到同一挑战关');
  assert.equal(state.status, 'playing', '使用加步令后未恢复可玩状态');
  assert.equal(state.moves, 5, '使用加步令后未增加 5 步');
  assert.ok(state.score >= challengeScoreBeforeRevive, '加步令继续后分数未保留');
  assert.ok(state.usedItems.includes('extra_moves'), '加步令使用后未记录已用');
  assert.equal(state.inventory.extra_moves, 0, '加步令使用后库存未扣减');
  const starCap = await evaluate(`window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene').engine.starCap`);
  assert.equal(starCap, 2, '加步令继续后星级上限未限制为 2');

  // 20. 挑战通关发放首次 100 金币，且不重复发放。
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const engine = scene.engine;
    for (const target of engine.level.targets) {
      engine.collectedCharacters.set(target.characterId, target.count);
    }
    for (const target of engine.level.itemTargets ?? []) {
      engine.collectedItems.set(target.itemId, target.count);
    }
    return true;
  })()`);
  const winningMove = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const hint = scene.engine.getHintMove();
    return hint ? { a: scene.getCellCenterForTest(hint.first.row, hint.first.column), b: scene.getCellCenterForTest(hint.second.row, hint.second.column) } : null;
  })()`);
  assert.ok(winningMove, '挑战通关前缺少有效交换');
  await tapGame(winningMove.a.x, winningMove.a.y);
  await tapGame(winningMove.b.x, winningMove.b.y);
  await sleep(820);
  await waitScene('ResultScene');
  resultState = await sceneDebugState('ResultScene');
  assert.equal(resultState.status, 'won', '完成挑战目标后未进入胜利结算');
  assert.equal(resultState.challengeCoinsAwarded, 100, '挑战首通奖励金币不正确');
  v15ResultTexts = await collectTexts('ResultScene');
  assert.ok(v15ResultTexts.includes('恭喜通关'), '挑战通关未显示胜利结算');
  assert.ok(v15ResultTexts.some((text) => text.includes('首次通关奖励 +100 金币')), '挑战胜利页缺少首通奖励说明');

  let coinsNow = await evaluate(`window.__HISTORY_MATCH_CONTEXT__.economySystem.getCoins()`);
  assert.equal(coinsNow, 850, '挑战首次通关后金币不正确');
  const duplicateReward = await evaluate(`window.__HISTORY_MATCH_CONTEXT__.challengeSystem.recordResult(101, 9999, true).coinsAwarded`);
  assert.equal(duplicateReward, 0, '挑战首次通关奖励被重复发放');
  coinsNow = await evaluate(`window.__HISTORY_MATCH_CONTEXT__.economySystem.getCoins()`);
  assert.equal(coinsNow, 850, '挑战奖励防重后金币发生变化');

  await tapGame(375, 976);
  await waitScene('ChallengeScene');
  challengeTexts = await collectTexts('ChallengeScene');
  assert.ok(challengeTexts.some((text) => text.includes('首次奖励已领取')), '挑战页未显示首通奖励已领取');
  assert.ok(challengeTexts.some((text) => text.includes('最高分：')), '挑战页未显示最高分');

  // 21. 刷新后恢复 v4 存档状态。
  await reloadToHome();
  homeTexts = await collectTexts('HomeScene');
  assert.ok(homeTexts.some((text) => text.includes('金币：850')), '刷新后首页金币未恢复');
  saveSnapshot = await readSave();
  assert.equal(saveSnapshot.version, 4, 'V2.0 存档版本不是 4');
  assert.equal(saveSnapshot.coins, 850, '刷新后金币未恢复');
  assert.equal(saveSnapshot.inventory.hammer, 1, '刷新后锤子库存未恢复');
  assert.equal(saveSnapshot.inventory.shuffle, 0, '刷新后洗牌库存未恢复');
  assert.equal(saveSnapshot.inventory.extra_moves, 0, '刷新后加步令库存未恢复');
  assert.equal(saveSnapshot.dailyTasks.claimedCoins, 200, '刷新后每日任务领取状态未恢复');
  assert.equal(saveSnapshot.dailyTasks.bonusClaimed, true, '刷新后每日完成奖励状态未恢复');
  assert.equal(saveSnapshot.achievements.entries.first_steps?.claimed, true, '刷新后成就领取状态未恢复');
  assert.equal(saveSnapshot.challenges['101']?.cleared, true, '刷新后挑战通关状态未恢复');
  assert.equal(saveSnapshot.challenges['101']?.rewardClaimed, true, '刷新后挑战奖励状态未恢复');
  assert.equal(saveSnapshot.chapters.chapter_2?.rewardClaimed, true, '刷新后第二章奖励状态未恢复');

  // 22. V2.0 首页隐私入口与平台云存档页面。
  await waitFor(
    `(() => {
      const debug = window.__HISTORY_MATCH_CONTEXT__?.cloudSaveSystem?.getDebugState();
      return Boolean(debug?.initialized) && !debug.isSyncing;
    })()`,
    '云存档初始化完成',
  );
  await tapGame(618, 1152);
  await waitScene('PrivacyScene');
  privacyTexts = await collectTexts('PrivacyScene');
  assert.ok(privacyTexts.some((text) => text.includes('平台数据')), '首页隐私入口未展示平台数据说明');
  assert.ok(privacyTexts.some((text) => text.includes('数据最小化')), '隐私页缺少数据最小化说明');
  await tapGame(375, 1190);
  await waitScene('HomeScene');

  await tapGame(132, 1152);
  await waitScene('PlatformScene');
  await waitFor(
    `(() => {
      const debug = window.__HISTORY_MATCH_CONTEXT__?.cloudSaveSystem?.getDebugState();
      return Boolean(debug?.initialized) && !debug.isSyncing;
    })()`,
    '进入平台页后同步完成',
  );
  let platformTexts = await collectTexts('PlatformScene');
  assert.ok(platformTexts.includes('云存档与平台'), '未进入云存档与平台页面');
  assert.ok(platformTexts.some((text) => text.includes('平台登录')), '平台页缺少登录状态');
  assert.ok(platformTexts.some((text) => text.includes('云同步状态')), '平台页缺少同步状态');
  assert.ok(platformTexts.some((text) => text.includes('云端版本')), '平台页缺少云端版本');
  assert.ok(platformTexts.some((text) => text.includes('冲突记录')), '平台页缺少冲突记录入口');
  let platformState = await sceneDebugState('PlatformScene');
  assert.equal(platformState.platformName, 'web', '开发环境应使用网页 Mock 平台适配器');
  assert.equal(platformState.loginStatus, 'logged-in', '平台页登录状态不正确');
  assert.equal(platformState.capability.rewardAd, true, '开发环境激励视频能力应可用');
  assert.equal(platformState.capability.cloudSave, true, '开发环境云存档能力应可用');
  assert.equal(platformState.initialized, true);
  assert.equal(platformState.cloudStatus, 'success', '平台页首次同步状态不正确');
  assert.equal(platformState.pendingUpload, false, '完成同步后不应仍待上传');

  let primaryButton = await sceneButtonPosition('PlatformScene', 'getPrimaryButtonPosition');
  assert.ok(primaryButton, '未获取到平台页主按钮坐标');
  await tapGame(primaryButton.x, primaryButton.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene('PlatformScene');
      const state = scene?.getDebugState?.();
      return Boolean(state) && !state.busy && state.lastActionResult.length > 0;
    })()`,
    '平台页手动同步完成',
  );
  platformState = await sceneDebugState('PlatformScene');
  assert.equal(platformState.cloudStatus, 'success', '手动重新同步未成功');
  assert.equal(platformState.pendingUpload, false, '手动重新同步后仍待上传');

  // 22.1 离线只写本地，恢复联网后重试同步成功。
  const coinsBeforeOffline = await evaluate(
    `window.__HISTORY_MATCH_CONTEXT__.saveService.getData().coins`,
  );
  await evaluate(`(() => {
    const ctx = window.__HISTORY_MATCH_CONTEXT__;
    ctx.platformAdapter.setNetworkOnline(false);
    ctx.saveService.update({ coins: ${coinsBeforeOffline} + 7 });
    return true;
  })()`);
  await waitFor(
    `(() => {
      const debug = window.__HISTORY_MATCH_CONTEXT__?.cloudSaveSystem?.getDebugState();
      return Boolean(debug) && debug.cloudStatus === 'offline' && debug.pendingUpload && !debug.isSyncing;
    })()`,
    '离线自动同步标记待上传',
  );
  primaryButton = await sceneButtonPosition('PlatformScene', 'getPrimaryButtonPosition');
  await tapGame(primaryButton.x, primaryButton.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene('PlatformScene');
      return !scene.getDebugState().busy && scene.getDebugState().lastActionResult.length > 0;
    })()`,
    '离线重试提示更新',
  );
  platformTexts = await collectTexts('PlatformScene');
  assert.ok(
    platformTexts.some((text) => text.includes('待上传') || text.includes('联网后重试')),
    '离线后平台页未显示待上传状态',
  );
  platformState = await sceneDebugState('PlatformScene');
  assert.equal(platformState.pendingUpload, true, '离线状态应保留待上传标记');
  assert.equal(
    await evaluate(`window.__HISTORY_MATCH_CONTEXT__.saveService.getData().coins`),
    coinsBeforeOffline + 7,
    '离线时本地金币进度未保留',
  );
  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.platformAdapter.setNetworkOnline(true)`);
  await tapGame(primaryButton.x, primaryButton.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene('PlatformScene');
      const debug = window.__HISTORY_MATCH_CONTEXT__?.cloudSaveSystem?.getDebugState();
      return Boolean(debug) && !scene.getDebugState().busy && debug.cloudStatus === 'success' && !debug.pendingUpload && !debug.isSyncing;
    })()`,
    '联网后重试同步成功',
  );
  assert.equal(
    await evaluate(`window.__HISTORY_MATCH_CONTEXT__.saveService.getData().coins`),
    coinsBeforeOffline + 7,
    '联网重试后本地新进度丢失',
  );

  // 22.2 云端与本地均有进度：合并保留双端关卡，资源采用较新版本并记录冲突。
  const cloudWriteResult = await evaluate(`(async () => {
    const ctx = window.__HISTORY_MATCH_CONTEXT__;
    const base = ctx.saveService.getData();
    const snapshot = ctx.saveService.finalizeMergedData({
      ...base,
      updatedAt: '2099-01-01T00:00:00.000Z',
      cloudVersion: Math.max(10, base.cloudVersion + 3),
      unlockedLevel: 40,
      coins: 2000,
      levelRecords: {
        ...base.levelRecords,
        '30': { bestScore: 3000, completed: true, bestStars: 2 },
        '35': { bestScore: 3500, completed: true, bestStars: 2 },
        '40': { bestScore: 4000, completed: true, bestStars: 3 },
      },
    });
    return ctx.platformAdapter.writeCloudSave('mock_user_001', snapshot);
  })()`);
  assert.equal(cloudWriteResult.ok, true, '写入 Mock 云端冲突存档失败');
  await evaluate(`(() => {
    const ctx = window.__HISTORY_MATCH_CONTEXT__;
    ctx.progressManager.recordResult(39, 3900, true, 2);
    return true;
  })()`);
  await waitFor(
    `(() => {
      const debug = window.__HISTORY_MATCH_CONTEXT__?.cloudSaveSystem?.getDebugState();
      return Boolean(debug) && !debug.isSyncing && !debug.pendingUpload && debug.conflicts.some((record) => record.reason === 'merged');
    })()`,
    '云存档冲突自动合并完成',
    15000,
  );
  await sleep(650);
  primaryButton = await sceneButtonPosition('PlatformScene', 'getPrimaryButtonPosition');
  await tapGame(primaryButton.x, primaryButton.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene('PlatformScene');
      const debug = window.__HISTORY_MATCH_CONTEXT__?.cloudSaveSystem?.getDebugState();
      return Boolean(debug) && !scene.getDebugState().busy && !debug.isSyncing && debug.cloudStatus === 'success' && !debug.pendingUpload;
    })()`,
    '冲突合并后平台页同步完成',
  );
  const mergedSave = await readSave();
  assert.equal(mergedSave.levelRecords['30']?.completed, true, '冲突合并丢失云端第 30 关进度');
  assert.equal(mergedSave.levelRecords['35']?.completed, true, '冲突合并丢失云端第 35 关进度');
  assert.equal(mergedSave.levelRecords['40']?.completed, true, '冲突合并丢失云端第 40 关进度');
  assert.equal(mergedSave.levelRecords['39']?.completed, true, '冲突合并丢失本地第 39 关进度');
  assert.equal(mergedSave.coins, 2000, '冲突合并应采用更新时间较新的云端金币');
  const mergeDebugState = await evaluate(
    `window.__HISTORY_MATCH_CONTEXT__.cloudSaveSystem.getDebugState()`,
  );
  assert.ok(
    mergeDebugState.conflicts.some((record) => record.reason === 'merged'),
    '冲突合并后未保留冲突记录',
  );
  await tapGame(548, 994);
  await sleep(180);
  platformTexts = await collectTexts('PlatformScene');
  assert.ok(platformTexts.includes('云同步冲突记录'), '冲突记录弹窗未打开');
  assert.ok(platformTexts.some((text) => text.includes('进度合并')), '冲突弹窗缺少合并原因');
  let conflictBoxes = await assertTextBoxesWithin(
    'PlatformScene',
    210,
    { x: 74, y: 236, width: 602, height: 800 },
    '云同步冲突记录弹窗',
  );
  assert.ok(
    conflictBoxes
      .filter((box) => box.text !== '关闭')
      .every((box) => box.bottom <= 893),
    '冲突记录正文覆盖关闭按钮',
  );

  // 模拟五条最长冲突记录，确认正文会自动缩放且不溢出面板。
  await evaluate(`(() => {
    const ctx = window.__HISTORY_MATCH_CONTEXT__;
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('PlatformScene');
    const originalView = ctx.cloudSaveSystem.getView.bind(ctx.cloudSaveSystem);
    const base = originalView();
    const conflicts = Array.from({ length: 5 }, (_, index) => ({
      at: new Date(Date.UTC(2026, 0, index + 1, 8, 30)).toISOString(),
      reason: index % 2 === 0 ? 'merged' : 'local-newer',
      localUpdatedAt: new Date(Date.UTC(2026, 0, index + 1, 7, 45)).toISOString(),
      cloudUpdatedAt: new Date(Date.UTC(2026, 0, index + 1, 8, 15)).toISOString(),
      cloudVersion: 10 + index,
    }));
    ctx.cloudSaveSystem.getView = () => ({ ...base, conflicts });
    scene.closeConflicts();
    scene.showConflicts();
    return true;
  })()`);
  await sleep(100);
  conflictBoxes = await assertTextBoxesWithin(
    'PlatformScene',
    210,
    { x: 74, y: 236, width: 602, height: 800 },
    '五条云同步冲突记录弹窗',
  );
  assert.ok(
    conflictBoxes
      .filter((box) => box.text !== '关闭')
      .every((box) => box.bottom <= 893),
    '五条冲突记录正文覆盖关闭按钮',
  );
  await evaluate(`delete window.__HISTORY_MATCH_CONTEXT__.cloudSaveSystem.getView`);
  await tapGame(375, 934);
  await sleep(140);
  await tapGame(375, 1110);
  await waitScene('HomeScene');

  // 23. 好友排行榜：授权展示真实榜单，未授权时首页不提供可点击入口。
  await tapGame(375, 1152);
  await waitScene('LeaderboardScene');
  await waitFor(
    `window.__HISTORY_MATCH_GAME__.scene.getScene('LeaderboardScene').getDebugState().loading === false`,
    '好友排行榜加载完成',
  );
  let leaderboardTexts = await collectTexts('LeaderboardScene');
  assert.ok(leaderboardTexts.includes('好友排行榜'), '未进入好友排行榜页面');
  assert.ok(leaderboardTexts.some((text) => text.includes('长安小将')), '排行榜缺少好友数据');
  assert.ok(leaderboardTexts.some((text) => text.includes('（我）')), '排行榜未高亮当前玩家');
  assert.ok(
    leaderboardTexts.some((text) => text.includes('并列时先比通关数')),
    '排行榜缺少公平排序说明',
  );
  let leaderboardState = await sceneDebugState('LeaderboardScene');
  assert.equal(leaderboardState.state.available, true, '授权时好友排行榜应可用');
  assert.ok(leaderboardState.state.entries.length >= 4, '排行榜应包含好友与当前玩家');
  assert.equal(
    leaderboardState.state.entries.filter((entry) => entry.isSelf).length,
    1,
    '排行榜当前玩家标记数量错误',
  );

  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.platformAdapter.setFriendsAuthorized(false)`);
  await tapGame(375, 1210);
  await waitScene('HomeScene');
  homeTexts = await collectTexts('HomeScene');
  assert.ok(
    homeTexts.some((text) => text.includes('当前平台暂不支持')),
    '好友排行榜未授权时首页缺少不可用提示',
  );
  assert.equal(
    await evaluate(`window.__HISTORY_MATCH_CONTEXT__.leaderboardSystem.getDebugState().canOfferEntry`),
    false,
    '未授权时排行榜入口不应可点击',
  );
  await tapGame(375, 1152);
  await sleep(140);
  assert.ok((await activeScenes()).includes('HomeScene'), '未授权时点击排行榜占位仍进入了榜单');
  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.platformAdapter.setFriendsAuthorized(true)`);
  await evaluate(`(() => {
    const game = window.__HISTORY_MATCH_GAME__;
    const active = game.scene.getScenes(true)[0];
    active.scene.start('HomeScene');
    return true;
  })()`);
  await sleep(260);
  homeTexts = await collectTexts('HomeScene');
  assert.ok(homeTexts.some((text) => text.includes('好友排行榜')), '恢复授权后首页排行榜入口未恢复');

  // 24. V2.0 内容开放：第 7/8 章与 14 位人物图鉴分页。
  await tapGame(215, 1056);
  await waitScene('LevelScene');
  let v2LevelTexts = await collectTexts('LevelScene');
  assert.ok(v2LevelTexts.some((text) => text.includes('8 / 8')), '章节地图未显示第 8 章');
  assert.ok(v2LevelTexts.some((text) => text.includes('近代求索')), '第 8 章标题缺失');
  assert.ok(v2LevelTexts.some((text) => text.includes('近代曙光')), '第 8 章未显示第 40 关节点');
  assert.ok(v2LevelTexts.includes('40'), '第 8 章缺少第 40 关编号');
  await tapGame(68, 196);
  await sleep(160);
  v2LevelTexts = await collectTexts('LevelScene');
  assert.ok(v2LevelTexts.some((text) => text.includes('7 / 8')), '章节地图无法切换到第 7 章');
  assert.ok(v2LevelTexts.some((text) => text.includes('大明风华')), '第 7 章标题缺失');
  await tapGame(188, 1010);
  await waitScene('EncyclopediaScene');
  let v2EncyclopediaTexts = await collectTexts('EncyclopediaScene');
  assert.ok(v2EncyclopediaTexts.some((text) => text.includes('第 1 / 4 页')), '14 位人物图鉴页码不正确');
  for (let page = 0; page < 3; page += 1) {
    await tapGame(632, 200);
    await sleep(160);
  }
  v2EncyclopediaTexts = await collectTexts('EncyclopediaScene');
  assert.ok(v2EncyclopediaTexts.some((text) => text.includes('第 4 / 4 页')), '图鉴无法翻到最后一页');
  assert.ok(v2EncyclopediaTexts.includes('詹天佑'), '第 4 页缺少詹天佑');
  assert.ok(v2EncyclopediaTexts.includes('鲁迅'), '第 4 页缺少鲁迅');
  await tapGame(375, 1082);
  await waitScene('HomeScene');

  // 25. 激励视频复活：提前关闭不奖励，完整观看回同一局并限制最高 1 星。
  await evaluate(`(() => {
    const ctx = window.__HISTORY_MATCH_CONTEXT__;
    ctx.platformAdapter.setAdScenario('closed-early');
    const game = window.__HISTORY_MATCH_GAME__;
    const active = game.scene.getScenes(true)[0];
    active.scene.start('GameScene', { levelId: 1 });
    return true;
  })()`);
  await waitScene('GameScene');
  await dismissTutorialIfOpen();
  const adBoardBefore = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    return scene.engine.getBoard().map((row) => row.map((tile) => tile?.uid ?? '').join(',')).join('|');
  })()`);
  const adScoreBefore = (await gameDebugState()).score;
  const adViewBefore = await evaluate(`window.__HISTORY_MATCH_CONTEXT__.adRewardSystem.getView()`);
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    scene.engine.remainingMovesValue = 0;
    scene.engine.statusValue = 'lost';
    scene.finishRun();
    return true;
  })()`);
  await waitScene('ResultScene');
  await sleep(180);
  let v2ResultState = await sceneDebugState('ResultScene');
  assert.equal(v2ResultState.status, 'lost', '强制失败未进入失败结算页');
  assert.equal(v2ResultState.canAdRevive, true, '失败页未提供激励视频复活入口');
  let v2ResultTexts = await collectTexts('ResultScene');
  assert.ok(v2ResultTexts.some((text) => text.includes('挑战失败')), '失败结算标题缺失');
  assert.ok(
    v2ResultTexts.some((text) => text.includes('看视频 +5 步') && text.includes('可选')),
    '失败页广告复活按钮未标注可选',
  );
  assert.ok(
    v2ResultTexts.some((text) => text.includes('当局最高 1 星')),
    '失败页缺少广告复活星级上限说明',
  );
  let adButtonPosition = await sceneButtonPosition('ResultScene', 'getButtonPosition', 'ad_revive');
  assert.ok(adButtonPosition, '未获取到失败页广告复活按钮坐标');

  // 单独检查广告等待遮罩，再清理测试遮罩继续真实广告流程。
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('ResultScene');
    scene.showAdPendingOverlay();
    return true;
  })()`);
  await sleep(80);
  const adOverlayBoxes = await assertTextBoxesWithin(
    'ResultScene',
    300,
    { x: 110, y: 480, width: 530, height: 260 },
    '激励视频等待弹窗',
  );
  const adOverlayTitle = adOverlayBoxes.find((box) => box.text.includes('激励视频播放中'));
  const adOverlayBody = adOverlayBoxes.find((box) => box.text.includes('请完整观看视频'));
  assert.ok(adOverlayTitle && adOverlayBody, '激励视频等待弹窗文案缺失');
  assert.ok(adOverlayBody.y >= adOverlayTitle.bottom + 8, '激励视频等待弹窗标题与正文重叠');
  assert.ok(adOverlayBody.bottom <= 740, '激励视频等待弹窗正文超出面板');
  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('ResultScene');
    for (const object of [...scene.children.list]) {
      if (object.depth >= 300) object.destroy();
    }
    return true;
  })()`);
  await sleep(60);

  await tapGame(adButtonPosition.x, adButtonPosition.y);
  await waitFor(
    `(() => {
      const scene = window.__HISTORY_MATCH_GAME__?.scene.getScene('ResultScene');
      const texts = [];
      const walk = (list) => {
        for (const item of list ?? []) {
          if (typeof item.text === 'string') texts.push(item.text);
          if (Array.isArray(item.list)) walk(item.list);
        }
      };
      if (scene) walk(scene.children.list);
      return texts.some((text) => text.includes('未获得复活奖励'));
    })()`,
    '提前关闭广告后返回失败页',
  );
  v2ResultState = await sceneDebugState('ResultScene');
  assert.equal(v2ResultState.status, 'lost', '提前关闭广告不应改变失败状态');
  assert.equal(v2ResultState.adRemainingToday, adViewBefore.remainingToday, '提前关闭广告不应扣减次数');
  assert.equal(
    await evaluate(`window.__HISTORY_MATCH_CONTEXT__.adRewardSystem.getView().watchedToday`),
    adViewBefore.watchedToday,
    '提前关闭广告不应增加观看次数',
  );
  assert.ok(
    (await evaluate(`window.__HISTORY_MATCH_CONTEXT__.adRewardSystem.getView().failedCount`)) >
      adViewBefore.failedCount,
    '提前关闭广告未记录失败统计',
  );

  await evaluate(`window.__HISTORY_MATCH_CONTEXT__.platformAdapter.setAdScenario('completed')`);
  adButtonPosition = await sceneButtonPosition('ResultScene', 'getButtonPosition', 'ad_revive');
  assert.ok(adButtonPosition, '广告失败后失败页缺少广告复活按钮');
  await tapGame(adButtonPosition.x, adButtonPosition.y);
  await waitScene('GameScene');
  await sleep(360);
  await dismissTutorialIfOpen();
  state = await gameDebugState();
  assert.equal(state.levelId, 1, '广告复活后未回到同一关');
  assert.equal(state.status, 'playing', '广告复活后未恢复可玩');
  assert.equal(state.moves, 5, '广告复活后未增加 5 步');
  assert.equal(state.score, adScoreBefore, '广告复活后分数应保持不变');
  assert.equal(state.adReviveUsed, true, '广告复活后未记录已使用');
  assert.equal(state.starCap, 1, '广告复活后当局最高星级未限制为 1 星');
  assert.equal(state.usedItems.includes('extra_moves'), false, '广告复活不应记为使用加步令');
  const adBoardAfter = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    return scene.engine.getBoard().map((row) => row.map((tile) => tile?.uid ?? '').join(',')).join('|');
  })()`);
  assert.equal(adBoardAfter, adBoardBefore, '广告复活后棋盘未保留');
  const adViewAfter = await evaluate(`window.__HISTORY_MATCH_CONTEXT__.adRewardSystem.getView()`);
  assert.equal(adViewAfter.watchedToday, adViewBefore.watchedToday + 1, '广告观看次数未增加');
  assert.equal(adViewAfter.remainingToday, adViewBefore.remainingToday - 1, '广告剩余次数未减少');
  assert.equal(adViewAfter.revivedCount, adViewBefore.revivedCount + 1, '广告复活次数未增加');

  await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const engine = scene.engine;
    for (const target of engine.level.targets) {
      engine.collectedCharacters.set(target.characterId, target.count);
    }
    for (const target of engine.level.itemTargets ?? []) {
      engine.collectedItems.set(target.itemId, target.count);
    }
    return true;
  })()`);
  const adWinningMove = await evaluate(`(() => {
    const scene = window.__HISTORY_MATCH_GAME__.scene.getScene('GameScene');
    const hint = scene.engine.getHintMove();
    return hint ? { a: scene.getCellCenterForTest(hint.first.row, hint.first.column), b: scene.getCellCenterForTest(hint.second.row, hint.second.column) } : null;
  })()`);
  assert.ok(adWinningMove, '广告复活后缺少通关交换');
  await tapGame(adWinningMove.a.x, adWinningMove.a.y);
  await tapGame(adWinningMove.b.x, adWinningMove.b.y);
  await sleep(760);
  await waitScene('ResultScene');
  v2ResultState = await sceneDebugState('ResultScene');
  assert.equal(v2ResultState.status, 'won', '广告复活后完成目标未通关');
  v2ResultTexts = await collectTexts('ResultScene');
  assert.ok(v2ResultTexts.some((text) => text.includes('1 星评价')), '广告复活通关最高应为 1 星');
  await evaluate(`(() => {
    const game = window.__HISTORY_MATCH_GAME__;
    const active = game.scene.getScenes(true)[0];
    active.scene.start('HomeScene');
    return true;
  })()`);
  await waitScene('HomeScene');
  assert.equal(await evaluate(`window.__HISTORY_MATCH_CONTEXT__.adRewardSystem.getView().dailyLimit`), 5);
  // 22. 小屏手机适配。
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 360,
    height: 640,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await sleep(420);
  const rect = await getCanvasRect();
  assert.ok(rect, '小屏 canvas 不存在');
  assert.ok(rect.left >= -1 && rect.top >= -1, '小屏画布超出左上边界');
  assert.ok(rect.left + rect.width <= 361 && rect.top + rect.height <= 641, '小屏画布超出屏幕');
  assert.ok(rect.width > 300 && rect.height > 500, '小屏画布尺寸异常');

  assert.deepEqual(runtimeErrors, [], `浏览器运行时出现错误：${runtimeErrors.join(' | ')}`);

  console.log('V2.0 浏览器端验收通过：');
  console.log(`- 浏览器：${browserVersion.Browser}`);
  console.log('- 启动页、隐私政策、首页 V2.0 入口；章节地图、6×6/8×8 棋盘与设备适配');
  console.log('- 触摸无效交换回退不扣步，有效交换扣步、计分并保持稳定');
  console.log('- 暂停、规则帮助、贪心通关、星级结算与下一关解锁');
  console.log('- 图鉴锁定/解锁与知识卡详情，演义内容标签');
  console.log('- 商店购买/余额不足拦截、每日任务领取/上限、成就领取/防重');
  console.log('- 支线挑战解锁、局内锤子与洗牌、失败页加步令继续同一局、挑战首通奖励防重');
  console.log('- 平台页登录/手动同步、离线待上传与联网重试、云冲突合并与冲突弹窗');
  console.log('- 激励视频提前关闭不奖励、完整观看 +5 步保留棋盘、最高 1 星、剩余次数更新');
  console.log('- 好友排行榜真实榜单/当前玩家高亮，未授权首页不提供可点击入口');
  console.log('- 第 7/8 章内容与 14 位人物图鉴分页');
  console.log('- v1～v3 → v4 存档迁移、备份、刷新恢复');
  console.log('- 浏览器控制台错误：0');
} catch (caught) {
  error = caught;
} finally {
  cdp?.close();
  if (chromeProcess && !chromeProcess.killed) chromeProcess.kill();
  await sleep(200);
  try {
    removeTempDirectory(profileDirectory);
  } catch (cleanupError) {
    console.warn('临时浏览器目录清理失败：', cleanupError instanceof Error ? cleanupError.message : cleanupError);
  }
  await viteServer?.close();
}

if (error) {
  console.error('V2.0 浏览器端验收失败：');
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
}
