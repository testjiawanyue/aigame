import Phaser from 'phaser';
import { ACTIVE_CHARACTERS } from '../config/release';
import { GAME_HEIGHT, GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import { progressManager } from '../game/GameContext';
import type { CharacterConfig } from '../types/game';
import {
  COLORS,
  FONT_FAMILY,
  createPill,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
  fitTextToBox,
} from '../ui/theme';

const VISIBLE_CHARACTERS = ACTIVE_CHARACTERS;
const PAGE_SIZE = 4;
const CARD_WIDTH = 300;
const CARD_HEIGHT = 270;

export class EncyclopediaScene extends Phaser.Scene {
  private page = 0;
  private cardsContainer: Phaser.GameObjects.Container | null = null;
  private pageText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private modalObjects: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super(SCENE_KEYS.ENCYCLOPEDIA);
  }

  init(data: { page?: number }): void {
    this.page = Math.max(0, Math.floor(data.page ?? 0));
    this.modalObjects = [];
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(220, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;

    this.add
      .text(centerX, 68, '人物图鉴 · 知识卡', {
        fontFamily: FONT_FAMILY,
        fontSize: '50px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 6,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 128, '通关指定关卡解锁人物卡与知识卡', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    this.createPager(centerX, 200);
    this.renderPage();
    this.hintText = this.add
      .text(centerX, 960, '点击已解锁人物查看知识卡详情', {
        fontFamily: FONT_FAMILY,
        fontSize: '23px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5);

    createTextButton(this, {
      x: centerX,
      y: 1082,
      width: 390,
      height: 92,
      label: '返回首页',
      fontSize: 32,
      variant: 'secondary',
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1244, '知识卡内容区分史实与演义故事', {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
  }

  private createPager(centerX: number, y: number): void {
    createTextButton(this, {
      x: 118,
      y,
      width: 120,
      height: 62,
      label: '‹ 上页',
      fontSize: 24,
      variant: 'secondary',
      onClick: () => this.changePage(-1),
    });
    this.pageText = this.add
      .text(centerX, y, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '26px',
        fontStyle: 'bold',
        color: COLORS.ink,
      })
      .setOrigin(0.5);
    createTextButton(this, {
      x: 632,
      y,
      width: 120,
      height: 62,
      label: '下页 ›',
      fontSize: 24,
      variant: 'secondary',
      onClick: () => this.changePage(1),
    });
  }

  private changePage(delta: number): void {
    const pageCount = Math.ceil(VISIBLE_CHARACTERS.length / PAGE_SIZE);
    this.page = (this.page + delta + pageCount) % pageCount;
    this.closeModal();
    this.renderPage();
  }

  private renderPage(): void {
    this.cardsContainer?.destroy(true);
    const container = this.add.container(0, 0);
    this.cardsContainer = container;
    const pageCount = Math.ceil(VISIBLE_CHARACTERS.length / PAGE_SIZE);
    this.pageText.setText(`第 ${this.page + 1} / ${pageCount} 页`);

    const start = this.page * PAGE_SIZE;
    const characters = VISIBLE_CHARACTERS.slice(start, start + PAGE_SIZE);
    const columns = [196, 554];
    const rows = [394, 720];

    characters.forEach((character, index) => {
      const x = columns[index % 2];
      const y = rows[Math.floor(index / 2)];
      container.add(this.createCharacterCard(character, x, y));
    });
  }

  private createCharacterCard(
    character: CharacterConfig,
    x: number,
    y: number,
  ): Phaser.GameObjects.Container {
    const unlocked = progressManager.isCharacterUnlocked(character.id);
    const container = this.add.container(x, y);
    const panel = drawPanel(this, {
      x: -CARD_WIDTH / 2,
      y: -CARD_HEIGHT / 2,
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      fill: unlocked ? COLORS.card : 0xe6d8c1,
      radius: 28,
      alpha: 0.98,
    });
    container.add(panel);

    if (unlocked) {
      const avatarFrame = this.add.circle(0, -62, 70, 0xfff0d0, 1).setStrokeStyle(4, COLORS.gold, 0.9);
      const avatar = this.add.image(0, -62, character.id).setDisplaySize(120, 120);
      container.add([avatarFrame, avatar]);
    } else {
      const silhouette = this.add.circle(0, -62, 62, 0x9e8f7a, 0.7).setStrokeStyle(3, 0xae9d83, 0.7);
      const question = this.add
        .text(0, -62, '？', {
          fontFamily: FONT_FAMILY,
          fontSize: '60px',
          fontStyle: 'bold',
          color: '#f4ead9',
        })
        .setOrigin(0.5);
      container.add([silhouette, question]);
    }

    const name = this.add
      .text(0, 18, unlocked ? character.name : '姓名未知', {
        fontFamily: FONT_FAMILY,
        fontSize: '30px',
        fontStyle: 'bold',
        color: unlocked ? COLORS.ink : '#7e6d58',
      })
      .setOrigin(0.5);
    container.add(name);

    const meta = unlocked
      ? `${character.dynasty} · ${character.role}`
      : `${character.dynasty} · 通关第 ${character.unlockLevel} 关解锁`;
    const metaText = this.add
      .text(0, 62, meta, {
        fontFamily: FONT_FAMILY,
        fontSize: '20px',
        color: unlocked ? COLORS.inkMuted : '#8a7964',
        align: 'center',
        wordWrap: { width: CARD_WIDTH - 28 },
      })
      .setOrigin(0.5);
    container.add(metaText);

    const tag = createPill(this, 0, 102, 128, unlocked ? character.factTag : '未解锁', {
      fill: unlocked ? (character.factTag === '史实' ? 0xe7f0de : 0xf6e3ce) : 0xd9cab3,
      fontSize: 18,
      height: 34,
    });
    container.add(tag);

    const hitZone = this.add.zone(0, 0, CARD_WIDTH, CARD_HEIGHT).setInteractive({ useHandCursor: true });
    container.add(hitZone);
    hitZone.on('pointerup', () => {
      if (this.modalObjects.length > 0) {
        return;
      }
      if (!unlocked) {
        this.hintText.setText(`通关第 ${character.unlockLevel} 关后解锁 ${character.name} 的人物卡`);
        this.hintText.setColor(COLORS.matchInk);
        return;
      }
      this.openCharacterDetail(character);
    });
    return container;
  }

  private openCharacterDetail(character: CharacterConfig): void {
    this.closeModal();
    const centerX = GAME_WIDTH / 2;
    const overlay = this.add
      .rectangle(centerX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x1f130c, 0.72)
      .setDepth(200)
      .setInteractive();
    const panel = drawPanel(this, {
      x: 54,
      y: 128,
      width: 642,
      height: 1020,
      fill: COLORS.card,
      radius: 38,
      alpha: 0.99,
    }).setDepth(201);
    const items: Phaser.GameObjects.GameObject[] = [overlay, panel];

    const avatar = this.add.image(centerX, 250, character.id).setDisplaySize(176, 176).setDepth(202);
    const ring = this.add.circle(centerX, 250, 100, 0xffffff, 0.01).setStrokeStyle(5, COLORS.gold, 0.9).setDepth(202);
    items.push(ring, avatar);

    const addText = (
      y: number,
      text: string,
      size: number,
      color: string = COLORS.ink,
      style: 'normal' | 'bold' = 'normal',
      wrapWidth = 548,
    ): Phaser.GameObjects.Text => {
      const object = this.add
        .text(centerX, y, text, {
          fontFamily: FONT_FAMILY,
          fontSize: `${size}px`,
          fontStyle: style,
          color,
          align: 'center',
          wordWrap: { width: wrapWidth },
          lineSpacing: 7,
        })
        .setOrigin(0.5, 0)
        .setDepth(202);
      items.push(object);
      return object;
    };

    const name = addText(372, character.name, 46, COLORS.ink, 'bold');
    fitTextToBox(name, 46, 548, 58, 28);
    const meta = addText(436, `${character.dynasty} · ${character.role}`, 25, COLORS.inkMuted);
    fitTextToBox(meta, 25, 548, 38, 17);

    // 正文按实际渲染高度顺排，字号超界时自动缩小，确保不覆盖底部按钮。
    let cursorY = 480;
    const description = addText(cursorY, character.description, 23, COLORS.ink, 'normal', 540);
    fitTextToBox(description, 23, 540, 70, 17);
    cursorY += description.height + 12;

    const knowledgeLabel = addText(cursorY, '知识卡', 25, '#9c3a29', 'bold');
    fitTextToBox(knowledgeLabel, 25, 540, 34, 18);
    cursorY += knowledgeLabel.height + 4;

    const facts = character.facts.map((fact, index) => `${index + 1}. ${fact}`).join('\n');
    const factsText = addText(cursorY, facts, 22, COLORS.ink, 'normal', 540);
    fitTextToBox(factsText, 22, 540, 180, 17);
    cursorY += factsText.height + 12;

    if (character.notes) {
      const notes = addText(cursorY, `说明：${character.notes}`, 20, COLORS.inkMuted, 'normal', 540);
      fitTextToBox(notes, 20, 540, 72, 16);
      cursorY += notes.height + 10;
    }

    const source = addText(cursorY, `来源：${character.sourceLabel}`, 20, COLORS.inkMuted, 'normal', 540);
    fitTextToBox(source, 20, 540, 40, 16);
    cursorY += source.height + 8;

    const tag = addText(
      cursorY,
      `内容标签：${character.factTag}`,
      21,
      character.factTag === '史实' ? '#3f7446' : '#a35b25',
      'bold',
    );
    fitTextToBox(tag, 21, 540, 40, 16);

    const closeButton = createTextButton(this, {
      x: centerX,
      y: 1048,
      width: 360,
      height: 80,
      label: '关闭知识卡',
      fontSize: 30,
      variant: 'secondary',
      onClick: () => this.closeModal(),
    }).setDepth(202);
    items.push(closeButton);
    this.modalObjects = items;
  }

  private closeModal(): void {
    for (const object of this.modalObjects) {
      object.destroy();
    }
    this.modalObjects = [];
  }
}


