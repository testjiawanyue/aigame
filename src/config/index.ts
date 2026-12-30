import achievementsData from './achievements.json';
import chaptersData from './chapters.json';
import charactersData from './characters.json';
import collectiblesData from './collectibles.json';
import dailyTasksData from './dailyTasks.json';
import itemsData from './items.json';
import levelsData from './levels.json';
import type {
  AchievementConfig,
  ChapterConfig,
  CharacterConfig,
  CollectibleConfig,
  DailyTaskConfig,
  ItemConfig,
  LevelConfig,
} from '../types/game';

export const CHARACTERS = charactersData.characters as CharacterConfig[];
export const CHAPTERS = chaptersData.chapters as ChapterConfig[];
export const ALL_LEVELS = levelsData.levels as LevelConfig[];
export const MAIN_LEVELS = ALL_LEVELS.filter((level) => !level.isChallenge);
export const CHALLENGE_LEVELS = ALL_LEVELS.filter((level) => level.isChallenge === true);
export const LEVELS = MAIN_LEVELS;
export const COLLECTIBLES = collectiblesData.collectibles as CollectibleConfig[];
export const ITEMS = itemsData.items as ItemConfig[];
export const DAILY_TASKS = dailyTasksData.tasks as DailyTaskConfig[];
export const ACHIEVEMENTS = achievementsData.achievements as AchievementConfig[];

export const V0_1_CHARACTER_IDS = [
  'qin_shihuang',
  'han_wudi',
  'cao_cao',
  'zhuge_liang',
  'li_bai',
  'wu_zetian',
] as const;

export const V1_CHARACTER_IDS = CHARACTERS.slice(0, 8).map((character) => character.id);
export const ALL_CHARACTER_IDS = CHARACTERS.map((character) => character.id);
export const CHARACTER_IDS: readonly string[] = V0_1_CHARACTER_IDS;
export const DEFAULT_BOARD_POOL_ORDER: readonly string[] = V1_CHARACTER_IDS;

export const CHARACTER_MAP: ReadonlyMap<string, CharacterConfig> = new Map(
  CHARACTERS.map((character) => [character.id, character]),
);
export const CHAPTER_MAP: ReadonlyMap<string, ChapterConfig> = new Map(
  CHAPTERS.map((chapter) => [chapter.id, chapter]),
);
export const LEVEL_MAP: ReadonlyMap<number, LevelConfig> = new Map(
  ALL_LEVELS.map((level) => [level.levelId, level]),
);
export const COLLECTIBLE_MAP: ReadonlyMap<string, CollectibleConfig> = new Map(
  COLLECTIBLES.map((item) => [item.id, item]),
);
export const ITEM_MAP: ReadonlyMap<string, ItemConfig> = new Map(
  ITEMS.map((item) => [item.id, item]),
);
export const ACHIEVEMENT_MAP: ReadonlyMap<string, AchievementConfig> = new Map(
  ACHIEVEMENTS.map((achievement) => [achievement.id, achievement]),
);

export function getCharacterConfig(characterId: string): CharacterConfig {
  const character = CHARACTER_MAP.get(characterId);
  if (!character) {
    throw new Error(`未找到人物配置: ${characterId}`);
  }
  return character;
}

export function getLevelConfig(levelId: number): LevelConfig {
  const level = LEVEL_MAP.get(levelId);
  if (!level) {
    throw new Error(`未找到关卡配置: ${levelId}`);
  }
  return level;
}

export function getChapterConfig(chapterId: string): ChapterConfig {
  const chapter = CHAPTER_MAP.get(chapterId);
  if (!chapter) {
    throw new Error(`未找到章节配置: ${chapterId}`);
  }
  return chapter;
}

export function getCollectibleConfig(itemId: string): CollectibleConfig {
  const item = COLLECTIBLE_MAP.get(itemId);
  if (!item) {
    throw new Error(`未找到收集物配置: ${itemId}`);
  }
  return item;
}

export function getItemConfig(itemId: string): ItemConfig {
  const item = ITEM_MAP.get(itemId);
  if (!item) {
    throw new Error(`未找到道具配置: ${itemId}`);
  }
  return item;
}

/**
 * 按需求文档的确定性规则解析关卡生成池：
 * 优先放入本关目标人物，再按 V1.0 八位人物顺序补足。
 * 31～40 关已显式配置 boardPool，不允许自动扩展为全部人物。
 */
export function resolveLevelBoardPool(level: LevelConfig): string[] {
  if (level.boardPool && level.boardPool.length > 0) {
    return [...level.boardPool];
  }

  const size = level.boardPoolSize ?? Math.min(8, Math.max(3, level.targets.length));
  const pool: string[] = [];
  for (const target of level.targets) {
    if (!pool.includes(target.characterId)) {
      pool.push(target.characterId);
    }
  }
  for (const characterId of DEFAULT_BOARD_POOL_ORDER) {
    if (pool.length >= size) {
      break;
    }
    if (!pool.includes(characterId)) {
      pool.push(characterId);
    }
  }
  return pool.slice(0, size);
}
