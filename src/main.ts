import Phaser from 'phaser';
import './styles/global.css';
import { GAME_HEIGHT, GAME_WIDTH } from './config/gameConfig';
import { AchievementScene } from './scenes/AchievementScene';
import { BootScene } from './scenes/BootScene';
import { ChallengeScene } from './scenes/ChallengeScene';
import { DailyScene } from './scenes/DailyScene';
import { EncyclopediaScene } from './scenes/EncyclopediaScene';
import { GameScene } from './scenes/GameScene';
import { HomeScene } from './scenes/HomeScene';
import { LeaderboardScene } from './scenes/LeaderboardScene';
import { LevelScene } from './scenes/LevelScene';
import { PlatformScene } from './scenes/PlatformScene';
import { PrivacyScene } from './scenes/PrivacyScene';
import { ResultScene } from './scenes/ResultScene';
import { ShopScene } from './scenes/ShopScene';

const gameConfig: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-root',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: '#f9efd9',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
  },
  render: {
    antialias: true,
    pixelArt: false,
    roundPixels: true,
  },
  input: {
    activePointers: 1,
  },
  scene: [
    BootScene,
    HomeScene,
    LevelScene,
    GameScene,
    ResultScene,
    EncyclopediaScene,
    ShopScene,
    DailyScene,
    AchievementScene,
    ChallengeScene,
    LeaderboardScene,
    PlatformScene,
    PrivacyScene,
  ],
};

const game = new Phaser.Game(gameConfig);

if (import.meta.env.DEV) {
  (window as typeof window & { __HISTORY_MATCH_GAME__?: Phaser.Game }).__HISTORY_MATCH_GAME__ = game;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    game.destroy(true);
  });
}
