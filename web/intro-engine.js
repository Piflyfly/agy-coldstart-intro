(() => {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const isEmbedMode = params.get('embed') === '1';
  if (isEmbedMode) {
    document.body.classList.add('embed-mode');
  }

  function notifyHost(type, payload = {}) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: 'agy-coldstart-intro', type, ...payload }, '*');
      }
    } catch (_) {}
  }

  /* =========================================================
     1. Pixel-Calibrated 2K Scene Coordinates & Timing
     ========================================================= */
  const CONFIG = {
    // Calibrated directly against epicv14_2k_sceneA/B/C/D (2560x1440)
    farSpireGate: { x: 0.638, y: 0.768 },
    nearPortalBeam: { x: 0.500, y: 0.620 },
    vistaHopeStar: { x: 0.639, y: 0.483 },
    vistaStarDial: { x: 0.542, y: 0.215 },
    closeupHopeStar: { x: 0.562, y: 0.422 },
    durations: {
      approachFallback: 2400,
      verify: 1500,
      ascent: 1750,
      vistaFallback: 2450,
      closeupHold: 1550,
      reveal: 1050
    }
  };

  /* =========================================================
     2. Studio Cinema Multi-Track Audio Engine (Lone Trail / Rhine Lab Edition)
        - Preloaded 48kHz stereo ElevenLabs SFX + Mureka 9 Orbital Score
        - Cinema hall-reverberant Mandarin welcome voice + smooth BGM auto-ducking
        - Sample-accurate seamless lunar ambience loop + gaze-reactive spire filter
        - Master bus DynamicsCompressor + click-free fade-out on skip/reveal
     ========================================================= */
  class SciFiAudio {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.voiceEnabled = true;

      this.masterGain = null;
      this.compressor = null;
      this.ambienceBus = null;
      this.ambienceFilter = null;
      this.sfxBus = null;
      this.musicBus = null;
      this.voiceBus = null;
      this.stepReverb = null;

      this.assetUrls = {
        lunarAmbience: 'assets/audio/lunar_ambience.mp3',
        approachRush: 'assets/audio/approach_rush.mp3',
        rhineDeploy: 'assets/audio/rhine_deploy.mp3',
        rhineVerify: 'assets/audio/rhine_verify.mp3',
        hyperAscent: 'assets/audio/hyper_ascent.mp3',
        airlockDoor: 'assets/audio/airlock_door.mp3',
        hopeStarChime: 'assets/audio/hope_star_chime.mp3',
        orbitalScore: 'assets/audio/orbital_score.mp3',
        welcomeVoice: 'assets/audio/welcome_en_cinema.mp3'
      };

      this.rawBuffers = new Map();
      this.decodedBuffers = new Map();
      this.decodePromises = new Map();

      this.activeNodes = new Set();
      this.scheduledTimers = [];
      this.ambienceNode = null;
      this.ambienceMode = null; // 'walk' | 'rhine' | null
      this.scoreNode = null;
      this.voiceNode = null;

      // Fallback HTMLAudio if Web Audio decode ever fails
      this.fallbackVoice = new Audio('assets/audio/welcome_en_cinema.mp3');
      this.fallbackVoice.preload = 'auto';
      this.fallbackVoice.volume = 0.95;

      this._preloadAllRaw();
      this._bindUnlockHooks();
    }

    _preloadAllRaw() {
      Object.entries(this.assetUrls).forEach(([key, url]) => {
        fetch(url)
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .then((buf) => {
            if (!buf) return;
            this.rawBuffers.set(key, buf);
            if (this.ctx) this._decodeKey(key);
          })
          .catch(() => {});
      });
    }

    _bindUnlockHooks() {
      const unlock = () => {
        if (this.muted) return;
        const ctx = this.ensureContext();
        if (ctx && ctx.state === 'running' && this.ambienceMode && !this.ambienceNode) {
          this._startAmbienceLoop(this.ambienceMode);
        }
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this._buildMixBus(this.ctx);
        // Kick off decode for all preloaded raw buffers
        this.rawBuffers.forEach((_, key) => this._decodeKey(key));
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().then(() => {
          if (!this.muted && this.ambienceMode && !this.ambienceNode) {
            this._startAmbienceLoop(this.ambienceMode);
          }
        }).catch(() => {});
      }
      return this.ctx;
    }

    _buildMixBus(ctx) {
      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-10, ctx.currentTime);
      this.compressor.knee.setValueAtTime(14, ctx.currentTime);
      this.compressor.ratio.setValueAtTime(3.2, ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.008, ctx.currentTime);
      this.compressor.release.setValueAtTime(0.18, ctx.currentTime);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.muted ? 0.0001 : 0.96, ctx.currentTime);
      this.masterGain.connect(this.compressor);
      this.compressor.connect(ctx.destination);

      // Ambience bus with gaze-reactive warm lowpass filter
      this.ambienceFilter = ctx.createBiquadFilter();
      this.ambienceFilter.type = 'lowpass';
      this.ambienceFilter.frequency.setValueAtTime(1750, ctx.currentTime);
      this.ambienceFilter.Q.setValueAtTime(0.7, ctx.currentTime);

      this.ambienceBus = ctx.createGain();
      this.ambienceBus.gain.setValueAtTime(0.0001, ctx.currentTime);
      this.ambienceFilter.connect(this.ambienceBus);
      this.ambienceBus.connect(this.masterGain);

      // Independent SFX, Music (duckable), and Cinema Voice buses
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.setValueAtTime(1.0, ctx.currentTime);
      this.sfxBus.connect(this.masterGain);

      this.musicBus = ctx.createGain();
      this.musicBus.gain.setValueAtTime(0.82, ctx.currentTime);
      this.musicBus.connect(this.masterGain);

      this.voiceBus = ctx.createGain();
      this.voiceBus.gain.setValueAtTime(1.0, ctx.currentTime);
      this.voiceBus.connect(this.masterGain);

      // Lightweight stereo hall impulse for ultra-subtle low-G footsteps
      this.stepReverb = this._createSoftImpulse(ctx, 1.15, 2.8);
      if (this.stepReverb) {
        const revGain = ctx.createGain();
        revGain.gain.setValueAtTime(0.28, ctx.currentTime);
        this.stepReverb.connect(revGain);
        revGain.connect(this.sfxBus);
      }
    }

    _createSoftImpulse(ctx, durationSec, decay) {
      try {
        const len = Math.floor(ctx.sampleRate * durationSec);
        const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const data = impulse.getChannelData(ch);
          for (let i = 0; i < len; i++) {
            const env = Math.pow(1 - i / len, decay);
            data[i] = (Math.random() * 2 - 1) * env * 0.45;
          }
        }
        const conv = ctx.createConvolver();
        conv.buffer = impulse;
        return conv;
      } catch (_) {
        return null;
      }
    }

    async _decodeKey(key) {
      if (this.decodedBuffers.has(key)) return this.decodedBuffers.get(key);
      if (this.decodePromises.has(key)) return this.decodePromises.get(key);
      const ctx = this.ctx;
      if (!ctx) return null;

      const promise = (async () => {
        try {
          let raw = this.rawBuffers.get(key);
          if (!raw) {
            const res = await fetch(this.assetUrls[key]);
            if (!res.ok) return null;
            raw = await res.arrayBuffer();
            this.rawBuffers.set(key, raw);
          }
          // slice(0) preserves cached ArrayBuffer in case decodeAudioData detaches it
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          this.decodedBuffers.set(key, decoded);
          return decoded;
        } catch (_) {
          return null;
        }
      })();

      this.decodePromises.set(key, promise);
      return promise;
    }

    _schedule(ms, fn) {
      const id = setTimeout(() => {
        this.scheduledTimers = this.scheduledTimers.filter((t) => t !== id);
        fn();
      }, ms);
      this.scheduledTimers.push(id);
      return id;
    }

    _clearAudioTimers() {
      this.scheduledTimers.forEach((id) => clearTimeout(id));
      this.scheduledTimers = [];
    }

    track(node) {
      this.activeNodes.add(node);
      if (typeof node.addEventListener === 'function') {
        node.addEventListener('ended', () => {
          this.activeNodes.delete(node);
          try { node.disconnect(); } catch (_) {}
        }, { once: true });
      }
      return node;
    }

    _playBuffer(key, {
      bus = 'sfx',
      gain = 0.9,
      delaySec = 0,
      fadeInSec = 0,
      fadeOutStartSec = null,
      fadeOutSec = 0.25,
      loop = false,
      playbackRate = 1.0,
      onCreated = null
    } = {}) {
      const ctx = this.ensureContext();
      if (!ctx || this.muted) return;

      const launch = (buffer) => {
        if (!buffer || this.muted || !this.ctx) return;
        const now = this.ctx.currentTime;
        const startAt = now + Math.max(0, delaySec);

        const src = this.track(this.ctx.createBufferSource());
        src.buffer = buffer;
        src.loop = loop;
        src.playbackRate.setValueAtTime(playbackRate, startAt);

        const g = this.ctx.createGain();
        if (fadeInSec > 0) {
          g.gain.setValueAtTime(0.0001, startAt);
          g.gain.linearRampToValueAtTime(gain, startAt + fadeInSec);
        } else {
          g.gain.setValueAtTime(gain, startAt);
        }

        if (fadeOutStartSec !== null && !loop) {
          const foStart = startAt + fadeOutStartSec;
          g.gain.setValueAtTime(gain, foStart);
          g.gain.exponentialRampToValueAtTime(0.0001, foStart + Math.max(0.05, fadeOutSec));
        }

        const targetBus = bus === 'ambience'
          ? this.ambienceFilter
          : (bus === 'music' ? this.musicBus : (bus === 'voice' ? this.voiceBus : this.sfxBus));

        src.connect(g);
        g.connect(targetBus);
        src.start(startAt);

        if (typeof onCreated === 'function') onCreated(src, g);
      };

      const cached = this.decodedBuffers.get(key);
      if (cached) {
        launch(cached);
      } else {
        this._decodeKey(key).then(launch);
      }
    }

    setMuted(nextMuted) {
      this.muted = Boolean(nextMuted);
      if (this.muted) {
        this.fadeOutAndStop(0.10);
      } else {
        const ctx = this.ensureContext();
        if (ctx && this.masterGain) {
          const now = ctx.currentTime;
          this.masterGain.gain.cancelScheduledValues(now);
          this.masterGain.gain.setTargetAtTime(0.96, now, 0.05);
          if (this.ambienceMode && !this.ambienceNode) {
            this._startAmbienceLoop(this.ambienceMode);
          }
        }
      }
    }

    fadeOutAndStop(fadeSec = 0.16) {
      this._clearAudioTimers();
      this.ambienceMode = null;
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
        this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        setTimeout(() => {
          this.stopAll();
          if (!this.muted && this.ctx && this.masterGain) {
            this.masterGain.gain.setValueAtTime(0.96, this.ctx.currentTime);
          }
        }, Math.round(fadeSec * 1000) + 30);
      } else {
        this.stopAll();
      }
    }

    stopAll() {
      this._clearAudioTimers();
      try {
        this.fallbackVoice.pause();
        this.fallbackVoice.currentTime = 0;
      } catch (_) {}

      this.activeNodes.forEach((n) => {
        try { n.stop(); } catch (_) {}
        try { n.disconnect(); } catch (_) {}
      });
      this.activeNodes.clear();
      this.ambienceNode = null;
      this.scoreNode = null;
      this.voiceNode = null;

      if (this.ctx && this.musicBus) {
        const now = this.ctx.currentTime;
        this.musicBus.gain.cancelScheduledValues(now);
        this.musicBus.gain.setValueAtTime(0.82, now);
      }
      if (this.ctx && this.ambienceBus) {
        const now = this.ctx.currentTime;
        this.ambienceBus.gain.cancelScheduledValues(now);
        this.ambienceBus.gain.setValueAtTime(0.0001, now);
      }
    }

    // Act 0 & Act 2 continuous deep-space lunar gravitational ambience (seamless loop)
    startLunarAmbience(mode = 'walk') {
      this.ambienceMode = mode;
      if (this.muted) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      if (!this.ambienceNode) {
        this._startAmbienceLoop(mode);
      } else {
        this._shapeAmbience(mode);
      }
    }

    _startAmbienceLoop(mode) {
      if (this.ambienceNode || this.muted) return;
      this._playBuffer('lunarAmbience', {
        bus: 'ambience',
        gain: 1.0,
        loop: true,
        onCreated: (src) => {
          if (this.ambienceNode) {
            try { src.stop(); } catch (_) {}
            return;
          }
          this.ambienceNode = src;
          src.addEventListener('ended', () => {
            if (this.ambienceNode === src) this.ambienceNode = null;
          }, { once: true });
          this._shapeAmbience(mode);
        }
      });
    }

    _shapeAmbience(mode) {
      if (!this.ctx || !this.ambienceBus || !this.ambienceFilter) return;
      const now = this.ctx.currentTime;
      const targetGain = mode === 'rhine' ? 0.36 : 0.30;
      const targetFreq = mode === 'rhine' ? 3800 : 1750;
      this.ambienceBus.gain.cancelScheduledValues(now);
      this.ambienceBus.gain.setTargetAtTime(targetGain, now, 0.45);
      this.ambienceFilter.frequency.cancelScheduledValues(now);
      this.ambienceFilter.frequency.setTargetAtTime(targetFreq, now, 0.45);
    }

    // Act 2 interactive polish: tilting camera upward toward the 45m crystal spire gently opens shimmer
    setSpireGaze(pitch01) {
      if (!this.ctx || !this.ambienceFilter || !this.ambienceNode || this.ambienceMode !== 'rhine') return;
      const p = Math.max(0, Math.min(1, pitch01));
      const now = this.ctx.currentTime;
      this.ambienceFilter.frequency.setTargetAtTime(3400 + p * 3400, now, 0.14);
    }

    _fadeAmbienceTo(targetGain, tauSec = 0.25) {
      if (!this.ctx || !this.ambienceBus) return;
      const now = this.ctx.currentTime;
      this.ambienceBus.gain.cancelScheduledValues(now);
      this.ambienceBus.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, tauSec);
    }

    // Ultra-subtle low-gravity lunar bootstep crunch for Act 0 strolling (only when audio unlocked)
    playWalkStep(isLeft = true) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      // Soft sub-bass moonboot thump
      const osc = this.track(ctx.createOscillator());
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isLeft ? 56 : 51, now);
      osc.frequency.exponentialRampToValueAtTime(26, now + 0.13);
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(0.022, now + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0004, now + 0.16);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.18);

      // Softly filtered lunar dust grain into hall reverb
      const dur = 0.11;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (data.length * 0.38));
      }
      const src = this.track(ctx.createBufferSource());
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isLeft ? 780 : 920, now);
      bp.Q.value = 1.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0004, now);
      ng.gain.linearRampToValueAtTime(0.012, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0004, now + dur);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      if (this.stepReverb) ng.connect(this.stepReverb);
      src.start(now);
      src.stop(now + dur + 0.02);
    }

    // Click #1: Rapid anti-gravity magnetic glide rush across lunar plain + sub-bass brake (~2.33s)
    playLunarApproach(durationSec = 2.33) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (!this.ambienceNode) this.startLunarAmbience('walk');
      // Subtle ambient lift as we speed toward the 45m crystal spire
      this._fadeAmbienceTo(0.24, 0.3);

      // Fit mastered 2.61s rush precisely to clip duration while preserving lush magnetic tone
      const rate = Math.max(0.88, Math.min(1.12, 2.48 / Math.max(1.8, durationSec)));
      this._playBuffer('approachRush', {
        bus: 'sfx',
        gain: 0.90,
        playbackRate: rate
      });
    }

    // Arrival: Rhine Lab porcelain-clean holographic auth ring deploys
    playRhineDeploy() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      this.startLunarAmbience('rhine');
      this._playBuffer('rhineDeploy', {
        bus: 'sfx',
        gain: 0.84
      });
    }

    // Click #2: Rhine Lab precision titanium radial latches + crystalline clearance unlock (1.50s)
    playRhineVerify() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      // Gently breathe down ambience before vertical launch ignition
      this._fadeAmbienceTo(0.12, 0.45);
      this._playBuffer('rhineVerify', {
        bus: 'sfx',
        gain: 0.94
      });
    }

    // Act 3: Hyper-speed vertical orbital elevator shaft ignition & plasma ascent (1.75s)
    playHyperAscent() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      this.ambienceMode = null;
      this._fadeAmbienceTo(0.0001, 0.16);
      this._schedule(420, () => {
        if (this.ambienceNode && this.ambienceMode === null) {
          try { this.ambienceNode.stop(); } catch (_) {}
          this.ambienceNode = null;
        }
      });

      this._playBuffer('hyperAscent', {
        bus: 'sfx',
        gain: 0.94
      });
    }

    // Act 4 & 5: Heavy orbital double airlock doors open -> Lone Trail warm strings & piano bloom
    playDoorOpenAndVista() {
      const ctx = this.ensureContext();
      if (!ctx) return;

      // Reset music bus to full bloom level
      if (this.musicBus) {
        const now = ctx.currentTime;
        this.musicBus.gain.cancelScheduledValues(now);
        this.musicBus.gain.setValueAtTime(0.84, now);
      }

      // Stop any previous score if re-jumped from preview dock
      if (this.scoreNode) {
        try { this.scoreNode.stop(); } catch (_) {}
        this.scoreNode = null;
      }

      // Heavy machined blast door disengage + pneumatic decompression slide
      this._playBuffer('airlockDoor', {
        bus: 'sfx',
        gain: 0.88
      });

      // Soaring Lone Trail strings bloom smoothly right behind the airlock decompression hiss
      this._playBuffer('orbitalScore', {
        bus: 'music',
        gain: 0.86,
        delaySec: 0.14,
        onCreated: (src) => {
          this.scoreNode = src;
          src.addEventListener('ended', () => {
            if (this.scoreNode === src) this.scoreNode = null;
          }, { once: true });
        }
      });
    }

    // Act 6: Star of Hope celestial shimmer + auto-ducking + hall-reverberant "Welcome to Antigravity."
    playWelcomeMoment() {
      const ctx = this.ensureContext();
      if (ctx) {
        this._playBuffer('hopeStarChime', {
          bus: 'sfx',
          gain: 0.66
        });

        // Smooth cinema auto-ducking on the orchestral score while Arabella speaks (~1.86s),
        // then rise gracefully right into the natural solo piano closing resolution!
        if (this.musicBus && !this.muted && this.voiceEnabled) {
          const now = ctx.currentTime;
          this.musicBus.gain.cancelScheduledValues(now);
          this.musicBus.gain.setValueAtTime(Math.max(0.01, this.musicBus.gain.value), now);
          this.musicBus.gain.linearRampToValueAtTime(0.44, now + 0.30);
          this.musicBus.gain.setValueAtTime(0.44, now + 2.05);
          this.musicBus.gain.linearRampToValueAtTime(0.88, now + 2.95);
        }
      }

      if (!this.muted && this.voiceEnabled) {
        if (ctx) {
          this._playBuffer('welcomeVoice', {
            bus: 'voice',
            gain: 0.96,
            delaySec: 0.16,
            onCreated: (src) => {
              this.voiceNode = src;
              src.addEventListener('ended', () => {
                if (this.voiceNode === src) this.voiceNode = null;
              }, { once: true });
            }
          });
        } else {
          this._schedule(160, () => {
            if (!this.muted && this.voiceEnabled) {
              try {
                this.fallbackVoice.currentTime = 0;
                this.fallbackVoice.play().catch(() => {});
              } catch (_) {}
            }
          });
        }
      }
    }

    // Smoothly protect final piano resolution tail during Act 6 reveal dissolve
    prepareRevealTail(revealSec = 1.05) {
      if (!this.ctx || !this.masterGain || this.muted) return;
      const now = this.ctx.currentTime;
      const fadeStart = now + Math.max(0.35, revealSec * 0.52);
      const fadeEnd = now + revealSec + 0.42;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(0.001, this.masterGain.gain.value), fadeStart);
      this.masterGain.gain.exponentialRampToValueAtTime(0.0001, fadeEnd);
    }
  }

  /* =========================================================
     2B. WebGL 2K 60fps Infinite Forward-Walking Lunar Ground Engine (Act 0)
         - Continuously scrolls the lunar plain beneath the viewer in true 3D perspective
         - Keeps the distant colossal spire & ringed gas giant strictly locked at infinite distance
     ========================================================= */
  class InfiniteLunarWalkGL {
    constructor(canvas, imgEl) {
      this.canvas = canvas;
      this.imgEl = imgEl;
      this.gl = null;
      this.program = null;
      this.tex = null;
      this.ready = false;
      this.active = true;
      this.walkDist = 0;
      this.camOffsetX = 0;
      this.camOffsetY = 0;
      this.camRoll = 0;
      this.imgAspect = 2560 / 1440;
      this.uLocs = {};

      if (!canvas) return;
      this._initGL();
      if (this.gl) {
        this._bindImage();
        window.addEventListener('resize', () => this.resize());
        this.resize();
      }
    }

    _initGL() {
      const gl = this.canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance'
      });
      if (!gl) return;
      this.gl = gl;

      const vsSrc = `
        attribute vec2 aPos;
        varying vec2 vScreenUv;
        void main() {
          gl_Position = vec4(aPos, 0.0, 1.0);
          vScreenUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
        }
      `;

      const fsSrc = `
        precision highp float;
        varying vec2 vScreenUv;
        uniform sampler2D uTex;
        uniform vec2 uResolution;
        uniform float uImgAspect;
        uniform float uWalkDist;
        uniform float uTime;
        uniform vec2 uCamOffset;
        uniform float uCamRoll;

        vec2 coverUv(vec2 suv, float canvasAspect, float imgAspect) {
          vec2 uv = suv;
          if (canvasAspect > imgAspect) {
            float sc = imgAspect / canvasAspect;
            uv.y = (uv.y - 0.5) * sc + 0.5;
          } else {
            float sc = canvasAspect / imgAspect;
            uv.x = (uv.x - 0.5) * sc + 0.5;
          }
          return uv;
        }

        // Mirrored horizontal repeat + smooth ground strip lookup in Scene A lunar plain (y in 0.806..0.986)
        vec3 sampleGroundPhase(float wx, float pz, float xShift) {
          float ux = abs(fract((wx * 0.44 + xShift) * 0.5) * 2.0 - 1.0);
          ux = 0.05 + ux * 0.90;
          float vy = mix(0.806, 0.986, pz);
          return texture2D(uTex, vec2(ux, vy)).rgb;
        }

        void main() {
          float canvasAspect = uResolution.x / max(1.0, uResolution.y);
          vec2 uv = coverUv(vScreenUv, canvasAspect, uImgAspect);

          // Subtle embodied walking gait bob + gentle look-around (constant scale: spire NEVER gets closer!)
          vec2 p = (uv - 0.5) * 0.978;
          float c = cos(uCamRoll);
          float s = sin(uCamRoll);
          p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
          vec2 baseUv = clamp(p + 0.5 + uCamOffset, vec2(0.001), vec2(0.999));

          vec3 skyAndHorizon = texture2D(uTex, baseUv).rgb;

          // Measured Scene A horizon: ridge at 0.760, tower pedestal ends at 0.790 (x=0.638), pure plain 0.795..1.0
          float vpY = 0.750;
          float vpX = 0.50 + uCamOffset.x * 0.45;

          float gMask = smoothstep(0.782, 0.842, baseUv.y);
          // Protect the distant spire pedestal base so it stays 100% anchored and razor-sharp
          float towerBase = exp(-pow((baseUv.x - 0.638) / 0.095, 2.0) - pow((baseUv.y - 0.790) / 0.028, 2.0));
          gMask *= (1.0 - 0.92 * towerBase);

          vec3 finalCol = skyAndHorizon;

          if (gMask > 0.001) {
            float dy = max(0.008, baseUv.y - vpY);
            // Perspective depth z: smaller near feet (y=1.0), larger toward horizon (y=0.78)
            float z = 0.145 / dy;
            float worldX = (baseUv.x - vpX) * z * 0.58;
            // Subtracting or adding? Increasing uWalkDist moves ground texture toward viewer (larger dy -> smaller z),
            // so wz = z + uWalkDist makes a fixed ground feature move from high z (far) -> low z (near feet)!
            float wz = z * 0.52 + uWalkDist;

            // Dual-phase crossfaded infinite scroll (0.0 weight at exact wrap boundary -> mathematically seamless!)
            float pzA = fract(wz);
            float pzB = fract(wz + 0.5);
            float wA = 0.5 - 0.5 * cos(6.2831853 * pzA);
            float wB = 1.0 - wA;

            vec3 colA = sampleGroundPhase(worldX, pzA, 0.12);
            vec3 colB = sampleGroundPhase(worldX * 1.06, pzB, 0.61);
            vec3 scrollGround = colA * wA + colB * wB;

            // Preserve Scene A's subtle atmospheric depth & distant ice-blue reflection under the spire
            float distFog = smoothstep(0.92, 0.785, baseUv.y);
            vec3 horizonTint = vec3(0.46, 0.54, 0.62);
            scrollGround = mix(scrollGround, mix(scrollGround, horizonTint, 0.24), distFog);

            // Subtle ice-blue bounce light along the plain directly aligned beneath the distant spire
            float spireReflect = exp(-pow((baseUv.x - 0.638) / 0.15, 2.0)) * smoothstep(0.96, 0.79, baseUv.y);
            scrollGround += vec3(0.05, 0.13, 0.18) * spireReflect * (0.72 + 0.28 * sin(uTime * 2.1));

            // Gentle contrast clarity so moving lunar ridges & craters read crisply at 2K
            scrollGround = clamp((scrollGround - 0.5) * 1.12 + 0.5, 0.0, 1.0);

            // Subtle edge darkening matching Scene A's natural bottom-corner lunar shadows
            float cornerShade = smoothstep(0.35, 0.95, abs(baseUv.x - 0.45)) * smoothstep(0.80, 1.0, baseUv.y);
            scrollGround *= (1.0 - 0.24 * cornerShade);

            finalCol = mix(skyAndHorizon, scrollGround, gMask);
          }

          gl_FragColor = vec4(finalCol, 1.0);
        }
      `;

      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };

      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
      this.program = prog;

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const aPos = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      this.uLocs = {
        uTex: gl.getUniformLocation(prog, 'uTex'),
        uResolution: gl.getUniformLocation(prog, 'uResolution'),
        uImgAspect: gl.getUniformLocation(prog, 'uImgAspect'),
        uWalkDist: gl.getUniformLocation(prog, 'uWalkDist'),
        uTime: gl.getUniformLocation(prog, 'uTime'),
        uCamOffset: gl.getUniformLocation(prog, 'uCamOffset'),
        uCamRoll: gl.getUniformLocation(prog, 'uCamRoll')
      };
    }

    _bindImage() {
      const upload = () => {
        if (!this.gl || !this.imgEl || !this.imgEl.naturalWidth) return;
        const gl = this.gl;
        this.imgAspect = this.imgEl.naturalWidth / Math.max(1, this.imgEl.naturalHeight);
        if (!this.tex) this.tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.imgEl);
        this.ready = true;
        this.canvas.classList.add('ready');
      };

      if (this.imgEl.complete && this.imgEl.naturalWidth > 0) {
        upload();
      } else {
        this.imgEl.addEventListener('load', upload);
      }
    }

    resize() {
      if (!this.gl || !this.canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(window.innerWidth * dpr));
      const h = Math.max(1, Math.floor(window.innerHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.gl.viewport(0, 0, w, h);
    }

    render(timeSec, walkDist, offX, offY, roll) {
      if (!this.ready || !this.gl || !this.program) return;
      const gl = this.gl;
      gl.useProgram(this.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.uniform1i(this.uLocs.uTex, 0);
      gl.uniform2f(this.uLocs.uResolution, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.uLocs.uImgAspect, this.imgAspect);
      gl.uniform1f(this.uLocs.uWalkDist, walkDist);
      gl.uniform1f(this.uLocs.uTime, timeSec);
      gl.uniform2f(this.uLocs.uCamOffset, offX, offY);
      gl.uniform1f(this.uLocs.uCamRoll, roll);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  /* =========================================================
     3. 2K 60fps Real-Time Canvas VFX & Atmospheric Engine
     ========================================================= */
  class CinematicFX {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.w = 0;
      this.h = 0;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.mode = 'walk';
      this.ascentProgress = 0;
      this.mouseX = 0.5;
      this.mouseY = 0.5;
      this.tiltPitch = 0; // 0..1 upward tilt in Act 2
      this.walkOffsetX = 0;
      this.walkOffsetY = 0;
      this.walkPace = 1.0;

      this.dust = [];
      this.rocks = [];
      this.walkShards = [];
      this.walkGroundPebbles = [];
      this.walkMist = [];
      this.rockSprites = [];
      this.stars = [];

      this._loadRockSprites();
      this.speedLines = [];
      this.shaftBeams = [];
      this.portalMotes = [];
      this.hopeSparks = [];
      this.shockwaves = [];

      this.resize();
      this.initParticles();
      window.addEventListener('resize', () => this.resize());
      requestAnimationFrame((t) => this.loop(t));
    }

    resize() {
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.floor(this.w * this.dpr);
      this.canvas.height = Math.floor(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    setMode(mode) {
      this.mode = mode;
      if (mode === 'verify') {
        this.spawnShockwave(this.w * 0.5, this.h * 0.52, '#4FD1C5', 380);
      } else if (mode === 'closeup') {
        const hx = this.w * CONFIG.closeupHopeStar.x;
        const hy = this.h * CONFIG.closeupHopeStar.y;
        this.spawnShockwave(hx, hy, '#FFE299', Math.max(this.w, this.h) * 0.45);
      } else if (mode === 'reveal') {
        const hx = this.w * CONFIG.closeupHopeStar.x;
        const hy = this.h * CONFIG.closeupHopeStar.y;
        this.spawnShockwave(hx, hy, '#FFF2C8', Math.max(this.w, this.h) * 0.92);
      }
    }

    spawnShockwave(x, y, color, maxR) {
      this.shockwaves.push({ x, y, color, maxR, r: 10, alpha: 0.9 });
    }

    _loadRockSprites() {
      const urls = [
        'assets/epicv14_rock1.webp',
        'assets/epicv14_rock2.webp',
        'assets/epicv14_rock3.webp',
        'assets/epicv14_rock4.webp'
      ];
      this.rockSprites = urls.map((src) => {
        const img = new Image();
        img.src = src;
        return img;
      });
    }

    _spawnWalkShard(initialZ) {
      // Spawn real painterly 2K lunar monoliths along left & right flanks so the distant spire stays unobstructed
      const side = Math.random() < 0.54 ? -1 : 1;
      const laneX = side * (0.24 + Math.random() * 0.62);
      const laneY = -(0.01 + Math.random() * 0.25);
      const spriteIdx = Math.floor(Math.random() * 4);
      return {
        x: laneX,
        y: laneY,
        z: initialZ !== undefined ? initialZ : (0.98 + Math.random() * 0.42),
        size: 32 + Math.random() * 52,
        spriteIdx,
        flipX: Math.random() > 0.5 ? -1 : 1,
        rot: (Math.random() - 0.5) * 0.55,
        vrot: (Math.random() - 0.5) * 0.09,
        bobPhase: Math.random() * Math.PI * 2
      };
    }

    _spawnWalkPebble(initialZ) {
      // Low ground-level lunar dust wisps gliding past beneath the viewer
      return {
        x: (Math.random() - 0.5) * 1.9,
        z: initialZ !== undefined ? initialZ : (0.85 + Math.random() * 0.55),
        len: 12 + Math.random() * 26,
        alpha: 0.12 + Math.random() * 0.2
      };
    }

    initParticles() {
      // 3D Z-depth painterly 2K boulders gliding endlessly past you in Act 0
      this.walkShards = Array.from({ length: 16 }, (_, i) => this._spawnWalkShard(0.16 + (i / 16) * 1.12));
      this.walkGroundPebbles = Array.from({ length: 42 }, (_, i) => this._spawnWalkPebble(0.12 + (i / 42) * 1.15));

      // Drifting 3D silver lunar dust motes streaming gently past you in Act 0
      this.dust = Array.from({ length: 95 }, () => ({
        x: (Math.random() - 0.5) * 1.8,
        y: (Math.random() - 0.5) * 1.2,
        z: 0.12 + Math.random() * 1.15,
        r: 0.7 + Math.random() * 1.8,
        vx: (Math.random() - 0.5) * 0.015,
        vy: -(0.005 + Math.random() * 0.012),
        phase: Math.random() * Math.PI * 2
      }));

      // Floating anti-G obsidian shards
      this.rocks = Array.from({ length: 28 }, () => {
        const sides = 5 + Math.floor(Math.random() * 4);
        const verts = [];
        for (let i = 0; i < sides; i++) {
          const ang = (i / sides) * Math.PI * 2;
          const rad = 0.55 + Math.random() * 0.48;
          verts.push({ x: Math.cos(ang) * rad, y: Math.sin(ang) * rad });
        }
        return {
          x: Math.random(),
          y: Math.random() * 0.75,
          size: 2.2 + Math.random() * 9.5,
          vy: -(0.0018 + Math.random() * 0.0055),
          vx: (Math.random() - 0.5) * 0.0016,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.25,
          depth: 0.35 + Math.random() * 0.85,
          verts
        };
      });

      // Rising ice-blue energy motes inside Act 2 monolith portal beam
      this.portalMotes = Array.from({ length: 42 }, () => ({
        ox: (Math.random() - 0.5) * 34,
        y: 0.28 + Math.random() * 0.62,
        vy: -(0.06 + Math.random() * 0.14),
        r: 0.9 + Math.random() * 2.1,
        alpha: 0.35 + Math.random() * 0.6
      }));

      this.stars = Array.from({ length: 135 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.5 + Math.random() * 1.6,
        phase: Math.random() * Math.PI * 2,
        speed: 0.8 + Math.random() * 2.0,
        tint: Math.random() > 0.72 ? '#FFE3A8' : (Math.random() > 0.45 ? '#9CEBFF' : '#FFFFFF')
      }));

      this.speedLines = Array.from({ length: 220 }, () => ({
        x: Math.random(),
        y: Math.random(),
        len: 50 + Math.random() * 220,
        speed: 1.5 + Math.random() * 3.0,
        width: 0.8 + Math.random() * 2.3,
        hue: Math.random() > 0.65 ? '#4FD1C5' : (Math.random() > 0.35 ? '#B8E4FF' : '#FFFFFF'),
        alpha: 0.25 + Math.random() * 0.7
      }));

      this.shaftBeams = Array.from({ length: 9 }, (_, i) => ({ y: i / 9, speed: 2.35 }));
      this.hopeSparks = Array.from({ length: 58 }, () => this._newHopeSpark());
    }

    _newHopeSpark() {
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * 34;
      return {
        ox: Math.cos(ang) * dist,
        oy: Math.sin(ang) * dist,
        vx: (Math.random() - 0.5) * 24,
        vy: -(14 + Math.random() * 44),
        life: Math.random(),
        maxLife: 1.2 + Math.random() * 1.9,
        size: 1.1 + Math.random() * 2.8
      };
    }

    loop(now) {
      const dt = Math.min(0.05, (now - (this._last || now)) / 1000);
      this._last = now;
      const ctx = this.ctx;
      const w = this.w;
      const h = this.h;

      ctx.clearRect(0, 0, w, h);

      if (this.mode === 'walk') {
        this.drawStarfield(ctx, w, h, now, 0.48);
        this.drawSpireGateBreathingGlow(ctx, w, h, now);
        this.drawWalkGroundMist(ctx, w, h, dt);
        this.drawWalkShards3D(ctx, w, h, dt, now);
        this.drawSilverDust3D(ctx, w, h, dt, now, 0.92);
      } else if (this.mode === 'approach') {
        this.drawStarfield(ctx, w, h, now, 0.42);
      } else if (this.mode === 'rhine' || this.mode === 'verify') {
        this.drawStarfield(ctx, w, h, now, 0.55);
        this.drawPortalBeamEnergy(ctx, w, h, dt, now, this.mode === 'verify' ? 2.4 : 1.0);
        this.drawFloatingRocks(ctx, w, h, dt, 0.58, this.mode === 'verify' ? 3.2 : 0.85);
      } else if (this.mode === 'ascent') {
        this.drawHyperAscent(ctx, w, h, dt);
      } else if (this.mode === 'vista') {
        this.drawStarfield(ctx, w, h, now, 0.45);
        this.drawOrbitalStarDial(ctx, w * CONFIG.vistaStarDial.x, h * CONFIG.vistaStarDial.y, Math.min(w, h) * 0.16, now);
        this.drawHopeStar(ctx, w * CONFIG.vistaHopeStar.x, h * CONFIG.vistaHopeStar.y, dt, now, 0.85);
      } else if (this.mode === 'turn_video') {
        this.drawStarfield(ctx, w, h, now, 0.32);
      } else if (this.mode === 'closeup' || this.mode === 'reveal') {
        this.drawStarfield(ctx, w, h, now, 0.4);
        this.drawHopeStar(ctx, w * CONFIG.closeupHopeStar.x, h * CONFIG.closeupHopeStar.y, dt, now, this.mode === 'reveal' ? 1.85 : 1.02);
      }

      this.drawShockwaves(ctx, dt);
      requestAnimationFrame((t) => this.loop(t));
    }

    drawSilverDust3D(ctx, w, h, dt, now, mult) {
      const vpX = w * 0.5 - (this.mouseX - 0.5) * 26;
      const vpY = h * 0.74 - (this.mouseY - 0.5) * 14;
      const speedZ = 0.045 * this.walkPace;
      ctx.save();
      for (const d of this.dust) {
        d.z -= speedZ * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        if (d.z <= 0.08) {
          d.z = 1.05 + Math.random() * 0.35;
          d.x = (Math.random() - 0.5) * 1.75;
          d.y = (Math.random() - 0.5) * 1.15;
        }
        const invZ = 1 / d.z;
        const sx = vpX + d.x * w * 0.42 * invZ;
        const sy = vpY + d.y * h * 0.48 * invZ;
        if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;

        const fadeNear = Math.min(1, (d.z - 0.08) / 0.16);
        const fadeFar = Math.min(1, (1.32 - d.z) / 0.35);
        const shimmer = 0.35 + 0.65 * Math.sin(now * 0.0024 + d.phase);
        const radius = Math.min(3.8, d.r * (0.45 + 0.55 * invZ));
        ctx.globalAlpha = Math.max(0, shimmer * fadeNear * fadeFar * 0.58 * mult);
        ctx.fillStyle = d.z < 0.42 ? '#DDF6FF' : '#B5CBE0';
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawWalkGroundMist(ctx, w, h, dt) {
      // Subtle pale lunar mist streaks sliding across the ground toward the viewer in 3D perspective
      const vpX = w * 0.5 - (this.mouseX - 0.5) * 20;
      const vpY = h * 0.752;
      const speedZ = 0.062 * this.walkPace;
      ctx.save();
      for (const p of this.walkGroundPebbles) {
        p.z -= speedZ * dt;
        if (p.z <= 0.09) {
          Object.assign(p, this._spawnWalkPebble(0.95 + Math.random() * 0.38));
        }
        const invZ = 1 / p.z;
        const sx = vpX + p.x * w * 0.34 * invZ;
        const sy = vpY + h * 0.056 * invZ;
        if (sy > h + 20 || sx < -120 || sx > w + 120) continue;
        const rw = p.len * invZ * 0.75;
        const rh = Math.max(1.2, 2.2 * invZ * 0.45);
        const fadeNear = Math.min(1, (p.z - 0.09) / 0.14);
        const fadeFar = Math.min(1, (1.28 - p.z) / 0.32);
        ctx.globalAlpha = Math.max(0, p.alpha * fadeNear * fadeFar);
        ctx.fillStyle = 'rgba(205, 224, 240, 0.7)';
        ctx.beginPath();
        ctx.ellipse(sx, sy, rw, rh, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawWalkShards3D(ctx, w, h, dt, now) {
      // Real painterly 2K lunar rock sprites emerging from horizon mist and gliding endlessly past both flanks
      const vpX = w * 0.5 - (this.mouseX - 0.5) * 28;
      const vpY = h * 0.745 - (this.mouseY - 0.5) * 14;
      const speedZ = 0.048 * this.walkPace;
      const t = now * 0.001;

      this.walkShards.sort((a, b) => b.z - a.z);

      for (const s of this.walkShards) {
        s.z -= speedZ * dt;
        s.rot += s.vrot * dt;
        if (s.z <= 0.10) {
          Object.assign(s, this._spawnWalkShard(1.06 + Math.random() * 0.30));
        }

        const sprite = this.rockSprites[s.spriteIdx];
        if (!sprite || !sprite.complete || !sprite.naturalWidth) continue;

        const invZ = 1 / s.z;
        const sx = vpX + s.x * w * 0.39 * invZ;
        const bob = Math.sin(t * 1.1 + s.bobPhase) * 4.5 * Math.min(1.6, invZ);
        const sy = vpY + s.y * h * 0.46 * invZ + bob;

        const scale = (s.size / 140) * Math.min(2.3, 0.38 * invZ);
        const dw = sprite.naturalWidth * scale;
        const dh = sprite.naturalHeight * scale;

        if (sx < -dw * 1.4 || sx > w + dw * 1.4 || sy < -dh * 1.4 || sy > h + dh * 1.4) {
          continue;
        }

        const fadeFar = Math.min(1, (1.30 - s.z) / 0.36);
        const fadeNear = Math.min(1, (s.z - 0.10) / 0.16);
        const alpha = Math.max(0, Math.min(0.92, fadeFar * fadeNear * 0.92));

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(s.rot);
        ctx.scale(s.flipX, 1);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, -dw * 0.5, -dh * 0.5, dw, dh);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    drawSpireGateBreathingGlow(ctx, w, h, now) {
      const t = now * 0.001;
      const pulse = 0.72 + 0.28 * Math.sin(t * 2.1);
      const cx = w * CONFIG.farSpireGate.x + this.walkOffsetX;
      const cy = h * CONFIG.farSpireGate.y + this.walkOffsetY;
      const r = Math.min(w, h) * (0.095 + 0.025 * pulse);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
      glow.addColorStop(0, `rgba(180, 245, 255, ${0.44 * pulse})`);
      glow.addColorStop(0.35, `rgba(79, 209, 197, ${0.24 * pulse})`);
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawPortalBeamEnergy(ctx, w, h, dt, now, boost) {
      const t = now * 0.001;
      const pulse = 0.8 + 0.2 * Math.sin(t * 2.6);
      const tiltShiftY = this.tiltPitch * h * 0.065;
      const cx = w * CONFIG.nearPortalBeam.x - (this.mouseX - 0.5) * 18;
      const cy = h * CONFIG.nearPortalBeam.y + tiltShiftY;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const beam = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.min(w, h) * 0.24);
      beam.addColorStop(0, `rgba(155, 242, 255, ${0.22 * pulse})`);
      beam.addColorStop(0.45, `rgba(79, 209, 197, ${0.1 * pulse})`);
      beam.addColorStop(1, 'transparent');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(w, h) * 0.24, 0, Math.PI * 2);
      ctx.fill();

      for (const m of this.portalMotes) {
        m.y += m.vy * dt * boost;
        if (m.y < 0.22) {
          m.y = 0.88;
          m.ox = (Math.random() - 0.5) * 36;
        }
        const mx = cx + m.ox;
        const my = m.y * h + tiltShiftY;
        ctx.globalAlpha = m.alpha * 0.72;
        ctx.fillStyle = '#B8F6FF';
        ctx.beginPath();
        ctx.arc(mx, my, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawStarfield(ctx, w, h, now, mult) {
      const px = (this.mouseX - 0.5) * 14;
      const py = (this.mouseY - 0.5) * 10;
      for (const s of this.stars) {
        const twinkle = 0.35 + 0.65 * Math.sin(now * 0.0018 * s.speed + s.phase);
        ctx.globalAlpha = twinkle * mult * 0.78;
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(s.x * w - px * s.r * 0.3, s.y * h - py * s.r * 0.3, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    drawFloatingRocks(ctx, w, h, dt, alphaScale, speedMult) {
      const px = (this.mouseX - 0.5) * 24;
      const py = (this.mouseY - 0.5) * 16 - this.tiltPitch * 42;
      for (const r of this.rocks) {
        r.y += r.vy * dt * speedMult;
        r.x += r.vx * dt;
        r.rot += r.vrot * dt;
        if (r.y < -0.06) { r.y = 0.78; r.x = Math.random(); }
        if (r.x < -0.05) r.x = 1.05;
        if (r.x > 1.05) r.x = -0.05;

        const sx = r.x * w - px * r.depth;
        const sy = r.y * h - py * r.depth;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(r.rot);
        ctx.globalAlpha = (0.18 + r.depth * 0.34) * alphaScale;

        ctx.beginPath();
        r.verts.forEach((v, i) => {
          const vx = v.x * r.size;
          const vy = v.y * r.size;
          if (i === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        });
        ctx.closePath();

        ctx.fillStyle = 'rgba(18, 26, 40, 0.8)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(155, 214, 255, 0.35)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    drawHyperAscent(ctx, w, h, dt) {
      const p = this.ascentProgress;
      const accel = 0.4 + Math.sin(Math.min(1, p) * Math.PI) * 1.48;
      const shakeX = (Math.random() - 0.5) * 6.5 * accel;
      const shakeY = (Math.random() - 0.5) * 4.5 * accel;

      ctx.save();
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#040915');
      bg.addColorStop(0.5, '#09182e');
      bg.addColorStop(1, '#040914');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      ctx.translate(shakeX, shakeY);

      [0.07, 0.16, 0.84, 0.93].forEach((cx, idx) => {
        const g = ctx.createLinearGradient(cx * w - 24, 0, cx * w + 24, 0);
        g.addColorStop(0, 'transparent');
        g.addColorStop(0.5, idx === 1 || idx === 2 ? 'rgba(79, 209, 197, 0.3)' : 'rgba(140, 190, 255, 0.16)');
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.fillRect(cx * w - 24, 0, 48, h);
      });

      for (const b of this.shaftBeams) {
        b.y += b.speed * dt * accel;
        if (b.y > 1.1) b.y -= 1.2;
        const py = b.y * h;
        ctx.fillStyle = 'rgba(14, 24, 42, 0.74)';
        ctx.fillRect(0, py, w * 0.18, 12);
        ctx.fillRect(w * 0.82, py, w * 0.18, 12);
        ctx.fillStyle = 'rgba(79, 209, 197, 0.58)';
        ctx.fillRect(w * 0.15, py + 4, w * 0.03, 3);
        ctx.fillRect(w * 0.82, py + 4, w * 0.03, 3);
      }

      for (const l of this.speedLines) {
        l.y += dt * l.speed * accel * 1.95;
        if (l.y > 1.25) { l.y = -0.25; l.x = Math.random(); }
        const sx = l.x * w;
        const sy = l.y * h;
        const length = l.len * (0.65 + accel * 0.95);
        const grad = ctx.createLinearGradient(sx, sy - length, sx, sy);
        grad.addColorStop(0, 'transparent');
        grad.addColorStop(0.7, l.hue);
        grad.addColorStop(1, '#ffffff');
        ctx.globalAlpha = l.alpha;
        ctx.strokeStyle = grad;
        ctx.lineWidth = l.width;
        ctx.beginPath();
        ctx.moveTo(sx, sy - length);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }

      const topGlow = ctx.createRadialGradient(w * 0.5, 0, 10, w * 0.5, 0, h * 0.58);
      topGlow.addColorStop(0, `rgba(170, 232, 255, ${0.16 + p * 0.3})`);
      topGlow.addColorStop(1, 'transparent');
      ctx.globalAlpha = 1;
      ctx.fillStyle = topGlow;
      ctx.fillRect(0, 0, w, h);

      ctx.restore();
    }

    drawOrbitalStarDial(ctx, cx, cy, radius, now) {
      const t = now * 0.001;
      const px = (this.mouseX - 0.5) * 14;
      const py = (this.mouseY - 0.5) * 9;

      ctx.save();
      ctx.translate(cx - px, cy - py);
      ctx.globalCompositeOperation = 'screen';

      ctx.save();
      ctx.rotate(t * 0.11);
      ctx.strokeStyle = 'rgba(218, 240, 255, 0.35)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    drawHopeStar(ctx, x, y, dt, now, intensity) {
      const t = now * 0.001;
      const pulse = 0.88 + 0.14 * Math.sin(t * 2.8);
      const px = (this.mouseX - 0.5) * 8;
      const py = (this.mouseY - 0.5) * 6;
      const cx = x - px;
      const cy = y - py;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      const rOuter = 110 * intensity * pulse;
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, rOuter);
      glow.addColorStop(0, 'rgba(255, 254, 245, 0.85)');
      glow.addColorStop(0.2, 'rgba(255, 232, 166, 0.56)');
      glow.addColorStop(0.48, 'rgba(255, 196, 108, 0.18)');
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.sin(t * 0.9) * 0.06);
      this._drawFourPointStar(ctx, 38 * intensity * pulse, 8.5 * intensity * pulse, 'rgba(255, 248, 224, 0.82)');
      ctx.restore();

      const flareW = 155 * intensity * pulse;
      const flare = ctx.createLinearGradient(cx - flareW, cy, cx + flareW, cy);
      flare.addColorStop(0, 'transparent');
      flare.addColorStop(0.38, 'rgba(255, 220, 145, 0.2)');
      flare.addColorStop(0.5, 'rgba(255, 252, 238, 0.68)');
      flare.addColorStop(0.62, 'rgba(255, 220, 145, 0.2)');
      flare.addColorStop(1, 'transparent');
      ctx.fillStyle = flare;
      ctx.fillRect(cx - flareW, cy - 1.3, flareW * 2, 2.6);

      for (const sp of this.hopeSparks) {
        sp.life += dt;
        sp.ox += sp.vx * dt;
        sp.oy += sp.vy * dt;
        if (sp.life > sp.maxLife) {
          Object.assign(sp, this._newHopeSpark());
          sp.life = 0;
        }
        const ratio = sp.life / sp.maxLife;
        const alpha = Math.sin(ratio * Math.PI) * 0.82;
        ctx.fillStyle = ratio < 0.45 ? `rgba(255, 248, 220, ${alpha})` : `rgba(255, 210, 128, ${alpha})`;
        ctx.beginPath();
        ctx.arc(cx + sp.ox, cy + sp.oy, sp.size * (1 - ratio * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    _drawFourPointStar(ctx, outerR, innerR, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 === 0 ? outerR : innerR * 0.42;
        const ang = (i * Math.PI) / 4;
        const x = Math.cos(ang) * r;
        const y = Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }

    drawShockwaves(ctx, dt) {
      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const sw = this.shockwaves[i];
        sw.r += (sw.maxR - sw.r) * Math.min(1, dt * 6.5) + 220 * dt;
        sw.alpha -= dt * 1.45;
        if (sw.alpha <= 0.01) {
          this.shockwaves.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = Math.max(0, sw.alpha);
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /* =========================================================
     4. Two-Click Interactive Six-Act 2K Director Controller
     ========================================================= */
  const overlay = document.getElementById('agy-intro-overlay');
  const sceneFar = document.getElementById('scene-far');
  const parallaxFar = document.getElementById('parallax-far');
  const sceneApproachVideo = document.getElementById('scene-approach-video');
  const sceneNear = document.getElementById('scene-near');
  const parallaxNear = document.getElementById('parallax-near');
  const sceneTurnVideo = document.getElementById('scene-turn-video');
  const sceneVista = document.getElementById('scene-vista');
  const sceneCloseup = document.getElementById('scene-closeup');

  const vidApproach = document.getElementById('vid-approach');
  const vidTurn = document.getElementById('vid-turn');

  const walkHud = document.getElementById('walk-hud');
  const walkTrigger = document.getElementById('walk-trigger');
  const approachHud = document.getElementById('approach-hud');
  const approachDist = document.getElementById('approach-dist');

  const rhineHud = document.getElementById('rhine-hud');
  const rhineTrigger = document.getElementById('rhine-trigger');
  const progressArc = document.getElementById('dial-progress-arc');
  const stageTag = document.getElementById('rhine-stage-tag');
  const cnTitle = document.getElementById('rhine-cn-title');
  const enSub = document.getElementById('rhine-en-sub');
  const ctaText = document.getElementById('rhine-cta-text');
  const verifyLog = document.getElementById('rhine-verify-log');
  const kvGravity = document.getElementById('kv-gravity');
  const kvPitch = document.getElementById('kv-pitch');
  const hudPitch = document.getElementById('hud-pitch');
  const pitchMarker = document.getElementById('pitch-marker');
  const stepPills = Array.from(document.querySelectorAll('.step-pill'));

  const ascentHud = document.getElementById('ascent-hud');
  const hudAlt = document.getElementById('hud-alt');
  const hudVel = document.getElementById('hud-vel');
  const hudG = document.getElementById('hud-g');
  const ascentBarFill = document.getElementById('ascent-bar-fill');

  const elevatorDoors = document.getElementById('elevator-doors');
  const welcomeCaption = document.getElementById('welcome-caption');
  const flashVeil = document.getElementById('flash-veil');

  const btnMute = document.getElementById('btn-mute');
  const btnSkip = document.getElementById('btn-skip');
  const mockReplayBtn = document.getElementById('mock-replay-btn');
  const chkVoice = document.getElementById('chk-voice');
  const chkHold = document.getElementById('chk-hold');

  const audio = new SciFiAudio();
  const fx = new CinematicFX(document.getElementById('fx-canvas'));
  const walkGL = new InfiniteLunarWalkGL(
    document.getElementById('walk-gl-canvas'),
    document.getElementById('img-far')
  );

  let timers = [];
  let activeRAF = null;
  let currentState = 'walk';
  let hasApproachVideo = false;
  let hasTurnVideo = false;

  // Detect 2K 60fps clips readiness
  function markApproachReady() { hasApproachVideo = true; }
  function markTurnReady() { hasTurnVideo = true; }
  if (vidApproach.readyState >= 2) markApproachReady();
  if (vidTurn.readyState >= 2) markTurnReady();
  vidApproach.addEventListener('loadeddata', markApproachReady);
  vidApproach.addEventListener('canplay', markApproachReady);
  vidApproach.addEventListener('error', () => { hasApproachVideo = false; });
  vidTurn.addEventListener('loadeddata', markTurnReady);
  vidTurn.addEventListener('canplay', markTurnReady);
  vidTurn.addEventListener('error', () => { hasTurnVideo = false; });

  // Build Rhine 72-tick outer ring
  (function buildRhineTicks() {
    const g = document.getElementById('dial-outer-ticks');
    if (!g) return;
    const ns = 'http://www.w3.org/2000/svg';
    for (let i = 0; i < 72; i++) {
      const deg = i * 5;
      const rad = (deg * Math.PI) / 180;
      const major = i % 6 === 0;
      const r1 = major ? 196 : 204;
      const r2 = 214;
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', (260 + Math.cos(rad) * r1).toFixed(1));
      line.setAttribute('y1', (260 + Math.sin(rad) * r1).toFixed(1));
      line.setAttribute('x2', (260 + Math.cos(rad) * r2).toFixed(1));
      line.setAttribute('y2', (260 + Math.sin(rad) * r2).toFixed(1));
      line.setAttribute('stroke', major ? 'rgba(240,248,252,0.75)' : 'rgba(200,220,235,0.34)');
      line.setAttribute('stroke-width', major ? '1.6' : '1');
      g.appendChild(line);
    }
  })();

  // Live telemetry waveform
  (function animateWave() {
    const path = document.getElementById('rhine-wave-path');
    let phase = 0;
    function tick() {
      if (path && (currentState === 'rhine' || currentState === 'verify')) {
        phase += currentState === 'verify' ? 0.24 : 0.06;
        const amp = currentState === 'verify' ? 12 : 6.5;
        let d = 'M0,18';
        for (let x = 8; x <= 160; x += 8) {
          const y = 18 + Math.sin(x * 0.08 + phase) * amp * Math.sin((x / 160) * Math.PI);
          d += ` L${x},${y.toFixed(1)}`;
        }
        path.setAttribute('d', d);
      }
      requestAnimationFrame(tick);
    }
    tick();
  })();

  // Image graceful fallback
  document.querySelectorAll('.scene-img').forEach((img) => {
    img.addEventListener('error', () => {
      if (img.dataset.fallback && !img.dataset.usedFallback) {
        img.dataset.usedFallback = '1';
        img.src = img.dataset.fallback;
      } else {
        img.classList.add('is-missing');
      }
    });
  });

  /* =========================================================
     5. Smooth 60fps Camera Rig (Act 0 3D Roaming + Act 2 3D Tilt-Up Gaze)
     ========================================================= */
  const cam = {
    mouseX: 0.5,
    mouseY: 0.5,
    smoothX: 0.5,
    smoothY: 0.5,
    dragActive: false,
    dragStartY: 0,
    dragStartPitch: 0,
    dragPitchBoost: 0, // 0..1 user drag/wheel upward gaze boost
    curPitch: 0,       // smoothed 0..1 tilt-up pitch in Act 2
    walkDist: 0,       // infinite forward-walking distance counter in Act 0
    walkPhase: 0,      // continuous stride phase (radians)
    lastStepIdx: -1,
    lastFrameMs: performance.now()
  };

  window.addEventListener('pointermove', (e) => {
    const nx = Math.max(0, Math.min(1, e.clientX / Math.max(1, window.innerWidth)));
    const ny = Math.max(0, Math.min(1, e.clientY / Math.max(1, window.innerHeight)));
    cam.mouseX = nx;
    cam.mouseY = ny;
    fx.mouseX = nx;
    fx.mouseY = ny;

    if (cam.dragActive && currentState === 'rhine') {
      // Dragging upward (clientY decreases) increases upward pitch toward the spire!
      const dy = (cam.dragStartY - e.clientY) / Math.max(220, window.innerHeight * 0.42);
      cam.dragPitchBoost = Math.max(0, Math.min(1, cam.dragStartPitch + dy));
    }
  });

  rhineHud.addEventListener('pointerdown', (e) => {
    if (currentState !== 'rhine') return;
    if (e.target.closest('#rhine-trigger')) return;
    cam.dragActive = true;
    cam.dragStartY = e.clientY;
    cam.dragStartPitch = cam.dragPitchBoost;
    rhineHud.classList.add('dragging');
  });

  window.addEventListener('pointerup', () => {
    if (cam.dragActive) {
      cam.dragActive = false;
      rhineHud.classList.remove('dragging');
    }
  });

  window.addEventListener('wheel', (e) => {
    if (currentState !== 'rhine') return;
    // Scroll up looks up at the colossal tower; scroll down returns to horizon
    cam.dragPitchBoost = Math.max(0, Math.min(1, cam.dragPitchBoost - e.deltaY * 0.0014));
  }, { passive: true });

  (function cameraRigLoop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - cam.lastFrameMs) / 1000));
    cam.lastFrameMs = now;
    const t = now * 0.001;
    cam.smoothX += (cam.mouseX - cam.smoothX) * 0.075;
    cam.smoothY += (cam.mouseY - cam.smoothY) * 0.075;

    if (currentState === 'walk' && parallaxFar) {
      // Act 0: Slow, meditative low-gravity lunar stroll (~1 unhurried step every 1.75s)
      // - Gentle step push-off + weightless float-glide cadence
      // - Distant spire NEVER zooms closer (scale locked!) while the 3D ground rolls slowly beneath each step
      const strideSpeed = 1.80; // rad/s (~1.75s per calm low-G step)
      cam.walkPhase += dt * strideSpeed;
      const stepArc = Math.abs(Math.sin(cam.walkPhase)); // 0 at footplant -> 1 at mid-stride apex -> 0 at next footplant
      const stridePulse = 0.58 + 0.68 * Math.pow(stepArc, 1.25); // gentle surge mid-step, calm settle on footplant
      cam.walkDist += dt * 0.075 * stridePulse;
      fx.walkPace = stridePulse;

      // Subtle low-G bootstep sound on footplant when AudioContext is already unlocked (e.g. after Replay)
      const stepIdx = Math.floor(cam.walkPhase / Math.PI);
      if (stepIdx !== cam.lastStepIdx) {
        cam.lastStepIdx = stepIdx;
        if (stepIdx > 0) audio.playWalkStep(stepIdx % 2 === 0);
      }

      // First-person slow lunar strolling gait: graceful vertical float-dip + gentle left-right weight shift + tiny roll
      const bobY = -Math.pow(stepArc, 1.35) * 0.0056;
      const swayX = Math.sin(cam.walkPhase) * 0.0036;
      const rollRad = Math.sin(cam.walkPhase) * 0.0030;

      // Gentle pointer gaze offset
      const lookX = (cam.smoothX - 0.5) * 0.014;
      const lookY = (cam.smoothY - 0.5) * 0.008;

      const totalOffX = swayX + lookX;
      const totalOffY = bobY + lookY;

      fx.walkOffsetX = -totalOffX * window.innerWidth;
      fx.walkOffsetY = -totalOffY * window.innerHeight;

      if (walkGL.ready) {
        // WebGL renders the full 2K frame with infinite perspective-scrolling lunar plain & locked distant spire
        parallaxFar.style.transform = 'none';
        walkGL.render(t, cam.walkDist, totalOffX, totalOffY, rollRad);
      } else {
        // Fallback before WebGL texture upload: walking gait bob with strictly constant scale
        const tx = -totalOffX * window.innerWidth;
        const ty = -totalOffY * window.innerHeight;
        parallaxFar.style.transform =
          `scale(1.035) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${(-rollRad * 57.3).toFixed(2)}deg)`;
      }
    } else if ((currentState === 'rhine' || currentState === 'verify') && parallaxNear) {
      // Act 2: Moving mouse into upper viewport OR dragging/scrolling up tilts 3D camera up to gaze at the 45m spire
      const hoverPitch = Math.max(0, Math.min(1, (0.62 - cam.smoothY) / 0.56));
      const targetPitch = currentState === 'verify'
        ? 0.28
        : Math.max(hoverPitch * 0.78, cam.dragPitchBoost);
      cam.curPitch += (targetPitch - cam.curPitch) * 0.085;
      fx.tiltPitch = cam.curPitch;
      if (currentState === 'rhine') audio.setSpireGaze(cam.curPitch);

      const yawDeg = (cam.smoothX - 0.5) * 3.2;
      const pitchDeg = cam.curPitch * 7.8; // Crisp 3D upward tilt without distorting edges
      const tx = (0.5 - cam.smoothX) * 26;
      const ty = cam.curPitch * window.innerHeight * 0.056 + Math.sin(t * 0.7) * 2.5;
      const sc = 1.045 + cam.curPitch * 0.055;
      parallaxNear.style.transform =
        `scale(${sc.toFixed(4)}) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotateX(${pitchDeg.toFixed(2)}deg) rotateY(${yawDeg.toFixed(2)}deg)`;

      const degText = `+${(cam.curPitch * 14.5).toFixed(1)}°`;
      if (kvPitch) kvPitch.textContent = degText;
      if (hudPitch) hudPitch.textContent = degText;
      if (pitchMarker) pitchMarker.style.bottom = `${(cam.curPitch * 100).toFixed(1)}%`;
    } else {
      fx.tiltPitch = 0;
      document.querySelectorAll('#scene-vista .scene-parallax, #scene-closeup .scene-parallax').forEach((el) => {
        const depth = Number(el.dataset.depth || 10);
        const tx = (0.5 - cam.smoothX) * depth * 1.8;
        const ty = (0.5 - cam.smoothY) * depth * 1.2;
        el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
      });
    }

    requestAnimationFrame(cameraRigLoop);
  })(performance.now());

  function clearScheduled() {
    timers.forEach((id) => clearTimeout(id));
    timers = [];
    if (activeRAF) {
      cancelAnimationFrame(activeRAF);
      activeRAF = null;
    }
    try { vidApproach.pause(); vidApproach.onended = null; } catch (_) {}
    try { vidTurn.pause(); vidTurn.onended = null; } catch (_) {}
  }

  function later(ms, fn) {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  }

  function flash(type, duration = 220) {
    flashVeil.className = `flash-veil ${type}`;
    later(duration, () => { flashVeil.className = 'flash-veil'; });
  }

  function setActiveScene(sceneEl, underlayEl = null, instant = false) {
    [sceneFar, sceneApproachVideo, sceneNear, sceneTurnVideo, sceneVista, sceneCloseup].forEach((el) => {
      el.classList.remove('active', 'underlay', 'instant-cut');
    });
    if (underlayEl) {
      underlayEl.classList.add('underlay');
    }
    if (sceneEl) {
      if (instant) sceneEl.classList.add('instant-cut');
      sceneEl.classList.add('active');
    }
  }

  function resetRhineUI() {
    cam.dragPitchBoost = 0;
    cam.curPitch = 0;
    rhineHud.className = 'rhine-hud';
    progressArc.style.strokeDashoffset = '1018';
    stageTag.textContent = 'AG-01 // PORTAL LOCK';
    cnTitle.textContent = 'INITIATE ASCENT';
    enSub.textContent = 'HYPER-DIMENSIONAL ELEVATOR';
    ctaText.textContent = 'CLICK TO LAUNCH';
    kvGravity.textContent = '0.16 G';
    if (kvPitch) kvPitch.textContent = '+0.0°';
    if (hudPitch) hudPitch.textContent = '+0.0°';
    if (pitchMarker) pitchMarker.style.bottom = '0%';
    stepPills.forEach((p) => { p.className = 'step-pill'; });
    verifyLog.innerHTML = [
      '&gt; PORTAL ARRIVAL: CONFIRMED',
      '&gt; GRAVITY SHAFT: STANDBY',
      '&gt; CLICK CORE TO LAUNCH'
    ].join('<br/>');
  }

  /* =========================================================
     ACT 0: Lunar Walk Standby (Scene A 2K + 3D Roaming)
     ========================================================= */
  function enterWalk() {
    clearScheduled();
    audio.stopAll();
    if (!audio.muted && audio.ctx && audio.masterGain) {
      audio.masterGain.gain.cancelScheduledValues(audio.ctx.currentTime);
      audio.masterGain.gain.setValueAtTime(0.96, audio.ctx.currentTime);
    }
    audio.startLunarAmbience('walk');
    currentState = 'walk';
    cam.dragPitchBoost = 0;

    overlay.className = 'agy-overlay state-walk';
    setActiveScene(sceneFar);
    walkHud.className = 'walk-hud visible';
    approachHud.classList.remove('visible');
    rhineHud.className = 'rhine-hud dismissed';
    ascentHud.classList.remove('visible');
    elevatorDoors.className = 'elevator-doors';
    welcomeCaption.classList.remove('visible');
    flashVeil.className = 'flash-veil';
    fx.setMode('walk');
  }

  /* =========================================================
     ACT 1: Click #1 -> High-Speed 2K 60fps Approach (~2.4s)
     ========================================================= */
  function enterApproach() {
    if (currentState !== 'walk' && currentState !== 'jump') return;
    clearScheduled();
    currentState = 'approach';

    overlay.className = 'agy-overlay state-approach';
    walkHud.className = 'walk-hud dismissed';
    approachHud.classList.add('visible');
    rhineHud.className = 'rhine-hud dismissed';
    ascentHud.classList.remove('visible');
    elevatorDoors.className = 'elevator-doors';
    welcomeCaption.classList.remove('visible');
    fx.setMode('approach');

    const totalMs = (hasApproachVideo && vidApproach.duration && isFinite(vidApproach.duration))
      ? Math.round(vidApproach.duration * 1000)
      : CONFIG.durations.approachFallback;

    audio.playLunarApproach(totalMs / 1000);

    // Distance countdown 12.40 KM -> 0.00 KM matching S-curve mid-flight speed surge
    const start = performance.now();
    function tickDist(now) {
      const u = Math.min(1, (now - start) / totalMs);
      const curvedProgress = u - 0.22 * Math.sin(2 * Math.PI * u) / (2 * Math.PI);
      const distKm = Math.max(0, 12.4 * (1 - curvedProgress));
      approachDist.textContent = distKm >= 1
        ? `${distKm.toFixed(2)} KM`
        : `${Math.round(distKm * 1000)} M`;
      if (u < 1 && currentState === 'approach') {
        activeRAF = requestAnimationFrame(tickDist);
      }
    }
    activeRAF = requestAnimationFrame(tickDist);

    if (hasApproachVideo) {
      // Stage Scene B directly underneath so frame-end handoff has ZERO flicker
      setActiveScene(sceneApproachVideo, sceneFar, true);
      vidApproach.currentTime = 0;
      vidApproach.play().catch(() => {});

      later(Math.max(200, totalMs - 320), () => {
        if (currentState === 'approach') {
          sceneFar.classList.remove('underlay');
          sceneNear.classList.add('underlay');
        }
      });

      vidApproach.onended = () => {
        if (currentState === 'approach') enterRhineStandby(true);
      };
      later(totalMs + 280, () => {
        if (currentState === 'approach') enterRhineStandby(true);
      });
    } else {
      setActiveScene(sceneFar);
      later(totalMs, () => enterRhineStandby(false));
    }
  }

  /* =========================================================
     ACT 2A: Arrived Before 45m Portal (Scene B 2K + 3D Look-Up + Rhine Ring)
     ========================================================= */
  function enterRhineStandby(instantCut = false) {
    clearScheduled();
    currentState = 'rhine';

    overlay.className = 'agy-overlay state-rhine';
    walkHud.className = 'walk-hud dismissed';
    approachHud.classList.remove('visible');
    ascentHud.classList.remove('visible');
    elevatorDoors.className = 'elevator-doors';
    welcomeCaption.classList.remove('visible');

    setActiveScene(sceneNear, null, instantCut);
    resetRhineUI();
    fx.setMode('rhine');
    audio.playRhineDeploy();
  }

  /* =========================================================
     ACT 2B: Click #2 -> Rhine Precision Verification (~1.5s)
     ========================================================= */
  function enterVerify() {
    if (currentState !== 'rhine' && currentState !== 'jump') return;
    clearScheduled();
    currentState = 'verify';

    overlay.className = 'agy-overlay state-verify';
    setActiveScene(sceneNear);
    walkHud.className = 'walk-hud dismissed';
    approachHud.classList.remove('visible');
    ascentHud.classList.remove('visible');
    elevatorDoors.className = 'elevator-doors';
    welcomeCaption.classList.remove('visible');

    rhineHud.className = 'rhine-hud verifying';
    fx.setMode('verify');
    audio.playRhineVerify();

    stageTag.textContent = 'AG-02 // IDENTITY';
    cnTitle.textContent = 'VERIFYING OPERATOR';
    enSub.textContent = 'BIOMETRIC SIGNATURE CHECK';
    ctaText.textContent = 'AUTHENTICATING...';
    stepPills[0].classList.add('active');
    progressArc.style.strokeDashoffset = '710';
    verifyLog.innerHTML = '&gt; OPERATOR MATCH: 99.98%<br/>&gt; ENGAGING RADIAL LATCHES...';

    later(380, () => {
      rhineHud.classList.add('latches-engage');
      stepPills[0].className = 'step-pill done';
      stepPills[1].classList.add('active');
      stageTag.textContent = 'AG-03 // ANTI-G SYNC';
      cnTitle.textContent = 'CORE SYNCHRONIZING';
      enSub.textContent = 'ANTIGRAVITY FIELD CALIBRATION';
      kvGravity.textContent = '0.04 G';
      progressArc.style.strokeDashoffset = '340';
      verifyLog.innerHTML = '&gt; RADIAL LOCK: ENGAGED<br/>&gt; GRAVITY SHAFT: CLEAR';
    });

    later(840, () => {
      rhineHud.classList.remove('latches-engage');
      rhineHud.classList.add('latches-release');
      stepPills[1].className = 'step-pill done';
      stepPills[2].className = 'step-pill done';
      stepPills[3].className = 'step-pill done';
      stageTag.textContent = 'AG-04 // VERIFIED';
      cnTitle.textContent = 'ACCESS GRANTED';
      enSub.textContent = 'ORBITAL ASCENT AUTHORIZED';
      ctaText.textContent = 'CLEARANCE CONFIRMED';
      kvGravity.textContent = '0.00 G';
      progressArc.style.strokeDashoffset = '0';
      verifyLog.innerHTML = '&gt; CLEARANCE: VERIFIED<br/>&gt; HYPER-SPEED ASCENT ACTIVE';
      fx.spawnShockwave(window.innerWidth * 0.5, window.innerHeight * 0.52, '#FFFFFF', 580);
    });

    later(1280, () => {
      rhineHud.classList.add('dismissed');
      flash('flash-white', 200);
    });

    later(CONFIG.durations.verify, () => enterAscent());
  }

  /* =========================================================
     ACT 3: Hyper-Speed Vertical Orbital Ascent (~1.75s 60fps)
     ========================================================= */
  function enterAscent() {
    clearScheduled();
    currentState = 'ascent';

    overlay.className = 'agy-overlay state-ascent';
    setActiveScene(null);
    walkHud.className = 'walk-hud dismissed';
    approachHud.classList.remove('visible');
    rhineHud.className = 'rhine-hud dismissed';
    elevatorDoors.className = 'elevator-doors';
    welcomeCaption.classList.remove('visible');
    ascentHud.classList.add('visible');

    fx.ascentProgress = 0;
    fx.setMode('ascent');
    audio.playHyperAscent();

    const start = performance.now();
    const total = CONFIG.durations.ascent;

    function updateAscent(now) {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / total);
      fx.ascentProgress = p;

      const easedAlt = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      hudAlt.textContent = (easedAlt * 384.4).toFixed(2);
      hudVel.textContent = (Math.sin(p * Math.PI) * 19.84).toFixed(2);
      hudG.textContent = `${Math.max(0, 0.16 * (1 - p * 1.4)).toFixed(2)} G`;
      ascentBarFill.style.width = `${(p * 100).toFixed(1)}%`;

      if (p < 1 && currentState === 'ascent') {
        activeRAF = requestAnimationFrame(updateAscent);
      }
    }
    activeRAF = requestAnimationFrame(updateAscent);

    later(total - 170, () => flash('flash-white', 190));
    later(total, () => enterVistaAndTurn());
  }

  /* =========================================================
     ACT 4, 5 & 6: Double Doors Open -> 2K 60fps Clip 2 -> "欢迎来到反重力" -> Reveal
     ========================================================= */
  function enterVistaAndTurn() {
    clearScheduled();
    currentState = 'vista';

    overlay.className = 'agy-overlay state-vista';
    walkHud.className = 'walk-hud dismissed';
    approachHud.classList.remove('visible');
    rhineHud.className = 'rhine-hud dismissed';
    ascentHud.classList.remove('visible');
    welcomeCaption.classList.remove('visible');

    elevatorDoors.className = 'elevator-doors visible';

    if (hasTurnVideo) {
      // Stage Scene C underlay -> swap to Scene D underlay right before end for zero-blink continuity
      setActiveScene(sceneTurnVideo, sceneVista, true);
      vidTurn.currentTime = 0;
      fx.setMode('turn_video');

      later(110, () => {
        elevatorDoors.classList.add('opening');
        audio.playDoorOpenAndVista();
        vidTurn.play().catch(() => {});
      });

      later(1420, () => {
        elevatorDoors.className = 'elevator-doors';
      });

      const clipMs = (vidTurn.duration && isFinite(vidTurn.duration))
        ? Math.round(vidTurn.duration * 1000)
        : 6040;

      // Pre-stage Scene D underneath before Clip 2 ends
      later(Math.max(1200, clipMs - 450), () => {
        if (currentState === 'vista' || currentState === 'closeup') {
          sceneVista.classList.remove('underlay');
          sceneCloseup.classList.add('underlay');
        }
      });

      // Trigger Mandarin title & gentle female voice (2.57s) right as Gemini finishes turnaround smile
      later(Math.max(3800, clipMs - 1900), () => {
        currentState = 'closeup';
        welcomeCaption.classList.add('visible');
        audio.playWelcomeMoment();
      });

      vidTurn.onended = () => {
        setActiveScene(sceneCloseup, null, true);
        overlay.className = 'agy-overlay state-closeup';
        fx.setMode('closeup');
        later(CONFIG.durations.closeupHold, () => {
          if (!chkHold || !chkHold.checked) enterReveal();
        });
      };
    } else {
      setActiveScene(sceneVista);
      fx.setMode('vista');

      later(110, () => {
        elevatorDoors.classList.add('opening');
        audio.playDoorOpenAndVista();
      });

      later(1420, () => {
        elevatorDoors.className = 'elevator-doors';
      });

      later(CONFIG.durations.vistaFallback, () => enterCloseupFallback());
    }
  }

  function enterCloseupFallback() {
    clearScheduled();
    currentState = 'closeup';
    flash('flash-gold', 280);

    later(120, () => {
      overlay.className = 'agy-overlay state-closeup';
      setActiveScene(sceneCloseup);
      fx.setMode('closeup');
      audio.playWelcomeMoment();
    });

    later(420, () => welcomeCaption.classList.add('visible'));

    later(2800, () => {
      if (!chkHold || !chkHold.checked) enterReveal();
    });
  }

  function enterReveal() {
    clearScheduled();
    currentState = 'reveal';
    fx.setMode('reveal');
    audio.prepareRevealTail(CONFIG.durations.reveal / 1000);
    overlay.classList.add('revealing');

    later(CONFIG.durations.reveal, () => {
      overlay.classList.add('hidden');
      currentState = 'done';
      notifyHost('AGY_COLDSTART_DONE', { reason: 'completed' });
    });
  }

  function skipIntro() {
    clearScheduled();
    audio.fadeOutAndStop(0.16);
    currentState = 'done';
    overlay.classList.add('revealing');
    later(320, () => {
      overlay.classList.add('hidden');
      notifyHost('AGY_COLDSTART_DONE', { reason: 'skipped' });
    });
  }

  /* =========================================================
     6. Two-Stage Interactive Bindings
     ========================================================= */
  walkTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentState === 'walk') enterApproach();
  });

  walkHud.addEventListener('click', (e) => {
    if (currentState === 'walk' && e.target === walkHud) enterApproach();
  });

  rhineTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentState === 'rhine') enterVerify();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && currentState !== 'done') {
      skipIntro();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (currentState === 'walk') {
        e.preventDefault();
        enterApproach();
      } else if (currentState === 'rhine') {
        e.preventDefault();
        enterVerify();
      }
    }
  });

  btnSkip.addEventListener('click', skipIntro);

  btnMute.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    btnMute.innerHTML = audio.muted
      ? '<span id="mute-icon">🔇</span> MUTED'
      : '<span id="mute-icon">🔊</span> AUDIO ON';
  });

  if (chkVoice) {
    chkVoice.addEventListener('change', () => {
      audio.voiceEnabled = chkVoice.checked;
    });
  }

  if (mockReplayBtn) {
    mockReplayBtn.addEventListener('click', enterWalk);
  }

  document.querySelectorAll('.dock-btn[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.action;
      if (act === 'replay') {
        enterWalk();
      } else if (act === 'autoplay') {
        enterWalk();
        later(450, () => enterApproach());
      }
    });
  });

  document.querySelectorAll('.dock-btn[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.jump;
      audio.stopAll();
      if (target === 'walk') {
        enterWalk();
      } else if (target === 'approach') {
        currentState = 'jump';
        enterApproach();
      } else if (target === 'rhine') {
        enterRhineStandby();
      } else if (target === 'ascent') {
        enterAscent();
      } else if (target === 'vista') {
        enterVistaAndTurn();
      }
    });
  });

  // Expose lightweight controller for automation & host debugging
  window.__AGY_INTRO__ = {
    getState: () => currentState,
    hasVideos: () => ({ approach: hasApproachVideo, turn: hasTurnVideo }),
    enterWalk,
    enterApproach,
    enterRhineStandby,
    enterVerify,
    enterAscent,
    enterVistaAndTurn,
    skipIntro
  };

  // Start at Act 0
  enterWalk();
  notifyHost('AGY_COLDSTART_READY');
})();
