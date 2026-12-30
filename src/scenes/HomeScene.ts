import Phaser from 'phaser';
import { ACTIVE_CHARACTERS, RELEASE } from '../config/release';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { economySystem, leaderboardSystem, progressManager } from '../game/GameContext';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
  fitTextToBox,
} from '../ui/theme';

export class HomeScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.HOME);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(240, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;

    const badge = createPill(this, centerX, 86, 356, '国风 · 历史人物 · 三消', {
      fontSize: 24,
      height: 50,
    });
    badge.setAlpha(0.96);

    this.add
      .text(centerX + 4, 170, '历史人物三消', {
        fontFamily: FONT_FAMILY,
        fontSize: '84px',
        fontStyle: 'bold',
        color: '#6f3b23',
      })
      .setOrigin(0.5)
      .setAlpha(0.18);

    this.add
      .text(centerX, 164, '历史人物三消', {
        fontFamily: FONT_FAMILY,
        fontSize: '84px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 8,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 242, '交换人物 · 连成三消 · 收集通关', {
        fontFamily: FONT_FAMILY,
        fontSize: '27px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.createProgressSummary(centerX, 306);
    this.createFeaturePanel(centerX, 444);
    this.createMenuButtons(centerX);
    this.createTopBar();

    this.add
      .text(centerX, 1258, `历史人物三消 · ${RELEASE.label}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
  }

  private createProgressSummary(centerX: number, top: number): void {
    const width = 636;
    const height = 114;
    const left = centerX - width / 2;
    drawPanel(this, { x: left, y: top, width, height, radius: 26, alpha: 0.94 });
    const totals = [
      { label: '主线进度', value: `${progressManager.getCompletedMainCount()} / ${RELEASE.mainLevelLimit}` },
      { label: '累计星级', value: `${progressManager.getTotalStars()} / ${RELEASE.mainLevelLimit * 3}` },
      {
        label: '人物图鉴',
        value: `${progressManager.getUnlockedCharacterCount()} / ${ACTIVE_CHARACTERS.length}`,
      },
    ];
    totals.forEach((item, index) => {
      const x = left + (width / 3) * (index + 0.5);
      this.add
        .text(x, top + 33, item.label, {
          fontFamily: FONT_FAMILY,
          fontSize: '21px',
          color: COLORS.inkMuted,
        })
        .setOrigin(0.5);
      this.add
        .text(x, top + 76, item.value, {
          fontFamily: FONT_FAMILY,
          fontSize: '31px',
          fontStyle: 'bold',
          color: COLORS.ink,
        })
        .setOrigin(0.5);
      if (index < 2) {
        const line = this.add.graphics();
        line.lineStyle(2, COLORS.gold, 0.35);
        line.lineBetween(left + (width / 3) * (index + 1), top + 24, left + (width / 3) * (index + 1), top + 90);
      }
    });
  }

  private createFeaturePanel(centerX: number, top: number): void {
    const panelWidth = 620;
    const panelHeight = 336;
    const left = centerX - panelWidth / 2;
    drawPanel(this, {
      x: left,
      y: top,
      width: panelWidth,
      height: panelHeight,
      radius: 32,
      alpha: 0.96,
    });

    this.add
      .text(centerX, top + 34, '玩法说明', {
        fontFamily: FONT_FAMILY,
        fontSize: '25px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5);

    const features = [
      {
        glyph: '换',
        title: '交换相邻',
        description: '点击两个相邻人物互换位置',
        color: 0xb83a2e,
      },
      {
        glyph: '消',
        title: '三连消除',
        description: '三个相同人物连成一线即可消除',
        color: 0xc58b1a,
      },
      {
        glyph: '集',
        title: '收集通关',
        description: '完成关卡目标，收集人物图鉴',
        color: 0x237d78,
      },
    ];

    const cardWidth = 174;
    const cardHeight = 218;
    const gap = 16;
    const totalWidth = cardWidth * features.length + gap * (features.length - 1);
    const firstX = centerX - totalWidth / 2 + cardWidth / 2;
    const cardTop = top + 76;

    features.forEach((feature, index) => {
      const x = firstX + index * (cardWidth + gap);
      const card = this.add.graphics();
      card.fillStyle(0xfffaf0, 0.92);
      card.fillRoundedRect(x - cardWidth / 2, cardTop, cardWidth, cardHeight, 22);
      card.lineStyle(2, feature.color, 0.52);
      card.strokeRoundedRect(x - cardWidth / 2, cardTop, cardWidth, cardHeight, 22);

      this.add
        .circle(x, cardTop + 54, 34, feature.color, 0.96)
        .setStrokeStyle(3, 0xffe6b0, 0.96);
      this.add
        .text(x, cardTop + 52, feature.glyph, {
          fontFamily: FONT_FAMILY,
          fontSize: '34px',
          fontStyle: 'bold',
          color: COLORS.white,
          stroke: '#472618',
          strokeThickness: 2,
        })
        .setOrigin(0.5);
      const title = this.add
        .text(x, cardTop + 108, feature.title, {
          fontFamily: FONT_FAMILY,
          fontSize: '25px',
          fontStyle: 'bold',
          color: COLORS.ink,
        })
        .setOrigin(0.5);
      fitTextToBox(title, 25, cardWidth - 20, 36, 18);

      const description = this.add
        .text(x, cardTop + 142, feature.description, {
          fontFamily: FONT_FAMILY,
          fontSize: '18px',
          color: COLORS.inkMuted,
          align: 'center',
          wordWrap: { width: 148, useAdvancedWrap: true },
          lineSpacing: 5,
        })
        .setOrigin(0.5, 0);
      fitTextToBox(description, 18, 148, 62, 14);
    });
  }

  private createMenuButtons(centerX: number): void {
    createTextButton(this, {
      x: centerX,
      y: 856,
      width: 570,
      height: 98,
      label: `继续闯关 · 第 ${progressManager.getResumeLevelId()} 关`,
      fontSize: 34,
      onClick: () =>
        this.scene.start(SCENE_KEYS.LEVEL_SELECT, {
          focusLevelId: progressManager.getResumeLevelId(),
        }),
    });

    const entryButtons: Array<{ label: string; offset: number; sceneKey: string }> = [
      { label: '商店', offset: -243, sceneKey: SCENE_KEYS.SHOP },
      { label: '每日任务', offset: -81, sceneKey: SCENE_KEYS.DAILY },
      { label: '成就', offset: 81, sceneKey: SCENE_KEYS.ACHIEVEMENTS },
      { label: '支线挑战', offset: 243, sceneKey: SCENE_KEYS.CHALLENGE },
    ];
    entryButtons.forEach((entry) => {
      createTextButton(this, {
        x: centerX + entry.offset,
        y: 962,
        width: 150,
        height: 78,
        label: entry.label,
        fontSize: 25,
        variant: 'secondary',
        onClick: () => this.scene.start(entry.sceneKey),
      });
    });

    createTextButton(this, {
      x: centerX - 160,
      y: 1056,
      width: 300,
      height: 86,
      label: '章节地图',
      fontSize: 29,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.LEVEL_SELECT),
    });

    createTextButton(this, {
      x: centerX + 160,
      y: 1056,
      width: 300,
      height: 86,
      label: '人物图鉴',
      fontSize: 29,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.ENCYCLOPEDIA),
    });

    // V2.0 平台入口：能力不足时排行榜不提供可点击入口，只显示明确提示。
    createTextButton(this, {
      x: centerX - 243,
      y: 1152,
      width: 194,
      height: 68,
      label: '云存档/平台',
      fontSize: 21,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.PLATFORM),
    });

    if (leaderboardSystem.canOfferEntry()) {
      createTextButton(this, {
        x: centerX,
        y: 1152,
        width: 204,
        height: 68,
        label: '好友排行榜',
        fontSize: 21,
        variant: 'secondary',
        onClick: () => this.scene.start(SCENE_KEYS.LEADERBOARD),
      });
    } else {
      createPill(this, centerX, 1152, 210, '好友排行\n当前平台暂不支持', {
        fontSize: 16,
        height: 68,
      }).setAlpha(0.82);
    }

    createTextButton(this, {
      x: centerX + 243,
      y: 1152,
      width: 194,
      height: 68,
      label: '隐私政策',
      fontSize: 21,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.PRIVACY),
    });
  }

  private createTopBar(): void {
    const coinPill = createPill(
      this,
      120,
      58,
      190,
      `金币：${economySystem.getCoins()}`,
      { fontSize: 21, height: 50 },
    );
    coinPill.setDepth(20);

    const label = (): string => `音效：${progressManager.soundEnabled ? '开' : '关'}`;
    const button = createTextButton(this, {
      x: 624,
      y: 58,
      width: 190,
      height: 58,
      label: label(),
      fontSize: 21,
      variant: 'secondary',
      onClick: () => {
        progressManager.setSoundEnabled(!progressManager.soundEnabled);
        const text = button.list.find((child): child is Phaser.GameObjects.Text => child instanceof Phaser.GameObjects.Text);
        text?.setText(label());
      },
    });
    button.setDepth(20);
  }
}
