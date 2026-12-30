import type { GameEngine } from './engine/GameEngine';

let activeEngine: GameEngine | null = null;

/** 在失败结算与复活继续之间保留同一局内存状态，退出关卡即丢弃。 */
export const activeRunStore = {
  set(engine: GameEngine): void {
    activeEngine = engine;
  },
  get(): GameEngine | null {
    return activeEngine;
  },
  clear(): void {
    activeEngine = null;
  },
};
