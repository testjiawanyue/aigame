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

  fitTextToBox(text, fontSize, width - 32, height - 16, 14);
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
export interface PanelOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  fill?: number;
  stroke?: number;
  radius?: number;
  alpha?: number;
  shadow?: boolean;
}

export function drawPanel(
  scene: Phaser.Scene,
  options: PanelOptions,
): Phaser.GameObjects.Graphics {
  const {
    x,
    y,
    width,
    height,
    fill = COLORS.card,
    stroke = COLORS.gold,
    radius = 28,
    alpha = 0.97,
    shadow = true,
  } = options;
  const graphics = scene.add.graphics();
  if (shadow) {
    graphics.fillStyle(COLORS.boardShadow, 0.16);
    graphics.fillRoundedRect(x + 5, y + 9, width, height, radius);
  }
  graphics.fillStyle(fill, alpha);
  graphics.fillRoundedRect(x, y, width, height, radius);
  graphics.lineStyle(3, stroke, 0.82);
  graphics.strokeRoundedRect(x, y, width, height, radius);
  return graphics;
}

export function createStarsDisplay(
  scene: Phaser.Scene,
  x: number,
  y: number,
  stars: number,
  size = 34,
): Phaser.GameObjects.Text {
  const safeStars = Math.max(0, Math.min(3, Math.floor(stars)));
  const filled = '★'.repeat(safeStars);
  const empty = '☆'.repeat(3 - safeStars);
  return scene.add
    .text(x, y, `${filled}${empty}`, {
      fontFamily: FONT_FAMILY,
      fontSize: `${size}px`,
      fontStyle: 'bold',
      color: '#d4962f',
      stroke: '#fff8e7',
      strokeThickness: 3,
    })
    .setOrigin(0.5);
}

export function createPill(
  scene: Phaser.Scene,
  x: number,
  y: number,
  width: number,
  label: string,
  options: { fill?: number; textColor?: string; fontSize?: number; height?: number } = {},
): Phaser.GameObjects.Container {
  const height = options.height ?? 46;
  const container = scene.add.container(x, y);
  const background = scene.add
    .rectangle(0, 0, width, height, options.fill ?? COLORS.secondary, 0.94)
    .setStrokeStyle(2, COLORS.gold, 0.55);
  const text = scene.add
    .text(0, -1, label, {
      fontFamily: FONT_FAMILY,
      fontSize: `${options.fontSize ?? 22}px`,
      fontStyle: 'bold',
      color: options.textColor ?? COLORS.ink,
    })
    .setOrigin(0.5);
  fitTextToBox(text, options.fontSize ?? 22, width - 16, height - 8, 12);
  container.add([background, text]);
  return container;
}

export function createModalOverlay(
  scene: Phaser.Scene,
  depth = 200,
): Phaser.GameObjects.Rectangle {
  return scene.add
    .rectangle(scene.scale.width / 2, scene.scale.height / 2, scene.scale.width, scene.scale.height, 0x1f130c, 0.68)
    .setDepth(depth)
    .setInteractive();
}

/**
 * 将多行文本限制在指定宽高范围内：优先保持原字号，超出时逐级缩小字号。
 * 用于弹窗正文，避免不同长度文案在固定面板中溢出。
 */
export function fitTextToBox(
  text: Phaser.GameObjects.Text,
  initialFontSize: number,
  maxWidth: number,
  maxHeight: number,
  minFontSize = 16,
): Phaser.GameObjects.Text {
  // 中文没有空格，必须启用 Phaser 高级换行，纯字号缩放无法自动断行。
  text.setWordWrapWidth(maxWidth, true);
  let size = Math.max(minFontSize, Math.floor(initialFontSize));
  text.setFontSize(size);
  while ((text.width > maxWidth || text.height > maxHeight) && size > minFontSize) {
    size -= 1;
    text.setFontSize(size);
  }
  return text;
}
