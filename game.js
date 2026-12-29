/* ==========================================================================
   Fresco Catropic — Renaissance Dome Scaffold Light-Reflection Game
   Logical Viewport: 900 x 500 (Responsive CSS + DPR Crisp Scaling)

   Architecture Overview:
   1. CONFIG & PALETTE     — Dimensions, physics constants, Renaissance theme
   2. MathUtils            — Vector ops, ray intersections, reflection math
   3. PigmentSystem        — Optical color bitmask mixing & spectral rendering
   4. AudioEngine          — Procedural Web Audio brass/harp/plaster synthesis
   5. ParticleSystem       — Dust motes, chalk clouds, pigment sparks, glints
   6. LevelData            — 6 handcrafted, geometrically verified dome levels
   7. OpticsEngine         — Multi-bounce raytracer (mirrors, splitters, glass)
   8. Player               — Apprentice artisan physics, ladders, scarf trail
   9. InputHandler         — Responsive pointer/touch mirror aiming & keyboard
   10. DomeRenderer        — Cached dome masonry, timber scaffolds, volumetric rays
   11. Game                — State machine, fixed-clamped loop, HUD & storage
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. CONFIG & PALETTE
     ------------------------------------------------------------------------ */
  const CONFIG = {
    WIDTH: 900,
    HEIGHT: 500,
    HUD_HEIGHT: 44,
    MAX_DT: 0.05,
    MAX_BOUNCES: 14,
    MAX_RAYS: 36,
    RAY_MAX_DIST: 1200,
    EPSILON: 0.001,

    // Artisan movement
    GRAVITY: 980,
    MOVE_SPEED: 215,
    CLIMB_SPEED: 140,
    JUMP_SPEED: 435,
    COYOTE_TIME: 0.11,
    JUMP_BUFFER: 0.12,
    PLAYER_W: 18,
    PLAYER_H: 38,
    POLISH_RADIUS: 52,
    MIRROR_GRAB_RADIUS: 38,

    // Fresco sealing
    CHARGE_RATE: 0.85,
    DECAY_RATE: 0.12,
    STORAGE_KEY: 'fresco_catropic_progress_v1',
  };

  const PALETTE = {
    stoneDark: '#23160f',
    stoneMid: '#3d281b',
    stoneWarm: '#5b3c28',
    stoneLight: '#855a3b',
    parchment: '#f2e0bd',
    parchmentDim: '#b89b72',
    sanguine: '#a63e28',
    woodDark: '#3f2614',
    woodMid: '#6e4526',
    woodLight: '#9e6b3d',
    woodHighlight: '#c6925c',
    rope: '#b89a64',
    brassDark: '#69491c',
    brassMid: '#b58638',
    brassBright: '#ecd084',
    brassGleam: '#fff3c9',
    iron: '#2b2a28',
    copper: '#c46c3d',
  };

  /* ------------------------------------------------------------------------
     2. MathUtils
     ------------------------------------------------------------------------ */
  const MathUtils = {
    clamp(val, min, max) {
      return val < min ? min : val > max ? max : val;
    },

    lerp(a, b, t) {
      return a + (b - a) * t;
    },

    easeOutCubic(t) {
      const k = Math.max(0, Math.min(1, t));
      return 1 - Math.pow(1 - k, 3);
    },

    easeInCubic(t) {
      const k = Math.max(0, Math.min(1, t));
      return k * k * k;
    },

    easeInOutCubic(t) {
      const k = Math.max(0, Math.min(1, t));
      return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    },

    dist(x1, y1, x2, y2) {
      return Math.hypot(x2 - x1, y2 - y1);
    },

    norm(x, y) {
      const len = Math.hypot(x, y);
      if (len < 1e-9) return { x: 0, y: -1 };
      return { x: x / len, y: y / len };
    },

    dot(ax, ay, bx, by) {
      return ax * bx + ay * by;
    },

    normalizeAngle(rad) {
      let a = rad % Math.PI;
      if (a < 0) a += Math.PI;
      return a;
    },

    angleDiffHalfTurn(a, b) {
      let d = (a - b) % Math.PI;
      if (d > Math.PI / 2) d -= Math.PI;
      if (d < -Math.PI / 2) d += Math.PI;
      return d;
    },

    /**
     * Exact mirror surface angle (rad) that reflects incoming ray from `from`
     * toward `to` off mirror pivot `at`. Used for sinopia hint guides.
     */
    idealMirrorAngle(from, at, to) {
      const uIn = this.norm(at.x - from.x, at.y - from.y);
      const uOut = this.norm(to.x - at.x, to.y - at.y);
      const n = this.norm(uOut.x - uIn.x, uOut.y - uIn.y);
      return this.normalizeAngle(Math.atan2(n.y, n.x) + Math.PI / 2);
    },

    /** Ray (ox,oy)+t*(dx,dy) vs line segment (x1,y1)-(x2,y2). Returns {t,x,y,u} or null */
    raySegment(ox, oy, dx, dy, x1, y1, x2, y2) {
      const sx = x2 - x1;
      const sy = y2 - y1;
      const denom = dx * sy - dy * sx;
      if (Math.abs(denom) < 1e-7) return null;
      const qpx = x1 - ox;
      const qpy = y1 - oy;
      const t = (qpx * sy - qpy * sx) / denom;
      const u = (qpx * dy - qpy * dx) / denom;
      if (t > 0.5 && u >= -0.02 && u <= 1.02) {
        return { t, x: ox + dx * t, y: oy + dy * t, u };
      }
      return null;
    },

    /** Ray vs Circle (cx, cy, r). Returns earliest hit {t, x, y, exitT} or null */
    rayCircle(ox, oy, dx, dy, cx, cy, r) {
      const fx = ox - cx;
      const fy = oy - cy;
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - r * r;
      const disc = b * b - 4 * c;
      if (disc < 0) return null;
      const s = Math.sqrt(disc);
      const t1 = (-b - s) * 0.5;
      const t2 = (-b + s) * 0.5;
      if (t1 > 0.5) {
        return { t: t1, exitT: t2, x: ox + dx * t1, y: oy + dy * t1 };
      }
      if (t2 > 0.5 && t1 < -r * 0.25) {
        // Ray starts inside circle — ignore self hit
        return null;
      }
      return null;
    },

    /** Ray vs Axis-Aligned Rectangle (x, y, w, h). Returns {t, x, y} or null */
    rayRect(ox, oy, dx, dy, rx, ry, rw, rh) {
      const invX = Math.abs(dx) > 1e-7 ? 1 / dx : 1e9;
      const invY = Math.abs(dy) > 1e-7 ? 1 / dy : 1e9;
      const t1 = (rx - ox) * invX;
      const t2 = (rx + rw - ox) * invX;
      const t3 = (ry - oy) * invY;
      const t4 = (ry + rh - oy) * invY;
      const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4));
      const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
      if (tmax < 0.5 || tmin > tmax) return null;
      const t = tmin > 0.5 ? tmin : tmax;
      if (t <= 0.5) return null;
      return { t, x: ox + dx * t, y: oy + dy * t };
    },

    /** Reflect unit direction (dx,dy) across surface angle theta (double-sided). */
    reflectRay(dx, dy, theta) {
      let nx = -Math.sin(theta);
      let ny = Math.cos(theta);
      let d = dx * nx + dy * ny;
      if (d > 0) {
        nx = -nx;
        ny = -ny;
        d = -d;
      }
      return {
        dx: dx - 2 * d * nx,
        dy: dy - 2 * d * ny,
      };
    },
  };

  /* ------------------------------------------------------------------------
     3. PigmentSystem — Bitmask Optical Color Mixing
     ------------------------------------------------------------------------ */
  const PIGMENT = {
    SUN: 0,
    LAPIS: 1,
    CINNABAR: 2,
    OCHRE: 4,
    TYRIAN: 3,    // Lapis + Cinnabar
    VERDIGRIS: 5, // Lapis + Ochre
    VERMILION: 6, // Cinnabar + Ochre
    PRISMATIC: 7, // All three
  };

  const PigmentSystem = {
    INFO: {
      0: { name: 'Sunlight',   core: '#fff9df', glow: 'rgba(255, 224, 130, 0.85)', hex: '#f7d56e', dark: '#a67b24' },
      1: { name: 'Lapis',      core: '#d8eaff', glow: 'rgba(66, 148, 255, 0.88)',  hex: '#3b8bff', dark: '#1c448a' },
      2: { name: 'Cinnabar',   core: '#ffe0dc', glow: 'rgba(255, 86, 64, 0.88)',   hex: '#f24c38', dark: '#8c2218' },
      3: { name: 'Tyrian',     core: '#f0dcff', glow: 'rgba(182, 92, 255, 0.88)',  hex: '#a955f2', dark: '#54218a' },
      4: { name: 'Ochre',      core: '#fff4cc', glow: 'rgba(255, 200, 48, 0.88)',  hex: '#f5b822', dark: '#94660c' },
      5: { name: 'Verdigris',  core: '#d8ffeb', glow: 'rgba(54, 214, 138, 0.88)',  hex: '#2ec97f', dark: '#166e46' },
      6: { name: 'Vermilion',  core: '#ffe8d1', glow: 'rgba(255, 140, 40, 0.88)',  hex: '#f58222', dark: '#8f400c' },
      7: { name: 'Prismatic',  core: '#ffffff', glow: 'rgba(245, 232, 255, 0.9)',  hex: '#e8dff5', dark: '#7c6f8f' },
    },

    get(mask) {
      return this.INFO[mask & 7] || this.INFO[0];
    },

    mix(beamColor, filterColor) {
      return (beamColor | filterColor) & 7;
    },
  };

  /* ------------------------------------------------------------------------
     4. AudioEngine — Procedural Web Audio Renaissance Synth
     ------------------------------------------------------------------------ */
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.muted = false;
      this.volume = 0.7;
      this.lastTick = 0;
      this.lastWarning = 0;
      this.lastSunlight = 0;
      this.musicTimer = null;
      this.musicStep = 0;
    }

    unlock() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.startMusic();
    }

    getOut() {
      return this.masterGain || (this.ctx ? this.ctx.destination : null);
    }

    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, Number(v)));
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
      }
      return this.muted;
    }

    startMusic() {
      if (this.musicTimer || !this.ctx) return;
      // Gentle Renaissance D-Dorian harp arpeggio pattern
      const notes = [293.66, 349.23, 440.0, 523.25, 440.0, 349.23, 329.63, 392.0];
      this.musicTimer = setInterval(() => {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        const now = this.ctx.currentTime;
        const freq = notes[this.musicStep % notes.length];
        this.musicStep++;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0008, now);
        gain.gain.linearRampToValueAtTime(0.022, now + 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 1.1);
        osc.connect(gain);
        gain.connect(this.getOut());
        osc.start(now);
        osc.stop(now + 1.15);
      }, 950);
    }

    playSunlightActivate() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      if (now - this.lastSunlight < 0.8) return;
      this.lastSunlight = now;
      this.playChime([587.33, 880.0], 0.32, 0.04, 0.04);
    }

    playCrystalWarning() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      if (now - this.lastWarning < 0.65) return;
      this.lastWarning = now;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(290, now);
      osc.frequency.linearRampToValueAtTime(235, now + 0.14);
      gain.gain.setValueAtTime(0.032, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.getOut());
      osc.start(now);
      osc.stop(now + 0.17);
    }

    playLose() {
      // Soft descending Renaissance minor cadence
      this.playChime([392.0, 349.23, 329.63, 261.63], 0.65, 0.06, 0.11);
    }

    playBrassTick(pitchScale = 1) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      if (now - this.lastTick < 0.045) return;
      this.lastTick = now;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520 * pitchScale, now);
      osc.frequency.exponentialRampToValueAtTime(210 * pitchScale, now + 0.045);

      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

      osc.connect(gain);
      gain.connect(this.getOut());
      osc.start(now);
      osc.stop(now + 0.055);
    }

    playSnap() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.06);
      gain.gain.setValueAtTime(0.065, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(gain);
      gain.connect(this.getOut());
      osc.start(now);
      osc.stop(now + 0.085);
    }

    playPolish() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      // Soft chalk brush noise burst
      const len = Math.floor(this.ctx.sampleRate * 0.22);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.frequency.exponentialRampToValueAtTime(3200, now + 0.22);
      filter.Q.value = 1.4;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.getOut());
      noise.start(now);
      this.playChime([523.25, 659.25], 0.14, 0.045);
    }

    playGoldLeaf() {
      this.playChime([783.99, 1046.5, 1318.5], 0.18, 0.055);
    }

    playStep() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(135, now);
      osc.frequency.exponentialRampToValueAtTime(58, now + 0.055);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    }

    playJump() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.09);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.105);
    }

    playFrescoSeal() {
      // Warm Renaissance lute/harp triad arpeggio
      this.playChime([392.0, 493.88, 587.33, 783.99, 987.77], 0.55, 0.075, 0.065);
    }

    playShutterOpen() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(330, now + 0.25);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    }

    playLevelComplete() {
      this.playChime([261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5], 0.9, 0.08, 0.085);
    }

    playChime(freqs, duration = 0.4, volume = 0.06, stagger = 0.05) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      freqs.forEach((f, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        const t = now + i * stagger;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(volume, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0008, t + duration);
        osc.connect(gain);
        gain.connect(this.getOut());
        osc.start(t);
        osc.stop(t + duration + 0.02);
      });
    }
  }

  /* ------------------------------------------------------------------------
     5. ParticleSystem — Dust Motes, Chalk Puffs & Pigment Sparkles
     ------------------------------------------------------------------------ */
  class ParticleSystem {
    constructor() {
      this.particles = [];
      this.motes = [];
      this.initAmbientMotes(48);
    }

    initAmbientMotes(count) {
      this.motes.length = 0;
      for (let i = 0; i < count; i++) {
        this.motes.push({
          x: Math.random() * CONFIG.WIDTH,
          y: 50 + Math.random() * (CONFIG.HEIGHT - 80),
          vx: (Math.random() - 0.5) * 14,
          vy: -4 - Math.random() * 10,
          r: 0.9 + Math.random() * 2.1,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.16 + Math.random() * 0.36,
        });
      }
    }

    emit(x, y, count, opts = {}) {
      const {
        color = '#ffe8a3',
        speedMin = 25,
        speedMax = 110,
        sizeMin = 1.8,
        sizeMax = 4.2,
        lifeMin = 0.35,
        lifeMax = 0.85,
        gravity = 90,
        spread = Math.PI * 2,
        angle = 0,
      } = opts;

      for (let i = 0; i < count; i++) {
        const a = angle + (Math.random() - 0.5) * spread;
        const spd = speedMin + Math.random() * (speedMax - speedMin);
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          r: sizeMin + Math.random() * (sizeMax - sizeMin),
          color,
          life: 0,
          maxLife: lifeMin + Math.random() * (lifeMax - lifeMin),
          gravity,
        });
      }
    }

    update(dt, time) {
      for (let i = 0; i < this.motes.length; i++) {
        const m = this.motes[i];
        m.x += (m.vx + Math.sin(time * 0.6 + m.phase) * 8) * dt;
        m.y += m.vy * dt;
        if (m.y < 48) {
          m.y = CONFIG.HEIGHT - 36;
          m.x = 70 + Math.random() * (CONFIG.WIDTH - 140);
        }
        if (m.x < 40) m.x = CONFIG.WIDTH - 40;
        if (m.x > CONFIG.WIDTH - 40) m.x = 40;
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.985;
      }
    }
  }

  /* ------------------------------------------------------------------------
     6. LevelData — 6 Geometrically Verified Renaissance Dome Puzzles
     ------------------------------------------------------------------------
     Coordinate invariants:
       - Top HUD strip: y = 0..44
       - Oculus source: y = 60
       - Lower scaffold deck: y = 448 (player stands on top edge)
       - Platforms are non-blocking for light (clean sightlines!)
       - Stone piers, closed shutters, and swinging crates block light
       - Every mirror specifies `angle` (initial) and `hintAngle` (solution)
     ------------------------------------------------------------------------ */
  function deg(d) {
    return (d * Math.PI) / 180;
  }

  const LEVELS = [
    {
      id: 1,
      name: 'I · The Cupola Opening',
      subtitle: 'Aim the brass mirror & polish the veiled reflector',
      timeLimit: 150,
      oculus: { x: 200, y: 60, dx: 0, dy: 1 },
      spawn: { x: 140, y: 410 },
      platforms: [
        { x: 68,  y: 448, w: 764, h: 16, main: true },
        { x: 540, y: 244, w: 230, h: 14 },
        { x: 320, y: 344, w: 165, h: 14 },
      ],
      ladders: [
        { x: 716, y1: 244, y2: 448 },
        { x: 356, y1: 344, y2: 448 },
      ],
      pillars: [
        { x: 58,  y: 44, w: 18, h: 420 },
        { x: 824, y: 44, w: 18, h: 420 },
      ],
      mirrors: [
        // Oculus (200,60)->M0(200,296) reflects right-up to M1(650,196)
        { id: 'm0', x: 200, y: 296, kind: 'mirror', halfLen: 32, angle: deg(28),  hintAngle: deg(38.74), veiled: false },
        // M1(650,196) reflects down to Fresco0(650,362)
        { id: 'm1', x: 650, y: 196, kind: 'mirror', halfLen: 32, angle: deg(148), hintAngle: deg(38.74), veiled: true },
      ],
      glasses: [],
      frescoes: [
        { id: 'f0', x: 650, y: 362, r: 32, color: PIGMENT.SUN, icon: 'sun' },
      ],
      sensors: [],
      shutters: [],
      crates: [],
      goldLeaves: [
        { x: 405, y: 312 },
        { x: 600, y: 212 },
        { x: 716, y: 342 },
      ],
    },

    {
      id: 2,
      name: 'II · The Lapis Vault',
      subtitle: 'Pass golden sunlight through stained Lapis glass',
      timeLimit: 105,
      oculus: { x: 200, y: 60, dx: 0, dy: 1 },
      spawn: { x: 130, y: 410 },
      platforms: [
        { x: 68,  y: 448, w: 764, h: 16, main: true },
        { x: 120, y: 248, w: 165, h: 14 },
        { x: 590, y: 248, w: 185, h: 14 },
        { x: 350, y: 348, w: 170, h: 14, unstable: true },
      ],
      ladders: [
        { x: 142, y1: 248, y2: 448 },
        { x: 742, y1: 248, y2: 448 },
      ],
      pillars: [
        { x: 58,  y: 44, w: 18, h: 420 },
        { x: 824, y: 44, w: 18, h: 420 },
      ],
      mirrors: [
        // Oculus(200,60)->M0(200,198) reflects right through f0(sun) & Lapis glass -> M1(690,198)
        { id: 'm0', x: 200, y: 198, kind: 'mirror', halfLen: 30, angle: deg(20),  hintAngle: deg(45),  veiled: false },
        // M1(690,198) veiled -> down to M2(690,372)
        { id: 'm1', x: 690, y: 198, kind: 'mirror', halfLen: 30, angle: deg(110), hintAngle: deg(45),  veiled: true },
        // M2(690,372) -> left to f1(lapis) at (465,372)
        { id: 'm2', x: 690, y: 372, kind: 'mirror', halfLen: 30, angle: deg(16),  hintAngle: deg(135), veiled: false },
      ],
      glasses: [
        { id: 'g0', x: 475, y: 198, r: 24, color: PIGMENT.LAPIS },
      ],
      frescoes: [
        { id: 'f0', x: 335, y: 198, r: 26, color: PIGMENT.SUN,   icon: 'laurel' },
        { id: 'f1', x: 465, y: 372, r: 28, color: PIGMENT.LAPIS, icon: 'dove' },
      ],
      sensors: [],
      shutters: [],
      crates: [
        { pivotX: 602, pivotY: 268, ropeLen: 96, w: 28, h: 26, amp: 0.45, speed: 1.15, phase: 0.3 },
      ],
      goldLeaves: [
        { x: 200, y: 218 },
        { x: 435, y: 316 },
        { x: 742, y: 330 },
        { x: 635, y: 216 },
      ],
    },

    {
      id: 3,
      name: 'III · Twin Lanterns',
      subtitle: 'Half-silvered crystal splits light in two directions',
      timeLimit: 125,
      oculus: { x: 450, y: 60, dx: 0, dy: 1 },
      spawn: { x: 118, y: 410 },
      platforms: [
        { x: 68,  y: 448, w: 764, h: 16, main: true },
        { x: 130, y: 248, w: 170, h: 14 },
        { x: 600, y: 248, w: 180, h: 14 },
        { x: 355, y: 344, w: 190, h: 14 },
      ],
      ladders: [
        { x: 158, y1: 248, y2: 448 },
        { x: 746, y1: 248, y2: 448 },
      ],
      pillars: [
        { x: 58,  y: 44, w: 18, h: 420 },
        { x: 824, y: 44, w: 18, h: 420 },
      ],
      mirrors: [
        // Splitter at (450,198): transmits down, reflects right to M2(705,198)
        { id: 'm0', x: 450, y: 198, kind: 'splitter', halfLen: 32, angle: deg(18),  hintAngle: deg(45),  veiled: false },
        // Bottom M1(450,372): reflects down ray left through Cinnabar -> f0(215,372)
        { id: 'm1', x: 450, y: 372, kind: 'mirror',   halfLen: 30, angle: deg(165), hintAngle: deg(135), veiled: false },
        // Right M2(705,198) veiled: reflects right ray down through Ochre -> f1(705,372)
        { id: 'm2', x: 705, y: 198, kind: 'mirror',   halfLen: 30, angle: deg(92),  hintAngle: deg(45),  veiled: true },
      ],
      glasses: [
        { id: 'g0', x: 450, y: 286, r: 23, color: PIGMENT.CINNABAR },
        { id: 'g1', x: 705, y: 286, r: 23, color: PIGMENT.OCHRE },
      ],
      frescoes: [
        { id: 'f0', x: 215, y: 372, r: 28, color: PIGMENT.CINNABAR, icon: 'chalice' },
        { id: 'f1', x: 705, y: 372, r: 28, color: PIGMENT.OCHRE,    icon: 'sun' },
      ],
      sensors: [],
      shutters: [],
      crates: [
        { pivotX: 602, pivotY: 268, ropeLen: 96, w: 28, h: 26, amp: 0.45, speed: 1.15, phase: 0.3 },
      ],
      goldLeaves: [
        { x: 210, y: 216 },
        { x: 450, y: 312 },
        { x: 642, y: 216 },
        { x: 746, y: 330 },
      ],
    },

    {
      id: 4,
      name: 'IV · Alchemist’s Crossing',
      subtitle: 'Blend pigments: Lapis + Ochre = Verdigris, Lapis + Cinnabar = Tyrian',
      timeLimit: 135,
      oculus: { x: 160, y: 60, dx: 0, dy: 1 },
      spawn: { x: 112, y: 410 },
      platforms: [
        { x: 68,  y: 448, w: 764, h: 16, main: true },
        { x: 100, y: 248, w: 170, h: 14 },
        { x: 380, y: 248, w: 140, h: 14, unstable: true },
        { x: 635, y: 248, w: 160, h: 14 },
      ],
      ladders: [
        { x: 120, y1: 248, y2: 448 },
        { x: 764, y1: 248, y2: 448 },
      ],
      pillars: [
        { x: 58,  y: 44, w: 18, h: 420 },
        { x: 824, y: 44, w: 18, h: 420 },
      ],
      mirrors: [
        // Oculus(160,60)->M0(160,192) reflects right through Lapis(265,192) -> f0(lapis) -> Splitter M1(450,192)
        { id: 'm0', x: 160, y: 192, kind: 'mirror',   halfLen: 30, angle: deg(12),  hintAngle: deg(45),  veiled: false },
        // Splitter M1(450,192): transmits right (Lapis) through Ochre(590,192) = Verdigris; reflects down (Lapis) through Cinnabar(450,284) = Tyrian
        { id: 'm1', x: 450, y: 192, kind: 'splitter', halfLen: 32, angle: deg(15),  hintAngle: deg(45),  veiled: false },
        // M2(725,192) veiled: reflects Verdigris down to f1(725,374)
        { id: 'm2', x: 725, y: 192, kind: 'mirror',   halfLen: 30, angle: deg(88),  hintAngle: deg(45),  veiled: true },
        // M3(450,374): reflects Tyrian left to f2(215,374)
        { id: 'm3', x: 450, y: 374, kind: 'mirror',   halfLen: 30, angle: deg(10),  hintAngle: deg(135), veiled: false },
      ],
      glasses: [
        { id: 'g0', x: 268, y: 192, r: 22, color: PIGMENT.LAPIS },
        { id: 'g1', x: 590, y: 192, r: 22, color: PIGMENT.OCHRE },
        { id: 'g2', x: 450, y: 284, r: 22, color: PIGMENT.CINNABAR },
      ],
      frescoes: [
        { id: 'f0', x: 360, y: 192, r: 25, color: PIGMENT.LAPIS,     icon: 'astrolabe' },
        { id: 'f1', x: 725, y: 374, r: 28, color: PIGMENT.VERDIGRIS, icon: 'laurel' },
        { id: 'f2', x: 215, y: 374, r: 28, color: PIGMENT.TYRIAN,    icon: 'rose' },
      ],
      sensors: [],
      shutters: [],
      crates: [
        { pivotX: 602, pivotY: 268, ropeLen: 96, w: 28, h: 26, amp: 0.45, speed: 1.15, phase: 0.3 },
      ],
      goldLeaves: [
        { x: 205, y: 216 },
        { x: 450, y: 216 },
        { x: 678, y: 216 },
        { x: 764, y: 332 },
      ],
    },

    {
      id: 5,
      name: 'V · Architect’s Shutter',
      subtitle: 'Light the brass sundial sensor to lift the timber gate',
      timeLimit: 145,
      oculus: { x: 450, y: 60, dx: 0, dy: 1 },
      spawn: { x: 112, y: 410 },
      platforms: [
        { x: 68,  y: 448, w: 764, h: 16, main: true },
        { x: 120, y: 232, w: 185, h: 14 },
        { x: 580, y: 248, w: 200, h: 14 },
        { x: 365, y: 338, w: 170, h: 14, unstable: true },
      ],
      ladders: [
        { x: 274, y1: 232, y2: 448 },
        { x: 608, y1: 248, y2: 448 },
      ],
      pillars: [
        { x: 58,  y: 44, w: 18, h: 420 },
        { x: 824, y: 44, w: 18, h: 420 },
      ],
      mirrors: [
        // Splitter M0(450,180): transmits down through Cinnabar(450,276)->M2(450,372); reflects left -> f0(lyre) -> M1(190,180)
        { id: 'm0', x: 450, y: 180, kind: 'splitter', halfLen: 32, angle: deg(15),  hintAngle: deg(135), veiled: false },
        // M1(190,180) veiled: reflects left ray down into Sensor s0(190,368)
        { id: 'm1', x: 190, y: 180, kind: 'mirror',   halfLen: 30, angle: deg(10),  hintAngle: deg(135), veiled: true },
        // M2(450,372): reflects down ray right through open shutter(606,372) -> f1(735,372)
        { id: 'm2', x: 450, y: 372, kind: 'mirror',   halfLen: 30, angle: deg(14),  hintAngle: deg(45),  veiled: false },
      ],
      glasses: [
        { id: 'g0', x: 450, y: 276, r: 23, color: PIGMENT.CINNABAR },
      ],
      frescoes: [
        { id: 'f0', x: 318, y: 180, r: 25, color: PIGMENT.SUN,      icon: 'lyre' },
        { id: 'f1', x: 735, y: 372, r: 28, color: PIGMENT.CINNABAR, icon: 'astrolabe' },
      ],
      sensors: [
        { id: 's0', x: 190, y: 368, r: 24, targetShutter: 'sh0' },
      ],
      shutters: [
        { id: 'sh0', x: 598, y: 324, w: 18, h: 112, openOffset: 108 },
      ],
      crates: [
        // Gentle swaying pulley crate sweeping cleanly across right opening
        { pivotX: 668, pivotY: 270, ropeLen: 102, w: 34, h: 30, amp: 0.72, speed: 1.35, phase: 0.4 },
      ],
      goldLeaves: [
        { x: 225, y: 198 },
        { x: 450, y: 308 },
        { x: 678, y: 214 },
        { x: 608, y: 332 },
      ],
    },

    {
      id: 6,
      name: 'VI · Grand Duomo Finale',
      subtitle: 'Illuminate all four vaulted frescoes before twilight falls',
      timeLimit: 180,
      oculus: { x: 450, y: 58, dx: 0, dy: 1 },
      spawn: { x: 104, y: 410 },
      platforms: [
        { x: 68,  y: 448, w: 764, h: 16, main: true },
        { x: 645, y: 220, w: 170, h: 14 },
        { x: 94,  y: 342, w: 155, h: 14 },
        { x: 350, y: 342, w: 195, h: 14, unstable: true },
      ],
      ladders: [
        { x: 794, y1: 220, y2: 448 },
        { x: 108, y1: 342, y2: 448 },
      ],
      pillars: [
        { x: 58,  y: 44, w: 18, h: 420 },
        { x: 824, y: 44, w: 18, h: 420 },
      ],
      mirrors: [
        // Splitter M0(450,164): transmits down through f0(sun, 450,226) -> Splitter M1(450,296)
        //                      reflects right through Ochre(590,164) -> M2(764,164)
        { id: 'm0', x: 450, y: 164, kind: 'splitter', halfLen: 32, angle: deg(10),  hintAngle: deg(45),  veiled: false },
        // Splitter M1(450,296): transmits down -> M3(450,398); reflects left through Lapis(330,296) -> f2(226,296) -> M4(150,296)
        { id: 'm1', x: 450, y: 296, kind: 'splitter', halfLen: 32, angle: deg(102), hintAngle: deg(135), veiled: false },
        // Veiled M2(764,164): reflects Ochre down through Lapis(764,230) = Verdigris -> f3(764,300)
        { id: 'm2', x: 764, y: 164, kind: 'mirror',   halfLen: 30, angle: deg(92),  hintAngle: deg(45),  veiled: true },
        // M3(450,398): reflects Sun right through Cinnabar(538,398) -> open shutter(612,398) -> f1(690,398)
        { id: 'm3', x: 450, y: 398, kind: 'mirror',   halfLen: 28, angle: deg(12),  hintAngle: deg(45),  veiled: false },
        // M4(150,296): reflects Lapis down -> Sensor s0(150,398)
        { id: 'm4', x: 150, y: 296, kind: 'mirror',   halfLen: 28, angle: deg(8),   hintAngle: deg(135), veiled: false },
      ],
      glasses: [
        { id: 'g0', x: 590, y: 164, r: 22, color: PIGMENT.OCHRE },
        { id: 'g1', x: 764, y: 230, r: 21, color: PIGMENT.LAPIS },
        { id: 'g2', x: 330, y: 296, r: 22, color: PIGMENT.LAPIS },
        { id: 'g3', x: 538, y: 398, r: 22, color: PIGMENT.CINNABAR },
      ],
      frescoes: [
        { id: 'f0', x: 450, y: 228, r: 24, color: PIGMENT.SUN,       icon: 'sun' },
        { id: 'f1', x: 690, y: 398, r: 26, color: PIGMENT.CINNABAR,  icon: 'chalice' },
        { id: 'f2', x: 226, y: 296, r: 25, color: PIGMENT.LAPIS,     icon: 'dove' },
        { id: 'f3', x: 764, y: 300, r: 25, color: PIGMENT.VERDIGRIS, icon: 'laurel' },
      ],
      sensors: [
        { id: 's0', x: 150, y: 398, r: 22, targetShutter: 'sh0' },
      ],
      shutters: [
        { id: 'sh0', x: 604, y: 344, w: 18, h: 102, openOffset: 98 },
      ],
      crates: [
        { pivotX: 278, pivotY: 204, ropeLen: 92, w: 30, h: 28, amp: 0.76, speed: 1.4, phase: 0.2 },
      ],
      goldLeaves: [
        { x: 195, y: 308 },
        { x: 450, y: 312 },
        { x: 706, y: 186 },
        { x: 794, y: 326 },
        { x: 578, y: 368 },
      ],
    },
  ];

  /* ------------------------------------------------------------------------
     7. OpticsEngine — Iterative Multi-Bounce Raytracer
     ------------------------------------------------------------------------ */
  class OpticsEngine {
    /**
     * Traces all beams from the oculus through mirrors, splitters, pigment glasses,
     * fresco medallions, sensors, shutters, crates, and outer stone pillars.
     * Returns { segments, hits, hitFrescoIds, hitSensorIds, hitGlassIds }.
     */
    trace(levelState) {
      const segments = [];
      const hits = [];
      const hitFrescoIds = new Map(); // fresco.id -> set of incoming colors
      const hitSensorIds = new Set();
      const hitGlassIds = new Set();

      const oculus = levelState.oculus;
      const startDir = MathUtils.norm(oculus.dx, oculus.dy);
      const queue = [
        {
          ox: oculus.x,
          oy: oculus.y,
          dx: startDir.x,
          dy: startDir.y,
          color: PIGMENT.SUN,
          depth: 0,
          ignoreId: null,
        },
      ];

      let raysProcessed = 0;

      while (queue.length > 0 && raysProcessed < CONFIG.MAX_RAYS) {
        const ray = queue.shift();
        raysProcessed++;
        if (ray.depth > CONFIG.MAX_BOUNCES) continue;

        let closest = null;

        // 1. World bounds
        const bounds = [
          [0, CONFIG.HUD_HEIGHT, CONFIG.WIDTH, CONFIG.HUD_HEIGHT],
          [0, CONFIG.HEIGHT, CONFIG.WIDTH, CONFIG.HEIGHT],
          [0, CONFIG.HUD_HEIGHT, 0, CONFIG.HEIGHT],
          [CONFIG.WIDTH, CONFIG.HUD_HEIGHT, CONFIG.WIDTH, CONFIG.HEIGHT],
        ];
        for (let i = 0; i < bounds.length; i++) {
          const b = bounds[i];
          const res = MathUtils.raySegment(ray.ox, ray.oy, ray.dx, ray.dy, b[0], b[1], b[2], b[3]);
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'wall', obj: null };
          }
        }

        // 2. Stone pillars
        for (let i = 0; i < levelState.pillars.length; i++) {
          const p = levelState.pillars[i];
          const res = MathUtils.rayRect(ray.ox, ray.oy, ray.dx, ray.dy, p.x, p.y, p.w, p.h);
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'pillar', obj: p };
          }
        }

        // 3. Shutters (sliding vertically upward when open)
        for (let i = 0; i < levelState.shutters.length; i++) {
          const s = levelState.shutters[i];
          const currentY = s.y - s.openAmount * s.openOffset;
          const res = MathUtils.rayRect(ray.ox, ray.oy, ray.dx, ray.dy, s.x, currentY, s.w, s.h);
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'shutter', obj: s };
          }
        }

        // 4. Swinging pulley crates
        for (let i = 0; i < levelState.crates.length; i++) {
          const c = levelState.crates[i];
          const res = MathUtils.rayRect(
            ray.ox,
            ray.oy,
            ray.dx,
            ray.dy,
            c.cx - c.w * 0.5,
            c.cy - c.h * 0.5,
            c.w,
            c.h
          );
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'crate', obj: c };
          }
        }

        // 5. Mirrors & Half-Silvered Splitters
        for (let i = 0; i < levelState.mirrors.length; i++) {
          const m = levelState.mirrors[i];
          if (ray.ignoreId === m.id) continue;
          const hx = Math.cos(m.angle) * m.halfLen;
          const hy = Math.sin(m.angle) * m.halfLen;
          const res = MathUtils.raySegment(
            ray.ox,
            ray.oy,
            ray.dx,
            ray.dy,
            m.x - hx,
            m.y - hy,
            m.x + hx,
            m.y + hy
          );
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'mirror', obj: m };
          }
        }

        // 6. Sun-dial Sensors (solid receptor discs)
        for (let i = 0; i < levelState.sensors.length; i++) {
          const sn = levelState.sensors[i];
          const res = MathUtils.rayCircle(ray.ox, ray.oy, ray.dx, ray.dy, sn.x, sn.y, sn.r);
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'sensor', obj: sn };
          }
        }

        // 7. Pigment Glass Filters (transparent dyeing lenses)
        for (let i = 0; i < levelState.glasses.length; i++) {
          const g = levelState.glasses[i];
          if (ray.ignoreId === g.id) continue;
          const res = MathUtils.rayCircle(ray.ox, ray.oy, ray.dx, ray.dy, g.x, g.y, g.r * 0.92);
          if (res && (!closest || res.t < closest.t)) {
            closest = { t: res.t, x: res.x, y: res.y, type: 'glass', obj: g, centerDist: Math.hypot(g.x - ray.ox, g.y - ray.oy) };
          }
        }

        if (!closest) {
          segments.push({
            x1: ray.ox,
            y1: ray.oy,
            x2: ray.ox + ray.dx * CONFIG.RAY_MAX_DIST,
            y2: ray.oy + ray.dy * CONFIG.RAY_MAX_DIST,
            color: ray.color,
            depth: ray.depth,
          });
          continue;
        }

        // End of this segment
        let endX = closest.x;
        let endY = closest.y;
        let endT = closest.t;

        // If hitting a glass filter, draw cleanly to its center
        if (closest.type === 'glass') {
          const g = closest.obj;
          const proj = (g.x - ray.ox) * ray.dx + (g.y - ray.oy) * ray.dy;
          if (proj > 0.5) {
            endX = ray.ox + ray.dx * proj;
            endY = ray.oy + ray.dy * proj;
            endT = proj;
          }
        }

        // Check transparent Fresco Medallion intersections along this segment
        for (let i = 0; i < levelState.frescoes.length; i++) {
          const f = levelState.frescoes[i];
          const res = MathUtils.rayCircle(ray.ox, ray.oy, ray.dx, ray.dy, f.x, f.y, f.r + 3);
          if (res && res.t <= endT + 4) {
            let colors = hitFrescoIds.get(f.id);
            if (!colors) {
              colors = new Set();
              hitFrescoIds.set(f.id, colors);
            }
            colors.add(ray.color);
          } else {
            // Also check if ray starts inside medallion
            const dStart = Math.hypot(f.x - ray.ox, f.y - ray.oy);
            if (dStart < f.r + 2) {
              let colors = hitFrescoIds.get(f.id);
              if (!colors) {
                colors = new Set();
                hitFrescoIds.set(f.id, colors);
              }
              colors.add(ray.color);
            }
          }
        }

        segments.push({
          x1: ray.ox,
          y1: ray.oy,
          x2: endX,
          y2: endY,
          color: ray.color,
          depth: ray.depth,
        });

        hits.push({ x: endX, y: endY, color: ray.color, type: closest.type });

        // Handle optical response
        if (closest.type === 'mirror') {
          const m = closest.obj;
          if (m.veiled) {
            // Chalk dust cloth absorbs the beam until polished
            continue;
          }
          const refl = MathUtils.reflectRay(ray.dx, ray.dy, m.angle);
          queue.push({
            ox: endX + refl.dx * 1.2,
            oy: endY + refl.dy * 1.2,
            dx: refl.dx,
            dy: refl.dy,
            color: ray.color,
            depth: ray.depth + 1,
            ignoreId: m.id,
          });
          if (m.kind === 'splitter') {
            queue.push({
              ox: endX + ray.dx * 1.4,
              oy: endY + ray.dy * 1.4,
              dx: ray.dx,
              dy: ray.dy,
              color: ray.color,
              depth: ray.depth + 1,
              ignoreId: m.id,
            });
          }
        } else if (closest.type === 'glass') {
          const g = closest.obj;
          hitGlassIds.add(g.id);
          const mixed = PigmentSystem.mix(ray.color, g.color);
          queue.push({
            ox: endX + ray.dx * 1.6,
            oy: endY + ray.dy * 1.6,
            dx: ray.dx,
            dy: ray.dy,
            color: mixed,
            depth: ray.depth + 1,
            ignoreId: g.id,
          });
        } else if (closest.type === 'sensor') {
          hitSensorIds.add(closest.obj.id);
        }
      }

      return { segments, hits, hitFrescoIds, hitSensorIds, hitGlassIds };
    }
  }

  /* ------------------------------------------------------------------------
     8. Player — Apprentice Artisan on the Timber Scaffolding
     ------------------------------------------------------------------------ */
  class Player {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.w = CONFIG.PLAYER_W;
      this.h = CONFIG.PLAYER_H;
      this.facing = 1;
      this.grounded = false;
      this.onLadder = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      this.animTime = 0;
      this.stepAccum = 0;
      this.polishAnim = 0;
      this.scaleX = 1;
      this.scaleY = 1;
      this.scarf = [];
      for (let i = 0; i < 6; i++) {
        this.scarf.push({ x: x - i * 4, y: y + 10 });
      }
    }

    reset(x, y) {
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.facing = 1;
      this.grounded = false;
      this.onLadder = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      this.polishAnim = 0;
      this.scarf = [];
      for (let i = 0; i < 6; i++) {
        this.scarf.push({ x: x - i * 4, y: y + 10 });
      }
    }

    get centerX() {
      return this.x + this.w * 0.5;
    }

    get centerY() {
      return this.y + this.h * 0.5;
    }

    update(dt, input, level, audio, particles) {
      const moveLeft = input.isDown('ArrowLeft', 'KeyA');
      const moveRight = input.isDown('ArrowRight', 'KeyD');
      const moveUp = input.isDown('ArrowUp', 'KeyW');
      const moveDown = input.isDown('ArrowDown', 'KeyS');

      const axisX = (moveRight ? 1 : 0) - (moveLeft ? 1 : 0);
      const axisY = (moveDown ? 1 : 0) - (moveUp ? 1 : 0);

      if (axisX !== 0) this.facing = axisX;

      if (input.consumeJump()) {
        this.jumpBuffer = CONFIG.JUMP_BUFFER;
      } else {
        this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
      }

      // Check ladder proximity
      let nearLadder = null;
      const cx = this.centerX;
      const feetY = this.y + this.h;
      for (let i = 0; i < level.ladders.length; i++) {
        const lad = level.ladders[i];
        if (Math.abs(cx - lad.x) < 20 && feetY >= lad.y1 - 6 && this.y <= lad.y2 + 6) {
          nearLadder = lad;
          break;
        }
      }

      if (nearLadder && (moveUp || moveDown)) {
        this.onLadder = true;
      } else if (!nearLadder) {
        this.onLadder = false;
      }

      const prevGrounded = this.grounded;

      if (this.onLadder && nearLadder) {
        this.vx = axisX * CONFIG.MOVE_SPEED * 0.58;
        this.vy = axisY * CONFIG.CLIMB_SPEED;
        if (axisY !== 0) {
          this.x = MathUtils.lerp(this.x, nearLadder.x - this.w * 0.5, Math.min(1, dt * 8));
        }
        if (this.jumpBuffer > 0 && axisX !== 0) {
          this.onLadder = false;
          this.vy = -CONFIG.JUMP_SPEED * 0.85;
          this.jumpBuffer = 0;
          audio.playJump();
        }
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        // Clamp to ladder top/bottom gently
        if (this.y + this.h < nearLadder.y1) {
          this.y = nearLadder.y1 - this.h;
          this.onLadder = false;
          this.grounded = true;
        }
        if (this.y + this.h > nearLadder.y2) {
          this.y = nearLadder.y2 - this.h;
          this.onLadder = false;
          this.grounded = true;
        }
      } else {
        // Standard smooth horizontal motion
        const targetVx = axisX * CONFIG.MOVE_SPEED;
        const accel = this.grounded ? 18 : 11;
        this.vx = MathUtils.lerp(this.vx, targetVx, Math.min(1, dt * accel));

        // Coyote & jump buffering
        if (this.grounded) {
          this.coyote = CONFIG.COYOTE_TIME;
        } else {
          this.coyote = Math.max(0, this.coyote - dt);
        }

        if (this.jumpBuffer > 0 && this.coyote > 0) {
          this.vy = -CONFIG.JUMP_SPEED;
          this.grounded = false;
          this.coyote = 0;
          this.jumpBuffer = 0;
          this.scaleX = 0.84;
          this.scaleY = 1.18;
          audio.playJump();
          particles.emit(this.centerX, this.y + this.h, 6, {
            color: '#e8d4b0',
            speedMin: 20,
            speedMax: 75,
            sizeMin: 1.5,
            sizeMax: 3.2,
            lifeMin: 0.25,
            lifeMax: 0.45,
            angle: -Math.PI / 2,
            spread: Math.PI * 0.8,
            gravity: 160,
          });
        }

        // Variable jump height cut
        if (this.vy < -120 && !input.isDown('Space', 'ArrowUp', 'KeyW')) {
          this.vy += CONFIG.GRAVITY * dt * 1.1;
        }

        this.vy += CONFIG.GRAVITY * dt;
        this.vy = Math.min(this.vy, 680);

        const prevBottom = this.y + this.h;
        this.x += this.vx * dt;
        this.y += this.vy * dt;

        // One-way timber scaffold platform collision
        this.grounded = false;
        const dropThrough = moveDown && !this.onLadder;
        if (this.vy >= 0) {
          for (let i = 0; i < level.platforms.length; i++) {
            const p = level.platforms[i];
            if (p.state === 'fallen') continue;
            if (dropThrough && !p.main) continue;
            const overlapX = this.x + this.w - 3 > p.x && this.x + 3 < p.x + p.w;
            if (overlapX && prevBottom <= p.y + 8 && this.y + this.h >= p.y) {
              this.y = p.y - this.h;
              if (p.unstable && p.state === 'solid') {
                p.state = 'shaking';
                p.timer = 1.1;
              }
              if (!prevGrounded && this.vy > 180) {
                this.scaleX = 1.18;
                this.scaleY = 0.82;
                audio.playStep();
                particles.emit(this.centerX, p.y, 5, {
                  color: '#dfc79e',
                  speedMin: 15,
                  speedMax: 55,
                  sizeMin: 1.4,
                  sizeMax: 2.8,
                  lifeMin: 0.2,
                  lifeMax: 0.4,
                  angle: -Math.PI / 2,
                  spread: Math.PI * 0.9,
                  gravity: 110,
                });
              }
              this.vy = 0;
              this.grounded = true;
              break;
            }
          }
        }
      }

      // Solid horizontal collision with closed/partially-closed wooden shutters
      for (let i = 0; i < level.shutters.length; i++) {
        const sh = level.shutters[i];
        const shY = sh.y - sh.openAmount * sh.openOffset;
        const overlapY = this.y + this.h > shY + 4 && this.y < shY + sh.h - 4;
        if (overlapY && this.x + this.w > sh.x && this.x < sh.x + sh.w) {
          const playerMid = this.x + this.w * 0.5;
          const shutterMid = sh.x + sh.w * 0.5;
          if (playerMid < shutterMid) {
            this.x = sh.x - this.w;
          } else {
            this.x = sh.x + sh.w;
          }
          this.vx = 0;
        }
      }

      // Clamp horizontally between dome pillars and vertically inside viewport
      const minX = 78;
      const maxX = 822 - this.w;
      this.x = MathUtils.clamp(this.x, minX, maxX);
      if (this.y < CONFIG.HUD_HEIGHT + 4) {
        this.y = CONFIG.HUD_HEIGHT + 4;
        this.vy = Math.max(0, this.vy);
      }
      if (this.y + this.h > 448) {
        this.y = 448 - this.h;
        this.vy = 0;
        this.grounded = true;
      }

      // Smoothly recover squash & stretch back to (1, 1)
      this.scaleX = MathUtils.lerp(this.scaleX, 1, Math.min(1, dt * 14));
      this.scaleY = MathUtils.lerp(this.scaleY, 1, Math.min(1, dt * 14));

      // Walk cadence
      if (this.grounded && Math.abs(this.vx) > 25) {
        this.animTime += dt * Math.abs(this.vx) * 0.06;
        this.stepAccum += dt * Math.abs(this.vx);
        if (this.stepAccum > 78) {
          this.stepAccum = 0;
          audio.playStep();
        }
      } else if (this.onLadder && Math.abs(this.vy) > 15) {
        this.animTime += dt * 10;
      } else {
        this.animTime += dt * 2.2;
      }

      if (this.polishAnim > 0) this.polishAnim = Math.max(0, this.polishAnim - dt * 2.5);

      // Update flowing terracotta scarf trail
      const anchorX = this.centerX - this.facing * 4;
      const anchorY = this.y + 13;
      this.scarf[0].x = anchorX;
      this.scarf[0].y = anchorY;
      for (let i = 1; i < this.scarf.length; i++) {
        const prev = this.scarf[i - 1];
        const curr = this.scarf[i];
        curr.x += (-this.facing * 26 + Math.sin(this.animTime * 2 + i) * 14) * dt;
        curr.y += 18 * dt;
        const dx = curr.x - prev.x;
        const dy = curr.y - prev.y;
        const d = Math.hypot(dx, dy) || 1;
        const segLen = 4.6;
        if (d > segLen) {
          curr.x = prev.x + (dx / d) * segLen;
          curr.y = prev.y + (dy / d) * segLen;
        }
      }
    }
  }

  /* ------------------------------------------------------------------------
     9. InputHandler — Mouse/Touch Mirror Aiming + Keyboard Controls
     ------------------------------------------------------------------------ */
  class InputHandler {
    constructor(canvas, game) {
      this.canvas = canvas;
      this.game = game;
      this.keys = new Set();
      this.jumpQueued = false;
      this.pointerX = -100;
      this.pointerY = -100;
      this.draggingMirror = null;
      this.dragOffset = 0;
      this.hoveredMirror = null;
      this.lastPointerAngle = 0;
      this.bind();
    }

    toCanvasCoords(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = CONFIG.WIDTH / rect.width;
      const scaleY = CONFIG.HEIGHT / rect.height;
      return {
        x: (clientX - rect.left) * scaleX,
        y: (clientY - rect.top) * scaleY,
      };
    }

    isDown(...codes) {
      for (let i = 0; i < codes.length; i++) {
        if (this.keys.has(codes[i])) return true;
      }
      return false;
    }

    consumeJump() {
      const j = this.jumpQueued;
      this.jumpQueued = false;
      return j;
    }

    bind() {
      if (this._bound) return;
      this._bound = true;
      window.addEventListener('keydown', (e) => {
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
          e.preventDefault();
        }
        this.game.audio.unlock();
        if (!this.keys.has(e.code)) {
          if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
            this.jumpQueued = true;
          }
          this.game.onKeyPress(e.code);
        }
        this.keys.add(e.code);
      });

      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.code);
      });

      this.canvas.addEventListener('pointermove', (e) => {
        const pt = this.toCanvasCoords(e.clientX, e.clientY);
        this.pointerX = pt.x;
        this.pointerY = pt.y;
        this.handlePointerMove(pt.x, pt.y, e.shiftKey);
      });

      this.canvas.addEventListener('pointerdown', (e) => {
        this.canvas.focus();
        this.game.audio.unlock();
        const pt = this.toCanvasCoords(e.clientX, e.clientY);
        this.pointerX = pt.x;
        this.pointerY = pt.y;
        this.canvas.setPointerCapture(e.pointerId);
        this.handlePointerDown(pt.x, pt.y);
      });

      this.canvas.addEventListener('pointerup', (e) => {
        this.draggingMirror = null;
        if (this.canvas.hasPointerCapture(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
      });

      this.canvas.addEventListener('wheel', (e) => {
        const pt = this.toCanvasCoords(e.clientX, e.clientY);
        const mirror = this.game.findMirrorAt(pt.x, pt.y, CONFIG.MIRROR_GRAB_RADIUS + 8);
        if (mirror && this.game.state === 'playing') {
          e.preventDefault();
          const step = e.shiftKey ? deg(0.75) : deg(2.5);
          const dir = e.deltaY > 0 ? 1 : -1;
          this.game.rotateMirror(mirror, mirror.angle + dir * step, false);
        }
      }, { passive: false });
    }

    handlePointerDown(x, y) {
      if (this.game.handleButtonClick(x, y)) return;

      if (this.game.state !== 'playing') return;

      const m = this.game.findMirrorAt(x, y, CONFIG.MIRROR_GRAB_RADIUS);
      if (m) {
        this.draggingMirror = m;
        this.lastPointerAngle = Math.atan2(y - m.y, x - m.x);
        this.dragOffset = m.angle - this.lastPointerAngle;
        this.game.audio.playBrassTick(1.1);
      }
    }

    handlePointerMove(x, y, shiftKey) {
      if (this.game.state === 'playing' && this.draggingMirror) {
        const m = this.draggingMirror;
        const dist = Math.hypot(x - m.x, y - m.y);
        if (dist > 8) {
          const ptrAngle = Math.atan2(y - m.y, x - m.x);
          let targetAngle = ptrAngle + this.dragOffset;
          this.game.rotateMirror(m, targetAngle, !shiftKey);
        }
        this.canvas.style.cursor = 'grabbing';
        return;
      }

      if (this.game.isOverInteractiveButton(x, y)) {
        this.hoveredMirror = null;
        this.canvas.style.cursor = 'pointer';
        return;
      }

      if (this.game.state === 'playing') {
        const m = this.game.findMirrorAt(x, y, CONFIG.MIRROR_GRAB_RADIUS);
        this.hoveredMirror = m;
        this.canvas.style.cursor = m ? 'grab' : 'default';
      } else {
        this.hoveredMirror = null;
        this.canvas.style.cursor = 'default';
      }
    }
  }

  /* ------------------------------------------------------------------------
     10. DomeRenderer — Cached Architecture, Timber Scaffolds & Volumetric Light
     ------------------------------------------------------------------------ */
  class DomeRenderer {
    constructor() {
      this.bgCanvas = document.createElement('canvas');
      this.bgCanvas.width = CONFIG.WIDTH;
      this.bgCanvas.height = CONFIG.HEIGHT;
      this.buildStaticDomeBackground();
    }

    /** Pre-renders the lush Renaissance coffered cupola dome onto an offscreen canvas */
    buildStaticDomeBackground() {
      const ctx = this.bgCanvas.getContext('2d');
      const W = CONFIG.WIDTH;
      const H = CONFIG.HEIGHT;

      // Base warm Renaissance sandstone cupola gradient
      const bgGrad = ctx.createRadialGradient(W * 0.5, 42, 18, W * 0.5, 290, 620);
      bgGrad.addColorStop(0.0, '#d8aa6a');
      bgGrad.addColorStop(0.14, '#9b6b3e');
      bgGrad.addColorStop(0.38, '#5f3f27');
      bgGrad.addColorStop(0.72, '#352216');
      bgGrad.addColorStop(1.0, '#1a110b');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Subtle painted fresco dome shell plaster rings (horizontal ribs)
      const cx = W * 0.5;
      const cy = 545;
      ctx.save();
      for (let i = 0; i < 6; i++) {
        const ry = 210 + i * 56;
        const rx = 310 + i * 98;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, Math.PI, Math.PI * 2);
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(22, 12, 6, 0.36)' : 'rgba(242, 206, 146, 0.08)';
        ctx.lineWidth = i % 2 === 0 ? 5 : 2;
        ctx.stroke();
      }

      // Subtle painted lapis-and-gold celestial fresco band near upper cupola
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy, 430, 488, 0, Math.PI * 1.18, Math.PI * 1.82);
      ctx.strokeStyle = 'rgba(34, 72, 132, 0.24)';
      ctx.lineWidth = 34;
      ctx.stroke();

      // Delicate gold stars nestled along the lapis fresco band
      for (let i = 0; i < 15; i++) {
        const a = Math.PI * (1.2 + (i / 14) * 0.6);
        const sx = cx + Math.cos(a) * 430;
        const sy = cy + Math.sin(a) * 488;
        if (sy > 52 && sy < 195) {
          ctx.fillStyle = 'rgba(248, 224, 152, 0.32)';
          ctx.beginPath();
          ctx.arc(sx, sy, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Vaulted coffered dome ribs converging toward the high oculus
      const ribCount = 12;
      for (let i = 0; i <= ribCount; i++) {
        const t = i / ribCount;
        const bottomX = 36 + t * (W - 72);
        const topX = W * 0.5 + (t - 0.5) * 145;
        const ctrlX = (bottomX + topX) * 0.5 + (t - 0.5) * 185;
        const ctrlY = 175;

        // Shadow rib side
        ctx.beginPath();
        ctx.moveTo(topX, 42);
        ctx.quadraticCurveTo(ctrlX, ctrlY, bottomX, H);
        ctx.strokeStyle = 'rgba(20, 11, 6, 0.44)';
        ctx.lineWidth = 10;
        ctx.stroke();

        // Warm lit rib stone edge
        ctx.beginPath();
        ctx.moveTo(topX + 2, 42);
        ctx.quadraticCurveTo(ctrlX + 2, ctrlY, bottomX + 2, H);
        ctx.strokeStyle = 'rgba(218, 174, 114, 0.14)';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Recessed gilded coffer rosettes between ribs
        if (i < ribCount && i % 2 === 0) {
          const midT = (i + 0.5) / ribCount;
          const mBotX = 36 + midT * (W - 72);
          const mTopX = W * 0.5 + (midT - 0.5) * 145;
          const rx = (mBotX + mTopX) * 0.5;
          for (const ry of [140, 215, 290]) {
            ctx.fillStyle = 'rgba(24, 13, 7, 0.22)';
            ctx.beginPath();
            ctx.arc(rx, ry, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(228, 188, 116, 0.16)';
            ctx.beginPath();
            ctx.arc(rx, ry, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Delicate inlaid Renaissance fresco border arches & fluted pilasters along drum wall
      ctx.strokeStyle = 'rgba(232, 194, 124, 0.14)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        const ax = 128 + i * 128;
        // Outer & inner painted niche arch
        ctx.beginPath();
        ctx.arc(ax, 412, 46, Math.PI, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ax, 412, 38, Math.PI, 0);
        ctx.stroke();
        // Soft painted terracotta fresco wash inside niche
        ctx.fillStyle = 'rgba(138, 62, 42, 0.08)';
        ctx.beginPath();
        ctx.arc(ax, 412, 36, Math.PI, 0);
        ctx.lineTo(ax + 36, 448);
        ctx.lineTo(ax - 36, 448);
        ctx.closePath();
        ctx.fill();
        // Side fluted pilaster lines
        ctx.fillStyle = 'rgba(232, 194, 124, 0.08)';
        ctx.fillRect(ax - 52, 376, 8, 72);
        ctx.fillRect(ax + 44, 376, 8, 72);
        // Subtle laurel garland curve below arch
        ctx.beginPath();
        ctx.arc(ax, 364, 20, Math.PI * 0.2, Math.PI * 0.8);
        ctx.stroke();
      }

      // Subtle ceramic pigment bowls resting along the main deck background
      const bowls = [
        { x: 108, c: '#3b8bff' }, // Lapis
        { x: 132, c: '#f24c38' }, // Cinnabar
        { x: 156, c: '#f5b822' }, // Ochre
        { x: 760, c: '#2ec97f' }, // Verdigris
        { x: 786, c: '#a955f2' }, // Tyrian
      ];
      for (let i = 0; i < bowls.length; i++) {
        const b = bowls[i];
        ctx.fillStyle = '#5c3c24';
        ctx.beginPath();
        ctx.ellipse(b.x, 445, 9, 4, 0, 0, Math.PI);
        ctx.fill();
        ctx.fillStyle = b.c;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.ellipse(b.x, 444, 7.5, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Warm parchment dust vignette & aged fresco plaster speckles
      for (let i = 0; i < 550; i++) {
        const sx = Math.random() * W;
        const sy = 44 + Math.random() * (H - 44);
        const r = 0.6 + Math.random() * 1.8;
        ctx.fillStyle =
          Math.random() > 0.5
            ? `rgba(248, 224, 172, ${0.02 + Math.random() * 0.04})`
            : `rgba(18, 10, 5, ${0.04 + Math.random() * 0.06})`;
        ctx.fillRect(sx, sy, r, r);
      }

      // Faint sanguine compass rose sketched behind the center of the dome (sinopia motif)
      ctx.save();
      ctx.translate(cx, 274);
      ctx.strokeStyle = 'rgba(184, 78, 48, 0.11)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 124, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 108, 0, Math.PI * 2);
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 44, Math.sin(a) * 44);
        ctx.lineTo(Math.cos(a) * 124, Math.sin(a) * 124);
        ctx.stroke();
      }
      ctx.restore();

      // Deep ground shadow beneath lower deck
      const floorGrad = ctx.createLinearGradient(0, 444, 0, H);
      floorGrad.addColorStop(0, 'rgba(12, 7, 3, 0.25)');
      floorGrad.addColorStop(0.5, 'rgba(12, 7, 3, 0.85)');
      floorGrad.addColorStop(1, '#0e0804');
      ctx.fillStyle = floorGrad;
      ctx.fillRect(0, 444, W, H - 444);

      // Soft warm corner vignette
      const vig = ctx.createRadialGradient(W * 0.5, H * 0.45, 250, W * 0.5, H * 0.5, 560);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(10, 5, 2, 0.48)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    render(ctx, game) {
      const { time, levelState, opticsResult, player, particles, input, state } = game;

      // 1. Static dome masonry & coffered vault
      ctx.drawImage(this.bgCanvas, 0, 0);

      // 2. Twilight tinting as daylight sundial runs low
      if (state === 'playing' || state === 'levelComplete' || state === 'timeout' || state === 'failed') {
        const ratio = levelState.timeLeft / levelState.timeLimit;
        if (ratio < 0.4) {
          const dusk = (0.4 - ratio) / 0.4;
          ctx.fillStyle = `rgba(34, 18, 42, ${dusk * 0.28})`;
          ctx.fillRect(0, CONFIG.HUD_HEIGHT, CONFIG.WIDTH, CONFIG.HEIGHT - CONFIG.HUD_HEIGHT);
        }
      }

      // 3. Soft volumetric god-ray cone from the cupola oculus
      this.drawOculusGodRays(ctx, levelState.oculus, time);

      // 4. Timber scaffold cross-braces & support posts (background layer)
      this.drawScaffoldSupports(ctx, levelState);

      // 5. Copper sensor conduits inlaid into the stone
      this.drawConduits(ctx, levelState, opticsResult);

      // 6. Rope ladders
      this.drawLadders(ctx, levelState.ladders);

      // 7. Timber scaffold walking planks & main deck
      this.drawPlatforms(ctx, levelState.platforms);

      // 8. Outer stone dome pillars & sliding shutters
      this.drawPillars(ctx, levelState.pillars);
      this.drawShutters(ctx, levelState.shutters);

      // 9. Ambient floating dust motes (behind rays)
      this.drawDustMotes(ctx, particles.motes, time);

      // 10. Gold leaf collectibles
      this.drawGoldLeaves(ctx, levelState.goldLeaves, time);

      // 11. Fresco medallions (sinopia chalk → glowing Renaissance paint)
      this.drawFrescoes(ctx, levelState.frescoes, opticsResult, time);

      // 12. Sun-dial sensors
      this.drawSensors(ctx, levelState.sensors, opticsResult, time);

      // 13. Swinging pulley crates
      this.drawCrates(ctx, levelState.crates);

      // 14. Hint chalk sinopia guide rays (when toggled)
      if (game.hintTimer > 0) {
        this.drawHintGuides(ctx, levelState, game.hintTimer, time);
      }

      // 15. Volumetric light beams (additive glow)
      this.drawLightBeams(ctx, opticsResult, time);

      // 16. Pigment glass filters (stained glass lenses)
      this.drawGlasses(ctx, levelState.glasses, opticsResult, time);

      // 17. Oculus brass sun-aperture at top of dome
      this.drawOculusAperture(ctx, levelState.oculus, time);

      // 18. Apprentice Artisan (player character)
      this.drawPlayer(ctx, player, levelState, time);

      // 19. Brass catoptric mirrors & half-silvered splitters
      this.drawMirrors(ctx, levelState.mirrors, input, player, game.hintTimer > 0, time);

      // 19b. Movable tilting balance beam supporting fragile crystal payload
      if (state === 'playing') {
        this.drawBalanceBeam(ctx, game.balanceBeam, time);
        if (levelState.id === 1) {
          this.drawBeginnerGuides(ctx, levelState, time);
        }
      }

      // 20. Active burst particles
      this.drawParticles(ctx, particles.particles);

      // 21. In-canvas diegetic HUD bar (smoothly slides down when leaving title)
      if (game.hudSlide > 0.01) {
        const hudOffsetY = -CONFIG.HUD_HEIGHT * (1 - MathUtils.easeOutCubic(game.hudSlide));
        this.drawHUD(ctx, game, hudOffsetY);
      }

      // 22. Overlay screens with smooth entrance animations
      if (state === 'title') {
        this.drawTitleOverlay(ctx, game);
      } else if (state === 'levelComplete') {
        this.drawLevelCompleteOverlay(ctx, game);
      } else if (state === 'timeout') {
        this.drawTimeoutOverlay(ctx, game);
      } else if (state === 'failed') {
        this.drawFailedOverlay(ctx, game);
      } else if (state === 'victory') {
        this.drawVictoryOverlay(ctx, game);
      }

      // 23. Gilded oculus aperture scene transition curtain
      if (game.transition && game.transition.active) {
        this.drawTransitionCurtain(ctx, game.transition, levelState.oculus);
      }
    }

    drawOculusGodRays(ctx, oculus, time) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sway = Math.sin(time * 0.35) * 14;
      const g = ctx.createRadialGradient(oculus.x, oculus.y, 6, oculus.x + sway, oculus.y + 180, 260);
      g.addColorStop(0, 'rgba(255, 232, 166, 0.24)');
      g.addColorStop(0.45, 'rgba(245, 198, 108, 0.09)');
      g.addColorStop(1, 'rgba(245, 198, 108, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(oculus.x - 42, oculus.y - 12);
      ctx.lineTo(oculus.x + 42, oculus.y - 12);
      ctx.lineTo(oculus.x + 175 + sway, 460);
      ctx.lineTo(oculus.x - 175 + sway, 460);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawOculusAperture(ctx, oculus, time) {
      ctx.save();
      ctx.translate(oculus.x, oculus.y);

      // Sunburst glow
      const pulse = 1 + Math.sin(time * 2.4) * 0.08;
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 40 * pulse);
      glow.addColorStop(0, 'rgba(255, 252, 224, 0.95)');
      glow.addColorStop(0.35, 'rgba(255, 214, 106, 0.55)');
      glow.addColorStop(1, 'rgba(255, 190, 60, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 40 * pulse, 0, Math.PI * 2);
      ctx.fill();

      // Ornate brass semi-dome frame
      ctx.fillStyle = PALETTE.brassDark;
      ctx.strokeStyle = PALETTE.brassBright;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, -4, 24, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing lens aperture
      ctx.fillStyle = '#fff9df';
      ctx.beginPath();
      ctx.ellipse(0, 2, 13, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    drawScaffoldSupports(ctx, level) {
      ctx.save();
      for (let i = 0; i < level.platforms.length; i++) {
        const p = level.platforms[i];
        if (p.main) continue;

        const leftPost = p.x + 12;
        const rightPost = p.x + p.w - 12;
        const bottomY = 450;

        // Vertical timber legs down to main deck
        ctx.fillStyle = '#3b2413';
        ctx.fillRect(leftPost - 4, p.y + p.h - 2, 8, bottomY - (p.y + p.h - 2));
        ctx.fillRect(rightPost - 4, p.y + p.h - 2, 8, bottomY - (p.y + p.h - 2));

        // Edge highlights
        ctx.fillStyle = 'rgba(198, 146, 92, 0.25)';
        ctx.fillRect(leftPost - 4, p.y + p.h - 2, 2, bottomY - (p.y + p.h - 2));
        ctx.fillRect(rightPost - 4, p.y + p.h - 2, 2, bottomY - (p.y + p.h - 2));

        // Diagonal wooden X-bracing under catwalk
        ctx.strokeStyle = 'rgba(92, 56, 30, 0.65)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(leftPost, p.y + p.h);
        ctx.lineTo(rightPost, Math.min(bottomY, p.y + 88));
        ctx.moveTo(rightPost, p.y + p.h);
        ctx.lineTo(leftPost, Math.min(bottomY, p.y + 88));
        ctx.stroke();

        // Subtle waist-high timber guardrail behind platform
        const railY = p.y - 24;
        ctx.strokeStyle = 'rgba(120, 76, 40, 0.45)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(p.x + 4, railY);
        ctx.lineTo(p.x + p.w - 4, railY);
        ctx.stroke();
        for (let rx = p.x + 12; rx <= p.x + p.w - 10; rx += 62) {
          ctx.beginPath();
          ctx.moveTo(rx, p.y);
          ctx.lineTo(rx, railY - 3);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    drawPlatforms(ctx, platforms) {
      ctx.save();
      for (let i = 0; i < platforms.length; i++) {
        const p = platforms[i];
        if (p.state === 'fallen') {
          // Ghost dashed outline showing where the unstable plank will reform
          ctx.strokeStyle = 'rgba(232, 198, 132, 0.32)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([6, 5]);
          ctx.strokeRect(p.x, p.y, p.w, p.h);
          ctx.setLineDash([]);
          continue;
        }
        const shakeX = p.state === 'shaking' ? Math.sin(performance.now() * 0.05) * 2.5 : 0;
        const shakeY = p.state === 'shaking' ? Math.cos(performance.now() * 0.04) * 1.2 : 0;
        ctx.save();
        ctx.translate(shakeX, shakeY);
        // Plank body gradient
        const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
        if (p.unstable) {
          g.addColorStop(0, p.state === 'shaking' ? '#e8a872' : '#c98e52');
          g.addColorStop(0.55, p.state === 'shaking' ? '#9c522c' : '#854e27');
          g.addColorStop(1, '#422212');
        } else {
          g.addColorStop(0, PALETTE.woodHighlight);
          g.addColorStop(0.22, PALETTE.woodLight);
          g.addColorStop(0.68, PALETTE.woodMid);
          g.addColorStop(1, PALETTE.woodDark);
        }
        ctx.fillStyle = g;
        ctx.fillRect(p.x, p.y, p.w, p.h);

        // Wood plank grain lines & seams
        ctx.strokeStyle = 'rgba(32, 18, 8, 0.52)';
        ctx.lineWidth = 1;
        for (let x = p.x + 56; x < p.x + p.w - 12; x += 56) {
          ctx.beginPath();
          ctx.moveTo(x, p.y + 1);
          ctx.lineTo(x, p.y + p.h - 1);
          ctx.stroke();
        }

        // Top sunlit bevel
        ctx.fillStyle = 'rgba(255, 228, 174, 0.36)';
        ctx.fillRect(p.x, p.y, p.w, 2);

        // Dark outer outline
        ctx.strokeStyle = '#24140a';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(p.x, p.y, p.w, p.h);

        // Wrought iron bolt heads
        ctx.fillStyle = PALETTE.iron;
        for (let bx = p.x + 12; bx < p.x + p.w - 8; bx += 56) {
          ctx.beginPath();
          ctx.arc(bx, p.y + p.h * 0.5, 2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();
    }

    drawLadders(ctx, ladders) {
      ctx.save();
      for (let i = 0; i < ladders.length; i++) {
        const l = ladders[i];
        const half = 11;
        // Side hemp ropes
        ctx.strokeStyle = PALETTE.rope;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(l.x - half, l.y1 - 4);
        ctx.lineTo(l.x - half, l.y2);
        ctx.moveTo(l.x + half, l.y1 - 4);
        ctx.lineTo(l.x + half, l.y2);
        ctx.stroke();

        // Dark shadow edge on ropes
        ctx.strokeStyle = 'rgba(40, 24, 12, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(l.x - half + 1.5, l.y1 - 4);
        ctx.lineTo(l.x - half + 1.5, l.y2);
        ctx.moveTo(l.x + half + 1.5, l.y1 - 4);
        ctx.lineTo(l.x + half + 1.5, l.y2);
        ctx.stroke();

        // Wooden rungs
        for (let ry = l.y1 + 14; ry < l.y2 - 8; ry += 20) {
          ctx.fillStyle = PALETTE.woodLight;
          ctx.fillRect(l.x - half - 2, ry - 2, half * 2 + 4, 4.5);
          ctx.fillStyle = '#2c180b';
          ctx.fillRect(l.x - half - 2, ry + 1.5, half * 2 + 4, 1.5);
        }
      }
      ctx.restore();
    }

    drawPillars(ctx, pillars) {
      ctx.save();
      for (let i = 0; i < pillars.length; i++) {
        const p = pillars[i];
        const g = ctx.createLinearGradient(p.x, 0, p.x + p.w, 0);
        g.addColorStop(0, '#2a1b12');
        g.addColorStop(0.35, '#593c28');
        g.addColorStop(0.7, '#3c2719');
        g.addColorStop(1, '#1d120b');
        ctx.fillStyle = g;
        ctx.fillRect(p.x, p.y, p.w, p.h);

        // Masonry joints
        ctx.strokeStyle = 'rgba(18, 10, 5, 0.5)';
        ctx.lineWidth = 1;
        for (let y = p.y + 32; y < p.y + p.h; y += 32) {
          ctx.beginPath();
          ctx.moveTo(p.x, y);
          ctx.lineTo(p.x + p.w, y);
          ctx.stroke();
        }

        // Carved classical Corinthian-style capital & plinth base
        ctx.fillStyle = PALETTE.stoneLight;
        ctx.fillRect(p.x - 4, p.y + 4, p.w + 8, 10);
        ctx.fillStyle = 'rgba(248, 224, 168, 0.28)';
        ctx.fillRect(p.x - 4, p.y + 4, p.w + 8, 2);
        ctx.fillStyle = PALETTE.stoneMid;
        ctx.fillRect(p.x - 4, p.y + p.h - 24, p.w + 8, 12);
      }
      ctx.restore();
    }

    drawConduits(ctx, level, optics) {
      if (!level.sensors.length) return;
      ctx.save();
      for (let i = 0; i < level.sensors.length; i++) {
        const s = level.sensors[i];
        const sh = level.shutters.find((x) => x.id === s.targetShutter);
        if (!sh) continue;
        const active = optics.hitSensorIds.has(s.id);
        ctx.strokeStyle = active ? '#ffe280' : 'rgba(186, 106, 62, 0.45)';
        ctx.lineWidth = active ? 3.5 : 2.5;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y + s.r * 0.5);
        ctx.lineTo(s.x, 456);
        ctx.lineTo(sh.x + sh.w * 0.5, 456);
        ctx.lineTo(sh.x + sh.w * 0.5, sh.y + sh.h - sh.openAmount * sh.openOffset);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    drawShutters(ctx, shutters) {
      ctx.save();
      for (let i = 0; i < shutters.length; i++) {
        const s = shutters[i];
        const cy = s.y - s.openAmount * s.openOffset;

        // Guide tracks
        ctx.fillStyle = 'rgba(20, 12, 8, 0.55)';
        ctx.fillRect(s.x - 2, s.y - s.openOffset, 3, s.h + s.openOffset);
        ctx.fillRect(s.x + s.w - 1, s.y - s.openOffset, 3, s.h + s.openOffset);

        // Shutter slab
        const g = ctx.createLinearGradient(s.x, cy, s.x + s.w, cy);
        g.addColorStop(0, '#4f2f17');
        g.addColorStop(0.5, '#8a5730');
        g.addColorStop(1, '#3b2110');
        ctx.fillStyle = g;
        ctx.fillRect(s.x, cy, s.w, s.h);
        ctx.strokeStyle = PALETTE.brassMid;
        ctx.lineWidth = 2;
        ctx.strokeRect(s.x, cy, s.w, s.h);

        // Brass chevron straps
        ctx.strokeStyle = 'rgba(236, 208, 132, 0.48)';
        ctx.lineWidth = 1.5;
        for (let y = cy + 18; y < cy + s.h - 10; y += 24) {
          ctx.beginPath();
          ctx.moveTo(s.x + 2, y);
          ctx.lineTo(s.x + s.w - 2, y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    drawCrates(ctx, crates) {
      ctx.save();
      for (let i = 0; i < crates.length; i++) {
        const c = crates[i];
        // Brass pulley wheel at pivot
        ctx.fillStyle = PALETTE.brassDark;
        ctx.strokeStyle = PALETTE.brassBright;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(c.pivotX, c.pivotY, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Rope line
        ctx.strokeStyle = PALETTE.rope;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(c.pivotX, c.pivotY);
        ctx.lineTo(c.cx, c.cy - c.h * 0.5);
        ctx.stroke();

        // Crate box
        const x = c.cx - c.w * 0.5;
        const y = c.cy - c.h * 0.5;
        ctx.fillStyle = PALETTE.woodMid;
        ctx.fillRect(x, y, c.w, c.h);
        ctx.strokeStyle = PALETTE.woodDark;
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x, y, c.w, c.h);

        // Diagonal cross-slat
        ctx.beginPath();
        ctx.moveTo(x + 2, y + 2);
        ctx.lineTo(x + c.w - 2, y + c.h - 2);
        ctx.moveTo(x + c.w - 2, y + 2);
        ctx.lineTo(x + 2, y + c.h - 2);
        ctx.stroke();

        // Iron corner straps
        ctx.fillStyle = PALETTE.brassMid;
        ctx.fillRect(x - 1, y - 1, 6, 4);
        ctx.fillRect(x + c.w - 5, y - 1, 6, 4);
      }
      ctx.restore();
    }

    drawSensors(ctx, sensors, optics, time) {
      ctx.save();
      for (let i = 0; i < sensors.length; i++) {
        const s = sensors[i];
        const lit = optics.hitSensorIds.has(s.id);
        ctx.save();
        ctx.translate(s.x, s.y);

        if (lit) {
          const g = ctx.createRadialGradient(0, 0, 4, 0, 0, s.r * 1.9);
          g.addColorStop(0, 'rgba(255, 232, 130, 0.72)');
          g.addColorStop(1, 'rgba(255, 200, 60, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, s.r * 1.9, 0, Math.PI * 2);
          ctx.fill();
        }

        // Brass sundial housing
        ctx.fillStyle = lit ? '#8e6222' : '#3a2718';
        ctx.strokeStyle = lit ? '#fff0a8' : PALETTE.brassMid;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, s.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Rotating sunburst spokes inside sensor
        ctx.save();
        ctx.rotate(lit ? time * 1.8 : 0);
        ctx.strokeStyle = lit ? '#fff5c2' : 'rgba(232, 198, 128, 0.5)';
        ctx.lineWidth = 2;
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * 6, Math.sin(a) * 6);
          ctx.lineTo(Math.cos(a) * (s.r - 6), Math.sin(a) * (s.r - 6));
          ctx.stroke();
        }
        ctx.restore();

        // Center jewel
        ctx.fillStyle = lit ? '#fffde0' : '#9c6c34';
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fill();

        // Small "GATE" brass tag below
        ctx.font = '600 9px Cinzel, Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = lit ? '#fff0a8' : PALETTE.parchmentDim;
        ctx.fillText('DIAL', 0, s.r + 13);

        ctx.restore();
      }
      ctx.restore();
    }

    drawFrescoes(ctx, frescoes, optics, time) {
      ctx.save();
      for (let i = 0; i < frescoes.length; i++) {
        const f = frescoes[i];
        const info = PigmentSystem.get(f.color);
        const colors = optics.hitFrescoIds.get(f.id);
        const matching = colors && colors.has(f.color);
        const wrongHit = colors && !matching && !f.sealed;
        const pct = MathUtils.clamp(f.charge, 0, 1);

        ctx.save();
        ctx.translate(f.x, f.y);

        // Radiant aura when charging or sealed
        if (f.sealed || matching) {
          const auraR = f.r * (1.7 + (f.sealed ? Math.sin(time * 2.5 + i) * 0.08 : 0.12));
          const g = ctx.createRadialGradient(0, 0, f.r * 0.3, 0, 0, auraR);
          g.addColorStop(0, info.glow);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalAlpha = f.sealed ? 0.52 : 0.38;
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, auraR, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        // Wet plaster medallion background (shifts from chalk parchment to rich pigment)
        const discGrad = ctx.createRadialGradient(-4, -5, 2, 0, 0, f.r);
        if (f.sealed) {
          discGrad.addColorStop(0, info.core);
          discGrad.addColorStop(0.55, info.hex);
          discGrad.addColorStop(1, info.dark);
        } else {
          discGrad.addColorStop(0, '#5a4534');
          discGrad.addColorStop(1, '#2b1e15');
        }
        ctx.fillStyle = discGrad;
        ctx.beginPath();
        ctx.arc(0, 0, f.r, 0, Math.PI * 2);
        ctx.fill();

        // Bloom overlay while actively charging
        if (!f.sealed && pct > 0.01) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(0, 0, f.r * (0.25 + 0.75 * pct), 0, Math.PI * 2);
          ctx.fillStyle = info.hex;
          ctx.globalAlpha = 0.28 + pct * 0.52;
          ctx.fill();
          ctx.restore();
        }

        // Icon inside medallion (sinopia chalk → gilded Renaissance fresco)
        const strokeColor = f.sealed ? '#fff8de' : matching ? info.core : 'rgba(218, 128, 98, 0.72)';
        this.drawFrescoIcon(ctx, f.icon, f.r * 0.58, strokeColor, f.sealed ? info.core : null);

        // Carved limestone / target-pigment bezel ring
        ctx.strokeStyle = f.sealed ? '#ffea9a' : info.hex;
        ctx.lineWidth = f.sealed ? 4 : 3.2;
        ctx.beginPath();
        ctx.arc(0, 0, f.r, 0, Math.PI * 2);
        ctx.stroke();

        // Outer fine brass ring
        ctx.strokeStyle = 'rgba(255, 240, 198, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, f.r + 3.5, 0, Math.PI * 2);
        ctx.stroke();

        // Charging progress arc
        if (!f.sealed && pct > 0.01) {
          ctx.strokeStyle = info.core;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, f.r + 6, -Math.PI * 0.5, -Math.PI * 0.5 + pct * Math.PI * 2);
          ctx.stroke();
        }

        // Wrong color gentle shake indicator
        if (wrongHit) {
          const pulse = 0.5 + Math.sin(time * 8) * 0.35;
          ctx.strokeStyle = `rgba(255, 245, 220, ${pulse})`;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, f.r + 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Label pigment name neatly below unsealed medallion
        if (!f.sealed) {
          ctx.font = '600 9.5px Cinzel, Georgia, serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(18, 10, 6, 0.8)';
          ctx.fillText(info.name.toUpperCase(), 0, f.r + 16);
          ctx.fillStyle = info.core;
          ctx.fillText(info.name.toUpperCase(), 0, f.r + 15);
        }

        ctx.restore();
      }
      ctx.restore();
    }

    drawFrescoIcon(ctx, icon, r, color, fill) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = fill || color;
      ctx.lineWidth = 1.9;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (icon === 'sun') {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
        if (fill) ctx.fill();
        ctx.stroke();
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * r * 0.65, Math.sin(a) * r * 0.65);
          ctx.lineTo(Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05);
          ctx.stroke();
        }
      } else if (icon === 'dove') {
        ctx.beginPath();
        ctx.moveTo(-r * 0.9, r * 0.15);
        ctx.quadraticCurveTo(-r * 0.25, -r * 0.9, r * 0.25, -r * 0.1);
        ctx.quadraticCurveTo(r * 0.65, -r * 0.45, r * 0.92, -r * 0.1);
        ctx.quadraticCurveTo(r * 0.45, r * 0.35, -r * 0.15, r * 0.45);
        ctx.quadraticCurveTo(-r * 0.55, r * 0.55, -r * 0.9, r * 0.15);
        if (fill) {
          ctx.globalAlpha = 0.85;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.stroke();
      } else if (icon === 'laurel') {
        ctx.beginPath();
        ctx.arc(0, r * 0.08, r * 0.68, Math.PI * 0.2, Math.PI * 0.8, true);
        ctx.stroke();
        for (let side of [-1, 1]) {
          for (let k = 0; k < 4; k++) {
            const a = Math.PI * 0.62 - k * 0.34;
            const lx = side * Math.cos(a) * r * 0.68;
            const ly = r * 0.08 + Math.sin(a) * r * 0.68;
            ctx.beginPath();
            ctx.ellipse(lx, ly, r * 0.24, r * 0.1, side * -0.5, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      } else if (icon === 'chalice') {
        ctx.beginPath();
        ctx.moveTo(-r * 0.58, -r * 0.65);
        ctx.quadraticCurveTo(-r * 0.52, r * 0.12, 0, r * 0.18);
        ctx.quadraticCurveTo(r * 0.52, r * 0.12, r * 0.58, -r * 0.65);
        ctx.closePath();
        if (fill) ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, r * 0.18);
        ctx.lineTo(0, r * 0.68);
        ctx.moveTo(-r * 0.42, r * 0.68);
        ctx.lineTo(r * 0.42, r * 0.68);
        ctx.stroke();
      } else if (icon === 'lyre') {
        ctx.beginPath();
        ctx.moveTo(-r * 0.55, -r * 0.65);
        ctx.bezierCurveTo(-r * 0.78, r * 0.2, -r * 0.35, r * 0.65, 0, r * 0.68);
        ctx.bezierCurveTo(r * 0.35, r * 0.65, r * 0.78, r * 0.2, r * 0.55, -r * 0.65);
        ctx.moveTo(-r * 0.55, -r * 0.52);
        ctx.lineTo(r * 0.55, -r * 0.52);
        ctx.moveTo(-r * 0.22, -r * 0.52);
        ctx.lineTo(-r * 0.22, r * 0.6);
        ctx.moveTo(0, -r * 0.52);
        ctx.lineTo(0, r * 0.66);
        ctx.moveTo(r * 0.22, -r * 0.52);
        ctx.lineTo(r * 0.22, r * 0.6);
        ctx.stroke();
      } else if (icon === 'astrolabe') {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.72, r * 0.28, -0.45, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-r * 0.6, r * 0.6);
        ctx.lineTo(r * 0.6, -r * 0.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Rose / Star
        const petals = 6;
        ctx.beginPath();
        for (let i = 0; i < petals; i++) {
          const a = (i * Math.PI * 2) / petals;
          ctx.moveTo(0, 0);
          ctx.ellipse(
            Math.cos(a) * r * 0.42,
            Math.sin(a) * r * 0.42,
            r * 0.36,
            r * 0.18,
            a,
            0,
            Math.PI * 2
          );
        }
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawLightBeams(ctx, optics, time) {
      if (!optics.segments.length) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';

      const shimmer = 0.92 + Math.sin(time * 9) * 0.08;

      for (let i = 0; i < optics.segments.length; i++) {
        const s = optics.segments[i];
        const info = PigmentSystem.get(s.color);

        // Wide atmospheric halo
        ctx.strokeStyle = info.glow;
        ctx.globalAlpha = 0.16 * shimmer;
        ctx.lineWidth = 22;
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();

        // Mid volumetric beam
        ctx.globalAlpha = 0.42 * shimmer;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();

        // Crisp luminous core
        ctx.strokeStyle = info.core;
        ctx.globalAlpha = 0.94;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
      }

      // Impact flares
      for (let i = 0; i < optics.hits.length; i++) {
        const h = optics.hits[i];
        const info = PigmentSystem.get(h.color);
        const r = h.type === 'mirror' || h.type === 'glass' ? 14 : 9;
        const g = ctx.createRadialGradient(h.x, h.y, 1, h.x, h.y, r);
        g.addColorStop(0, info.core);
        g.addColorStop(0.5, info.glow);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    drawGlasses(ctx, glasses, optics, time) {
      ctx.save();
      for (let i = 0; i < glasses.length; i++) {
        const g = glasses[i];
        const info = PigmentSystem.get(g.color);
        const active = optics.hitGlassIds.has(g.id);

        ctx.save();
        ctx.translate(g.x, g.y);

        // Suspension chain straight up
        ctx.strokeStyle = 'rgba(220, 186, 118, 0.42)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -g.r - 2);
        ctx.lineTo(0, -g.r - 24);
        ctx.stroke();

        // Active glow
        if (active) {
          const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, g.r * 1.9);
          glow.addColorStop(0, info.glow);
          glow.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = glow;
          ctx.globalAlpha = 0.55 + Math.sin(time * 5) * 0.1;
          ctx.beginPath();
          ctx.arc(0, 0, g.r * 1.9, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        // Stained glass translucent gem
        const fillG = ctx.createRadialGradient(-5, -5, 2, 0, 0, g.r);
        fillG.addColorStop(0, info.core);
        fillG.addColorStop(0.55, info.hex);
        fillG.addColorStop(1, info.dark);
        ctx.fillStyle = fillG;
        ctx.globalAlpha = active ? 0.92 : 0.72;
        ctx.beginPath();
        ctx.arc(0, 0, g.r - 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;

        // Faceted diamond inner leading
        ctx.strokeStyle = 'rgba(255, 250, 232, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -g.r + 4);
        ctx.lineTo(g.r - 4, 0);
        ctx.lineTo(0, g.r - 4);
        ctx.lineTo(-g.r + 4, 0);
        ctx.closePath();
        ctx.stroke();

        // Ornate brass hoop
        ctx.strokeStyle = active ? '#fff0ad' : PALETTE.brassBright;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, g.r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.restore();
      }
      ctx.restore();
    }

    drawMirrors(ctx, mirrors, input, player, showHint, time) {
      ctx.save();
      for (let i = 0; i < mirrors.length; i++) {
        const m = mirrors[i];
        const isHovered = input.hoveredMirror === m || input.draggingMirror === m;
        const isSplitter = m.kind === 'splitter';
        const distToPlayer = Math.hypot(player.centerX - m.x, player.centerY - m.y);
        const canPolish = m.veiled && distToPlayer < CONFIG.POLISH_RADIUS + 20;

        ctx.save();
        ctx.translate(m.x, m.y);

        // Protractor astrolabe dial on hover/drag or hint
        if (isHovered || showHint) {
          const dialR = m.halfLen + 16;
          ctx.strokeStyle = isHovered ? 'rgba(255, 232, 160, 0.55)' : 'rgba(235, 112, 82, 0.45)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.arc(0, 0, dialR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Hint solution target angle ticks
          if (showHint && m.hintAngle !== undefined) {
            ctx.save();
            ctx.rotate(m.hintAngle);
            ctx.strokeStyle = 'rgba(255, 118, 86, 0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(-m.halfLen - 8, 0);
            ctx.lineTo(m.halfLen + 8, 0);
            ctx.stroke();
            ctx.restore();
          }

          if (isHovered) {
            const degVal = Math.round(((m.angle * 180) / Math.PI + 360) % 180);
            ctx.font = '700 10px Cinzel, Georgia, serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = PALETTE.brassGleam;
            ctx.fillText(`${degVal}°`, 0, -dialR - 6);
          }
        }

        // Mounting bracket ring
        ctx.fillStyle = 'rgba(28, 18, 11, 0.65)';
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.fill();

        // Rotated mirror assembly
        ctx.save();
        ctx.rotate(m.angle);

        // Drop shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.fillRect(-m.halfLen - 2, -5, m.halfLen * 2 + 4, 14);

        // Brass frame backing
        const frameGrad = ctx.createLinearGradient(0, -6, 0, 6);
        frameGrad.addColorStop(0, isSplitter ? '#b4e4e8' : PALETTE.brassGleam);
        frameGrad.addColorStop(0.5, isSplitter ? '#4b9ca6' : PALETTE.brassMid);
        frameGrad.addColorStop(1, isSplitter ? '#204b52' : PALETTE.brassDark);
        ctx.fillStyle = frameGrad;
        ctx.beginPath();
        ctx.roundRect(-m.halfLen - 3, -6, m.halfLen * 2 + 6, 12, 4);
        ctx.fill();

        // Reflective silvered surface with Venetian mosaic tile facets
        ctx.fillStyle = m.veiled
          ? '#a69882'
          : isSplitter
            ? 'rgba(202, 248, 255, 0.88)'
            : '#f0f7fa';
        ctx.fillRect(-m.halfLen + 1, -2.5, m.halfLen * 2 - 2, 5);

        // Mosaic tesserae seam lines along the mirror face
        if (!m.veiled) {
          ctx.strokeStyle = isSplitter
            ? 'rgba(72, 162, 180, 0.45)'
            : 'rgba(130, 152, 168, 0.42)';
          ctx.lineWidth = 0.8;
          for (let tx = -m.halfLen + 8; tx < m.halfLen - 4; tx += 8) {
            ctx.beginPath();
            ctx.moveTo(tx, -2.5);
            ctx.lineTo(tx, 2.5);
            ctx.stroke();
          }
        }

        // Veiled chalk dust cloth overlay
        if (m.veiled) {
          ctx.fillStyle = 'rgba(226, 206, 174, 0.88)';
          ctx.beginPath();
          ctx.roundRect(-m.halfLen - 1, -9, m.halfLen * 2 + 2, 18, 5);
          ctx.fill();
          ctx.strokeStyle = 'rgba(128, 102, 72, 0.7)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // End finials
        ctx.fillStyle = isSplitter ? '#d2faff' : PALETTE.brassBright;
        ctx.beginPath();
        ctx.arc(-m.halfLen - 2, 0, 4.5, 0, Math.PI * 2);
        ctx.arc(m.halfLen + 2, 0, 4.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();

        // Center brass pivot knob
        ctx.fillStyle = isHovered ? '#fff2b8' : isSplitter ? '#7ae4f0' : PALETTE.brassBright;
        ctx.strokeStyle = '#3a2410';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (isSplitter) {
          ctx.moveTo(0, -6.5);
          ctx.lineTo(6.5, 0);
          ctx.lineTo(0, 6.5);
          ctx.lineTo(-6.5, 0);
          ctx.closePath();
        } else {
          ctx.arc(0, 0, 5.2, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.stroke();

        // Diegetic polish prompt when veiled
        if (m.veiled) {
          const bounce = Math.sin(time * 5) * 2.5;
          ctx.font = '700 9.5px Cinzel, Georgia, serif';
          ctx.textAlign = 'center';
          const label = canPolish ? 'POLISH [E]' : 'DUSTY';
          ctx.fillStyle = 'rgba(18, 11, 6, 0.85)';
          ctx.fillRect(-34, -36 + bounce, 68, 15);
          ctx.strokeStyle = canPolish ? '#ffe588' : PALETTE.parchmentDim;
          ctx.lineWidth = 1;
          ctx.strokeRect(-34, -36 + bounce, 68, 15);
          ctx.fillStyle = canPolish ? '#fff2ad' : PALETTE.parchment;
          ctx.fillText(label, 0, -25 + bounce);
        }

        // Always-visible live reflection angle badge on unveiled mirrors
        if (!m.veiled && !isHovered) {
          const degVal = Math.round(((m.angle * 180) / Math.PI + 360) % 180);
          ctx.font = '600 9px Cinzel, Georgia, serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(20, 12, 7, 0.78)';
          ctx.beginPath();
          ctx.roundRect(-18, m.halfLen + 3, 36, 13, 3);
          ctx.fill();
          ctx.strokeStyle = isSplitter ? 'rgba(130, 238, 255, 0.55)' : 'rgba(236, 208, 132, 0.45)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.fillStyle = isSplitter ? '#c6f6ff' : PALETTE.brassGleam;
          ctx.fillText(`${degVal}°`, 0, m.halfLen + 12.5);
        }

        // Splitter tiny legend tag
        if (isSplitter && !m.veiled && !isHovered) {
          ctx.font = '600 8px Cinzel, Georgia, serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(180, 245, 255, 0.72)';
          ctx.fillText('SPLIT', 0, -m.halfLen - 2);
        }

        ctx.restore();
      }
      ctx.restore();
    }

    drawBalanceBeam(ctx, beam, time) {
      if (!beam) return;
      ctx.save();
      ctx.translate(beam.x, beam.y);

      // Suspension chains anchored above HUD
      ctx.strokeStyle = 'rgba(220, 186, 118, 0.48)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -48);
      ctx.lineTo(0, 0);
      ctx.stroke();

      // Rotate timber-and-brass balance beam
      ctx.save();
      ctx.rotate(beam.angle);

      // Subtle center sweet-spot marker
      ctx.fillStyle = 'rgba(130, 238, 255, 0.16)';
      ctx.fillRect(-18, -5, 36, 10);

      // Beam plank body
      const g = ctx.createLinearGradient(0, -5, 0, 5);
      g.addColorStop(0, PALETTE.brassGleam);
      g.addColorStop(0.35, PALETTE.woodLight);
      g.addColorStop(1, PALETTE.woodDark);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(-beam.halfLen, -5, beam.halfLen * 2, 10, 4);
      ctx.fill();
      ctx.strokeStyle = beam.warning > 0.2 ? '#ff947a' : PALETTE.brassBright;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Brass end stops
      ctx.fillStyle = PALETTE.brassBright;
      ctx.fillRect(-beam.halfLen - 2, -9, 4, 14);
      ctx.fillRect(beam.halfLen - 2, -9, 4, 14);

      // Fragile crystal payload sliding along the beam
      const cx = beam.crystalPos;
      const cy = -14;
      const glowColor =
        beam.warning > 0.3
          ? 'rgba(255, 110, 82, 0.72)'
          : 'rgba(116, 232, 255, 0.65)';
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 18);
      glow.addColorStop(0, glowColor);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = beam.warning > 0.3 ? '#ffd8d0' : '#c8f8ff';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 11);
      ctx.lineTo(cx + 8, cy);
      ctx.lineTo(cx, cy + 9);
      ctx.lineTo(cx - 8, cy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.restore();

      // Center brass pivot hinge
      ctx.fillStyle = PALETTE.brassBright;
      ctx.strokeStyle = '#3a2410';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny control whisper beneath beam
      ctx.font = '600 8.5px Cinzel, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle =
        beam.warning > 0.3
          ? '#ff9d87'
          : 'rgba(232, 212, 174, 0.78)';
      ctx.fillText(
        beam.warning > 0.3 ? 'BALANCE! [J / L]' : 'TILT [J / L]',
        0,
        18 + Math.sin(time * 3) * 0.5
      );

      ctx.restore();
    }

    drawBeginnerGuides(ctx, level, time) {
      const m0 = level.mirrors[0];
      const m1 = level.mirrors[1];
      const f0 = level.frescoes[0];
      if (!m0 || !m1 || !f0) return;

      const bob = Math.sin(time * 3.6) * 3;
      const drawTag = (x, y, text) => {
        ctx.save();
        ctx.font = '700 9.5px Cinzel, Georgia, serif';
        const w = ctx.measureText(text).width + 16;
        ctx.fillStyle = 'rgba(22, 14, 8, 0.86)';
        ctx.strokeStyle = 'rgba(236, 208, 132, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x - w * 0.5, y - 10 + bob, w, 18, 4);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = PALETTE.brassGleam;
        ctx.fillText(text, x, y - 0.5 + bob);
        ctx.restore();
      };

      if (m1.veiled) {
        drawTag(m0.x + 56, m0.y - 34, '1. DRAG MIRROR');
        drawTag(m1.x - 42, m1.y - 52, '2. CLIMB & POLISH [E]');
      } else if (!f0.sealed) {
        drawTag(m1.x - 10, m1.y - 46, '3. AIM DOWN AT FRESCO');
      }
    }

    drawGoldLeaves(ctx, leaves, time) {
      ctx.save();
      for (let i = 0; i < leaves.length; i++) {
        const l = leaves[i];
        if (l.collected) continue;
        const bob = Math.sin(time * 3.2 + i * 1.3) * 4;
        ctx.save();
        ctx.translate(l.x, l.y + bob);

        const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 14);
        g.addColorStop(0, 'rgba(255, 232, 130, 0.8)');
        g.addColorStop(1, 'rgba(255, 200, 60, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, Math.PI * 2);
        ctx.fill();

        ctx.rotate(Math.sin(time * 2 + i) * 0.25);
        ctx.fillStyle = '#ffe580';
        ctx.strokeStyle = '#9c6e18';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(6, 0);
        ctx.lineTo(0, 8);
        ctx.lineTo(-6, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.restore();
      }
      ctx.restore();
    }

    drawPlayer(ctx, p, level, time) {
      ctx.save();

      // Flowing terracotta sash scarf
      if (p.scarf.length > 1) {
        ctx.strokeStyle = PALETTE.sanguine;
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(p.scarf[0].x, p.scarf[0].y);
        for (let i = 1; i < p.scarf.length; i++) {
          ctx.lineTo(p.scarf[i].x, p.scarf[i].y);
        }
        ctx.stroke();
      }

      const cx = p.centerX;
      const feetY = p.y + p.h;
      const walkSwing = p.grounded && Math.abs(p.vx) > 20 ? Math.sin(p.animTime * 2) * 5 : 0;

      // Ground shadow
      if (p.grounded) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.beginPath();
        ctx.ellipse(cx, feetY + 1, 11, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      const lean = this.onLadder ? 0 : MathUtils.clamp(p.vx / CONFIG.MOVE_SPEED, -1, 1) * 0.08 * p.facing;
      const breathe = p.grounded && Math.abs(p.vx) < 10 ? Math.sin(time * 3) * 0.9 : 0;

      ctx.translate(cx, feetY);
      ctx.scale(p.facing * p.scaleX, p.scaleY);
      ctx.rotate(lean);
      ctx.translate(0, -p.h + breathe);

      // Boots / legs
      ctx.strokeStyle = '#2d1c10';
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-3, 26);
      ctx.lineTo(-3 - walkSwing, 36);
      ctx.moveTo(3, 26);
      ctx.lineTo(3 + walkSwing, 36);
      ctx.stroke();

      // Renaissance cream tunic & leather artisan apron
      ctx.fillStyle = '#efe0c2';
      ctx.beginPath();
      ctx.roundRect(-8, 12, 16, 17, 4);
      ctx.fill();
      ctx.strokeStyle = '#3b2413';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#6c4223';
      ctx.fillRect(-5, 16, 10, 12);

      // Terracotta sash belt
      ctx.fillStyle = PALETTE.sanguine;
      ctx.fillRect(-8, 22, 16, 3.5);

      // Head
      ctx.fillStyle = '#f0cba6';
      ctx.beginPath();
      ctx.arc(1, 7, 6.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4a2f1a';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Eye
      ctx.fillStyle = '#24140a';
      ctx.beginPath();
      ctx.arc(3.5, 6.5, 1.2, 0, Math.PI * 2);
      ctx.fill();

      // Florentine Renaissance artist beret
      ctx.fillStyle = '#8b2f20';
      ctx.beginPath();
      ctx.ellipse(-0.5, 2.2, 8.2, 3.8, -0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e0b96a';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Tiny brass rag/spyglass when polishing
      if (p.polishAnim > 0) {
        const wave = Math.sin(time * 24) * 5;
        ctx.strokeStyle = '#f8e6a8';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(6, 16);
        ctx.lineTo(16, 10 + wave);
        ctx.stroke();
      } else {
        // Arm with small brush
        ctx.strokeStyle = '#efe0c2';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(4, 15);
        ctx.lineTo(9 + walkSwing * 0.35, 22);
        ctx.stroke();
      }

      ctx.restore();
    }

    drawDustMotes(ctx, motes, time) {
      ctx.save();
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        const flicker = 0.65 + Math.sin(time * 1.8 + m.phase) * 0.35;
        ctx.fillStyle = `rgba(255, 236, 178, ${m.alpha * flicker})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawParticles(ctx, list) {
      ctx.save();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const t = p.life / p.maxLife;
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (1 - t * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawHintGuides(ctx, level, hintTimer, time) {
      const alpha = Math.min(1, hintTimer) * (0.55 + Math.sin(time * 4) * 0.15);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ff8c66';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      for (let i = 0; i < level.mirrors.length; i++) {
        const m = level.mirrors[i];
        if (m.hintAngle === undefined) continue;
        const a = m.hintAngle;
        const tx = Math.cos(a) * (m.halfLen + 10);
        const ty = Math.sin(a) * (m.halfLen + 10);
        ctx.beginPath();
        ctx.moveTo(m.x - tx, m.y - ty);
        ctx.lineTo(m.x + tx, m.y + ty);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    drawHUD(ctx, game, offsetY = 0) {
      const H = CONFIG.HUD_HEIGHT;
      const W = CONFIG.WIDTH;
      ctx.save();
      ctx.translate(0, offsetY);

      // Bar backdrop
      const barGrad = ctx.createLinearGradient(0, 0, 0, H);
      barGrad.addColorStop(0, 'rgba(26, 17, 11, 0.94)');
      barGrad.addColorStop(1, 'rgba(42, 28, 18, 0.88)');
      ctx.fillStyle = barGrad;
      ctx.fillRect(0, 0, W, H);

      // Bottom antique brass hairline
      ctx.fillStyle = 'rgba(224, 185, 106, 0.52)';
      ctx.fillRect(0, H - 1.5, W, 1.5);

      const level = game.levelState;
      const sealed = level.frescoes.filter((f) => f.sealed).length;
      const total = level.frescoes.length;

      // Left: Level Title
      ctx.font = '700 12px Cinzel, Georgia, serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = PALETTE.brassGleam;
      ctx.fillText(`LVL ${level.id} · ${level.name.replace(/^[IVX]+\s*·\s*/, '')}`, 12, 16);

      // Lives pips below level
      ctx.font = '11px Georgia, serif';
      const hearts = '♥'.repeat(game.lives) + '♡'.repeat(Math.max(0, game.maxLives - game.lives));
      ctx.fillStyle = game.lives > 1 ? '#f26a58' : '#ff9885';
      ctx.fillText(`LIVES ${hearts}`, 12, 34);

      // Center-left: Fresco seals + Score
      const cx = W * 0.5 - 122;
      for (let i = 0; i < total; i++) {
        const f = level.frescoes[i];
        const info = PigmentSystem.get(f.color);
        const dx = cx - (total * 18) * 0.5 + i * 19 + 8;
        ctx.fillStyle = f.sealed ? info.hex : 'rgba(255,255,255,0.12)';
        ctx.strokeStyle = f.sealed ? '#fff0a8' : info.hex;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(dx, 15, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.font = '700 10px Cinzel, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffe58a';
      ctx.fillText(`SCORE ✦ ${game.score}`, cx, 35);

      // Center: Daylight Sundial Timer
      const dialX = cx + 104;
      const ratio = MathUtils.clamp(level.timeLeft / level.timeLimit, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.fillRect(dialX - 38, 10, 76, 8);
      const tGrad = ctx.createLinearGradient(dialX - 38, 0, dialX + 38, 0);
      tGrad.addColorStop(0, '#c84b31');
      tGrad.addColorStop(0.45, '#f0b844');
      tGrad.addColorStop(1, '#fff0a8');
      ctx.fillStyle = tGrad;
      ctx.fillRect(dialX - 37, 11, Math.max(0, 74 * ratio), 6);
      ctx.strokeStyle = 'rgba(224,185,106,0.58)';
      ctx.lineWidth = 1;
      ctx.strokeRect(dialX - 38, 10, 76, 8);

      const mins = Math.floor(level.timeLeft / 60);
      const secs = Math.floor(level.timeLeft % 60);
      ctx.font = '600 10px Cinzel, Georgia, serif';
      ctx.fillStyle = ratio < 0.25 ? '#ff947a' : PALETTE.brassGleam;
      ctx.fillText(`TIME ${mins}:${secs.toString().padStart(2, '0')}`, dialX, 35);

      // Center-right: Crystal Stability & Light Energy mini gauges
      const gX = dialX + 102;
      const stabPct = Math.round(game.crystalStability);
      const engPct = Math.round(game.lightEnergy);

      // Crystal Stability bar
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.fillRect(gX - 42, 8, 84, 7);
      ctx.fillStyle = stabPct > 65 ? '#5be0ff' : stabPct > 40 ? '#f5b822' : '#f24c38';
      ctx.fillRect(gX - 41, 9, Math.max(0, 82 * (stabPct / 100)), 5);
      ctx.strokeStyle = 'rgba(130, 228, 255, 0.55)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(gX - 42, 8, 84, 7);
      ctx.font = '600 8.5px Cinzel, Georgia, serif';
      ctx.fillStyle = '#c2f0ff';
      ctx.fillText(`CRYSTAL ${stabPct}%`, gX, 24);

      // Light Energy bar
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.fillRect(gX - 42, 27, 84, 7);
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(gX - 41, 28, Math.max(0, 82 * (engPct / 100)), 5);
      ctx.strokeStyle = 'rgba(255, 226, 122, 0.55)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(gX - 42, 27, 84, 7);
      ctx.fillStyle = '#fff3be';
      ctx.fillText(`LIGHT ${engPct}%`, gX, 42);

      // HUD clickable icon buttons (Menu, Hint, Reset, Mute)
      this.drawHUDButton(ctx, game.buttons.menu, false, game.getHover('menu'));
      this.drawHUDButton(ctx, game.buttons.hint, game.hintTimer > 0, game.getHover('hint'));
      this.drawHUDButton(ctx, game.buttons.reset, false, game.getHover('reset'));
      this.drawHUDButton(ctx, game.buttons.mute, game.audio.muted, game.getHover('mute'));

      ctx.restore();
    }

    drawHUDButton(ctx, btn, active, hover = 0) {
      ctx.save();
      const lit = Math.max(active ? 0.85 : 0, hover);
      ctx.fillStyle = active
        ? 'rgba(182, 122, 46, 0.6)'
        : `rgba(${66 + Math.round(hover * 44)}, ${44 + Math.round(hover * 28)}, ${24 + Math.round(hover * 14)}, ${0.72 + hover * 0.2})`;
      ctx.strokeStyle = lit > 0.2 ? `rgba(255, 240, 178, ${0.5 + lit * 0.45})` : 'rgba(224, 185, 106, 0.5)';
      ctx.lineWidth = 1.2 + hover * 0.4;
      ctx.beginPath();
      ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 4);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 10px Cinzel, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = active || hover > 0.35 ? '#fff8da' : PALETTE.parchment;
      ctx.fillText(btn.label, btn.x + btn.w * 0.5, btn.y + btn.h * 0.5 + 0.5);
      ctx.restore();
    }

    drawModalCard(ctx, cx, cy, w, h, progress = 1) {
      const eased = MathUtils.easeOutCubic(progress);
      ctx.save();
      // Dim dome slightly
      ctx.fillStyle = `rgba(14, 8, 4, ${0.58 * eased})`;
      ctx.fillRect(0, CONFIG.HUD_HEIGHT, CONFIG.WIDTH, CONFIG.HEIGHT - CONFIG.HUD_HEIGHT);

      const lift = (1 - eased) * 16;
      const scale = 0.96 + eased * 0.04;
      ctx.globalAlpha = eased;
      ctx.translate(cx, cy + lift);
      ctx.scale(scale, scale);

      // Parchment & dark walnut card
      const x = -w * 0.5;
      const y = -h * 0.5;
      const cardGrad = ctx.createLinearGradient(x, y, x, y + h);
      cardGrad.addColorStop(0, 'rgba(48, 32, 20, 0.96)');
      cardGrad.addColorStop(1, 'rgba(26, 17, 11, 0.96)');
      ctx.fillStyle = cardGrad;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.fill();

      ctx.strokeStyle = PALETTE.brassBright;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 236, 180, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x + 6, y + 6, w - 12, h - 12, 5);
      ctx.stroke();
      ctx.restore();
    }

    drawPrimaryButton(ctx, btn, hover = 0, time = 0, sheen = false) {
      ctx.save();
      const cx = btn.x + btn.w * 0.5;
      const cy = btn.y + btn.h * 0.5;
      const scale = 1 + hover * 0.045;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);

      const bw = btn.w;
      const bh = btn.h;
      const bx = -bw * 0.5;
      const by = -bh * 0.5;

      // Ambient warm halo pulse
      const pulse = sheen ? 0.26 + Math.sin(time * 2.8) * 0.1 : 0.16;
      const aura = ctx.createRadialGradient(0, 0, bh * 0.2, 0, 0, bw * 0.65);
      aura.addColorStop(0, `rgba(255, 224, 130, ${pulse + hover * 0.25})`);
      aura.addColorStop(1, 'rgba(255, 196, 80, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.ellipse(0, 2, bw * 0.68, bh * 0.95, 0, 0, Math.PI * 2);
      ctx.fill();

      // Drop shadow
      ctx.fillStyle = 'rgba(10, 5, 2, 0.55)';
      ctx.beginPath();
      ctx.roundRect(bx, by + 3, bw, bh, 6);
      ctx.fill();

      // Sculpted antique brass-gold gradient
      const g = ctx.createLinearGradient(0, by, 0, by + bh);
      g.addColorStop(0, hover > 0.2 ? '#fff2bd' : '#f2d98e');
      g.addColorStop(0.5, hover > 0.2 ? '#d69d40' : '#be8734');
      g.addColorStop(1, hover > 0.2 ? '#916220' : '#784f18');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 6);
      ctx.fill();

      // Sweeping specular light glint across button
      if (sheen) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 6);
        ctx.clip();
        const cycle = (time * 0.48) % 1;
        const gx = bx - 60 + cycle * (bw + 160);
        const sg = ctx.createLinearGradient(gx - 28, 0, gx + 28, 0);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.5, 'rgba(255,252,232,0.42)');
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(gx - 34, by);
        ctx.lineTo(gx + 10, by);
        ctx.lineTo(gx - 14, by + bh);
        ctx.lineTo(gx - 58, by + bh);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Inner engraved highlight bevel
      ctx.strokeStyle = hover > 0.2 ? '#fff9dc' : '#fff0c0';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 6);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(60, 34, 10, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx + 3, by + 3, bw - 6, bh - 6, 4);
      ctx.stroke();

      // Crisp button typography
      ctx.font = `800 ${bh >= 44 ? 14 : 13}px Cinzel, Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#201307';
      ctx.fillText(btn.label, 0, 1);
      ctx.restore();
    }

    drawTitleOverlay(ctx, game) {
      const W = CONFIG.WIDTH;
      const H = CONFIG.HEIGHT;
      const t = game.titleEnterTime;
      const time = game.time;

      // Helper for staggered entrance fade & upward glide
      const stage = (delay, dur = 0.55) => {
        const p = MathUtils.clamp((t - delay) / dur, 0, 1);
        return MathUtils.easeOutCubic(p);
      };

      const bgAlpha = stage(0, 0.45);
      const emblemP = stage(0.05, 0.5);
      const titleP = stage(0.12, 0.62);
      const subP = stage(0.26, 0.55);
      const cardsP = stage(0.38, 0.6);
      const vaultsP = stage(0.5, 0.55);
      const ctaP = stage(0.58, 0.55);

      ctx.save();

      // Soft warm atmospheric vignette scrim — preserves live sunlit beams & dome scaffold
      const scrim = ctx.createRadialGradient(W * 0.5, H * 0.44, 65, W * 0.5, H * 0.5, 560);
      scrim.addColorStop(0, `rgba(22, 14, 8, ${0.62 * bgAlpha})`);
      scrim.addColorStop(0.58, `rgba(18, 11, 6, ${0.52 * bgAlpha})`);
      scrim.addColorStop(1, `rgba(10, 6, 3, ${0.72 * bgAlpha})`);
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, W, H);

      // Subtle architectural brass hairline frame inset inside viewport
      ctx.strokeStyle = `rgba(236, 208, 132, ${0.24 * bgAlpha})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(18, 16, W - 36, H - 32);

      // --- 1. Floating Gilded Compass Star Emblem ---
      ctx.save();
      ctx.globalAlpha = emblemP;
      ctx.translate(W * 0.5, 68 + (1 - emblemP) * 14);
      const starGlow = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
      starGlow.addColorStop(0, 'rgba(255, 232, 146, 0.55)');
      starGlow.addColorStop(1, 'rgba(255, 200, 80, 0)');
      ctx.fillStyle = starGlow;
      ctx.beginPath();
      ctx.arc(0, 0, 28, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(time * 0.14);
      ctx.strokeStyle = PALETTE.brassBright;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = PALETTE.brassGleam;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const len = i % 2 === 0 ? 19 : 11;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a - 0.16) * 4, Math.sin(a - 0.16) * 4);
        ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.lineTo(Math.cos(a + 0.16) * 4, Math.sin(a + 0.16) * 4);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // --- 2. Main Title: FRESCO CATROPIC (with animated gold-leaf shimmer) ---
      ctx.save();
      ctx.globalAlpha = titleP;
      ctx.translate(W * 0.5, 134 + (1 - titleP) * 18);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 42px Cinzel, Georgia, serif';

      // Ambient dark halo for razor-sharp contrast over bright god-rays
      ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 4;

      const shimmerPos = ((time * 0.24) % 1) * 680 - 340;
      const titleGrad = ctx.createLinearGradient(shimmerPos - 140, -24, shimmerPos + 140, 24);
      titleGrad.addColorStop(0.0, '#c6933d');
      titleGrad.addColorStop(0.32, '#f0d283');
      titleGrad.addColorStop(0.5, '#fff9df');
      titleGrad.addColorStop(0.68, '#e8c46e');
      titleGrad.addColorStop(1.0, '#b57e2d');
      ctx.fillStyle = titleGrad;
      ctx.fillText('FRESCO CATROPIC', 0, 0);

      // Subtle gilded outline edge
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(255, 244, 200, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.strokeText('FRESCO CATROPIC', 0, 0);
      ctx.restore();

      // --- 3. Ornamental Divider & Subtitle ---
      ctx.save();
      ctx.globalAlpha = subP;
      ctx.translate(W * 0.5, 162 + (1 - subP) * 12);
      const lineW = 195 * subP;
      const divGradL = ctx.createLinearGradient(-lineW, 0, 0, 0);
      divGradL.addColorStop(0, 'rgba(224,185,106,0)');
      divGradL.addColorStop(1, '#efd286');
      ctx.strokeStyle = divGradL;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-lineW, 0);
      ctx.lineTo(-10, 0);
      ctx.stroke();

      const divGradR = ctx.createLinearGradient(0, 0, lineW, 0);
      divGradR.addColorStop(0, '#efd286');
      divGradR.addColorStop(1, 'rgba(224,185,106,0)');
      ctx.strokeStyle = divGradR;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(lineW, 0);
      ctx.stroke();

      // Center crystal diamond
      ctx.fillStyle = '#fff5ce';
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(6, 0);
      ctx.lineTo(0, 5);
      ctx.lineTo(-6, 0);
      ctx.closePath();
      ctx.fill();

      // Subtitle
      ctx.font = 'italic 600 19px "Cormorant Garamond", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = '#f8ead0';
      ctx.fillText('Master the light , Balance the crystal', 0, 26);
      ctx.restore();

      // --- 4. Instructions Panel (3 sleek glass-parchment cards) ---
      ctx.save();
      ctx.globalAlpha = cardsP;
      const cardLift = (1 - cardsP) * 16;
      const cards = [
        {
          icon: 'mirror',
          title: 'AIM MIRRORS',
          line1: 'Drag or scroll brass reflectors',
          line2: 'to redirect the oculus beam',
        },
        {
          icon: 'crystal',
          title: 'BALANCE CRYSTAL',
          line1: 'Tint through pigment glass',
          line2: '& split rays to seal every fresco',
        },
        {
          icon: 'artisan',
          title: 'CLIMB & POLISH',
          line1: 'A/D · W/S · Space on scaffolds',
          line2: 'Press E to brush dusty mirrors',
        },
      ];
      const cw = 204;
      const ch = 82;
      const gap = 16;
      const totalW = cards.length * cw + (cards.length - 1) * gap;
      const startX = (W - totalW) * 0.5;
      const cy = 212 + cardLift;

      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        const cx = startX + i * (cw + gap);

        // Card backdrop
        const cg = ctx.createLinearGradient(cx, cy, cx, cy + ch);
        cg.addColorStop(0, 'rgba(42, 28, 18, 0.78)');
        cg.addColorStop(1, 'rgba(24, 15, 9, 0.84)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.roundRect(cx, cy, cw, ch, 7);
        ctx.fill();

        ctx.strokeStyle = 'rgba(228, 192, 114, 0.34)';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Top subtle glint
        ctx.fillStyle = 'rgba(255, 240, 196, 0.14)';
        ctx.fillRect(cx + 12, cy + 1, cw - 24, 1);

        // Custom mini vector icon
        this.drawInstructionIcon(ctx, c.icon, cx + cw * 0.5, cy + 20, time + i * 0.7);

        ctx.textAlign = 'center';
        ctx.font = '700 10.5px Cinzel, Georgia, serif';
        ctx.fillStyle = PALETTE.brassGleam;
        ctx.fillText(c.title, cx + cw * 0.5, cy + 43);

        ctx.font = '500 12.2px "Cormorant Garamond", Georgia, serif';
        ctx.fillStyle = '#e8d7b6';
        ctx.fillText(c.line1, cx + cw * 0.5, cy + 59);
        ctx.fillText(c.line2, cx + cw * 0.5, cy + 73);
      }
      ctx.restore();

      // --- 5. Compact Vault Selector (I – VI) ---
      ctx.save();
      ctx.globalAlpha = vaultsP;
      const vLift = (1 - vaultsP) * 14;
      ctx.textAlign = 'center';
      ctx.font = '600 9.5px Cinzel, Georgia, serif';
      ctx.fillStyle = 'rgba(226, 204, 162, 0.78)';
      ctx.fillText('SELECT VAULT', W * 0.5, 316 + vLift);

      for (let i = 0; i < game.levelButtons.length; i++) {
        const b = game.levelButtons[i];
        const selected = i === game.levelIndex;
        const hover = game.getHover(`vault_${i}`);
        const stars = game.bestStars[i] || 0;
        const by = b.y + vLift - hover * 2.5;

        ctx.fillStyle = selected
          ? 'rgba(224, 185, 106, 0.34)'
          : `rgba(${30 + Math.round(hover * 34)}, ${20 + Math.round(hover * 22)}, ${12 + Math.round(hover * 10)}, 0.82)`;
        ctx.strokeStyle = selected
          ? '#fff2ba'
          : hover > 0.2
            ? 'rgba(248, 224, 154, 0.82)'
            : 'rgba(224, 185, 106, 0.42)';
        ctx.lineWidth = selected ? 2 : 1.1;
        ctx.beginPath();
        ctx.roundRect(b.x, by, b.w, b.h, 5);
        ctx.fill();
        ctx.stroke();

        ctx.font = '700 12px Cinzel, Georgia, serif';
        ctx.fillStyle = selected || hover > 0.3 ? '#fff6cf' : PALETTE.parchment;
        ctx.fillText(b.label, b.x + b.w * 0.5, by + 17);

        ctx.font = '10px Georgia, serif';
        ctx.fillStyle = stars > 0 ? '#ffd866' : 'rgba(255,255,255,0.22)';
        ctx.fillText('★'.repeat(stars) + '☆'.repeat(3 - stars), b.x + b.w * 0.5, by + 32);
      }
      ctx.restore();

      // --- 6. Sculpted START GAME Button ---
      ctx.save();
      ctx.globalAlpha = ctaP;
      ctx.translate(0, (1 - ctaP) * 16);
      this.drawPrimaryButton(ctx, game.buttons.start, game.getHover('start'), time, true);
      ctx.restore();

      // --- 7. Subtle bottom whisper ---
      ctx.save();
      ctx.globalAlpha = ctaP * 0.72;
      ctx.textAlign = 'center';
      ctx.font = 'italic 13px "Cormorant Garamond", Georgia, serif';
      ctx.fillStyle = '#d4bf96';
      ctx.fillText('Press Enter or Space to begin  ·  H for hints in-game  ·  M to mute', W * 0.5, 464);
      ctx.restore();

      ctx.restore();
    }

    drawInstructionIcon(ctx, type, x, y, t) {
      ctx.save();
      ctx.translate(x, y);
      if (type === 'mirror') {
        ctx.rotate(-0.45 + Math.sin(t * 1.4) * 0.14);
        ctx.fillStyle = PALETTE.brassMid;
        ctx.beginPath();
        ctx.roundRect(-14, -4, 28, 8, 3);
        ctx.fill();
        ctx.fillStyle = '#f2fbff';
        ctx.fillRect(-11, -1.6, 22, 3.2);
        ctx.fillStyle = PALETTE.brassGleam;
        ctx.beginPath();
        ctx.arc(0, 0, 3.4, 0, Math.PI * 2);
        ctx.fill();
        // Tiny reflected spark ray
        ctx.strokeStyle = 'rgba(255, 224, 130, 0.8)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-7, -11);
        ctx.lineTo(0, -3);
        ctx.lineTo(9, -11);
        ctx.stroke();
      } else if (type === 'crystal') {
        // Glowing diamond prism with soft cyan-gold aura
        const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 13);
        g.addColorStop(0, 'rgba(130, 238, 255, 0.65)');
        g.addColorStop(1, 'rgba(66, 148, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 13, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#9ef1ff';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -9);
        ctx.lineTo(8, 0);
        ctx.lineTo(0, 9);
        ctx.lineTo(-8, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Split tiny rays
        ctx.strokeStyle = 'rgba(255, 220, 110, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-16, 0);
        ctx.lineTo(-8, 0);
        ctx.moveTo(8, 0);
        ctx.lineTo(16, 0);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(84, 174, 255, 0.85)';
        ctx.beginPath();
        ctx.moveTo(4, -5);
        ctx.lineTo(13, -10);
        ctx.stroke();
      } else {
        // Miniature timber ladder + Renaissance beret spark
        ctx.strokeStyle = PALETTE.rope;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-7, -9);
        ctx.lineTo(-7, 9);
        ctx.moveTo(7, -9);
        ctx.lineTo(7, 9);
        ctx.stroke();
        ctx.strokeStyle = PALETTE.woodLight;
        ctx.lineWidth = 2;
        for (const ry of [-5, 0, 5]) {
          ctx.beginPath();
          ctx.moveTo(-7, ry);
          ctx.lineTo(7, ry);
          ctx.stroke();
        }
        // Subtle polish star
        ctx.fillStyle = '#ffe994';
        ctx.beginPath();
        ctx.arc(11, -7, 2.1 + Math.sin(t * 4) * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawTransitionCurtain(ctx, tr, oculus) {
      const W = CONFIG.WIDTH;
      const H = CONFIG.HEIGHT;
      const cx = oculus ? oculus.x : W * 0.5;
      const cy = oculus ? Math.max(90, oculus.y + 120) : H * 0.5;
      const maxR = Math.hypot(W, H) * 0.72;

      ctx.save();
      if (tr.phase === 'out') {
        const p = MathUtils.easeInCubic(MathUtils.clamp(tr.timer / tr.outDuration, 0, 1));
        // Soft warm sepia-gold fade wash
        ctx.fillStyle = `rgba(22, 14, 8, ${p * 0.94})`;
        ctx.fillRect(0, 0, W, H);

        // Converging sunlit ring
        const r = MathUtils.lerp(maxR, 36, p);
        const glow = ctx.createRadialGradient(cx, cy, Math.max(2, r * 0.12), cx, cy, r);
        glow.addColorStop(0, `rgba(255, 232, 152, ${p * 0.45})`);
        glow.addColorStop(1, 'rgba(255, 200, 90, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, W, H);
      } else {
        const p = MathUtils.easeOutCubic(MathUtils.clamp(tr.timer / tr.inDuration, 0, 1));
        const alpha = 1 - p;
        // Expanding golden light bloom revealing the new dome
        ctx.fillStyle = `rgba(22, 14, 8, ${alpha * 0.94})`;
        ctx.fillRect(0, 0, W, H);

        const r = MathUtils.lerp(40, maxR, p);
        const bloom = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
        bloom.addColorStop(0, `rgba(255, 240, 178, ${alpha * 0.55})`);
        bloom.addColorStop(0.5, `rgba(232, 180, 92, ${alpha * 0.25})`);
        bloom.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = bloom;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();
    }

    drawLevelCompleteOverlay(ctx, game) {
      const p = MathUtils.clamp(game.overlayEnterTime / 0.5, 0, 1);
      this.drawModalCard(ctx, 450, 272, 410, 224, p);

      ctx.save();
      ctx.globalAlpha = MathUtils.easeOutCubic(p);
      ctx.textAlign = 'center';
      ctx.font = '700 24px Cinzel, Georgia, serif';
      ctx.fillStyle = PALETTE.brassGleam;
      ctx.fillText('FRESCO SEALED!', 450, 206);

      ctx.font = 'italic 16px "Cormorant Garamond", Georgia, serif';
      ctx.fillStyle = PALETTE.parchment;
      ctx.fillText(game.levelState.name, 450, 232);

      // Stars
      ctx.font = '32px Georgia, serif';
      ctx.fillStyle = '#ffdc6b';
      const s = game.lastEarnedStars;
      ctx.fillText('★'.repeat(s) + '☆'.repeat(3 - s), 450, 274);

      ctx.font = '700 12px Cinzel, Georgia, serif';
      ctx.fillStyle = PALETTE.parchmentDim;
      ctx.fillText(`TOTAL SCORE  ✦ ${game.score}`, 450, 304);

      this.drawPrimaryButton(ctx, game.buttons.next, game.getHover('next'), game.time, true);
      ctx.restore();
    }

    drawTimeoutOverlay(ctx, game) {
      const p = MathUtils.clamp(game.overlayEnterTime / 0.5, 0, 1);
      this.drawModalCard(ctx, 450, 272, 410, 214, p);

      ctx.save();
      ctx.globalAlpha = MathUtils.easeOutCubic(p);
      ctx.textAlign = 'center';
      ctx.font = '700 24px Cinzel, Georgia, serif';
      ctx.fillStyle = '#f2b36b';
      ctx.fillText('TIME EXPIRED', 450, 210);

      ctx.font = 'italic 16px "Cormorant Garamond", Georgia, serif';
      ctx.fillStyle = PALETTE.parchment;
      ctx.fillText('The sun passed beyond the oculus before the plaster set.', 450, 240);
      const sealed = game.levelState.frescoes.filter((f) => f.sealed).length;
      const total = game.levelState.frescoes.length;
      ctx.font = '600 11px Cinzel, Georgia, serif';
      ctx.fillStyle = PALETTE.parchmentDim;
      ctx.fillText(`FRESCOES SEALED: ${sealed} / ${total}   ·   SCORE ✦ ${game.score}`, 450, 272);

      this.drawPrimaryButton(ctx, game.buttons.retry, game.getHover('retry'), game.time, true);
      ctx.restore();
    }

    drawFailedOverlay(ctx, game) {
      const p = MathUtils.clamp(game.overlayEnterTime / 0.5, 0, 1);
      this.drawModalCard(ctx, 450, 272, 410, 214, p);

      ctx.save();
      ctx.globalAlpha = MathUtils.easeOutCubic(p);
      ctx.textAlign = 'center';
      ctx.font = '700 24px Cinzel, Georgia, serif';
      ctx.fillStyle = '#f26a58';
      ctx.fillText('OBJECTIVE FAILED', 450, 210);

      ctx.font = 'italic 16px "Cormorant Garamond", Georgia, serif';
      ctx.fillStyle = PALETTE.parchment;
      ctx.fillText('The fragile crystal shattered and all lives were lost.', 450, 240);
      ctx.font = '600 11px Cinzel, Georgia, serif';
      ctx.fillStyle = PALETTE.parchmentDim;
      ctx.fillText(`VAULT: ${game.levelState.name}   ·   SCORE ✦ ${game.score}`, 450, 272);

      this.drawPrimaryButton(ctx, game.buttons.retry, game.getHover('retry'), game.time, true);
      ctx.restore();
    }

    drawVictoryOverlay(ctx, game) {
      const p = MathUtils.clamp(game.overlayEnterTime / 0.55, 0, 1);
      this.drawModalCard(ctx, 450, 272, 460, 248, p);

      ctx.save();
      ctx.globalAlpha = MathUtils.easeOutCubic(p);
      ctx.textAlign = 'center';
      ctx.font = '900 26px Cinzel, Georgia, serif';
      ctx.fillStyle = PALETTE.brassGleam;
      ctx.fillText('MASTER OF THE CUPOLA', 450, 202);

      ctx.font = 'italic 17px "Cormorant Garamond", Georgia, serif';
      ctx.fillStyle = PALETTE.parchment;
      ctx.fillText('Every vault of the Renaissance dome shines in living color!', 450, 232);

      const totalStars = game.bestStars.reduce((a, b) => a + (b || 0), 0);
      ctx.font = '26px Georgia, serif';
      ctx.fillStyle = '#ffdc6b';
      ctx.fillText(`★ ${totalStars} / ${LEVELS.length * 3}`, 450, 274);

      ctx.font = '700 13px Cinzel, Georgia, serif';
      ctx.fillStyle = PALETTE.parchmentDim;
      ctx.fillText(`FINAL SCORE  ✦ ${game.score}`, 450, 306);

      this.drawPrimaryButton(ctx, game.buttons.playAgain, game.getHover('playAgain'), game.time, true);
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     11. Game — Main Simulation Controller & State Machine
     ------------------------------------------------------------------------ */
  class Game {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.audio = new AudioEngine();
      this.optics = new OpticsEngine();
      this.particles = new ParticleSystem();
      this.renderer = new DomeRenderer();
      this.player = new Player(140, 410);
      this.input = new InputHandler(canvas, this);

      this.state = 'title'; // 'title' | 'playing' | 'levelComplete' | 'timeout' | 'victory'
      this.levelIndex = 0;
      this.score = 0;
      this.levelScore = 0;
      this.levelScores = new Array(LEVELS.length).fill(0);
      this.stabilityBonusAccum = 0;
      // Lives & Crystal Balance Beam
      this.lives = 3;
      this.maxLives = 3;
      this.crystalStability = 100;
      this.lightEnergy = 0;
      this.hintTimer = 0;
      this.balanceBeam = {
        x: 450,
        y: 92,
        halfLen: 88,
        angle: 0,
        crystalPos: 0,   // -halfLen .. +halfLen along beam
        crystalVel: 0,
        warning: 0,
      };
      this.lastEarnedStars = 0;
      this.time = 0;
      this.lastFrame = 0;
      this.bestStars = this.loadProgress();

      // Smooth UI entrance, hover & gilded scene transitions
      this.titleEnterTime = 0;
      this.overlayEnterTime = 0;
      this.hudSlide = 0;
      this.hoverLevels = {};
      this.transition = {
        active: false,
        phase: 'out',
        timer: 0,
        outDuration: 0.3,
        inDuration: 0.44,
        onMidpoint: null,
      };

      this.buttons = {
        menu:      { x: 682, y: 10, w: 54, h: 24, label: 'MENU' },
        hint:      { x: 742, y: 10, w: 50, h: 24, label: 'HINT' },
        reset:     { x: 798, y: 10, w: 46, h: 24, label: '↺' },
        mute:      { x: 850, y: 10, w: 36, h: 24, label: '♪' },
        start:     { x: 338, y: 382, w: 224, h: 48, label: 'START GAME' },
        next:      { x: 358, y: 326, w: 184, h: 40, label: 'NEXT VAULT' },
        retry:     { x: 358, y: 304, w: 184, h: 40, label: 'TRY AGAIN' },
        playAgain: { x: 358, y: 332, w: 184, h: 40, label: 'PAINT ANEW' },
      };

      this.levelButtons = LEVELS.map((lvl, idx) => ({
        index: idx,
        x: 274 + idx * 60,
        y: 324,
        w: 52,
        h: 42,
        label: ['I', 'II', 'III', 'IV', 'V', 'VI'][idx],
      }));

      // Showcase Vault IV behind start screen initially for dazzling colored beams
      this.loadLevel(3);
      this.levelIndex = 0;
      this.opticsResult = this.optics.trace(this.levelState);
      this.handleDPR();
      window.addEventListener('resize', () => this.handleDPR());
      this.startLoop();
    }

    getHover(key) {
      return this.hoverLevels[key] || 0;
    }

    updateHoverStates(dt) {
      const px = this.input.pointerX;
      const py = this.input.pointerY;
      const targets = {};

      if (this.state === 'title') {
        targets.start = this.hitButton(this.buttons.start, px, py) ? 1 : 0;
        for (let i = 0; i < this.levelButtons.length; i++) {
          targets[`vault_${i}`] = this.hitButton(this.levelButtons[i], px, py) ? 1 : 0;
        }
      } else {
        targets.menu = this.hitButton(this.buttons.menu, px, py) ? 1 : 0;
        targets.hint = this.hitButton(this.buttons.hint, px, py) ? 1 : 0;
        targets.reset = this.hitButton(this.buttons.reset, px, py) ? 1 : 0;
        targets.mute = this.hitButton(this.buttons.mute, px, py) ? 1 : 0;
        if (this.state === 'levelComplete') targets.next = this.hitButton(this.buttons.next, px, py) ? 1 : 0;
        if (this.state === 'timeout' || this.state === 'failed') targets.retry = this.hitButton(this.buttons.retry, px, py) ? 1 : 0;
        if (this.state === 'victory') targets.playAgain = this.hitButton(this.buttons.playAgain, px, py) ? 1 : 0;
      }

      const keys = new Set([...Object.keys(this.hoverLevels), ...Object.keys(targets)]);
      keys.forEach((k) => {
        const cur = this.hoverLevels[k] || 0;
        const tgt = targets[k] || 0;
        this.hoverLevels[k] = MathUtils.lerp(cur, tgt, Math.min(1, dt * 13));
      });
    }

    startTransition(onMidpoint, outDuration = 0.3, inDuration = 0.44) {
      if (this.transition.active) return;
      this.transition = {
        active: true,
        phase: 'out',
        timer: 0,
        outDuration,
        inDuration,
        onMidpoint,
      };
    }

    handleDPR() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== CONFIG.WIDTH * dpr || this.canvas.height !== CONFIG.HEIGHT * dpr) {
        this.canvas.width = CONFIG.WIDTH * dpr;
        this.canvas.height = CONFIG.HEIGHT * dpr;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }

    loadProgress() {
      try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
        if (!raw) return new Array(LEVELS.length).fill(0);
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : new Array(LEVELS.length).fill(0);
      } catch {
        return new Array(LEVELS.length).fill(0);
      }
    }

    saveProgress() {
      try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(this.bestStars));
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }

    loadLevel(idx) {
      this.levelIndex = MathUtils.clamp(idx, 0, LEVELS.length - 1);
      const src = LEVELS[this.levelIndex];

      // Deep clone mutable state
      this.levelState = {
        id: src.id,
        name: src.name,
        subtitle: src.subtitle,
        timeLimit: src.timeLimit,
        timeLeft: src.timeLimit,
        oculus: { ...src.oculus },
        platforms: src.platforms.map((p) => ({
          ...p,
          state: 'solid', // 'solid' | 'shaking' | 'fallen'
          timer: 0,
        })),
        ladders: src.ladders.map((l) => ({ ...l })),
        pillars: src.pillars.map((p) => ({ ...p })),
        mirrors: src.mirrors.map((m) => ({ ...m })),
        glasses: src.glasses.map((g) => ({ ...g })),
        frescoes: src.frescoes.map((f) => ({ ...f, charge: 0, sealed: false })),
        sensors: src.sensors.map((s) => ({ ...s, active: false })),
        shutters: src.shutters.map((sh) => ({ ...sh, openAmount: 0, wasOpen: false })),
        crates: src.crates.map((c) => ({
          ...c,
          cx: c.pivotX,
          cy: c.pivotY + c.ropeLen,
        })),
        goldLeaves: src.goldLeaves.map((g) => ({ ...g, collected: false })),
      };

      this.hintTimer = 0;
      this.crystalStability = 100;
      this.lightEnergy = 0;
      this.stabilityBonusAccum = 0;
      this.levelScore = 0;
      if (this.balanceBeam) {
        this.balanceBeam.angle = 0;
        this.balanceBeam.crystalPos = 0;
        this.balanceBeam.crystalVel = 0;
        this.balanceBeam.warning = 0;
      }
      this.player.reset(src.spawn.x, src.spawn.y);
      this.opticsResult = this.optics.trace(this.levelState);
    }

    resetLevelInstant() {
      // Subtract points earned during the current unfinished attempt
      this.score = Math.max(0, this.score - this.levelScore);
      this.levelScore = 0;
      this.lives = this.maxLives;
      this.particles.particles.length = 0;
      this.input.draggingMirror = null;
      this.input.jumpQueued = false;
      this.loadLevel(this.levelIndex);
      this.state = 'playing';
      this.overlayEnterTime = 0;
      this.audio.playBrassTick(0.85);
    }

    findMirrorAt(x, y, radius) {
      let best = null;
      let bestD = radius;
      for (let i = 0; i < this.levelState.mirrors.length; i++) {
        const m = this.levelState.mirrors[i];
        const d = Math.hypot(x - m.x, y - m.y);
        if (d < bestD) {
          bestD = d;
          best = m;
        }
      }
      return best;
    }

    rotateMirror(mirror, targetAngle, allowSnap) {
      let next = MathUtils.normalizeAngle(targetAngle);
      if (allowSnap) {
        // Soft architectural detent on 45° increments (±2.2°)
        const step = Math.PI / 4;
        const nearest = Math.round(next / step) * step;
        if (Math.abs(MathUtils.angleDiffHalfTurn(next, nearest)) < deg(2.2)) {
          if (Math.abs(MathUtils.angleDiffHalfTurn(mirror.angle, nearest)) > deg(0.2)) {
            this.audio.playSnap();
          }
          next = MathUtils.normalizeAngle(nearest);
        } else if (Math.abs(MathUtils.angleDiffHalfTurn(next, mirror.angle)) > deg(1.8)) {
          this.audio.playBrassTick(1);
        }
      } else {
        this.audio.playBrassTick(1.12);
      }
      mirror.angle = next;
    }

    polishNearbyMirror() {
      for (let i = 0; i < this.levelState.mirrors.length; i++) {
        const m = this.levelState.mirrors[i];
        if (!m.veiled) continue;
        const d = Math.hypot(this.player.centerX - m.x, this.player.centerY - m.y);
        if (d <= CONFIG.POLISH_RADIUS + 20) {
          m.veiled = false;
          this.player.polishAnim = 1;
          this.score += 100;
          this.audio.playPolish();
          this.particles.emit(m.x, m.y, 18, {
            color: '#f2e4c8',
            speedMin: 35,
            speedMax: 120,
            sizeMin: 2,
            sizeMax: 4.5,
            lifeMin: 0.4,
            lifeMax: 0.85,
            gravity: 60,
          });
          return true;
        }
      }
      return false;
    }

    onKeyPress(code) {
      if (code === 'KeyM') {
        const muted = this.audio.toggleMute();
        this.buttons.mute.label = muted ? '✕' : '♪';
        return;
      }

      if (this.transition.active) return;

      if (this.state === 'title' && (code === 'Enter' || code === 'Space')) {
        this.startPlaying(this.levelIndex);
        return;
      }
      if (this.state === 'levelComplete' && (code === 'Enter' || code === 'Space')) {
        this.advanceLevel();
        return;
      }
      if ((this.state === 'timeout' || this.state === 'failed') && (code === 'Enter' || code === 'Space' || code === 'KeyR')) {
        this.audio.playSnap();
        this.startTransition(() => {
          this.lives = this.maxLives;
          this.loadLevel(this.levelIndex);
          this.state = 'playing';
          this.overlayEnterTime = 0;
        });
        return;
      }
      if (this.state === 'victory' && (code === 'Enter' || code === 'Space')) {
        this.score = 0;
        this.startPlaying(0);
        return;
      }

      if (this.state !== 'playing') return;

      if (code === 'KeyR') {
        this.resetLevelInstant();
      } else if (code === 'KeyE') {
        this.polishNearbyMirror();
      } else if (code === 'KeyH') {
        this.hintTimer = 5.5;
        this.audio.playSnap();
      }
    }

    hitButton(btn, x, y) {
      return x >= btn.x && x <= btn.x + btn.w && y >= btn.y && y <= btn.y + btn.h;
    }

    isOverInteractiveButton(x, y) {
      if (this.state === 'title') {
        if (this.hitButton(this.buttons.start, x, y)) return true;
        return this.levelButtons.some((b) => this.hitButton(b, x, y));
      }
      if (
        this.hitButton(this.buttons.menu, x, y) ||
        this.hitButton(this.buttons.hint, x, y) ||
        this.hitButton(this.buttons.reset, x, y) ||
        this.hitButton(this.buttons.mute, x, y)
      ) {
        return true;
      }
      if (this.state === 'levelComplete') return this.hitButton(this.buttons.next, x, y);
      if (this.state === 'timeout' || this.state === 'failed') return this.hitButton(this.buttons.retry, x, y);
      if (this.state === 'victory') return this.hitButton(this.buttons.playAgain, x, y);
      return false;
    }

    handleButtonClick(x, y) {
      if (this.transition.active) return true;

      if (this.state === 'title') {
        for (let i = 0; i < this.levelButtons.length; i++) {
          const b = this.levelButtons[i];
          if (this.hitButton(b, x, y)) {
            this.levelIndex = b.index;
            this.audio.playBrassTick(1.1);
            return true;
          }
        }
        if (this.hitButton(this.buttons.start, x, y)) {
          this.startPlaying(this.levelIndex);
          return true;
        }
        return false;
      }

      if (this.hitButton(this.buttons.menu, x, y)) {
        this.audio.playBrassTick(0.9);
        this.startTransition(() => {
          this.state = 'title';
          this.titleEnterTime = 0;
          const selected = this.levelIndex;
          this.loadLevel(3); // Restore luminous crystal showcase backdrop
          this.levelIndex = selected;
        });
        return true;
      }
      if (this.hitButton(this.buttons.mute, x, y)) {
        const muted = this.audio.toggleMute();
        this.buttons.mute.label = muted ? '✕' : '♪';
        return true;
      }
      if (this.hitButton(this.buttons.reset, x, y)) {
        this.resetLevelInstant();
        return true;
      }
      if (this.hitButton(this.buttons.hint, x, y)) {
        this.hintTimer = this.hintTimer > 0 ? 0 : 6.0;
        this.audio.playSnap();
        return true;
      }

      if (this.state === 'levelComplete' && this.hitButton(this.buttons.next, x, y)) {
        this.advanceLevel();
        return true;
      } else if ((this.state === 'timeout' || this.state === 'failed') && this.hitButton(this.buttons.retry, x, y)) {
        this.audio.playSnap();
        this.startTransition(() => {
          this.lives = this.maxLives;
          this.loadLevel(this.levelIndex);
          this.state = 'playing';
          this.overlayEnterTime = 0;
        });
        return true;
      } else if (this.state === 'victory' && this.hitButton(this.buttons.playAgain, x, y)) {
        this.score = 0;
        this.startPlaying(0);
        return true;
      }
      return false;
    }

    startPlaying(idx) {
      this.audio.playSnap();
      this.startTransition(() => {
        this.loadLevel(idx);
        this.state = 'playing';
        this.overlayEnterTime = 0;
      });
    }

    advanceLevel() {
      this.audio.playSnap();
      if (this.levelIndex + 1 < LEVELS.length) {
        this.startTransition(() => {
          this.loadLevel(this.levelIndex + 1);
          this.state = 'playing';
          this.overlayEnterTime = 0;
        });
      } else {
        this.state = 'victory';
        this.overlayEnterTime = 0;
      }
    }

    updateBalanceBeam(dt) {
      const b = this.balanceBeam;
      if (!b) return;

      const tiltLeft = this.input.isDown('KeyJ', 'BracketLeft');
      const tiltRight = this.input.isDown('KeyL', 'BracketRight');
      const tiltAxis = (tiltRight ? 1 : 0) - (tiltLeft ? 1 : 0);

      // Smooth keyboard tilt control (max ±20°)
      const tiltSpeed = deg(58);
      if (tiltAxis !== 0) {
        b.angle = MathUtils.clamp(b.angle + tiltAxis * tiltSpeed * dt, -deg(20), deg(20));
      } else {
        // Gentle self-centering damp when hands off
        b.angle = MathUtils.lerp(b.angle, 0, Math.min(1, dt * 1.4));
      }

      // Subtle ambient dome breeze gently nudging the crystal payload
      const breeze = Math.sin(this.time * 0.9) * 14;
      const gravitySlide = Math.sin(b.angle) * 260;
      b.crystalVel += (gravitySlide + breeze) * dt;
      b.crystalVel *= Math.pow(0.28, dt); // smooth rolling damping
      b.crystalPos += b.crystalVel * dt;

      const edgeRatio = Math.abs(b.crystalPos) / b.halfLen;
      b.warning = MathUtils.clamp((edgeRatio - 0.55) / 0.4, 0, 1);
      if (b.warning > 0.55) {
        this.audio.playCrystalWarning();
      }

      // If crystal slips off the edge, shatter, lose 1 life, and respawn centered
      if (Math.abs(b.crystalPos) > b.halfLen - 4) {
        const dropX = b.x + Math.cos(b.angle) * b.crystalPos;
        const dropY = b.y + Math.sin(b.angle) * b.crystalPos - 10;
        this.particles.emit(dropX, dropY, 22, {
          color: '#b8f2ff',
          speedMin: 40,
          speedMax: 145,
          sizeMin: 2,
          sizeMax: 4.5,
          gravity: 160,
        });
        this.lives = Math.max(0, this.lives - 1);
        b.crystalPos = 0;
        b.crystalVel = 0;
        b.angle = 0;
        this.audio.playBrassTick(0.6);
        if (this.lives <= 0) {
          this.audio.playLose();
          this.overlayEnterTime = 0;
          this.state = 'failed';
        }
      }
    }

    update(dt) {
      this.time += dt;
      this.particles.update(dt, this.time);
      this.updateHoverStates(dt);

      // Smooth HUD slide (hidden on title, glides down smoothly into gameplay)
      const targetHud = this.state === 'title' ? 0 : 1;
      this.hudSlide = MathUtils.lerp(this.hudSlide, targetHud, Math.min(1, dt * 8));

      // Advance entrance timers
      if (this.state === 'title') {
        this.titleEnterTime += dt;
      } else if (this.state === 'levelComplete' || this.state === 'timeout' || this.state === 'failed' || this.state === 'victory') {
        this.overlayEnterTime += dt;
      }

      // Advance gilded scene transition curtain
      if (this.transition.active) {
        const tr = this.transition;
        tr.timer += dt;
        if (tr.phase === 'out' && tr.timer >= tr.outDuration) {
          tr.phase = 'in';
          tr.timer = 0;
          if (typeof tr.onMidpoint === 'function') {
            tr.onMidpoint();
          }
        } else if (tr.phase === 'in' && tr.timer >= tr.inDuration) {
          tr.active = false;
        }
      }

      // Keep swinging crates gently alive even on title backdrop
      for (let i = 0; i < this.levelState.crates.length; i++) {
        const c = this.levelState.crates[i];
        const angle = Math.sin(this.time * c.speed + c.phase) * c.amp;
        c.cx = c.pivotX + Math.sin(angle) * c.ropeLen;
        c.cy = c.pivotY + Math.cos(angle) * c.ropeLen;
      }

      // Ambient breathing crystal beam showcase on the start screen
      if (this.state === 'title') {
        const breath = Math.sin(this.time * 0.55) * deg(2.2);
        for (let i = 0; i < this.levelState.mirrors.length; i++) {
          const m = this.levelState.mirrors[i];
          m.veiled = false;
          if (m.hintAngle !== undefined) {
            m.angle = MathUtils.normalizeAngle(m.hintAngle + (i % 2 === 0 ? breath : -breath * 0.5));
          }
        }
        this.opticsResult = this.optics.trace(this.levelState);
        return;
      }

      if (this.state === 'playing') {
        this.levelState.timeLeft = Math.max(0, this.levelState.timeLeft - dt);
        if (this.hintTimer > 0) this.hintTimer = Math.max(0, this.hintTimer - dt);

        // Update unstable scaffold platforms (fair shake → drop → reform cycle)
        for (let i = 0; i < this.levelState.platforms.length; i++) {
          const p = this.levelState.platforms[i];
          if (!p.unstable) continue;
          if (p.state === 'shaking') {
            p.timer -= dt;
            if (Math.random() < dt * 10) {
              this.particles.emit(p.x + Math.random() * p.w, p.y + p.h, 1, {
                color: '#d9bc8c',
                speedMin: 10,
                speedMax: 35,
                sizeMin: 1.4,
                sizeMax: 2.6,
                lifeMin: 0.3,
                lifeMax: 0.6,
                gravity: 160,
              });
            }
            if (p.timer <= 0) {
              p.state = 'fallen';
              p.timer = 2.4;
              this.audio.playBrassTick(0.65);
            }
          } else if (p.state === 'fallen') {
            p.timer -= dt;
            if (p.timer <= 0) {
              p.state = 'solid';
              p.timer = 0;
            }
          }
        }

        // Update apprentice artisan movement
        this.player.update(dt, this.input, this.levelState, this.audio, this.particles);

        // Keyboard fine mirror aiming (Q CCW / E or Z CW) when standing near a mirror
        const qDown = this.input.isDown('KeyQ');
        const cwDown = this.input.isDown('KeyZ') || this.input.isDown('KeyE');
        if (qDown || cwDown) {
          const m = this.findMirrorAt(this.player.centerX, this.player.centerY, 72);
          if (m && !m.veiled) {
            const dir = qDown ? -1 : 1;
            this.rotateMirror(m, m.angle + dir * deg(58) * dt, false);
          }
        }

        // Auto-polish veiled mirror when walking right next to it
        for (let i = 0; i < this.levelState.mirrors.length; i++) {
          const m = this.levelState.mirrors[i];
          if (m.veiled && Math.hypot(this.player.centerX - m.x, this.player.centerY - m.y) < 34) {
            this.polishNearbyMirror();
          }
        }

        // Collect floating gold leaves
        for (let i = 0; i < this.levelState.goldLeaves.length; i++) {
          const g = this.levelState.goldLeaves[i];
          if (g.collected) continue;
          if (Math.hypot(this.player.centerX - g.x, this.player.centerY - g.y) < 26) {
            g.collected = true;
            this.score += 150;
            this.audio.playGoldLeaf();
            this.particles.emit(g.x, g.y, 12, {
              color: '#ffe57a',
              speedMin: 30,
              speedMax: 105,
              sizeMin: 1.8,
              sizeMax: 3.6,
              gravity: 40,
            });
          }
        }

        // Update movable tilting balance beam & fragile crystal payload (J/L or [ / ])
        this.updateBalanceBeam(dt);

        // Trace optics
        this.opticsResult = this.optics.trace(this.levelState);

        // Compute dynamic Crystal Stability (0–100%) & Light Energy (0–100%)
        const veiledCount = this.levelState.mirrors.filter((m) => m.veiled).length;
        const sealedCount = this.levelState.frescoes.filter((f) => f.sealed).length;
        const totalFrescoes = Math.max(1, this.levelState.frescoes.length);
        const blockedHits = this.opticsResult.hits.filter(
          (h) => h.type === 'shutter' || h.type === 'crate'
        ).length;
        const balanceRatio = 1 - MathUtils.clamp(
          Math.abs(this.balanceBeam.crystalPos) / (this.balanceBeam.halfLen - 8),
          0,
          1
        );
        const targetStability = MathUtils.clamp(
          balanceRatio * 100 - veiledCount * 8 - blockedHits * 8 + sealedCount * 4,
          10,
          100
        );
        this.crystalStability = MathUtils.lerp(this.crystalStability, targetStability, Math.min(1, dt * 4));

        const segPower = Math.min(45, this.opticsResult.segments.length * 9);
        const glassPower = this.opticsResult.hitGlassIds.size * 15;
        const frescoPower = (sealedCount / totalFrescoes) * 40;
        const targetEnergy = MathUtils.clamp(segPower + glassPower + frescoPower, 10, 100);
        this.lightEnergy = MathUtils.lerp(this.lightEnergy, targetEnergy, Math.min(1, dt * 5));

        // Award steady bonus points for maintaining high crystal stability (>= 85%)
        if (this.crystalStability >= 85) {
          this.stabilityBonusAccum += dt * 10;
          if (this.stabilityBonusAccum >= 10) {
            this.score += 10;
            this.levelScore += 10;
            this.stabilityBonusAccum -= 10;
          }
        }

        // Update sensors & sliding wooden shutters
        for (let i = 0; i < this.levelState.shutters.length; i++) {
          const sh = this.levelState.shutters[i];
          const powered = this.levelState.sensors.some(
            (s) => s.targetShutter === sh.id && this.opticsResult.hitSensorIds.has(s.id)
          );
          if (powered && !sh.wasOpen && sh.openAmount < 0.15) {
            this.audio.playShutterOpen();
          }
          sh.wasOpen = powered;
          if (powered) {
            sh.openAmount = Math.min(1, sh.openAmount + dt * 1.35);
          } else {
            sh.openAmount = Math.max(0, sh.openAmount - dt * 0.28);
          }
        }

        // Charge & seal fresco medallions
        let allSealed = true;
        for (let i = 0; i < this.levelState.frescoes.length; i++) {
          const f = this.levelState.frescoes[i];
          if (f.sealed) continue;

          const colors = this.opticsResult.hitFrescoIds.get(f.id);
          const matching = colors && colors.has(f.color);
          if (matching) {
            f.charge = Math.min(1, f.charge + dt * CONFIG.CHARGE_RATE);
            if (Math.random() < dt * 12) {
              const info = PigmentSystem.get(f.color);
              this.particles.emit(f.x, f.y, 1, {
                color: info.core,
                speedMin: 20,
                speedMax: 65,
                sizeMin: 1.4,
                sizeMax: 3.0,
                lifeMin: 0.3,
                lifeMax: 0.6,
                gravity: -20,
              });
            }
            if (f.charge >= 1) {
              f.sealed = true;
              this.score += 300;
              this.audio.playFrescoSeal();
              const info = PigmentSystem.get(f.color);
              this.particles.emit(f.x, f.y, 26, {
                color: info.hex,
                speedMin: 45,
                speedMax: 165,
                sizeMin: 2.2,
                sizeMax: 5.0,
                lifeMin: 0.5,
                lifeMax: 1.05,
                gravity: 65,
              });
              this.particles.emit(f.x, f.y, 14, {
                color: '#fff4be',
                speedMin: 30,
                speedMax: 120,
                sizeMin: 1.8,
                sizeMax: 3.5,
                lifeMin: 0.4,
                lifeMax: 0.9,
                gravity: 25,
              });
            }
          } else {
            f.charge = Math.max(0, f.charge - dt * CONFIG.DECAY_RATE);
          }

          if (!f.sealed) allSealed = false;
        }

        if (allSealed) {
          const ratio = this.levelState.timeLeft / this.levelState.timeLimit;
          const stars = ratio >= 0.52 ? 3 : ratio >= 0.25 ? 2 : 1;
          this.lastEarnedStars = stars;
          if (stars > (this.bestStars[this.levelIndex] || 0)) {
            this.bestStars[this.levelIndex] = stars;
            this.saveProgress();
          }
          const timeBonus = Math.round(this.levelState.timeLeft * 5);
          const stabilityBonus = Math.round(this.crystalStability * 2);
          this.score += timeBonus + stabilityBonus;
          this.levelScore += timeBonus + stabilityBonus;
          if (this.levelScore > (this.levelScores[this.levelIndex] || 0)) {
            this.levelScores[this.levelIndex] = this.levelScore;
          }
          this.audio.playLevelComplete();
          this.overlayEnterTime = 0;
          this.state = this.levelIndex + 1 === LEVELS.length ? 'victory' : 'levelComplete';
        } else if (this.levelState.timeLeft <= 0) {
          this.lives = Math.max(0, this.lives - 1);
          this.audio.playLose();
          this.overlayEnterTime = 0;
          this.state = 'timeout';
        }
      } else {
        // Keep optics visually traced during overlays
        this.opticsResult = this.optics.trace(this.levelState);
      }
    }

    render() {
      this.renderer.render(this.ctx, this);
    }

    startLoop() {
      this.lastFrame = performance.now();
      const tick = (now) => {
        const rawDt = (now - this.lastFrame) / 1000;
        this.lastFrame = now;
        const dt = Math.min(rawDt, CONFIG.MAX_DT);
        this.update(dt);
        this.render();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  /* ------------------------------------------------------------------------
     Bootstrap on DOM Ready
     ------------------------------------------------------------------------ */
  function init() {
    const canvas = document.getElementById('gameCanvas');
    if (!canvas) {
      console.error('Fresco Catropic: #gameCanvas element not found.');
      return;
    }
    const game = new Game(canvas);
    window.frescoCatropicGame = game;

    const muteBtn = document.getElementById('muteBtn');
    const volumeSlider = document.getElementById('volumeSlider');
    if (muteBtn) {
      muteBtn.addEventListener('click', () => {
        game.audio.unlock();
        const muted = game.audio.toggleMute();
        muteBtn.textContent = muted ? '✕' : '♪';
        game.buttons.mute.label = muted ? '✕' : '♪';
      });
    }
    if (volumeSlider) {
      volumeSlider.addEventListener('input', (e) => {
        game.audio.unlock();
        game.audio.setVolume(Number(e.target.value) / 100);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
