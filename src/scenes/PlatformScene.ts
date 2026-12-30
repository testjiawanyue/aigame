import Phaser from 'phaser';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { cloudSaveSystem } from '../game/GameContext';
import { platformAdapter } from '../platform';
import {
  COLORS,
  FONT_FAMILY,
  createModalOverlay,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
  fitTextToBox,
} from '../ui/theme';

const LOGIN_LABELS: Record<string, string> = {
  unauthenticated: '未登录',
  'logging-in': '登录中…',
  'logged-in': '已登录',
  unavailable: '不可用',
  offline: '离线，稍后重试',
  failed: '登录失败',
};

const CLOUD_LABELS: Record<string, string> = {
  never: '尚未同步',
  success: '同步成功',
  offline: '离线，待联网重试',
  failed: '同步失败',
};

function maskIdentifier(value: string): string {
  if (!value) {
    return '无';
  }
  if (value.length <= 8) {
    return value;
  }
  return `${value.slice(0, 5)}…${value.slice(-4)}`;
}

function formatTime(value: string): string {
  if (!value || !Number.isFinite(Date.parse(value))) {
    return '无';
  }
  return new Date(value).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 云存档状态、平台登录状态与冲突记录页面。 */
export class PlatformScene extends Phaser.Scene {
  private dynamicLayer: Phaser.GameObjects.Container | null = null;
  private modalObjects: Phaser.GameObjects.GameObject[] = [];
  private lastActionResult = '';
  private busy = false;

  constructor() {
    super(SCENE_KEYS.PLATFORM);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(180, 249, 239, 217);
    this.lastActionResult = '';
    this.busy = false;
    this.modalObjects = [];

    this.add
      .text(GAME_WIDTH / 2, 68, '云存档与平台', {
        fontFamily: FONT_FAMILY,
        fontSize: '48px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    this.add
      .text(GAME_WIDTH / 2, 126, '本地离线可玩，平台能力可用时自动同步', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.renderStatus();

    // 页面首次打开时主动检查登录与同步状态；失败只更新状态，不影响返回游戏。
    if (!cloudSaveSystem.getDebugState().initialized) {
      void cloudSaveSystem
        .initialize()
        .finally(() => {
          if (this.scene.isActive()) {
            this.renderStatus();
          }
        });
    }
  }

  private renderStatus(): void {
    this.dynamicLayer?.destroy(true);
    const layer = this.add.container(0, 0);
    this.dynamicLayer = layer;
    const view = cloudSaveSystem.getView();
    const centerX = GAME_WIDTH / 2;

    layer.add(
      drawPanel(this, {
        x: 48,
        y: 156,
        width: 654,
        height: 770,
        fill: COLORS.card,
        radius: 32,
        alpha: 0.98,
      }),
    );

    const cloudCapability = view.capabilities.cloudSave;
    const loginCapability = view.capabilities.login;
    const rows: Array<[string, string]> = [
      ['运行平台', view.displayName],
      ['平台登录', LOGIN_LABELS[view.loginStatus] ?? view.loginStatus],
      ['账号标识', maskIdentifier(view.identity?.accountId || view.accountId)],
      ['设备标识', maskIdentifier(view.deviceId)],
      ['云存档能力', cloudCapability ? '可用' : '当前平台暂不支持'],
      ['云同步状态', CLOUD_LABELS[view.cloudStatus] ?? view.cloudStatus],
      ['云端版本', `v${view.cloudVersion}`],
      ['待上传', view.pendingUpload ? '是（联网后重试）' : '否'],
      ['最近同步', formatTime(view.lastSyncedAt)],
      ['本地更新时间', formatTime(view.updatedAt)],
      ['冲突记录', `${view.conflicts.length} 条`],
    ];

    rows.forEach(([label, value], index) => {
      const y = 192 + index * 50;
      layer.add(
        this.add
          .text(86, y, label, {
            fontFamily: FONT_FAMILY,
            fontSize: '22px',
            color: COLORS.inkMuted,
          })
          .setOrigin(0, 0.5),
      );
      layer.add(
        this.add
          .text(664, y, value, {
            fontFamily: FONT_FAMILY,
            fontSize: '22px',
            fontStyle: 'bold',
            color: COLORS.ink,
            align: 'right',
            wordWrap: { width: 350 },
          })
          .setOrigin(1, 0.5),
      );
      if (index < rows.length - 1) {
        const divider = this.add.graphics();
        divider.lineStyle(1, COLORS.gold, 0.25);
        divider.lineBetween(84, y + 25, 666, y + 25);
        layer.add(divider);
      }
    });

    const notice =
      this.lastActionResult ||
      view.lastError ||
      (cloudCapability
        ? '每次本地进度变化都会标记待上传；离线时只写本地，联网后点击重试即可。'
        : '当前环境未提供云存档能力，游戏继续使用本地存档。');
    layer.add(
      this.add
        .text(centerX, 774, notice, {
          fontFamily: FONT_FAMILY,
          fontSize: '21px',
          color: view.lastError ? COLORS.matchInk : COLORS.inkMuted,
          align: 'center',
          wordWrap: { width: 570 },
        })
        .setOrigin(0.5),
    );

    layer.add(
      this.add
        .text(centerX, 844, '异常云端数据不会覆盖本地正常存档。', {
          fontFamily: FONT_FAMILY,
          fontSize: '21px',
          color: COLORS.inkMuted,
        })
        .setOrigin(0.5),
    );

    const primaryCapability = cloudCapability || loginCapability;
    const primaryLabel = this.busy
      ? '处理中…'
      : cloudSaveSystem.isLoggedIn()
        ? '重新同步云存档'
        : '平台登录并同步';
    const primaryX = 250;
    const conflictX = 548;

    const primary = createTextButton(this, {
      x: primaryX,
      y: 994,
      width: 340,
      height: 78,
      label: primaryLabel,
      fontSize: 27,
      variant: primaryCapability && !this.busy ? 'primary' : 'secondary',
      onClick: () => {
        if (!primaryCapability || this.busy) {
          this.lastActionResult = '当前平台暂不支持该能力';
          this.renderStatus();
          return;
        }
        void this.handlePrimaryAction();
      },
    });
    if (!primaryCapability || this.busy) {
      primary.setAlpha(0.6);
    }
    layer.add(primary);

    layer.add(
      createTextButton(this, {
        x: conflictX,
        y: 994,
        width: 340,
        height: 78,
        label: `冲突记录（${view.conflicts.length}）`,
        fontSize: 26,
        variant: 'secondary',
        onClick: () => this.showConflicts(),
      }),
    );

    layer.add(
      createTextButton(this, {
        x: centerX,
        y: 1110,
        width: 640,
        height: 86,
        label: view.lastError ? '返回首页（同步失败不影响游玩）' : '返回首页',
        fontSize: 28,
        variant: 'secondary',
        onClick: () => this.scene.start(SCENE_KEYS.HOME),
      }),
    );

    layer.add(
      this.add
        .text(centerX, 1260, '平台登录、云存档和排行榜均通过统一适配层访问', {
          fontFamily: FONT_FAMILY,
          fontSize: '19px',
          color: COLORS.inkMuted,
        })
        .setOrigin(0.5)
        .setAlpha(0.72),
    );
  }

  private async handlePrimaryAction(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    this.lastActionResult = '正在连接平台并同步存档…';
    this.renderStatus();
    try {
      const result = cloudSaveSystem.isLoggedIn()
        ? await cloudSaveSystem.syncNow('manual')
        : await cloudSaveSystem.loginAndSync();
      this.lastActionResult = result.message;
    } finally {
      this.busy = false;
      if (this.scene.isActive()) {
        this.renderStatus();
      }
    }
  }

  private showConflicts(): void {
    this.closeConflicts();
    const view = cloudSaveSystem.getView();
    const centerX = GAME_WIDTH / 2;
    const overlay = createModalOverlay(this, 210);
    const panel = drawPanel(this, {
      x: 74,
      y: 236,
      width: 602,
      height: 800,
      fill: COLORS.card,
      radius: 32,
      alpha: 0.99,
    }).setDepth(211);
    const title = this.add
      .text(centerX, 302, `云同步冲突记录`, {
        fontFamily: FONT_FAMILY,
        fontSize: '38px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5)
      .setDepth(212);

    const reasonLabels: Record<string, string> = {
      merged: '进度合并',
      'local-newer': '本地较新',
      'cloud-newer': '云端较新',
      'cloud-empty': '云端为空，上传本地',
      'local-empty': '本地为空，读取云端',
    };
    const lines =
      view.conflicts.length === 0
        ? '当前没有云同步冲突记录。'
        : [...view.conflicts]
            .reverse()
            .map(
              (record, index) =>
                `${index + 1}. ${reasonLabels[record.reason] ?? record.reason}\n   云端 v${record.cloudVersion} · ${formatTime(record.at)}\n   本地 ${formatTime(record.localUpdatedAt)} / 云端 ${formatTime(record.cloudUpdatedAt)}`,
            )
            .join('\n\n');
    const body = this.add
      .text(centerX, 366, lines, {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.ink,
        align: 'left',
        lineSpacing: 5,
        wordWrap: { width: 520 },
      })
      .setOrigin(0.5, 0)
      .setDepth(212);
    fitTextToBox(body, 22, 520, 500, 16);
    const close = createTextButton(this, {
      x: centerX,
      y: 934,
      width: 300,
      height: 82,
      label: '关闭',
      fontSize: 30,
      onClick: () => this.closeConflicts(),
    }).setDepth(212);
    this.modalObjects = [overlay, panel, title, body, close];
  }

  private closeConflicts(): void {
    for (const object of this.modalObjects) {
      object.destroy();
    }
    this.modalObjects = [];
  }

  getDebugState(): Record<string, unknown> {
    return {
      ...cloudSaveSystem.getDebugState(),
      capability: platformAdapter.getCapabilities(),
      lastActionResult: this.lastActionResult,
      busy: this.busy,
      platformName: platformAdapter.name,
    };
  }

  getPrimaryButtonPosition(): { x: number; y: number } {
    return { x: 250, y: 994 };
  }
}
