import {
  ACHIEVEMENTS,
  ALL_LEVELS,
  CHAPTERS,
  CHARACTERS,
  CHALLENGE_LEVELS,
  COLLECTIBLES,
  DAILY_TASKS,
  ITEMS,
  MAIN_LEVELS,
  resolveLevelBoardPool,
} from './index';
import type { LevelConfig } from '../types/game';

export interface ConfigValidationIssue {
  path: string;
  message: string;
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function validateLevel(level: LevelConfig, issues: ConfigValidationIssue[]): void {
  const prefix = `关卡 ${level.levelId}`;
  if (!Number.isInteger(level.levelId) || level.levelId < 1) {
    issues.push({ path: prefix, message: '关卡编号必须为正整数' });
  }
  if (!level.chapterId) {
    issues.push({ path: prefix, message: '缺少章节编号' });
  }
  if (level.rows < 3 || level.rows > 8 || level.cols < 3 || level.cols > 8) {
    issues.push({ path: prefix, message: '棋盘尺寸必须在 3～8 之间' });
  }
  if (!isPositiveInteger(level.moves)) {
    issues.push({ path: prefix, message: '步数必须为正整数' });
  }
  if (!Array.isArray(level.targets) || level.targets.length === 0) {
    issues.push({ path: prefix, message: '至少需要一个通关目标' });
  }

  const targetIds = new Set<string>();
  for (const target of level.targets) {
    if (targetIds.has(target.characterId)) {
      issues.push({ path: prefix, message: `人物目标重复: ${target.characterId}` });
    }
    targetIds.add(target.characterId);
    if (!isPositiveInteger(target.count)) {
      issues.push({ path: prefix, message: `人物目标数量非法: ${target.characterId}` });
    }
  }

  const pool = resolveLevelBoardPool(level);
  if (pool.length < 3 || pool.length > 8) {
    issues.push({ path: prefix, message: `生成池人数必须为 3～8，当前为 ${pool.length}` });
  }
  if (level.boardPoolSize !== undefined && level.boardPoolSize !== pool.length) {
    issues.push({ path: prefix, message: 'boardPoolSize 与实际生成池人数不一致' });
  }
  if (new Set(pool).size !== pool.length) {
    issues.push({ path: prefix, message: '生成池人物不能重复' });
  }
  for (const targetId of targetIds) {
    if (!pool.includes(targetId)) {
      issues.push({ path: prefix, message: `生成池缺少目标人物: ${targetId}` });
    }
  }

  const collectibleTotal = (level.itemTargets ?? []).reduce((sum, target) => sum + target.count, 0);
  const obstacleTotal = (level.obstacles ?? []).reduce((sum, obstacle) => sum + obstacle.count, 0);
  const cellCount = level.rows * level.cols;
  if (collectibleTotal > cellCount) {
    issues.push({ path: prefix, message: '收集物总数超过棋盘格数' });
  }
  if (obstacleTotal + collectibleTotal > cellCount) {
    issues.push({ path: prefix, message: '障碍和收集物总数超过棋盘格数' });
  }
  for (const target of level.itemTargets ?? []) {
    if (!isPositiveInteger(target.count)) {
      issues.push({ path: prefix, message: `收集物目标数量非法: ${target.itemId}` });
    }
  }
  for (const obstacle of level.obstacles ?? []) {
    if (!Number.isInteger(obstacle.count) || obstacle.count < 0) {
      issues.push({ path: prefix, message: `障碍数量非法: ${obstacle.type}` });
    }
  }

  if (level.levelId >= 31 && level.levelId <= 40) {
    if (!level.boardPool || level.boardPool.length === 0) {
      issues.push({ path: prefix, message: 'V2.0 新增关卡必须显式配置生成池' });
    }
    if (pool.length !== 7 && pool.length !== 8) {
      issues.push({ path: prefix, message: 'V2.0 新增关卡生成池人数必须为 7 或 8' });
    }
  }

  if (level.isChallenge) {
    if (!isPositiveInteger(level.unlockAfterLevel ?? 0)) {
      issues.push({ path: prefix, message: '挑战关缺少有效解锁条件' });
    }
    if (level.rewardCoins !== 100) {
      issues.push({ path: prefix, message: '挑战关首次通关奖励必须为 100 金币' });
    }
  }
}

export function validateGameConfig(): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = [];

  if (CHARACTERS.length !== 14) {
    issues.push({ path: '人物配置', message: `期望 14 位人物，实际 ${CHARACTERS.length} 位` });
  }
  const characterIds = new Set<string>();
  const tileColors = new Set<string>();
  for (const character of CHARACTERS) {
    if (characterIds.has(character.id)) {
      issues.push({ path: '人物配置', message: `人物编号重复: ${character.id}` });
    }
    characterIds.add(character.id);
    if (!character.name || !character.dynasty || !character.role) {
      issues.push({ path: `人物 ${character.id}`, message: '姓名、朝代和身份不能为空' });
    }
    if (!character.facts.some((fact) => fact.trim().length > 0)) {
      issues.push({ path: `人物 ${character.id}`, message: '知识卡至少需要一条内容' });
    }
    if (!character.sourceLabel || !character.factTag) {
      issues.push({ path: `人物 ${character.id}`, message: '知识卡缺少来源或内容标签' });
    }
    if (!/^#[0-9a-f]{6}$/i.test(character.tileColor)) {
      issues.push({ path: `人物 ${character.id}`, message: '棋子识别色必须为 6 位十六进制颜色' });
    } else {
      const normalizedTileColor = character.tileColor.toLowerCase();
      if (tileColors.has(normalizedTileColor)) {
        issues.push({ path: `人物 ${character.id}`, message: '棋子识别色不能与其他人物重复' });
      }
      tileColors.add(normalizedTileColor);
    }
  }

  const levelIds = new Set<number>();
  for (const level of ALL_LEVELS) {
    if (levelIds.has(level.levelId)) {
      issues.push({ path: `关卡 ${level.levelId}`, message: '关卡编号重复' });
    }
    levelIds.add(level.levelId);
    validateLevel(level, issues);
  }
  if (MAIN_LEVELS.length !== 40) {
    issues.push({ path: '关卡配置', message: `期望 40 个主线关卡，实际 ${MAIN_LEVELS.length} 个` });
  }
  if (CHALLENGE_LEVELS.length !== 6) {
    issues.push({ path: '挑战关配置', message: `期望 6 个挑战关，实际 ${CHALLENGE_LEVELS.length} 个` });
  }
  if (CHAPTERS.length !== 8) {
    issues.push({ path: '章节配置', message: `期望 8 个章节，实际 ${CHAPTERS.length} 个` });
  }
  for (const level of MAIN_LEVELS) {
    for (const target of level.targets) {
      if (!characterIds.has(target.characterId)) {
        issues.push({ path: `关卡 ${level.levelId}`, message: `目标人物不存在: ${target.characterId}` });
      }
    }
  }

  const chapterIds = new Set<string>();
  const chapterLevelIds = new Set<number>();
  for (const chapter of CHAPTERS) {
    if (chapterIds.has(chapter.id)) {
      issues.push({ path: '章节配置', message: `章节编号重复: ${chapter.id}` });
    }
    chapterIds.add(chapter.id);
    if (!Array.isArray(chapter.levelIds) || chapter.levelIds.length === 0) {
      issues.push({ path: `章节 ${chapter.id}`, message: '章节至少需要一个关卡' });
    }
    for (let index = 0; index < chapter.levelIds.length; index += 1) {
      const levelId = chapter.levelIds[index];
      if (chapterLevelIds.has(levelId)) {
        issues.push({ path: `章节 ${chapter.id}`, message: `关卡 ${levelId} 被多个章节引用` });
      }
      chapterLevelIds.add(levelId);
      if (index > 0 && levelId !== chapter.levelIds[index - 1] + 1) {
        issues.push({ path: `章节 ${chapter.id}`, message: '关卡编号必须连续' });
      }
      const level = ALL_LEVELS.find((item) => item.levelId === levelId);
      if (!level) {
        issues.push({ path: `章节 ${chapter.id}`, message: `关卡 ${levelId} 不存在` });
      } else if (level.chapterId !== chapter.id) {
        issues.push({ path: `章节 ${chapter.id}`, message: `关卡 ${levelId} 的章节归属不一致` });
      }
    }
    if (chapter.unlockAfterLevel > 0 && !levelIds.has(chapter.unlockAfterLevel)) {
      issues.push({ path: `章节 ${chapter.id}`, message: '章节解锁前置关卡不存在' });
    }
  }
  for (const level of MAIN_LEVELS) {
    if (!chapterIds.has(level.chapterId)) {
      issues.push({ path: `关卡 ${level.levelId}`, message: `未知章节: ${level.chapterId}` });
    }
  }
  for (const level of CHALLENGE_LEVELS) {
    if (!levelIds.has(level.unlockAfterLevel ?? 0)) {
      issues.push({ path: `挑战关 ${level.levelId}`, message: '解锁前置关卡不存在' });
    }
  }

  const collectibleIds = new Set(COLLECTIBLES.map((item) => item.id));
  for (const level of ALL_LEVELS) {
    for (const target of level.itemTargets ?? []) {
      if (!collectibleIds.has(target.itemId)) {
        issues.push({ path: `关卡 ${level.levelId}`, message: `未知收集物: ${target.itemId}` });
      }
    }
  }

  const itemIds = new Set(ITEMS.map((item) => item.id));
  if (itemIds.size !== 3) {
    issues.push({ path: '道具配置', message: 'V1.5 必须恰好配置 3 种道具' });
  }
  for (const item of ITEMS) {
    if (!isPositiveInteger(item.price) || item.maxStack !== 9) {
      issues.push({ path: `道具 ${item.id}`, message: '价格应为正整数，背包上限应为 9' });
    }
  }

  if (DAILY_TASKS.length !== 3 || DAILY_TASKS.some((task) => task.rewardCoins !== 50)) {
    issues.push({ path: '每日任务', message: '每日任务应为 3 项，单项奖励均为 50 金币' });
  }
  if (ACHIEVEMENTS.length !== 8) {
    issues.push({ path: '成就配置', message: `期望 8 个成就，实际 ${ACHIEVEMENTS.length} 个` });
  }
  const achievementIds = new Set<string>();
  for (const achievement of ACHIEVEMENTS) {
    if (achievementIds.has(achievement.id)) {
      issues.push({ path: '成就配置', message: `成就编号重复: ${achievement.id}` });
    }
    achievementIds.add(achievement.id);
    if (!isPositiveInteger(achievement.target) || !isPositiveInteger(achievement.rewardCoins)) {
      issues.push({ path: `成就 ${achievement.id}`, message: '目标与奖励必须为正整数' });
    }
  }

  return issues;
}

export function assertConfigValid(): void {
  const issues = validateGameConfig();
  if (issues.length > 0) {
    throw new Error(`配置校验失败：\n${issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n')}`);
  }
}
