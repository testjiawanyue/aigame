import charactersData from './characters.json';
import levelsData from './levels.json';
import type { CharacterConfig, LevelConfig } from '../types/game';

export const CHARACTERS: readonly CharacterConfig[] = charactersData.characters;
export const LEVELS: readonly LevelConfig[] = levelsData.levels;

export const CHARACTER_MAP: ReadonlyMap<string, CharacterConfig> = new Map(
  CHARACTERS.map((character) => [character.id, character]),
);

export const CHARACTER_IDS: readonly string[] = CHARACTERS.map((character) => character.id);

export function getCharacterConfig(characterId: string): CharacterConfig {
  const character = CHARACTER_MAP.get(characterId);
  if (!character) {
    throw new Error(`未找到人物配置: ${characterId}`);
  }
  return character;
}

export function getLevelConfig(levelId: number): LevelConfig {
  const level = LEVELS.find((item) => item.levelId === levelId);
  if (!level) {
    throw new Error(`未找到关卡配置: ${levelId}`);
  }
  return level;
}