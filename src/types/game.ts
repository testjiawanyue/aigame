export type BoardGrid = string[][];

export interface BoardPosition {
  row: number;
  column: number;
}

export interface CharacterConfig {
  id: string;
  name: string;
  dynasty: string;
  role: string;
  image: string;
  description: string;
}

export interface LevelTargetConfig {
  characterId: string;
  count: number;
}

export interface LevelConfig {
  levelId: number;
  name: string;
  rows: number;
  cols: number;
  moves: number;
  targets: LevelTargetConfig[];
}