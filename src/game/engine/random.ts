export type RandomSource = () => number;

/** 可复现随机数生成器：相同种子生成完全一致的棋盘序列。 */
export function createSeededRandom(seed: number): RandomSource {
  let state = (Number.isFinite(seed) ? Math.floor(seed) : 1) >>> 0;
  if (state === 0) {
    state = 0x9e3779b9;
  }
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRandomSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

export function randomIndex(random: RandomSource, length: number): number {
  if (length <= 1) {
    return 0;
  }
  return Math.min(length - 1, Math.max(0, Math.floor(random() * length)));
}

export function shuffleArray<T>(items: readonly T[], random: RandomSource): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = randomIndex(random, index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}
