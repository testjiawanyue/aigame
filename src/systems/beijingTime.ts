const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 统一使用北京时间日期键，供每日任务与激励广告次数刷新共用。 */
export function getBeijingDateKey(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + BEIJING_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
