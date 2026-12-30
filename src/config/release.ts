import { CHAPTERS, CHARACTERS, MAIN_LEVELS } from './index';

/** 当前对外可玩的阶段边界，通过阶段提升逐步开放内容。 */
export const RELEASE = {
  stage: 'V2.0',
  label: 'V2.0 小游戏平台版',
  mainLevelLimit: 40,
  chapterLimit: 8,
  characterLimit: 14,
  challengesEnabled: true,
  economyEnabled: true,
  platformEnabled: true,
} as const;

export const ACTIVE_MAIN_LEVELS = MAIN_LEVELS.filter(
  (level) => level.levelId <= RELEASE.mainLevelLimit,
);
export const ACTIVE_CHAPTERS = CHAPTERS.slice(0, RELEASE.chapterLimit);
export const ACTIVE_CHARACTERS = CHARACTERS.slice(0, RELEASE.characterLimit);
