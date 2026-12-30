export type BoardGrid = string[][];

export interface BoardPosition {
  row: number;
  column: number;
}

export type SpecialKind = 'tiger_h' | 'tiger_v' | 'jade' | 'beacon';
export type ObstacleType = 'chain' | 'seal' | 'ice';
export type CollectibleId = 'bamboo' | 'coin' | 'scroll' | 'jade';
export type ItemId = 'hammer' | 'shuffle' | 'extra_moves';
export type LevelStatus = 'playing' | 'won' | 'lost';

export interface ObstacleState {
  type: ObstacleType;
  layers: number;
}

export interface EngineTile {
  uid: string;
  characterId: string;
  special: SpecialKind | null;
  collectible: CollectibleId | null;
  obstacle: ObstacleState | null;
}

export type EngineCell = EngineTile | null;
export type EngineBoard = EngineCell[][];

export interface CharacterConfig {
  id: string;
  name: string;
  dynasty: string;
  role: string;
  image: string;
  tileColor: string;
  description: string;
  unlockLevel: number;
  facts: string[];
  sourceLabel: string;
  factTag: '史实' | '史实与演义';
  notes?: string;
}

export interface LevelTargetConfig {
  characterId: string;
  count: number;
}

export interface ItemTargetConfig {
  itemId: CollectibleId;
  count: number;
}

export interface ObstacleConfig {
  type: ObstacleType;
  count: number;
}

export interface LevelConfig {
  levelId: number;
  chapterId: string;
  name: string;
  rows: number;
  cols: number;
  moves: number;
  targets: LevelTargetConfig[];
  itemTargets?: ItemTargetConfig[];
  obstacles?: ObstacleConfig[];
  boardPool?: string[];
  boardPoolSize?: number;
  combosEnabled?: boolean;
  isChallenge?: boolean;
  unlockAfterLevel?: number;
  tutorial?: string[];
  description?: string;
  rewardCoins?: number;
  twoStarMoves?: number;
  threeStarMoves?: number;
}

export interface ChapterConfig {
  id: string;
  name: string;
  levelIds: number[];
  unlockAfterLevel: number;
  themeColor: string;
  title: string;
  description: string;
  rewardCoins: number;
}

export interface CollectibleConfig {
  id: CollectibleId;
  name: string;
  glyph: string;
  description: string;
}

export interface ItemConfig {
  id: ItemId;
  name: string;
  price: number;
  maxStack: number;
  glyph: string;
  description: string;
}

export interface DailyTaskConfig {
  id: 'clear_levels' | 'eliminate_characters' | 'locks_or_chains';
  description: string;
  target: number;
  rewardCoins: number;
}

export type AchievementMetric =
  | 'clearedLevels'
  | 'totalStars'
  | 'unlockedCharacters'
  | 'locksBroken'
  | 'maxChain'
  | 'challengeCleared';

export interface AchievementConfig {
  id: string;
  name: string;
  description: string;
  metric: AchievementMetric;
  target: number;
  rewardCoins: number;
  rewardItem?: ItemId;
  rewardItemCount?: number;
}

export interface LevelRecord {
  bestScore: number;
  completed: boolean;
  bestStars: number;
}

export interface TargetProgress {
  characterId: string;
  required: number;
  collected: number;
  completed: boolean;
}

export interface CollectibleProgress {
  itemId: CollectibleId;
  required: number;
  collected: number;
  completed: boolean;
}
