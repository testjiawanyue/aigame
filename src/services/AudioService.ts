import { progressManager } from '../game/GameContext';

type ToneKind = 'select' | 'invalid' | 'match' | 'special' | 'win' | 'lose' | 'shuffle';

const TONES: Record<ToneKind, { frequency: number; duration: number; delay?: number }[]> = {
  select: [{ frequency: 520, duration: 0.045 }],
  invalid: [{ frequency: 180, duration: 0.08 }],
  match: [{ frequency: 660, duration: 0.06 }, { frequency: 780, duration: 0.06, delay: 0.055 }],
  special: [{ frequency: 880, duration: 0.09 }, { frequency: 1040, duration: 0.1, delay: 0.085 }],
  shuffle: [{ frequency: 420, duration: 0.06 }, { frequency: 560, duration: 0.06, delay: 0.055 }],
  win: [{ frequency: 660, duration: 0.09 }, { frequency: 820, duration: 0.09, delay: 0.09 }, { frequency: 980, duration: 0.14, delay: 0.18 }],
  lose: [{ frequency: 320, duration: 0.16 }, { frequency: 220, duration: 0.2, delay: 0.14 }],
};

/** 轻量 WebAudio 提示音，不依赖外部音频资源，并遵守音效开关。 */
export function playTone(kind: ToneKind): void {
  if (!progressManager.soundEnabled || typeof window === 'undefined') {
    return;
  }
  const AudioContextClass =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) {
    return;
  }
  try {
    const context = new AudioContextClass();
    for (const tone of TONES[kind]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + (tone.delay ?? 0);
      oscillator.type = 'sine';
      oscillator.frequency.value = tone.frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + tone.duration + 0.02);
    }
    window.setTimeout(() => {
      void context.close().catch(() => undefined);
    }, 500);
  } catch {
    // 浏览器音频策略或设备不支持时保持静默。
  }
}
