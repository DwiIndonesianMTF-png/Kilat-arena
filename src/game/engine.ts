import { soundEngine } from './audio';
import {
  DIFFICULTY_CONFIGS,
  Difficulty,
  GameState,
  HudSnapshot,
} from './types';

type HazardKind = 'dart' | 'spinner' | 'heavy';

interface Hazard {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  spin: number;
  kind: HazardKind;
  telegraph: number; // > 0 means warning at edge before moving in
}

interface Core {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  pulse: number;
  isShield: boolean;
  ttl: number;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingLabel {
  active: boolean;
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
  text: string;
  color: string;
}

interface Shockwave {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface TrailPoint {
  x: number;
  y: number;
  angle: number;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onGameOver: (snapshot: HudSnapshot) => void;
}

const HAZARD_POOL_SIZE = 48;
const CORE_POOL_SIZE = 12;
const PARTICLE_POOL_SIZE = 140;
const LABEL_POOL_SIZE = 24;
const SHOCKWAVE_POOL_SIZE = 8;
const TRAIL_LENGTH = 12;

export class KilatArenaEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private gridCanvas: HTMLCanvasElement;
  private callbacks: EngineCallbacks;

  private width = 800;
  private height = 600;
  private dpr = 1;

  private state: GameState = 'TITLE_MENU';
  private difficulty: Difficulty = 'normal';
  private highScore = 0;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private hudSyncAccumulator = 0;
  private reducedMotion = false;

  // Player state
  private px = 400;
  private py = 300;
  private pvx = 0;
  private pvy = 0;
  private pAngle = -Math.PI / 2;
  private readonly pRadius = 13;
  private lives = 3;
  private readonly maxLives = 3;
  private invulnTimer = 0;

  // Dash state
  private dashTimer = 0;
  private dashCooldownTimer = 0;
  private dashDirX = 0;
  private dashDirY = -1;

  // Score & combo state
  private score = 0;
  private combo = 1;
  private maxCombo = 1;
  private comboTimer = 0;
  private readonly comboWindow = 3.6;
  private smashedCount = 0;
  private coresCollected = 0;
  private elapsedSeconds = 0;
  private spawnTimer = 0;
  private shieldSpawnCooldown = 14;
  private shakeTimer = 0;
  private shakeMagnitude = 0;

  // Input state
  private inputMode: 'pointer' | 'keyboard' = 'pointer';
  private pointerX = 400;
  private pointerY = 300;
  private pointerActive = false;
  private keys = new Set<string>();

  // Pre-allocated pools (zero runtime GC churn)
  private hazards: Hazard[] = [];
  private cores: Core[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];
  private shockwaves: Shockwave[] = [];
  private trail: TrailPoint[] = [];
  private trailHead = 0;
  private trailCount = 0;

  constructor(canvas: HTMLCanvasElement, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('2D Canvas context not available');
    }
    this.ctx = context;
    this.gridCanvas = document.createElement('canvas');
    this.callbacks = callbacks;

    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    this.allocatePools();
    this.bindInputs();
    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
    this.startLoop();
  }

  private allocatePools(): void {
    for (let i = 0; i < HAZARD_POOL_SIZE; i++) {
      this.hazards.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        radius: 12,
        angle: 0,
        spin: 0,
        kind: 'dart',
        telegraph: 0,
      });
    }
    for (let i = 0; i < CORE_POOL_SIZE; i++) {
      this.cores.push({
        active: false,
        x: 0,
        y: 0,
        radius: 10,
        pulse: 0,
        isShield: false,
        ttl: 0,
      });
    }
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 3,
        life: 0,
        maxLife: 0.4,
        color: '#F59E0B',
      });
    }
    for (let i = 0; i < LABEL_POOL_SIZE; i++) {
      this.labels.push({
        active: false,
        x: 0,
        y: 0,
        vy: -36,
        life: 0,
        maxLife: 0.7,
        text: '',
        color: '#F8FAFC',
      });
    }
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      this.shockwaves.push({
        active: false,
        x: 0,
        y: 0,
        radius: 10,
        maxRadius: 90,
        life: 0,
        maxLife: 0.28,
        color: '#10B981',
      });
    }
    for (let i = 0; i < TRAIL_LENGTH; i++) {
      this.trail.push({ x: 0, y: 0, angle: 0 });
    }
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(320, Math.floor(width));
    const safeH = Math.max(320, Math.floor(height));
    // Cap DPR at 2 for razor-sharp rendering without excessive fill-rate on 3x/4x mobile screens
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = safeW;
    this.height = safeH;

    this.canvas.width = Math.floor(safeW * this.dpr);
    this.canvas.height = Math.floor(safeH * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Clamp player inside bounds after resize
    this.px = Math.max(24, Math.min(this.width - 24, this.px));
    this.py = Math.max(24, Math.min(this.height - 24, this.py));
    if (!this.pointerActive) {
      this.pointerX = this.px;
      this.pointerY = this.py;
    }

    this.buildStaticGridCache();
  }

  private buildStaticGridCache(): void {
    this.gridCanvas.width = this.canvas.width;
    this.gridCanvas.height = this.canvas.height;
    const gctx = this.gridCanvas.getContext('2d');
    if (!gctx) return;

    gctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 60% Neutral Slate Arena Surface
    gctx.fillStyle = '#0F172A';
    gctx.fillRect(0, 0, this.width, this.height);

    // Subtle crisp architectural grid (single batched path for max efficiency)
    const step = 48;
    gctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    gctx.lineWidth = 1;
    gctx.beginPath();
    for (let x = step; x < this.width; x += step) {
      gctx.moveTo(x + 0.5, 0);
      gctx.lineTo(x + 0.5, this.height);
    }
    for (let y = step; y < this.height; y += step) {
      gctx.moveTo(0, y + 0.5);
      gctx.lineTo(this.width, y + 0.5);
    }
    gctx.stroke();

    // Subtle arena perimeter hairline
    gctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    gctx.lineWidth = 1;
    gctx.strokeRect(12.5, 12.5, this.width - 25, this.height - 25);
  }

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerX = e.clientX - rect.left;
    this.pointerY = e.clientY - rect.top;
    this.pointerActive = true;
    this.inputMode = 'pointer';
  };

  private handlePointerDown = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerX = e.clientX - rect.left;
    this.pointerY = e.clientY - rect.top;
    this.pointerActive = true;
    this.inputMode = 'pointer';

    soundEngine.unlock();

    // On mouse, clicking directly triggers Dash Kilat toward cursor
    if (this.state === 'PLAYING' && e.pointerType === 'mouse' && e.button === 0) {
      this.triggerDash();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      this.keys.add(code);
      this.inputMode = 'keyboard';
    }

    if (this.state === 'PLAYING') {
      if (code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyE') {
        soundEngine.unlock();
        this.triggerDash();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private bindInputs(): void {
    this.canvas.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
  }

  public setState(newState: GameState): void {
    this.state = newState;
    if (newState === 'PLAYING') {
      this.lastTimestamp = performance.now();
    }
    this.emitHud();
  }

  public startNewGame(difficulty: Difficulty, savedHighScore: number): void {
    this.difficulty = difficulty;
    this.highScore = savedHighScore;
    soundEngine.unlock();

    this.px = this.width / 2;
    this.py = this.height / 2;
    this.pvx = 0;
    this.pvy = 0;
    this.pAngle = -Math.PI / 2;
    this.pointerX = this.px;
    this.pointerY = this.py;

    this.lives = this.maxLives;
    this.invulnTimer = 0.8;
    this.dashTimer = 0;
    this.dashCooldownTimer = 0;
    this.score = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.comboTimer = 0;
    this.smashedCount = 0;
    this.coresCollected = 0;
    this.elapsedSeconds = 0;
    this.spawnTimer = 0.25;
    this.shieldSpawnCooldown = 14;
    this.shakeTimer = 0;
    this.trailHead = 0;
    this.trailCount = 0;

    for (let i = 0; i < HAZARD_POOL_SIZE; i++) this.hazards[i].active = false;
    for (let i = 0; i < CORE_POOL_SIZE; i++) this.cores[i].active = false;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) this.particles[i].active = false;
    for (let i = 0; i < LABEL_POOL_SIZE; i++) this.labels[i].active = false;
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) this.shockwaves[i].active = false;

    // Spawn 2 initial energy cores right away so player has immediate direction
    this.spawnCore(false);
    this.spawnCore(false);

    this.state = 'PLAYING';
    this.lastTimestamp = performance.now();
    this.emitHud();
  }

  public triggerDash(): void {
    if (this.state !== 'PLAYING') return;
    if (this.dashCooldownTimer > 0 || this.dashTimer > 0) return;

    const cfg = DIFFICULTY_CONFIGS[this.difficulty];
    let dx = Math.cos(this.pAngle);
    let dy = Math.sin(this.pAngle);

    if (this.inputMode === 'pointer') {
      const vx = this.pointerX - this.px;
      const vy = this.pointerY - this.py;
      const dist = Math.hypot(vx, vy);
      if (dist > 6) {
        dx = vx / dist;
        dy = vy / dist;
        this.pAngle = Math.atan2(dy, dx);
      }
    } else {
      const kdx = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
                  (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const kdy = (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) -
                  (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);
      const kdist = Math.hypot(kdx, kdy);
      if (kdist > 0) {
        dx = kdx / kdist;
        dy = kdy / kdist;
        this.pAngle = Math.atan2(dy, dx);
      }
    }

    this.dashDirX = dx;
    this.dashDirY = dy;
    this.dashTimer = 0.18;
    this.dashCooldownTimer = cfg.dashCooldown;

    this.spawnShockwave(this.px, this.py, 78, '#10B981');
    this.spawnBurst(this.px, this.py, 10, '#10B981', 180);
    soundEngine.playDash();
    this.emitHud();
  }

  private startLoop(): void {
    const tick = (now: number) => {
      const rawDt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;
      // Clamp dt to max 40ms so tab switches or frame hiccups never cause tunneling
      const dt = Math.min(Math.max(rawDt, 0.001), 0.04);

      if (this.state === 'PLAYING') {
        this.update(dt);
      } else if (this.state === 'TITLE_MENU') {
        this.updateAttractBackground(dt);
      }

      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(tick);
  }

  private updateAttractBackground(dt: number): void {
    // Gentle ambient core pulse on title menu without spawning hazards
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) p.active = false;
    }
  }

  private update(dt: number): void {
    const cfg = DIFFICULTY_CONFIGS[this.difficulty];
    this.elapsedSeconds += dt;

    // Score ticks subtly with survival time (+10/sec)
    const prevIntScore = Math.floor(this.score);
    this.score += 12 * dt;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dt);

    const prevDashReady = this.dashCooldownTimer <= 0;
    if (this.dashCooldownTimer > 0) {
      this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    }
    const nowDashReady = this.dashCooldownTimer <= 0;

    if (this.combo > 1) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.emitHud();
      }
    }

    // Player movement
    if (this.dashTimer > 0) {
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      const dashSpeed = 940;
      this.px += this.dashDirX * dashSpeed * dt;
      this.py += this.dashDirY * dashSpeed * dt;
    } else if (this.inputMode === 'pointer' && this.pointerActive) {
      const dx = this.pointerX - this.px;
      const dy = this.pointerY - this.py;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.5) {
        // Ultra-snappy exponential follow: virtually zero input lag yet silky smooth
        const followFactor = 1 - Math.exp(-28 * dt);
        this.px += dx * followFactor;
        this.py += dy * followFactor;
        if (dist > 4) {
          this.pAngle = Math.atan2(dy, dx);
        }
      }
    } else {
      const kdx = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
                  (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const kdy = (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) -
                  (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);
      const kdist = Math.hypot(kdx, kdy);
      const maxSpeed = 460;
      if (kdist > 0) {
        const nx = kdx / kdist;
        const ny = kdy / kdist;
        const accel = 1 - Math.exp(-24 * dt);
        this.pvx += (nx * maxSpeed - this.pvx) * accel;
        this.pvy += (ny * maxSpeed - this.pvy) * accel;
        this.pAngle = Math.atan2(this.pvy, this.pvx);
      } else {
        const damping = Math.exp(-18 * dt);
        this.pvx *= damping;
        this.pvy *= damping;
      }
      this.px += this.pvx * dt;
      this.py += this.pvy * dt;
    }

    // Clamp to arena interior
    const margin = this.pRadius + 14;
    this.px = Math.max(margin, Math.min(this.width - margin, this.px));
    this.py = Math.max(margin, Math.min(this.height - margin, this.py));

    // Record trail ring buffer
    this.trail[this.trailHead].x = this.px;
    this.trail[this.trailHead].y = this.py;
    this.trail[this.trailHead].angle = this.pAngle;
    this.trailHead = (this.trailHead + 1) % TRAIL_LENGTH;
    if (this.trailCount < TRAIL_LENGTH) this.trailCount++;

    // Ensure at least 2 energy cores exist
    let activeCores = 0;
    let activeShields = 0;
    for (let i = 0; i < CORE_POOL_SIZE; i++) {
      if (this.cores[i].active) {
        if (this.cores[i].isShield) activeShields++;
        else activeCores++;
      }
    }
    while (activeCores < 2) {
      this.spawnCore(false);
      activeCores++;
    }

    // Occasional shield pickup if player lost a heart
    if (this.lives < this.maxLives && activeShields === 0) {
      this.shieldSpawnCooldown -= dt;
      if (this.shieldSpawnCooldown <= 0) {
        this.spawnCore(true);
        this.shieldSpawnCooldown = 16;
      }
    }

    // Hazard spawning with smooth time ramp
    const ramp = Math.min(this.elapsedSeconds / 75, 1); // reaches full ramp at 75s
    const currentSpawnInterval = cfg.spawnInterval * (1 - 0.42 * ramp);
    const currentMaxHazards = Math.floor(cfg.maxHazards * (0.55 + 0.45 * ramp));

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = currentSpawnInterval;
      let activeHazards = 0;
      for (let i = 0; i < HAZARD_POOL_SIZE; i++) {
        if (this.hazards[i].active) activeHazards++;
      }
      if (activeHazards < currentMaxHazards) {
        this.spawnHazard(cfg.baseSpeed * (1 + 0.55 * ramp));
      }
    }

    // Update cores & check pickup
    for (let i = 0; i < CORE_POOL_SIZE; i++) {
      const c = this.cores[i];
      if (!c.active) continue;
      c.pulse += dt * 4.5;
      if (c.isShield) {
        c.ttl -= dt;
        if (c.ttl <= 0) {
          c.active = false;
          continue;
        }
      }

      const dist = Math.hypot(this.px - c.x, this.py - c.y);
      // Slightly generous pickup radius during dash
      const pickupRadius = this.pRadius + c.radius + (this.dashTimer > 0 ? 14 : 4);
      if (dist <= pickupRadius) {
        c.active = false;
        if (c.isShield) {
          this.lives = Math.min(this.maxLives, this.lives + 1);
          this.spawnShockwave(c.x, c.y, 64, '#10B981');
          this.spawnBurst(c.x, c.y, 14, '#10B981', 160);
          this.spawnLabel(c.x, c.y - 14, 'PERISAI +1', '#10B981');
          soundEngine.playShieldPickup();
        } else {
          this.coresCollected++;
          const gained = 100 * this.combo;
          this.score += gained;
          this.combo = Math.min(10, this.combo + 1);
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          this.comboTimer = this.comboWindow;

          // Collecting a core shaves 0.25s off dash cooldown
          if (this.dashCooldownTimer > 0) {
            this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - 0.25);
          }

          this.spawnBurst(c.x, c.y, 12, '#F59E0B', 170);
          this.spawnLabel(c.x, c.y - 12, `+${gained}`, '#FBBF24');
          soundEngine.playCollect(this.combo);
        }
        this.emitHud();
      }
    }

    // Update hazards & check collision
    const isDashing = this.dashTimer > 0;
    for (let i = 0; i < HAZARD_POOL_SIZE; i++) {
      const h = this.hazards[i];
      if (!h.active) continue;

      if (h.telegraph > 0) {
        h.telegraph = Math.max(0, h.telegraph - dt);
        h.angle += h.spin * dt;
        continue;
      }

      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.angle += h.spin * dt;

      // Despawn when well outside arena
      if (h.x < -70 || h.x > this.width + 70 || h.y < -70 || h.y > this.height + 70) {
        h.active = false;
        continue;
      }

      const dist = Math.hypot(this.px - h.x, this.py - h.y);
      const hitDist = this.pRadius + h.radius - (isDashing ? -10 : 3);

      if (dist <= hitDist) {
        if (isDashing) {
          // Smash hazard for bonus points!
          h.active = false;
          this.smashedCount++;
          const smashBonus = 150 * this.combo;
          this.score += smashBonus;
          // Refund 0.35s cooldown on smash to reward aggressive dashing
          this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - 0.35);

          this.spawnShockwave(h.x, h.y, 52, '#F59E0B');
          this.spawnBurst(h.x, h.y, 14, '#EF4444', 210);
          this.spawnLabel(h.x, h.y - 14, `HANCUR +${smashBonus}`, '#F8FAFC');
          this.triggerShake(0.12, 4);
          soundEngine.playSmash();
          this.emitHud();
        } else if (this.invulnTimer <= 0) {
          // Player takes damage
          h.active = false;
          this.lives--;
          this.combo = 1;
          this.comboTimer = 0;
          this.invulnTimer = 1.25;

          this.spawnShockwave(this.px, this.py, 90, '#EF4444');
          this.spawnBurst(this.px, this.py, 20, '#EF4444', 220);
          this.spawnLabel(this.px, this.py - 16, 'TERKENA!', '#FCA5A5');
          this.triggerShake(0.22, 8);

          if (this.lives <= 0) {
            soundEngine.playGameOver();
            this.state = 'GAME_OVER';
            const finalSnapshot = this.getHudSnapshot();
            this.callbacks.onGameOver(finalSnapshot);
            return;
          } else {
            soundEngine.playHit();
          }
          this.emitHud();
        }
      }
    }

    // Update particles
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-5 * dt);
      p.vy *= Math.exp(-5 * dt);
      p.life -= dt;
      if (p.life <= 0) p.active = false;
    }

    // Update shockwaves
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const s = this.shockwaves[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        continue;
      }
      const progress = 1 - s.life / s.maxLife;
      s.radius = 12 + (s.maxRadius - 12) * (1 - Math.pow(1 - progress, 2));
    }

    // Update floating labels
    for (let i = 0; i < LABEL_POOL_SIZE; i++) {
      const l = this.labels[i];
      if (!l.active) continue;
      l.y += l.vy * dt;
      l.life -= dt;
      if (l.life <= 0) l.active = false;
    }

    // Throttled HUD sync (~10Hz or immediately on discrete state changes)
    this.hudSyncAccumulator += dt;
    if (
      this.hudSyncAccumulator >= 0.1 ||
      Math.floor(this.score) !== prevIntScore && Math.floor(this.score) % 5 === 0 ||
      prevDashReady !== nowDashReady
    ) {
      this.hudSyncAccumulator = 0;
      this.emitHud();
    }
  }

  private spawnCore(isShield: boolean): void {
    for (let i = 0; i < CORE_POOL_SIZE; i++) {
      const c = this.cores[i];
      if (c.active) continue;

      const pad = 64;
      let cx = pad + Math.random() * Math.max(40, this.width - pad * 2);
      let cy = pad + Math.random() * Math.max(40, this.height - pad * 2);

      // Keep core at least 110px away from player so pickups feel intentional
      for (let attempt = 0; attempt < 5; attempt++) {
        if (Math.hypot(cx - this.px, cy - this.py) >= 110) break;
        cx = pad + Math.random() * Math.max(40, this.width - pad * 2);
        cy = pad + Math.random() * Math.max(40, this.height - pad * 2);
      }

      c.active = true;
      c.x = cx;
      c.y = cy;
      c.radius = isShield ? 12 : 10;
      c.pulse = Math.random() * Math.PI * 2;
      c.isShield = isShield;
      c.ttl = isShield ? 9.5 : 0;
      return;
    }
  }

  private spawnHazard(speed: number): void {
    for (let i = 0; i < HAZARD_POOL_SIZE; i++) {
      const h = this.hazards[i];
      if (h.active) continue;

      const edge = Math.floor(Math.random() * 4); // 0: top, 1: right, 2: bottom, 3: left
      let x = 0;
      let y = 0;
      if (edge === 0) {
        x = 30 + Math.random() * (this.width - 60);
        y = 18;
      } else if (edge === 1) {
        x = this.width - 18;
        y = 30 + Math.random() * (this.height - 60);
      } else if (edge === 2) {
        x = 30 + Math.random() * (this.width - 60);
        y = this.height - 18;
      } else {
        x = 18;
        y = 30 + Math.random() * (this.height - 60);
      }

      const roll = Math.random();
      let kind: HazardKind = 'dart';
      let radius = 12;
      let finalSpeed = speed;
      if (roll > 0.78) {
        kind = 'heavy';
        radius = 18;
        finalSpeed = speed * 0.72;
      } else if (roll > 0.45) {
        kind = 'spinner';
        radius = 14;
        finalSpeed = speed * 0.92;
      } else {
        kind = 'dart';
        radius = 11;
        finalSpeed = speed * 1.18;
      }

      // Aim toward a point near the player (with slight spread so movement rewards dodging)
      const spread = 110;
      const targetX = this.px + (Math.random() - 0.5) * spread * 2;
      const targetY = this.py + (Math.random() - 0.5) * spread * 2;
      const angle = Math.atan2(targetY - y, targetX - x);

      h.active = true;
      h.x = x;
      h.y = y;
      h.vx = Math.cos(angle) * finalSpeed;
      h.vy = Math.sin(angle) * finalSpeed;
      h.radius = radius;
      h.angle = angle;
      h.spin = kind === 'dart' ? 0 : (Math.random() > 0.5 ? 3.5 : -3.5);
      h.kind = kind;
      h.telegraph = 0.52;
      return;
    }
  }

  private spawnBurst(x: number, y: number, count: number, color: string, speed: number): void {
    let spawned = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < count; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      const angle = (Math.PI * 2 * spawned) / count + (Math.random() - 0.5) * 0.5;
      const mag = speed * (0.45 + Math.random() * 0.7);
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * mag;
      p.vy = Math.sin(angle) * mag;
      p.size = 2.5 + Math.random() * 2.5;
      p.maxLife = 0.25 + Math.random() * 0.2;
      p.life = p.maxLife;
      p.color = color;
      spawned++;
    }
  }

  private spawnShockwave(x: number, y: number, maxRadius: number, color: string): void {
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const s = this.shockwaves[i];
      if (s.active) continue;
      s.active = true;
      s.x = x;
      s.y = y;
      s.radius = 12;
      s.maxRadius = maxRadius;
      s.maxLife = 0.26;
      s.life = s.maxLife;
      s.color = color;
      return;
    }
  }

  private spawnLabel(x: number, y: number, text: string, color: string): void {
    for (let i = 0; i < LABEL_POOL_SIZE; i++) {
      const l = this.labels[i];
      if (l.active) continue;
      l.active = true;
      l.x = x;
      l.y = y;
      l.vy = -42;
      l.maxLife = 0.65;
      l.life = l.maxLife;
      l.text = text;
      l.color = color;
      return;
    }
  }

  private triggerShake(duration: number, magnitude: number): void {
    if (this.reducedMotion) return;
    this.shakeTimer = duration;
    this.shakeMagnitude = magnitude;
  }

  private render(): void {
    const ctx = this.ctx;

    // 1. Blit pre-rendered architectural grid in a single GPU copy
    ctx.drawImage(this.gridCanvas, 0, 0, this.width, this.height);

    ctx.save();
    if (this.shakeTimer > 0 && !this.reducedMotion) {
      const factor = this.shakeTimer * 4;
      const sx = (Math.random() - 0.5) * 2 * this.shakeMagnitude * Math.min(1, factor);
      const sy = (Math.random() - 0.5) * 2 * this.shakeMagnitude * Math.min(1, factor);
      ctx.translate(sx, sy);
    }

    // 2. Shockwaves
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const s = this.shockwaves[i];
      if (!s.active) continue;
      const alpha = Math.max(0, s.life / s.maxLife);
      ctx.globalAlpha = alpha * 0.75;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 3. Energy & Shield Cores
    for (let i = 0; i < CORE_POOL_SIZE; i++) {
      const c = this.cores[i];
      if (!c.active) continue;

      const scale = 1 + Math.sin(c.pulse) * 0.14;
      const r = c.radius * scale;

      if (c.isShield) {
        // Emerald Hexagon for Shield
        ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#10B981';
        ctx.strokeStyle = '#D1FAE5';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k - Math.PI / 6;
          const vx = c.x + Math.cos(a) * r;
          const vy = c.y + Math.sin(a) * r;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // Amber Diamond for Energy Core
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#F59E0B';
        ctx.strokeStyle = '#FEF3C7';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(c.x, c.y - r);
        ctx.lineTo(c.x + r, c.y);
        ctx.lineTo(c.x, c.y + r);
        ctx.lineTo(c.x - r, c.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 4. Hazards
    for (let i = 0; i < HAZARD_POOL_SIZE; i++) {
      const h = this.hazards[i];
      if (!h.active) continue;

      if (h.telegraph > 0) {
        // Telegraph edge warning marker
        const blink = 0.35 + 0.65 * Math.abs(Math.sin(h.telegraph * 18));
        ctx.globalAlpha = blink;
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.radius + 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        continue;
      }

      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(h.angle);

      if (h.kind === 'dart') {
        // Fast Crimson Dart Triangle
        ctx.fillStyle = '#EF4444';
        ctx.strokeStyle = '#FCA5A5';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(h.radius + 3, 0);
        ctx.lineTo(-h.radius, -h.radius * 0.72);
        ctx.lineTo(-h.radius * 0.55, 0);
        ctx.lineTo(-h.radius, h.radius * 0.72);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (h.kind === 'spinner') {
        // Rotating 4-blade Crimson Star
        ctx.fillStyle = '#DC2626';
        ctx.strokeStyle = '#FECACA';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const rad = k % 2 === 0 ? h.radius + 2 : h.radius * 0.45;
          const a = (Math.PI / 4) * k;
          const vx = Math.cos(a) * rad;
          const vy = Math.sin(a) * rad;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // Heavy Armored Pentagon
        ctx.fillStyle = '#B91C1C';
        ctx.strokeStyle = '#FCA5A5';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const a = (Math.PI * 2 * k) / 5;
          const vx = Math.cos(a) * h.radius;
          const vy = Math.sin(a) * h.radius;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Player Trail (from ring buffer)
    if (this.state === 'PLAYING' || this.state === 'PAUSED') {
      const isDashing = this.dashTimer > 0;
      for (let i = 0; i < this.trailCount; i++) {
        const idx = (this.trailHead - 1 - i + TRAIL_LENGTH) % TRAIL_LENGTH;
        const pt = this.trail[idx];
        const ratio = 1 - i / TRAIL_LENGTH;
        ctx.globalAlpha = ratio * (isDashing ? 0.45 : 0.2);
        ctx.fillStyle = isDashing ? '#10B981' : '#94A3B8';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(2, (this.pRadius - 4) * ratio), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 6. Player Glider
      const blinkHide = this.invulnTimer > 0 && Math.floor(this.invulnTimer * 18) % 2 === 0;
      if (!blinkHide) {
        const cfg = DIFFICULTY_CONFIGS[this.difficulty];
        const dashRatio = 1 - this.dashCooldownTimer / cfg.dashCooldown;

        // Dash readiness ring around player
        if (dashRatio >= 1) {
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
          ctx.lineWidth = 1.75;
          ctx.beginPath();
          ctx.arc(this.px, this.py, this.pRadius + 6, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(
            this.px,
            this.py,
            this.pRadius + 6,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * dashRatio
          );
          ctx.stroke();
        }

        ctx.save();
        ctx.translate(this.px, this.py);
        ctx.rotate(this.pAngle);

        // Glider Chevron Body
        ctx.fillStyle = isDashing ? '#10B981' : '#F8FAFC';
        ctx.strokeStyle = isDashing ? '#D1FAE5' : '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(this.pRadius + 4, 0);
        ctx.lineTo(-this.pRadius, -this.pRadius * 0.85);
        ctx.lineTo(-this.pRadius * 0.45, 0);
        ctx.lineTo(-this.pRadius, this.pRadius * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Inner Core Thruster Accent
        ctx.fillStyle = isDashing ? '#FFFFFF' : '#F59E0B';
        ctx.beginPath();
        ctx.arc(-2, 0, 3.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
    }

    // 7. Pooled Particles
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // 8. Pooled Floating Score Labels
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (let i = 0; i < LABEL_POOL_SIZE; i++) {
      const l = this.labels[i];
      if (!l.active) continue;
      ctx.globalAlpha = Math.max(0, l.life / l.maxLife);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, l.x, l.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  private getHudSnapshot(): HudSnapshot {
    const cfg = DIFFICULTY_CONFIGS[this.difficulty];
    const dashReadyRatio = Math.max(0, Math.min(1, 1 - this.dashCooldownTimer / cfg.dashCooldown));
    const currentIntScore = Math.floor(this.score);
    return {
      score: currentIntScore,
      highScore: Math.max(this.highScore, currentIntScore),
      combo: this.combo,
      maxCombo: this.maxCombo,
      lives: this.lives,
      maxLives: this.maxLives,
      dashReadyRatio,
      dashReady: this.dashCooldownTimer <= 0,
      smashedCount: this.smashedCount,
      coresCollected: this.coresCollected,
      elapsedSeconds: Math.floor(this.elapsedSeconds),
    };
  }

  private emitHud(): void {
    this.callbacks.onHudUpdate(this.getHudSnapshot());
  }
}
