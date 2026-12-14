import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Shield, Volume2, VolumeX, Zap } from 'lucide-react';
import { soundEngine } from './game/audio';
import { KilatArenaEngine } from './game/engine';
import {
  DIFFICULTY_CONFIGS,
  Difficulty,
  GameState,
  HudSnapshot,
  PersistedStats,
} from './game/types';

const STORAGE_KEY = 'kilat_arena_stats_v1';

const DEFAULT_STATS: PersistedStats = {
  highScores: { santai: 0, normal: 0, kilat: 0 },
  bestCombo: 1,
  muted: false,
};

function loadStats(): PersistedStats {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATS;
    const parsed = JSON.parse(raw) as Partial<PersistedStats>;
    return {
      highScores: {
        santai: Number(parsed.highScores?.santai) || 0,
        normal: Number(parsed.highScores?.normal) || 0,
        kilat: Number(parsed.highScores?.kilat) || 0,
      },
      bestCombo: Math.max(1, Number(parsed.bestCombo) || 1),
      muted: Boolean(parsed.muted),
    };
  } catch {
    return DEFAULT_STATS;
  }
}

function saveStats(stats: PersistedStats): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

const INITIAL_HUD: HudSnapshot = {
  score: 0,
  highScore: 0,
  combo: 1,
  maxCombo: 1,
  lives: 3,
  maxLives: 3,
  dashReadyRatio: 1,
  dashReady: true,
  smashedCount: 0,
  coresCollected: 0,
  elapsedSeconds: 0,
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const arenaContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<KilatArenaEngine | null>(null);

  const [stats, setStats] = useState<PersistedStats>(() => loadStats());
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const [hud, setHud] = useState<HudSnapshot>(() => ({
    ...INITIAL_HUD,
    highScore: loadStats().highScores.normal,
  }));
  const [isNewRecord, setIsNewRecord] = useState(false);

  const difficultyRef = useRef<Difficulty>(difficulty);
  difficultyRef.current = difficulty;

  const statsRef = useRef<PersistedStats>(stats);
  statsRef.current = stats;

  // Sync mute state with Web Audio engine
  useEffect(() => {
    soundEngine.setMuted(stats.muted);
  }, [stats.muted]);

  const handleGameOver = useCallback((finalSnapshot: HudSnapshot) => {
    const activeDiff = difficultyRef.current;
    const currentStats = statsRef.current;
    const prevBest = currentStats.highScores[activeDiff] || 0;
    const beaten = finalSnapshot.score > prevBest;

    const updated: PersistedStats = {
      ...currentStats,
      highScores: {
        ...currentStats.highScores,
        [activeDiff]: Math.max(prevBest, finalSnapshot.score),
      },
      bestCombo: Math.max(currentStats.bestCombo, finalSnapshot.maxCombo),
    };

    saveStats(updated);
    setStats(updated);
    setIsNewRecord(beaten);
    setHud({
      ...finalSnapshot,
      highScore: updated.highScores[activeDiff],
    });
    setGameState('GAME_OVER');
  }, []);

  // Initialize Canvas Engine once and observe container resize
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = arenaContainerRef.current;
    if (!canvas || !container) return;

    const engine = new KilatArenaEngine(canvas, {
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
      },
      onGameOver: handleGameOver,
    });
    engineRef.current = engine;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        engine.resize(width, height);
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, [handleGameOver]);

  const startGame = useCallback(
    (chosenDifficulty: Difficulty = difficulty) => {
      const best = stats.highScores[chosenDifficulty] || 0;
      setIsNewRecord(false);
      setGameState('PLAYING');
      engineRef.current?.startNewGame(chosenDifficulty, best);
    },
    [difficulty, stats.highScores]
  );

  const togglePause = useCallback(() => {
    if (gameState === 'PLAYING') {
      engineRef.current?.setState('PAUSED');
      setGameState('PAUSED');
    } else if (gameState === 'PAUSED') {
      engineRef.current?.setState('PLAYING');
      setGameState('PLAYING');
    }
  }, [gameState]);

  const returnToMenu = useCallback(() => {
    engineRef.current?.setState('TITLE_MENU');
    setGameState('TITLE_MENU');
    setHud({
      ...INITIAL_HUD,
      highScore: stats.highScores[difficulty] || 0,
    });
  }, [difficulty, stats.highScores]);

  const toggleMute = useCallback(() => {
    setStats((prev) => {
      const next = { ...prev, muted: !prev.muted };
      saveStats(next);
      return next;
    });
  }, []);

  // Global keyboard shortcuts for Pause & quick restart
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (gameState === 'PLAYING' || gameState === 'PAUSED') {
          e.preventDefault();
          togglePause();
        }
      } else if (e.code === 'Enter' && gameState === 'GAME_OVER') {
        e.preventDefault();
        startGame(difficulty);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [difficulty, gameState, startGame, togglePause]);

  const currentBestForDifficulty = stats.highScores[difficulty] || 0;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#0F172A] text-slate-50 select-none">
      {/* Unobtrusive Top HUD Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/10 bg-[#0F172A] px-4 sm:px-6">
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-base sm:text-lg font-extrabold tracking-tight text-slate-50 whitespace-nowrap">
            Kilat Arena
          </span>
        </div>

        {/* Live Telemetry During Play / Pause */}
        {gameState === 'PLAYING' || gameState === 'PAUSED' ? (
          <div className="flex items-center gap-4 sm:gap-7 overflow-x-auto">
            <div className="flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Skor</span>
              <span className="font-mono-tabular text-base sm:text-lg font-bold text-slate-50">
                {hud.score.toLocaleString('id-ID')}
              </span>
            </div>

            <div className="flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Kombo</span>
              <span
                className={`font-mono-tabular text-sm sm:text-base font-bold ${
                  hud.combo >= 4 ? 'text-amber-400' : 'text-slate-200'
                }`}
              >
                x{hud.combo}
              </span>
            </div>

            <div
              className="flex items-center gap-1.5 whitespace-nowrap shrink-0"
              aria-label={`Perisai ${hud.lives} dari ${hud.maxLives}`}
            >
              <Shield className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="font-mono-tabular text-sm font-bold text-slate-100">
                {hud.lives}/{hud.maxLives}
              </span>
            </div>

            <div className="hidden md:flex items-center gap-2 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Dash</span>
              <div className="h-1.5 w-16 overflow-hidden rounded-sm bg-slate-800">
                <div
                  className={`h-full transition-transform duration-75 origin-left ${
                    hud.dashReady ? 'bg-emerald-400' : 'bg-slate-400'
                  }`}
                  style={{ transform: `scaleX(${hud.dashReadyRatio})` }}
                />
              </div>
              <span
                className={`font-mono-tabular text-xs font-semibold ${
                  hud.dashReady ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {hud.dashReady ? 'Siap' : `${Math.round(hud.dashReadyRatio * 100)}%`}
              </span>
            </div>

            <div className="hidden sm:flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Rekor</span>
              <span className="font-mono-tabular text-sm font-medium text-slate-300">
                {hud.highScore.toLocaleString('id-ID')}
              </span>
            </div>
          </div>
        ) : (
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 whitespace-nowrap">
            <span>Rekor ({DIFFICULTY_CONFIGS[difficulty].label}):</span>
            <span className="font-mono-tabular font-semibold text-slate-200">
              {currentBestForDifficulty.toLocaleString('id-ID')}
            </span>
          </div>
        )}

        {/* Functional Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={stats.muted ? 'Aktifkan suara' : 'Bisukan suara'}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-slate-800/70 px-3 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {stats.muted ? (
              <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{stats.muted ? 'Senyap' : 'Suara'}</span>
          </button>

          {(gameState === 'PLAYING' || gameState === 'PAUSED') && (
            <button
              type="button"
              onClick={togglePause}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-slate-800/70 px-3 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {gameState === 'PAUSED' ? (
                <>
                  <Play className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  <span>Lanjut</span>
                </>
              ) : (
                <>
                  <Pause className="h-4 w-4 text-slate-200" aria-hidden="true" />
                  <span>Jeda</span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Full-Viewport Arena */}
      <main ref={arenaContainerRef} className="relative flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className={`block h-full w-full ${gameState === 'PLAYING' ? 'cursor-crosshair' : 'cursor-default'}`}
        />

        {/* Ergonomic Dash Button for Touch & Quick Click During Play */}
        {gameState === 'PLAYING' && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              engineRef.current?.triggerDash();
            }}
            aria-label="Aktifkan Dash Kilat"
            className={`absolute right-5 bottom-5 flex h-14 items-center gap-2 rounded-xl border px-4 font-semibold shadow-lg transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 cursor-pointer ${
              hud.dashReady
                ? 'border-emerald-400/50 bg-emerald-500 text-slate-950'
                : 'border-white/10 bg-slate-800/85 text-slate-400'
            }`}
          >
            <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-sm whitespace-nowrap">
              {hud.dashReady ? 'Dash' : `${Math.round(hud.dashReadyRatio * 100)}%`}
            </span>
          </button>
        )}

        {/* TITLE MENU OVERLAY */}
        {gameState === 'TITLE_MENU' && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/55 p-4">
            <section className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#1E293B] p-6 sm:p-8 shadow-2xl">
              <div className="space-y-2">
                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50 [text-wrap:balance]">
                  Kilat Arena
                </h1>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                  Hindari proyektil merah, kumpulkan inti energi emas, dan gunakan dash untuk menghancurkan rintangan tanpa hambatan.
                </p>
              </div>

              {/* Difficulty Segmented Selector */}
              <div className="mt-6 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Tingkat Kecepatan</span>
                  <span className="font-mono-tabular text-slate-300">
                    Rekor: {currentBestForDifficulty.toLocaleString('id-ID')} · Kombo Terbaik: x{stats.bestCombo}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-900/80 p-1.5 border border-white/5">
                  {(['santai', 'normal', 'kilat'] as Difficulty[]).map((diffKey) => {
                    const cfg = DIFFICULTY_CONFIGS[diffKey];
                    const active = difficulty === diffKey;
                    return (
                      <button
                        key={diffKey}
                        type="button"
                        onClick={() => setDifficulty(diffKey)}
                        className={`h-10 rounded-lg px-3 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-slate-700 text-slate-50 shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {cfg.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-400">
                  {DIFFICULTY_CONFIGS[difficulty].description}
                </p>
              </div>

              {/* Clean 3-Column Control Breakdown (Whitespace + Hairline Dividers, No Nested Cards) */}
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-b border-white/10 py-5">
                <div>
                  <div className="text-xs font-semibold text-slate-200">1. Gerak Cepat</div>
                  <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                    Arahkan mouse, sentuh layar, atau tekan WASD / Panah.
                  </p>
                </div>
                <div className="sm:border-l sm:border-white/10 sm:pl-4">
                  <div className="text-xs font-semibold text-amber-400">2. Kumpul Inti</div>
                  <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                    Ambil berlian emas beruntun untuk gandakan kombo hingga x10.
                  </p>
                </div>
                <div className="sm:border-l sm:border-white/10 sm:pl-4">
                  <div className="text-xs font-semibold text-emerald-400">3. Dash Kilat</div>
                  <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                    Klik, Spasi, atau tombol Dash untuk menerobos dan menghancurkan musuh.
                  </p>
                </div>
              </div>

              <div className="mt-6 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => startGame(difficulty)}
                  className="inline-flex h-12 w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-amber-400 px-8 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Mulai Main</span>
                </button>
              </div>
            </section>
          </div>
        )}

        {/* PAUSE OVERLAY */}
        {gameState === 'PAUSED' && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/65 p-4">
            <section className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1E293B] p-6 shadow-2xl">
              <h2 className="text-2xl font-bold text-slate-50">Permainan Dijeda</h2>
              <p className="mt-1 text-sm text-slate-400">
                Tekan Esc atau tombol Lanjut untuk kembali ke arena.
              </p>

              <div className="mt-6 flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={togglePause}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-300 whitespace-nowrap cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Lanjut</span>
                </button>
                <button
                  type="button"
                  onClick={() => startGame(difficulty)}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-slate-800 px-5 text-sm font-semibold text-slate-100 transition-colors hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Ulangi</span>
                </button>
                <button
                  type="button"
                  onClick={returnToMenu}
                  className="inline-flex h-11 w-full items-center justify-center rounded-xl px-5 text-sm font-medium text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap cursor-pointer"
                >
                  Menu Utama
                </button>
              </div>
            </section>
          </div>
        )}

        {/* GAME OVER MODAL */}
        {gameState === 'GAME_OVER' && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 p-4">
            <section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1E293B] p-6 sm:p-7 shadow-2xl">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="text-2xl font-extrabold text-slate-50">Permainan Selesai</h2>
                {isNewRecord && (
                  <span className="text-xs font-bold text-amber-400 whitespace-nowrap">
                    Rekor Baru
                  </span>
                )}
              </div>

              <div className="mt-5 border-t border-b border-white/10 py-4 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-slate-400">Skor Akhir</span>
                  <span className="font-mono-tabular text-3xl font-bold text-amber-400">
                    {hud.score.toLocaleString('id-ID')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-y-2.5 gap-x-6 pt-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Rekor ({DIFFICULTY_CONFIGS[difficulty].label})</span>
                    <span className="font-mono-tabular font-semibold text-slate-200">
                      {hud.highScore.toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Kombo Maks</span>
                    <span className="font-mono-tabular font-semibold text-slate-200">
                      x{hud.maxCombo}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Inti Diambil</span>
                    <span className="font-mono-tabular font-semibold text-slate-200">
                      {hud.coresCollected}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Musuh Hancur</span>
                    <span className="font-mono-tabular font-semibold text-slate-200">
                      {hud.smashedCount}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => startGame(difficulty)}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-6 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-300 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Main Lagi</span>
                </button>
                <button
                  type="button"
                  onClick={returnToMenu}
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-white/10 bg-slate-800 px-5 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                >
                  Menu Utama
                </button>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
