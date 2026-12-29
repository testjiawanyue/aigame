import Phaser from 'phaser';
import { CHARACTERS } from '../config';
import { GAME_HEIGHT, GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { COLORS, FONT_FAMILY } from '../ui/theme';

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
    this.cameras.main.setBackgroundColor(COLORS.parchmentTop);

    this.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT / 2, '历史人物三消\n加载中…', {
        fontFamily: FONT_FAMILY,
        fontSize: '44px',
        fontStyle: 'bold',
        color: COLORS.ink,
        align: 'center',
        lineSpacing: 18,
      })
      .setOrigin(0.5);

    this.time.delayedCall(60, () => {
      this.scene.start(SCENE_KEYS.HOME);
    });
  }
}