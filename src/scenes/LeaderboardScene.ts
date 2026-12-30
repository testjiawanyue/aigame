import Phaser from 'phaser';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { leaderboardSystem } from '../game/GameContext';
import type { LeaderboardState } from '../systems/LeaderboardSystem';
import {
  COLORS,
  FONT_FAMILY,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
} from '../ui/theme';

const PAGE_SIZE = 6;

/** 仅展示平台好友排行榜；能力缺失或未授权时不显示任何伪造数据。 */
export class LeaderboardScene extends Phaser.Scene {
  private contentLayer: Phaser.GameObjects.Container | null = null;
  private page = 0;
  private state: LeaderboardState = {
    available: false,
    reason: null,
    message: '',
    entries: [],
    updatedAt: '',
  };
  private loading = true;

  constructor() {
    super(SCENE_KEYS.LEADERBOARD);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(180, 249, 239, 217);
    this.page = 0;
    this.loading = true;
    const centerX = GAME_WIDTH / 2;

    this.add
      .text(centerX, 68, '好友排行榜', {
        fontFamily: FONT_FAMILY,
        fontSize: '48px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 126, '按累计星数排序 · 满分 120 星 · 仅好友榜', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.contentLayer = this.add.container(0, 0);
    this.renderLoading();

    createTextButton(this, {
      x: centerX,
      y: 1210,
      width: 420,
      height: 88,
      label: '返回首页',
      fontSize: 31,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1278, '不比较单局随机棋盘原始分数，保障好友间公平', {
        fontFamily: FONT_FAMILY,
        fontSize: '20px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.7);

    void this.loadLeaderboard();
  }

  private async loadLeaderboard(): Promise<void> {
    this.loading = true;
    this.renderLoading();
    this.state = await leaderboardSystem.refresh();
    this.loading = false;
    this.page = Math.min(
      this.page,
      Math.max(0, Math.ceil(this.state.entries.length / PAGE_SIZE) - 1),
    );
    if (this.scene.isActive()) {
      this.renderState();
    }
  }

  private renderLoading(): void {
    this.contentLayer?.destroy(true);
    const layer = this.add.container(0, 0);
    this.contentLayer = layer;
    layer.add(
      this.add
        .text(GAME_WIDTH / 2, 620, '正在读取好友排行榜…', {
          fontFamily: FONT_FAMILY,
          fontSize: '30px',
          color: COLORS.inkMuted,
        })
        .setOrigin(0.5),
    );
  }

  private renderState(): void {
    this.contentLayer?.destroy(true);
    const layer = this.add.container(0, 0);
    this.contentLayer = layer;
    const centerX = GAME_WIDTH / 2;

    if (!this.state.available) {
      drawPanel(this, {
        x: 74,
        y: 372,
        width: 602,
        height: 430,
        fill: COLORS.card,
        radius: 32,
        alpha: 0.98,
      });
      layer.add(
        this.add
          .text(
            centerX,
            488,
            this.state.reason === 'unavailable' || this.state.reason === 'unauthorized'
              ? '当前平台暂不支持'
              : '好友排行榜暂不可用',
            {
              fontFamily: FONT_FAMILY,
              fontSize: '38px',
              fontStyle: 'bold',
              color: COLORS.ink,
            },
          )
          .setOrigin(0.5),
      );
      layer.add(
        this.add
          .text(
            centerX,
            566,
            this.state.reason === 'unauthorized'
              ? '请先在平台授权好友关系链能力，再返回查看。'
              : this.state.message || '不展示虚假榜单，可稍后重试。',
            {
              fontFamily: FONT_FAMILY,
              fontSize: '24px',
              color: COLORS.inkMuted,
              align: 'center',
              wordWrap: { width: 500 },
            },
          )
          .setOrigin(0.5),
      );
      layer.add(
        createTextButton(this, {
          x: centerX,
          y: 694,
          width: 320,
          height: 78,
          label: '重新检查',
          fontSize: 28,
          variant: 'secondary',
          onClick: () => void this.loadLeaderboard(),
        }),
      );
      return;
    }

    const pageCount = Math.max(1, Math.ceil(this.state.entries.length / PAGE_SIZE));
    const start = this.page * PAGE_SIZE;
    const entries = this.state.entries.slice(start, start + PAGE_SIZE);
    entries.forEach((entry, index) => {
      const y = 234 + index * 132;
      const panel = drawPanel(this, {
        x: 56,
        y,
        width: 638,
        height: 112,
        fill: entry.isSelf ? 0xf7e5be : COLORS.card,
        stroke: entry.isSelf ? 0xb5412f : COLORS.gold,
        radius: 24,
        alpha: 0.98,
      });
      if (entry.isSelf) {
        panel.setDepth(-1);
      }
      layer.add(panel);

      layer.add(
        this.add
          .text(86, y + 56, `${entry.rank}`, {
            fontFamily: FONT_FAMILY,
            fontSize: '34px',
            fontStyle: 'bold',
            color: entry.rank <= 3 ? '#a33725' : COLORS.inkMuted,
          })
          .setOrigin(0.5),
      );

      layer.add(
        this.add
          .circle(150, y + 56, 35, entry.isSelf ? 0xf2ca84 : 0xe5d2b3)
          .setStrokeStyle(3, COLORS.gold, 0.9),
      );
      layer.add(
        this.add
          .text(150, y + 54, (entry.nickname || '友').slice(0, 1), {
            fontFamily: FONT_FAMILY,
            fontSize: '28px',
            fontStyle: 'bold',
            color: COLORS.ink,
          })
          .setOrigin(0.5),
      );

      layer.add(
        this.add
          .text(204, y + 36, `${entry.nickname}${entry.isSelf ? '（我）' : ''}`, {
            fontFamily: FONT_FAMILY,
            fontSize: '27px',
            fontStyle: 'bold',
            color: COLORS.ink,
            wordWrap: { width: 270 },
          })
          .setOrigin(0, 0.5),
      );
      layer.add(
        this.add
          .text(204, y + 78, `通关主线 ${entry.clearedLevels} / 40`, {
            fontFamily: FONT_FAMILY,
            fontSize: '21px',
            color: COLORS.inkMuted,
          })
          .setOrigin(0, 0.5),
      );
      layer.add(
        this.add
          .text(662, y + 56, `${entry.totalStars} / 120 星`, {
            fontFamily: FONT_FAMILY,
            fontSize: '25px',
            fontStyle: 'bold',
            color: '#965f20',
          })
          .setOrigin(1, 0.5),
      );
    });

    layer.add(
      this.add
        .text(
          centerX,
          1048,
          `第 ${this.page + 1} / ${pageCount} 页 · 并列时先比通关数，再比更早达到时间`,
          {
            fontFamily: FONT_FAMILY,
            fontSize: '21px',
            color: COLORS.inkMuted,
            align: 'center',
          },
        )
        .setOrigin(0.5),
    );

    if (pageCount > 1) {
      layer.add(
        createTextButton(this, {
          x: 180,
          y: 1132,
          width: 250,
          height: 72,
          label: '‹ 上一页',
          fontSize: 25,
          variant: 'secondary',
          onClick: () => {
            this.page = (this.page - 1 + pageCount) % pageCount;
            this.renderState();
          },
        }),
      );
      layer.add(
        createTextButton(this, {
          x: 570,
          y: 1132,
          width: 250,
          height: 72,
          label: '下一页 ›',
          fontSize: 25,
          variant: 'secondary',
          onClick: () => {
            this.page = (this.page + 1) % pageCount;
            this.renderState();
          },
        }),
      );
    } else {
      layer.add(
        createTextButton(this, {
          x: centerX,
          y: 1124,
          width: 320,
          height: 72,
          label: '刷新榜单',
          fontSize: 26,
          variant: 'secondary',
          onClick: () => void this.loadLeaderboard(),
        }),
      );
    }
  }

  getDebugState(): Record<string, unknown> {
    return {
      loading: this.loading,
      page: this.page,
      state: leaderboardSystem.getState(),
      self: leaderboardSystem.getSelfEntry(),
      access: leaderboardSystem.getAccessState(),
    };
  }
}
