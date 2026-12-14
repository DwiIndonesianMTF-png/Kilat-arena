export type GameState = 'TITLE_MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

export type Difficulty = 'santai' | 'normal' | 'kilat';

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  description: string;
  baseSpeed: number;
  spawnInterval: number;
  maxHazards: number;
  dashCooldown: number;
}

export const DIFFICULTY_CONFIGS: Record<Difficulty, DifficultyConfig> = {
  santai: {
    id: 'santai',
    label: 'Santai',
    description: 'Kecepatan bertahap, cocok untuk pemanasan.',
    baseSpeed: 155,
    spawnInterval: 1.45,
    maxHazards: 18,
    dashCooldown: 1.4,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    description: 'Tempo seimbang antara menghindar dan dash.',
    baseSpeed: 210,
    spawnInterval: 1.1,
    maxHazards: 26,
    dashCooldown: 1.6,
  },
  kilat: {
    id: 'kilat',
    label: 'Kilat',
    description: 'Refleks cepat dengan kepadatan rintangan tinggi.',
    baseSpeed: 270,
    spawnInterval: 0.82,
    maxHazards: 36,
    dashCooldown: 1.75,
  },
};

export interface HudSnapshot {
  score: number;
  highScore: number;
  combo: number;
  maxCombo: number;
  lives: number;
  maxLives: number;
  dashReadyRatio: number; // 0 to 1
  dashReady: boolean;
  smashedCount: number;
  coresCollected: number;
  elapsedSeconds: number;
}

export interface PersistedStats {
  highScores: Record<Difficulty, number>;
  bestCombo: number;
  muted: boolean;
}
