import Phaser from 'phaser';

export const FONT_FAMILY =
  '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif';

export const COLORS = {
  parchmentTop: 0xfbf2df,
  parchmentBottom: 0xe8cfa6,
  gold: 0xd4a35a,
  ink: '#3b2417',
  inkMuted: '#76563f',
  white: '#fffaf0',
  primary: 0xb5412f,
  primaryPressed: 0x913123,
  primaryBorder: 0xf4c978,
  primaryShadow: 0x612014,
  secondary: 0xf9ecd5,
  secondaryPressed: 0xecd7b3,
  secondaryBorder: 0xb98550,
  secondaryShadow: 0x7a573e,
  boardShadow: 0x5b341d,
  board: 0x7c4d2b,
  boardInner: 0x9c6638,
  tile: 0xfff3dc,
  tileHighlight: 0xf8d588,
  tileBorder: 0xd8b98b,
  tileSelected: 0xffe4a3,
  tileSelectedBorder: 0xdf9a2f,
  tileSelectedGlow: 0xfff2c8,
  tileMatchBorder: 0xd4a35a,
  matchInk: '#a33725',
  card: 0xfff7e8,
  gridCell: 0xf4e4c7,
  gridCellBorder: 0xd7b98e,
} as const;

export function drawParchmentBackground(scene: Phaser.Scene): void {
  const { width, height } = scene.scale;
  const background = scene.add.graphics().setDepth(-100);

  background.fillGradientStyle(
    COLORS.parchmentTop,
    COLORS.parchmentTop,
    COLORS.parchmentBottom,
    COLORS.parchmentBottom,
    1,
  );
  background.fillRect(0, 0, width, height);

  background.fillStyle(0xffffff, 0.24);
  background.fillCircle(width - 70, 150, 190);
  background.fillCircle(65, height - 150, 230);

  background.fillStyle(0xb5412f, 0.055);
  background.fillCircle(width / 2, height * 0.42, 310);

  background.lineStyle(3, COLORS.gold, 0.5);
  background.strokeRoundedRect(24, 24, width - 48, height - 48, 34);
  background.lineStyle(1, COLORS.gold, 0.32);
  background.strokeRoundedRect(38, 38, width - 76, height - 76, 24);
}

export interface TextButtonOptions {
  x: number;
  y: number;
  width: number;
  height?: number;
  label: string;
  onClick: () => void;
  variant?: 'primary' | 'secondary';
  fontSize?: number;
}

export function createTextButton(
  scene: Phaser.Scene,
  options: TextButtonOptions,
): Phaser.GameObjects.Container {
  const {
    x,
    y,
    width,
    height = 104,
    label,
    onClick,
    variant = 'primary',
    fontSize = 38,
  } = options;

  const palette =
    variant === 'primary'
      ? {
          fill: COLORS.primary,
          pressed: COLORS.primaryPressed,
          border: COLORS.primaryBorder,
          shadow: COLORS.primaryShadow,
          text: COLORS.white,
          textStroke: '#7d281c',
        }
      : {
          fill: COLORS.secondary,
          pressed: COLORS.secondaryPressed,
          border: COLORS.secondaryBorder,
          shadow: COLORS.secondaryShadow,
          text: COLORS.ink,
          textStroke: '#fff8eb',
        };

  const container = scene.add.container(x, y);
  const shadow = scene.add.rectangle(0, 8, width, height, palette.shadow, 0.24);
  const background = scene.add.rectangle(0, 0, width, height, palette.fill, 1);
  background.setStrokeStyle(4, palette.border, 1);

  const text = scene.add
    .text(0, -2, label, {
      fontFamily: FONT_FAMILY,
      fontSize: `${fontSize}px`,
      fontStyle: 'bold',
      color: palette.text,
      stroke: palette.textStroke,
      strokeThickness: variant === 'primary' ? 2 : 1,
    })
    .setOrigin(0.5);

  const hitZone = scene.add.zone(0, 0, width, height).setInteractive({ useHandCursor: true });
  container.add([shadow, background, text, hitZone]);

  let pressed = false;

  const reset = (): void => {
    pressed = false;
    container.setScale(1);
    background.setFillStyle(palette.fill, 1);
  };

  hitZone.on('pointerover', () => {
    if (!pressed) {
      container.setScale(1.02);
    }
  });
  hitZone.on('pointerout', () => {
    reset();
  });
  hitZone.on('pointerdown', () => {
    pressed = true;
    container.setScale(0.97);
    background.setFillStyle(palette.pressed, 1);
  });
  hitZone.on('pointerup', () => {
    if (!pressed) {
      return;
    }
    reset();
    onClick();
  });

  return container;
}