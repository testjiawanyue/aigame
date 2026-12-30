import Phaser from 'phaser';
import { CHARACTERS } from '../config';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { RELEASE } from '../config/release';
import { progressManager } from '../game/GameContext';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawParchmentBackground,
} from '../ui/theme';

/** 启动页：在进入首页前提供开始、继续、设置和隐私政策入口。 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.BOOT);
  }

  preload(): void {
    for (const character of CHARACTERS) {
      this.load.image(character.id, `${import.meta.env.BASE_URL}${character.image}`);
    }
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(180, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;

    createPill(this, centerX, 132, 360, '国风 · 历史人物 · 三消', {
      fontSize: 24,
      height: 52,
    });

    this.add
      .text(centerX, 286, '历史人物三消', {
        fontFamily: FONT_FAMILY,
        fontSize: '84px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 8,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 374, '穿越历史长卷 · 交换人物完成三消', {
        fontFamily: FONT_FAMILY,
        fontSize: '28px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    createPill(
      this,
      centerX,
      466,
      430,
      `当前进度：第 ${progressManager.getResumeLevelId()} 关 · ${progressManager.getTotalStars()} 星`,
      { fontSize: 25, height: 58 },
    );

    createTextButton(this, {
      x: centerX,
      y: 632,
      width: 480,
      height: 102,
      label: '开始游戏',
      fontSize: 38,
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    createTextButton(this, {
      x: centerX,
      y: 758,
      width: 480,
      height: 94,
      label: `继续进度 · 第 ${progressManager.getResumeLevelId()} 关`,
      fontSize: 32,
      variant: 'secondary',
      onClick: () =>
        this.scene.start(SCENE_KEYS.LEVEL_SELECT, {
          focusLevelId: progressManager.getResumeLevelId(),
        }),
    });

    const soundLabel = (): string => `设置 · 音效：${progressManager.soundEnabled ? '开' : '关'}`;
    const settingsButton = createTextButton(this, {
      x: centerX,
      y: 878,
      width: 480,
      height: 86,
      label: soundLabel(),
      fontSize: 29,
      variant: 'secondary',
      onClick: () => {
        progressManager.setSoundEnabled(!progressManager.soundEnabled);
        const text = settingsButton.list.find(
          (child): child is Phaser.GameObjects.Text => child instanceof Phaser.GameObjects.Text,
        );
        text?.setText(soundLabel());
      },
    });

    createTextButton(this, {
      x: centerX,
      y: 990,
      width: 480,
      height: 86,
      label: '隐私政策',
      fontSize: 29,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.PRIVACY),
    });

    this.add
      .text(centerX, 1160, '本地离线可玩 · 平台能力不可用时自动回退', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
        align: 'center',
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 1250, `历史人物三消 · ${RELEASE.label}`, {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
  }
}
