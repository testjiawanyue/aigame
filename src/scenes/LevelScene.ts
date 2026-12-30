import Phaser from 'phaser';
import {
  getChapterConfig,
  getCharacterConfig,
  getLevelConfig,
  getCollectibleConfig,
} from '../config';
import { GAME_HEIGHT, GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { ACTIVE_CHAPTERS } from '../config/release';
import { activeRunStore } from '../game/ActiveRunStore';
import { progressManager } from '../game/GameContext';
import type { ChapterConfig, LevelConfig } from '../types/game';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createStarsDisplay,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
  fitTextToBox,
} from '../ui/theme';

interface LevelSceneData {
  focusLevelId?: number;
}

const VISIBLE_CHAPTERS: readonly ChapterConfig[] = ACTIVE_CHAPTERS;
const NODE_WIDTH = 142;
const NODE_HEIGHT = 128;

export class LevelScene extends Phaser.Scene {
  private chapterIndex = 0;
  private contentContainer: Phaser.GameObjects.Container | null = null;
  private hintText!: Phaser.GameObjects.Text;
  private pageText!: Phaser.GameObjects.Text;
  private modalObjects: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super(SCENE_KEYS.LEVEL_SELECT);
  }

  init(data: LevelSceneData): void {
    const levelId = data.focusLevelId ?? progressManager.getResumeLevelId();
    const chapter = getLevelConfig(levelId).chapterId;
    const index = VISIBLE_CHAPTERS.findIndex((item) => item.id === chapter);
    this.chapterIndex = index >= 0 ? index : 0;
    this.contentContainer = null;
    this.modalObjects = [];
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;

    this.add
      .text(centerX, 66, '章节地图', {
        fontFamily: FONT_FAMILY,
        fontSize: '52px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 126, '选择章节与关卡，收集指定人物完成挑战', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.createChapterSelector(centerX, 196);
    this.renderChapter();
    this.createPagerDots(centerX, 836);

    this.hintText = this.add
      .text(centerX, 892, '点击已解锁关卡查看准备信息', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: 188,
      y: 1010,
      width: 290,
      height: 92,
      label: '人物图鉴',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.ENCYCLOPEDIA),
    });

    createTextButton(this, {
      x: 562,
      y: 1010,
      width: 290,
      height: 92,
      label: '返回首页',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1246, '章节按主线通关进度自动解锁', {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
  }

  private createChapterSelector(centerX: number, y: number): void {
    createTextButton(this, {
      x: 68,
      y,
      width: 72,
      height: 66,
      label: '‹',
      fontSize: 44,
      variant: 'secondary',
      onClick: () => this.changeChapter(-1),
    });

    this.pageText = this.add
      .text(centerX, y, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '32px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: 682,
      y,
      width: 72,
      height: 66,
      label: '›',
      fontSize: 44,
      variant: 'secondary',
      onClick: () => this.changeChapter(1),
    });
  }

  private changeChapter(delta: number): void {
    const next = (this.chapterIndex + delta + VISIBLE_CHAPTERS.length) % VISIBLE_CHAPTERS.length;
    this.chapterIndex = next;
    this.closeModal();
    this.renderChapter();
  }

  private renderChapter(): void {
    this.contentContainer?.destroy(true);
    const chapter = VISIBLE_CHAPTERS[this.chapterIndex];
    const chapterState = progressManager.getChapterState(chapter.id);
    this.pageText.setText(`${this.chapterIndex + 1} / ${VISIBLE_CHAPTERS.length} · ${chapter.name}`);

    const container = this.add.container(0, 0);
    this.contentContainer = container;

    const panelX = 38;
    const panelY = 242;
    const panelWidth = 674;
    const panelHeight = 574;
    const panel = drawPanel(this, {
      x: panelX,
      y: panelY,
      width: panelWidth,
      height: panelHeight,
      fill: chapterState.unlocked ? COLORS.card : 0xeadcc3,
      radius: 34,
      alpha: 0.97,
    });
    container.add(panel);

    const title = this.add
      .text(GAME_WIDTH / 2, 296, chapter.title, {
        fontFamily: FONT_FAMILY,
        fontSize: '40px',
        fontStyle: 'bold',
        color: chapterState.unlocked ? COLORS.ink : '#83735e',
      })
      .setOrigin(0.5);
    container.add(title);

    const unlocked = chapterState.unlocked;
    const desc = this.add
      .text(
        GAME_WIDTH / 2,
        344,
        unlocked
          ? chapter.description
          : `完成第 ${chapter.unlockAfterLevel} 关后解锁本章`,
        {
          fontFamily: FONT_FAMILY,
          fontSize: '23px',
          color: unlocked ? COLORS.inkMuted : '#8a7964',
          align: 'center',
          wordWrap: { width: 590 },
        },
      )
      .setOrigin(0.5);
    container.add(desc);

    const totalStars = chapter.levelIds.reduce(
      (sum, levelId) => sum + progressManager.getBestStars(levelId),
      0,
    );
    const maxStars = chapter.levelIds.length * 3;
    const starsLabel = `${createStarsLabel(totalStars)}   ${totalStars} / ${maxStars}`;
    const starsText = this.add
      .text(GAME_WIDTH / 2, 394, starsLabel, {
        fontFamily: FONT_FAMILY,
        fontSize: '25px',
        fontStyle: 'bold',
        color: '#9b642e',
      })
      .setOrigin(0.5);
    container.add(starsText);

    const rewardLabel = chapterState.completed
      ? '章节已完成 · 图鉴与知识卡已解锁'
      : `章节奖励 · 人物图鉴与知识卡 · ${chapter.rewardCoins} 金币（V1.5 起发放）`;
    const reward = createPill(this, GAME_WIDTH / 2, 444, 598, rewardLabel, {
      fill: chapterState.completed ? 0xe6efd9 : COLORS.secondary,
      fontSize: 19,
      height: 42,
    });
    container.add(reward);

    const positions = [
      { x: 136, y: 552 },
      { x: 295, y: 552 },
      { x: 454, y: 552 },
      { x: 613, y: 552 },
      { x: 136, y: 704 },
      { x: 295, y: 704 },
      { x: 454, y: 704 },
      { x: 613, y: 704 },
    ];

    chapter.levelIds.forEach((levelId, index) => {
      const level = getLevelConfig(levelId);
      const position = positions[index];
      const node = this.createLevelNode(level, position.x, position.y, unlocked);
      container.add(node);
    });

    if (!chapterState.unlocked) {
      const lock = this.add
        .text(GAME_WIDTH / 2, 736, `完成第 ${chapter.unlockAfterLevel} 关后开放全部关卡`, {
          fontFamily: FONT_FAMILY,
          fontSize: '25px',
          fontStyle: 'bold',
          color: COLORS.matchInk,
        })
        .setOrigin(0.5);
      container.add(lock);
    }
  }

  private createLevelNode(
    level: LevelConfig,
    x: number,
    y: number,
    chapterUnlocked: boolean,
  ): Phaser.GameObjects.Container {
    const unlocked = chapterUnlocked && progressManager.isLevelUnlocked(level.levelId);
    const completed = progressManager.isCompleted(level.levelId);
    const stars = progressManager.getBestStars(level.levelId);
    const container = this.add.container(x, y);

    const background = this.add
      .rectangle(0, 0, NODE_WIDTH, NODE_HEIGHT, unlocked ? (completed ? 0xfff5dd : COLORS.card) : 0xdacab1, 0.98)
      .setStrokeStyle(3, unlocked ? COLORS.gold : 0xbca98d, unlocked ? 0.9 : 0.5);
    if (completed) {
      background.setFillStyle(0xfff1ce, 1);
    }
    container.add(background);

    const circle = this.add.graphics();
    circle.fillStyle(unlocked ? COLORS.primary : 0x9b8d7b, unlocked ? 0.95 : 0.56);
    circle.fillCircle(0, -33, 24);
    container.add(circle);

    const number = this.add
      .text(0, -34, String(level.levelId), {
        fontFamily: FONT_FAMILY,
        fontSize: '25px',
        fontStyle: 'bold',
        color: unlocked ? COLORS.white : '#eee2cf',
      })
      .setOrigin(0.5);
    container.add(number);

    const name = this.add
      .text(0, 7, level.name, {
        fontFamily: FONT_FAMILY,
        fontSize: '19px',
        fontStyle: 'bold',
        color: unlocked ? COLORS.ink : '#83735e',
        align: 'center',
        wordWrap: { width: NODE_WIDTH - 18 },
        maxLines: 2,
      })
      .setOrigin(0.5);
    container.add(name);

    if (unlocked) {
      const starDisplay = createStarsDisplay(this, 0, 43, stars, 23);
      container.add(starDisplay);
    } else {
      const lock = this.add
        .text(0, 42, '未解锁', {
          fontFamily: FONT_FAMILY,
          fontSize: '18px',
          color: '#84735d',
        })
        .setOrigin(0.5);
      container.add(lock);
    }

    const hitZone = this.add.zone(0, 0, NODE_WIDTH, NODE_HEIGHT).setInteractive({ useHandCursor: unlocked });
    container.add(hitZone);
    hitZone.on('pointerup', () => {
      if (this.modalObjects.length > 0) {
        return;
      }
      if (!unlocked) {
        const required = level.isChallenge
          ? `完成第 ${level.unlockAfterLevel} 关`
          : chapterUnlocked
            ? `完成第 ${Math.max(1, level.levelId - 1)} 关`
            : `完成第 ${getChapterConfig(level.chapterId).unlockAfterLevel} 关`;
        this.hintText.setText(`${required}后解锁第 ${level.levelId} 关`);
        this.hintText.setColor(COLORS.matchInk);
        return;
      }
      this.openLevelPrep(level);
    });
    return container;
  }

  private createPagerDots(centerX: number, y: number): void {
    VISIBLE_CHAPTERS.forEach((chapter, index) => {
      const unlocked = progressManager.isChapterUnlocked(chapter.id);
      const dot = this.add
        .circle(centerX + (index - (VISIBLE_CHAPTERS.length - 1) / 2) * 34, y, index === this.chapterIndex ? 9 : 6, unlocked ? COLORS.primary : 0xbaa98f, unlocked ? 0.9 : 0.55)
        .setStrokeStyle(2, COLORS.gold, 0.55)
        .setInteractive({ useHandCursor: true });
      dot.on('pointerup', () => {
        this.chapterIndex = index;
        this.closeModal();
        this.renderChapter();
      });
    });
  }

  private openLevelPrep(level: LevelConfig): void {
    this.closeModal();
    const centerX = GAME_WIDTH / 2;
    const overlay = this.add
      .rectangle(centerX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x1f130c, 0.7)
      .setDepth(200)
      .setInteractive();
    const panel = drawPanel(this, {
      x: 70,
      y: 184,
      width: 610,
      height: 892,
      fill: COLORS.card,
      radius: 38,
      alpha: 0.99,
    }).setDepth(201);

    const items: Phaser.GameObjects.GameObject[] = [overlay, panel];
    const addText = (
      y: number,
      text: string,
      size: number,
      color: string = COLORS.ink,
      style: 'normal' | 'bold' = 'normal',
      wrapWidth = 540,
    ): Phaser.GameObjects.Text => {
      const object = this.add
        .text(centerX, y, text, {
          fontFamily: FONT_FAMILY,
          fontSize: `${size}px`,
          fontStyle: style,
          color,
          align: 'center',
          wordWrap: { width: wrapWidth },
          lineSpacing: 8,
        })
        .setOrigin(0.5, 0)
        .setDepth(202);
      items.push(object);
      return object;
    };

    const targetLines = [
      ...level.targets.map((target) => `${getCharacterConfig(target.characterId).name} × ${target.count}`),
      ...(level.itemTargets ?? []).map(
        (target) => `${getCollectibleConfig(target.itemId).name} × ${target.count}`,
      ),
    ];
    const obstacleParts: string[] = [];
    for (const obstacle of level.obstacles ?? []) {
      if (obstacle.count <= 0) continue;
      const label = obstacle.type === 'chain' ? '锁链' : obstacle.type === 'seal' ? '封泥' : '薄冰';
      obstacleParts.push(`${label} ${obstacle.count} 个`);
    }
    const tutorialText = level.tutorial?.join('\n') ?? '交换相邻人物，三个相同人物连成一线即可消除。';

    // 按实际文本高度纵向排布，目标较多或提示较长时自动缩小字号，避免覆盖后续按钮。
    let cursorY = 222;
    const title = addText(
      cursorY,
      `第 ${level.levelId} 关 · ${level.name}`,
      38,
      COLORS.ink,
      'bold',
      540,
    );
    fitTextToBox(title, 38, 540, 58, 26);
    cursorY += title.height + 10;

    const meta = addText(
      cursorY,
      `${level.rows} × ${level.cols} 棋盘 · ${level.moves} 步 · ${getChapterConfig(level.chapterId).name}`,
      24,
      COLORS.inkMuted,
      'normal',
      540,
    );
    fitTextToBox(meta, 24, 540, 38, 17);
    cursorY += meta.height + 14;

    const targetLabel = addText(cursorY, '通关目标', 24, COLORS.matchInk, 'bold', 540);
    fitTextToBox(targetLabel, 24, 540, 34, 18);
    cursorY += targetLabel.height + 4;

    const targetText = addText(
      cursorY,
      targetLines.join('  ·  '),
      24,
      COLORS.ink,
      'bold',
      540,
    );
    fitTextToBox(targetText, 24, 540, 150, 17);
    cursorY += targetText.height + 10;

    const obstacleText = addText(
      cursorY,
      obstacleParts.length > 0 ? `障碍：${obstacleParts.join('，')}` : '障碍：无',
      23,
      COLORS.inkMuted,
      'normal',
      540,
    );
    fitTextToBox(obstacleText, 23, 540, 66, 17);
    cursorY += obstacleText.height + 12;

    const tutorialLabel = addText(cursorY, '本关提示', 24, '#8d5a29', 'bold', 540);
    fitTextToBox(tutorialLabel, 24, 540, 34, 18);
    cursorY += tutorialLabel.height + 4;

    const tutorialBody = addText(cursorY, tutorialText, 24, COLORS.inkMuted, 'normal', 520);
    fitTextToBox(tutorialBody, 24, 520, 132, 17);
    const startButton = createTextButton(this, {
      x: centerX,
      y: 868,
      width: 470,
      height: 94,
      label: '开始挑战',
      fontSize: 34,
      onClick: () => {
        activeRunStore.clear();
        this.scene.start(SCENE_KEYS.GAME, { levelId: level.levelId });
      },
    }).setDepth(202);
    const cancelButton = createTextButton(this, {
      x: centerX,
      y: 978,
      width: 360,
      height: 76,
      label: '返回地图',
      fontSize: 28,
      variant: 'secondary',
      onClick: () => this.closeModal(),
    }).setDepth(202);
    items.push(startButton, cancelButton);
    this.modalObjects = items;
  }

  private closeModal(): void {
    for (const object of this.modalObjects) {
      object.destroy();
    }
    this.modalObjects = [];
  }
}

function createStarsLabel(stars: number): string {
  return '★'.repeat(stars) + '☆'.repeat(Math.max(0, 3 - Math.min(3, stars)));
}



