/**
 * NexusPad Core Gamepad Controller
 * Real Console Experience:
 * - True 8-Way D-Pad with diagonal thumb-sliding
 * - Multi-touch ABXY Diamond with thumb roll-over support
 * - Hair-Trigger & Analog Racing Trigger modes + Impulse Trigger Recoil vibration
 * - Dual-Motor PC Force-Feedback Rumble & 55Hz Sub-Bass Acoustic Transducer Thump
 * - Cross-Vendor Fullscreen Engine (Android Fullscreen API + iOS PWA Standalone support)
 * - Persistent Settings & Automatic Anti-Stuck Input Release
 */

const BTN = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  BACK: 6,
  START: 7,
  GUIDE: 8,
  L3: 9,
  R3: 10,
  DPAD_UP: 11,
  DPAD_DOWN: 12,
  DPAD_LEFT: 13,
  DPAD_RIGHT: 14,
  CAPTURE: 15
};

const STORAGE_KEY = 'nexuspad_settings_v3';

class NexusGamepad {
  constructor() {
    // Live controller state
    this.buttons = 0; // 16-bit mask
    this.lx = 0.0;
    this.ly = 0.0;
    this.rx = 0.0;
    this.ry = 0.0;
    this.lt = 0.0;
    this.rt = 0.0;

    // Persisted user preferences
    this.soundEnabled = true;
    this.hapticsEnabled = true;
    this.hapticIntensity = 1.0;
    this.floatingSticks = false;
    this.impulseTriggers = true;
    this.triggerMode = 'hair'; // 'hair' (100% tap + pull) or 'analog' (0-100% slide)
    this.theme = 'xbox'; // 'xbox' or 'playstation'
    this.deadzone = 0.12;
    this.pcConfiguredMode = 'auto';

    this.leftStickAtEdge = false;
    this.rightStickAtEdge = false;
    this.impulseTimer = null;
    this.rumbleVisualTimer = null;
    this.toastTimer = null;

    this.loadSettings();

    this.gyro = new NexusGyro({
      onWarning: (msg) => this.showToast(msg, 4200)
    });

    this.audioCtx = null;
    this.wakeLock = null;

    this.initAudio();
    this.initDOM();
    this.applySavedSettingsToUI();

    this.connection = new NexusConnection({
      onStatusChange: (status) => this.handleStatusChange(status),
      onLatency: (latency) => this.handleLatency(latency),
      onRumble: (large, small) => this.handleRumble(large, small),
      onServerStatus: (data) => this.handleServerStatus(data)
    });

    this.bindEvents();
    this.startTransmissionLoop();
    this.checkStandaloneMode();
  }

  // ==========================================
  // Settings Persistence
  // ==========================================
  loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.soundEnabled === 'boolean') this.soundEnabled = saved.soundEnabled;
      if (typeof saved.hapticsEnabled === 'boolean') this.hapticsEnabled = saved.hapticsEnabled;
      if (typeof saved.hapticIntensity === 'number') this.hapticIntensity = saved.hapticIntensity;
      if (typeof saved.floatingSticks === 'boolean') this.floatingSticks = saved.floatingSticks;
      if (typeof saved.impulseTriggers === 'boolean') this.impulseTriggers = saved.impulseTriggers;
      if (saved.triggerMode === 'hair' || saved.triggerMode === 'analog') this.triggerMode = saved.triggerMode;
      if (saved.theme === 'xbox' || saved.theme === 'playstation') this.theme = saved.theme;
      if (typeof saved.deadzone === 'number') this.deadzone = saved.deadzone;
    } catch (e) {}
  }

  saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        soundEnabled: this.soundEnabled,
        hapticsEnabled: this.hapticsEnabled,
        hapticIntensity: this.hapticIntensity,
        floatingSticks: this.floatingSticks,
        impulseTriggers: this.impulseTriggers,
        triggerMode: this.triggerMode,
        theme: this.theme,
        deadzone: this.deadzone
      }));
    } catch (e) {}
  }

  applySavedSettingsToUI() {
    document.getElementById('btn-toggle-sound')?.classList.toggle('active', this.soundEnabled);
    document.getElementById('btn-toggle-haptic')?.classList.toggle('active', this.hapticsEnabled);

    const floatToggle = document.getElementById('toggle-floating-sticks');
    if (floatToggle) floatToggle.checked = this.floatingSticks;

    const impulseToggle = document.getElementById('toggle-impulse-triggers');
    if (impulseToggle) impulseToggle.checked = this.impulseTriggers;

    const dzSlider = document.getElementById('slider-deadzone');
    const dzVal = document.getElementById('deadzone-val');
    if (dzSlider) dzSlider.value = String(this.deadzone);
    if (dzVal) dzVal.textContent = Math.round(this.deadzone * 100) + '%';

    const hapSlider = document.getElementById('slider-haptic');
    const hapVal = document.getElementById('haptic-val');
    if (hapSlider) hapSlider.value = String(this.hapticIntensity);
    if (hapVal) hapVal.textContent = Math.round(this.hapticIntensity * 100) + '%';

    this._renderThemeLabels();
    this._renderTriggerModeLabel();
  }

  // ==========================================
  // Toast Banner
  // ==========================================
  showToast(message, durationMs = 2600) {
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, durationMs);
  }

  // ==========================================
  // Dual-Sensory Audio (Sub-Bass Thump + Switch Snap)
  // ==========================================
  initAudio() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        this.audioCtx = new AudioContext();
      }
    } catch (e) {}
  }

  unlockAudioAndWakeLock() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    this.requestWakeLock();
  }

  /**
   * Generates a crisp microswitch click + 55Hz sub-bass transducer thump.
   * Cleanly disconnects audio nodes on completion to prevent memory leaks.
   */
  playTactileClick(type = 'button', strength = 1.0) {
    if (!this.soundEnabled || !this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    try {
      const now = this.audioCtx.currentTime;
      const scale = Math.min(1.6, this.hapticIntensity * strength);

      // 1. Microswitch snap
      const oscSnap = this.audioCtx.createOscillator();
      const gainSnap = this.audioCtx.createGain();
      const snapFreq = (type === 'trigger') ? 660 : (type === 'stick') ? 520 : (type === 'rumble') ? 180 : 780;

      oscSnap.type = (type === 'rumble') ? 'sine' : 'triangle';
      oscSnap.frequency.setValueAtTime(snapFreq, now);
      oscSnap.frequency.exponentialRampToValueAtTime(110, now + 0.02);

      gainSnap.gain.setValueAtTime(0.24 * Math.min(1.2, scale), now);
      gainSnap.gain.exponentialRampToValueAtTime(0.005, now + 0.02);

      oscSnap.connect(gainSnap);
      gainSnap.connect(this.audioCtx.destination);
      oscSnap.onended = () => {
        oscSnap.disconnect();
        gainSnap.disconnect();
      };
      oscSnap.start(now);
      oscSnap.stop(now + 0.022);

      // 2. 55Hz Sub-Bass physical speaker-coil thump
      const oscThump = this.audioCtx.createOscillator();
      const gainThump = this.audioCtx.createGain();
      const thumpDur = (type === 'rumble') ? 0.075 : 0.038;

      oscThump.type = 'sine';
      oscThump.frequency.setValueAtTime(56, now);
      oscThump.frequency.linearRampToValueAtTime(36, now + thumpDur);

      gainThump.gain.setValueAtTime(Math.min(0.85, 0.45 * scale), now);
      gainThump.gain.exponentialRampToValueAtTime(0.005, now + thumpDur);

      oscThump.connect(gainThump);
      gainThump.connect(this.audioCtx.destination);
      oscThump.onended = () => {
        oscThump.disconnect();
        gainThump.disconnect();
      };
      oscThump.start(now);
      oscThump.stop(now + thumpDur + 0.004);
    } catch (e) {}
  }

  // ==========================================
  // Authentic Console Haptic Vibration Engine
  // Uses Native Android Amplitude Haptics when inside NexusPad Android App,
  // falling back cleanly to Web Vibration API in mobile browsers.
  // ==========================================
  vibrate(pattern, amplitude = 200) {
    if (!this.hapticsEnabled) return;

    // 1. Native Android App Hardware Haptics (true 1-255 motor amplitude!)
    if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === 'function') {
      try {
        const amp = Math.max(1, Math.min(255, Math.round(amplitude * this.hapticIntensity)));
        if (Array.isArray(pattern)) {
          const scaled = pattern.map((ms, idx) =>
            idx % 2 === 0 ? Math.max(6, Math.round(ms * this.hapticIntensity)) : ms
          );
          window.AndroidBridge.vibratePattern(JSON.stringify(scaled), amp);
        } else {
          window.AndroidBridge.vibrate(Math.max(6, Math.round(pattern * this.hapticIntensity)), amp);
        }
        return;
      } catch (e) {}
    }

    // 2. Web Vibration API fallback
    if (typeof navigator.vibrate === 'function') {
      try {
        if (Array.isArray(pattern)) {
          const scaled = pattern.map((ms, idx) =>
            idx % 2 === 0 ? Math.max(6, Math.round(ms * this.hapticIntensity)) : ms
          );
          navigator.vibrate(scaled);
        } else {
          navigator.vibrate(Math.max(6, Math.round(pattern * this.hapticIntensity)));
        }
      } catch (e) {}
    }
  }

  pulseRumbleGlow(durationMs = 140) {
    if (!this.shellEl) return;
    this.shellEl.classList.add('rumbling');
    if (this.rumbleVisualTimer) clearTimeout(this.rumbleVisualTimer);
    this.rumbleVisualTimer = setTimeout(() => {
      this.shellEl.classList.remove('rumbling');
    }, durationMs);
  }

  hapticButtonPress() {
    this.vibrate(20);
    this.playTactileClick('button', 1.0);
  }

  hapticButtonRelease() {
    this.vibrate(8);
  }

  hapticDpadStep() {
    this.vibrate(14);
    this.playTactileClick('button', 0.8);
  }

  hapticStickEdge() {
    this.vibrate(14);
    this.playTactileClick('stick', 0.55);
  }

  hapticStickClick() {
    this.vibrate([32, 18, 48]);
    this.playTactileClick('stick', 1.25);
  }

  startImpulseTriggerLoop() {
    if (!this.impulseTriggers || this.impulseTimer) return;
    // Subtle console impulse trigger vibration while trigger is pulled > 65%
    this.impulseTimer = setInterval(() => {
      const maxTrig = Math.max(this.lt, this.rt);
      if (maxTrig > 0.65 && this.impulseTriggers && this.hapticsEnabled) {
        this.vibrate(Math.round(12 * maxTrig));
      } else if (maxTrig <= 0.1) {
        this.stopImpulseTriggerLoop();
      }
    }, 95);
  }

  stopImpulseTriggerLoop() {
    if (this.impulseTimer) {
      clearInterval(this.impulseTimer);
      this.impulseTimer = null;
    }
  }

  /**
   * Translates PC Dual-Motor XInput Rumble (largeMotor 0-255, smallMotor 0-255)
   * into modulated physical vibration patterns + acoustic sub-bass reinforcement.
   */
  handleRumble(largeMotor, smallMotor) {
    if (!this.hapticsEnabled) return;
    if (largeMotor < 10 && smallMotor < 10) {
      if (window.AndroidBridge && typeof window.AndroidBridge.stopVibration === 'function') {
        try { window.AndroidBridge.stopVibration(); } catch (e) {}
      } else if (typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(0); } catch (e) {}
      }
      return;
    }

    const heavyRatio = largeMotor / 255;
    const lightRatio = smallMotor / 255;
    this.pulseRumbleGlow(180);

    // Native Android App: pass exact Xbox/PS dual-motor values directly to hardware actuator
    if (window.AndroidBridge && typeof window.AndroidBridge.rumble === 'function') {
      try {
        const scaledLarge = Math.min(255, Math.round(largeMotor * this.hapticIntensity));
        const scaledSmall = Math.min(255, Math.round(smallMotor * this.hapticIntensity));
        window.AndroidBridge.rumble(scaledLarge, scaledSmall);
        if (heavyRatio > 0.35) this.playTactileClick('rumble', 0.5 + heavyRatio * 0.6);
        return;
      } catch (e) {}
    }

    if (heavyRatio > 0.45) {
      const onMs = Math.round(45 + heavyRatio * 125);
      const offMs = Math.max(12, Math.round(35 - lightRatio * 20));
      this.vibrate([onMs, offMs, Math.round(onMs * 0.8)]);
      this.playTactileClick('rumble', 0.6 + heavyRatio * 0.8);
    } else if (lightRatio > 0.3) {
      // High-frequency buzz motor (road texture, engine rev, light recoil)
      const pulse = Math.round(14 + lightRatio * 22);
      this.vibrate([pulse, 14, pulse, 14, pulse]);
      this.playTactileClick('rumble', 0.4 + lightRatio * 0.4);
    } else {
      const gentle = Math.round(18 + Math.max(heavyRatio, lightRatio) * 45);
      this.vibrate(gentle);
    }
  }

  // ==========================================
  // Cross-Vendor Fullscreen & Standalone PWA Engine
  // ==========================================
  isStandaloneMode() {
    return (
      Boolean(window.AndroidBridge) ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) ||
      window.navigator.standalone === true
    );
  }

  checkStandaloneMode() {
    // If launched from Home Screen as an installed PWA, skip the fullscreen prompt overlay
    if (this.isStandaloneMode()) {
      const startOverlay = document.getElementById('start-overlay');
      if (startOverlay) startOverlay.classList.add('hidden');
    }
  }

  isFullscreenActive() {
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    );
  }

  enterFullscreen() {
    this.unlockAudioAndWakeLock();

    const doc = document.documentElement;
    const rfs = doc.requestFullscreen || doc.webkitRequestFullscreen || doc.mozRequestFullScreen || doc.msRequestFullscreen;

    if (rfs) {
      try {
        Promise.resolve(rfs.call(doc)).then(() => {
          if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('landscape').catch(() => {});
          }
        }).catch(() => {});
      } catch (e) {}
    } else if (!this.isStandaloneMode()) {
      // iPhone Safari browser tab does not expose Fullscreen API on divs/html
      window.scrollTo(0, 1);
      this.showToast('Tip: Tap Share [⬆] → "Add to Home Screen" for 100% borderless fullscreen on iOS!', 3800);
    }

    if (screen.orientation && screen.orientation.lock) {
      screen.orientation.lock('landscape').catch(() => {});
    }

    this.vibrate([24, 18, 38]);
    this.playTactileClick('button', 1.0);

    const startOverlay = document.getElementById('start-overlay');
    if (startOverlay) {
      startOverlay.classList.add('hidden');
    }
  }

  toggleFullscreen() {
    if (!this.isFullscreenActive()) {
      this.enterFullscreen();
    } else {
      const efs = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
      if (efs) {
        try {
          Promise.resolve(efs.call(document)).catch(() => {});
        } catch (e) {}
      }
    }
  }

  async requestWakeLock() {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      try {
        if (!this.wakeLock) {
          this.wakeLock = await navigator.wakeLock.request('screen');
          this.wakeLock.addEventListener('release', () => {
            this.wakeLock = null;
          });
        }
      } catch (err) {}
    }
  }

  // ==========================================
  // Anti-Stuck Input Reset
  // ==========================================
  releaseAllInputs() {
    this.buttons = 0;
    this.lx = 0.0;
    this.ly = 0.0;
    this.rx = 0.0;
    this.ry = 0.0;
    this.lt = 0.0;
    this.rt = 0.0;
    this.leftStickAtEdge = false;
    this.rightStickAtEdge = false;
    this.stopImpulseTriggerLoop();

    if (this.ltFill) this.ltFill.style.height = '0%';
    if (this.rtFill) this.rtFill.style.height = '0%';
    if (this.leftStickKnob) {
      this.leftStickKnob.style.transform = 'translate3d(0, 0, 0)';
      this.leftStickKnob.classList.remove('clicked');
    }
    if (this.rightStickKnob) {
      this.rightStickKnob.style.transform = 'translate3d(0, 0, 0)';
      this.rightStickKnob.classList.remove('clicked');
    }
    document.querySelectorAll('.active, .active-stick').forEach((el) => {
      if (!el.classList.contains('header-btn')) {
        el.classList.remove('active', 'active-stick');
      }
    });
  }

  // ==========================================
  // DOM Cache & Event Binding
  // ==========================================
  initDOM() {
    this.toastEl = document.getElementById('toast-banner');
    this.shellEl = document.getElementById('controller-shell');

    this.statusBadge = document.getElementById('status-badge');
    this.statusText = document.getElementById('status-text');
    this.latencyText = document.getElementById('latency-text');
    this.modeBadge = document.getElementById('mode-badge');

    this.leftStickWrapper = document.getElementById('left-stick-wrapper');
    this.leftStickKnob = document.getElementById('left-stick-knob');
    this.rightStickWrapper = document.getElementById('right-stick-wrapper');
    this.rightStickKnob = document.getElementById('right-stick-knob');

    this.ltFill = document.getElementById('lt-fill');
    this.rtFill = document.getElementById('rt-fill');
    this.ltBtn = document.getElementById('btn-lt');
    this.rtBtn = document.getElementById('btn-rt');

    this.dpadZone = document.getElementById('dpad-zone');
    this.actionDiamond = document.getElementById('action-diamond');

    this.settingsModal = document.getElementById('settings-modal');
    this.connectionModal = document.getElementById('connection-modal');
  }

  bindEvents() {
    // Unlock audio/wakeLock on any first touch (even in PWA standalone mode)
    const firstGesture = () => {
      this.unlockAudioAndWakeLock();
      window.removeEventListener('pointerdown', firstGesture);
    };
    window.addEventListener('pointerdown', firstGesture, { passive: true });

    // Re-acquire WakeLock on tab visibility restore; release stuck buttons on hide/blur
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.requestWakeLock();
      } else {
        this.releaseAllInputs();
      }
    });
    window.addEventListener('blur', () => this.releaseAllInputs());
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    const updateFsBtn = () => {
      document.getElementById('btn-fullscreen')?.classList.toggle('active', this.isFullscreenActive());
    };
    document.addEventListener('fullscreenchange', updateFsBtn);
    document.addEventListener('webkitfullscreenchange', updateFsBtn);

    // Start & Rotate Overlay buttons
    const btnStart = document.getElementById('btn-start-fullscreen');
    if (btnStart) {
      btnStart.addEventListener('click', () => this.enterFullscreen());
    }
    const btnDismissRotate = document.getElementById('btn-dismiss-rotate');
    if (btnDismissRotate) {
      btnDismissRotate.addEventListener('click', () => {
        document.getElementById('rotate-overlay')?.classList.add('dismissed');
        this.enterFullscreen();
      });
    }

    // Standard Single Buttons (Shoulders, Spine, L3/R3 Paddles)
    this.bindTouchButton('btn-lb', BTN.LB);
    this.bindTouchButton('btn-rb', BTN.RB);
    this.bindTouchButton('btn-back', BTN.BACK);
    this.bindTouchButton('btn-start', BTN.START);
    this.bindTouchButton('btn-guide', BTN.GUIDE);
    this.bindTouchButton('btn-capture', BTN.CAPTURE);
    this.bindTouchButton('btn-l3', BTN.L3, true, this.leftStickKnob);
    this.bindTouchButton('btn-r3', BTN.R3, true, this.rightStickKnob);

    // Multi-Touch + Slideable Action Diamond (A, B, X, Y)
    this.bindActionDiamond();

    // True 8-Way D-Pad with Diagonal Thumb Sliding
    this.bindEightWayDpad();

    // Analog / Hair Triggers
    this.bindTrigger(this.ltBtn, 'lt');
    this.bindTrigger(this.rtBtn, 'rt');

    // Dual Analog Thumbsticks (supports both Fixed and Floating Stick modes)
    this.bindThumbstick(this.leftStickWrapper, this.leftStickKnob, 'left');
    this.bindThumbstick(this.rightStickWrapper, this.rightStickKnob, 'right');

    // Header Controls
    document.getElementById('btn-fullscreen')?.addEventListener('click', () => this.toggleFullscreen());
    document.getElementById('btn-settings')?.addEventListener('click', () => this.openSettings());
    document.getElementById('btn-close-settings')?.addEventListener('click', () => this.closeSettings());
    document.getElementById('btn-toggle-sound')?.addEventListener('click', (e) => this.toggleSound(e.currentTarget));
    document.getElementById('btn-toggle-haptic')?.addEventListener('click', (e) => this.toggleHaptic(e.currentTarget));
    document.getElementById('btn-toggle-gyro')?.addEventListener('click', (e) => this.toggleGyro(e.currentTarget));
    document.getElementById('btn-recenter-gyro')?.addEventListener('click', () => {
      this.gyro.recenter();
      this.vibrate(28);
      this.showToast('Gyroscope recentered', 1400);
    });

    // Connection Modal
    this.statusBadge?.addEventListener('click', () => this.openConnectionModal());
    document.getElementById('btn-close-conn')?.addEventListener('click', () => this.closeConnectionModal());
    document.getElementById('btn-apply-ip')?.addEventListener('click', () => this.applyCustomIp());

    // Close modals when tapping backdrop
    [this.settingsModal, this.connectionModal].forEach((modal) => {
      modal?.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.remove('open');
      });
    });

    // Settings Controls
    document.getElementById('btn-switch-pc-mode')?.addEventListener('click', () => this.cyclePcMode());
    document.getElementById('btn-toggle-theme')?.addEventListener('click', () => this.toggleTheme());
    document.getElementById('btn-trigger-mode')?.addEventListener('click', () => this.toggleTriggerMode());
    document.getElementById('btn-gyro-mode')?.addEventListener('click', () => this.toggleGyroMode());

    document.getElementById('toggle-floating-sticks')?.addEventListener('change', (e) => {
      this.floatingSticks = e.target.checked;
      this.saveSettings();
    });

    document.getElementById('toggle-impulse-triggers')?.addEventListener('change', (e) => {
      this.impulseTriggers = e.target.checked;
      this.saveSettings();
    });

    document.getElementById('slider-deadzone')?.addEventListener('input', (e) => {
      this.deadzone = parseFloat(e.target.value);
      document.getElementById('deadzone-val').textContent = Math.round(this.deadzone * 100) + '%';
      this.saveSettings();
    });

    document.getElementById('slider-haptic')?.addEventListener('input', (e) => {
      this.hapticIntensity = parseFloat(e.target.value);
      document.getElementById('haptic-val').textContent = Math.round(this.hapticIntensity * 100) + '%';
      this.vibrate([22, 16, 32]);
      this.playTactileClick('button', 0.9);
      this.saveSettings();
    });

    document.getElementById('btn-test-vibration')?.addEventListener('click', () => {
      this.pulseRumbleGlow(450);
      this.vibrate([45, 22, 65, 25, 95, 30, 130]);
      this.playTactileClick('rumble', 1.3);
    });
  }

  // ==========================================
  // Multi-Pointer Button Binding
  // ==========================================
  bindTouchButton(elementId, btnIndex, isStickClick = false, linkedKnob = null) {
    const el = document.getElementById(elementId);
    if (!el) return;
    const activePointers = new Set();

    const setDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      const wasEmpty = activePointers.size === 0;
      activePointers.add(e.pointerId);

      if (wasEmpty) {
        this.buttons |= (1 << btnIndex);
        el.classList.add('active');
        if (linkedKnob) linkedKnob.classList.add('clicked');
        if (isStickClick) this.hapticStickClick();
        else this.hapticButtonPress();
      }
    };

    const setUp = (e) => {
      if (!activePointers.has(e.pointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      activePointers.delete(e.pointerId);
      try {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch (_) {}

      if (activePointers.size === 0) {
        this.buttons &= ~(1 << btnIndex);
        el.classList.remove('active');
        if (linkedKnob) linkedKnob.classList.remove('clicked');
        this.hapticButtonRelease();
      }
    };

    el.addEventListener('pointerdown', setDown);
    el.addEventListener('pointerup', setUp);
    el.addEventListener('pointercancel', setUp);
    el.addEventListener('lostpointercapture', setUp);
  }

  // ==========================================
  // Multi-Touch + Thumb Roll-Over ABXY Diamond
  // ==========================================
  bindActionDiamond() {
    if (!this.actionDiamond) return;
    const btnEls = {
      [BTN.A]: document.getElementById('btn-a'),
      [BTN.B]: document.getElementById('btn-b'),
      [BTN.X]: document.getElementById('btn-x'),
      [BTN.Y]: document.getElementById('btn-y')
    };
    const ABXY_MASK = (1 << BTN.A) | (1 << BTN.B) | (1 << BTN.X) | (1 << BTN.Y);
    const pointerToBit = new Map(); // pointerId -> bit index (or null)

    const syncButtons = () => {
      let mask = 0;
      for (const bit of pointerToBit.values()) {
        if (bit !== null) mask |= (1 << bit);
      }
      const prevMask = this.buttons & ABXY_MASK;
      if (mask !== prevMask) {
        const newlyPressed = mask & ~prevMask;
        this.buttons = (this.buttons & ~ABXY_MASK) | mask;
        for (const [bitStr, el] of Object.entries(btnEls)) {
          const b = Number(bitStr);
          el?.classList.toggle('active', Boolean(mask & (1 << b)));
        }
        if (newlyPressed) this.hapticButtonPress();
        else this.hapticButtonRelease();
      }
    };

    const hitTestDiamond = (clientX, clientY) => {
      const target = document.elementFromPoint(clientX, clientY);
      const btn = target?.closest('.action-btn');
      if (btn && btn.dataset.bit !== undefined) {
        return parseInt(btn.dataset.bit, 10);
      }
      return null;
    };

    this.actionDiamond.addEventListener('pointerdown', (e) => {
      const bit = hitTestDiamond(e.clientX, e.clientY);
      if (bit === null) return;
      e.preventDefault();
      try { this.actionDiamond.setPointerCapture(e.pointerId); } catch (_) {}
      pointerToBit.set(e.pointerId, bit);
      syncButtons();
    });

    this.actionDiamond.addEventListener('pointermove', (e) => {
      if (!pointerToBit.has(e.pointerId)) return;
      const bit = hitTestDiamond(e.clientX, e.clientY);
      pointerToBit.set(e.pointerId, bit);
      syncButtons();
    });

    const releasePointer = (e) => {
      if (!pointerToBit.has(e.pointerId)) return;
      pointerToBit.delete(e.pointerId);
      try {
        if (this.actionDiamond.hasPointerCapture(e.pointerId)) {
          this.actionDiamond.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
      syncButtons();
    };

    this.actionDiamond.addEventListener('pointerup', releasePointer);
    this.actionDiamond.addEventListener('pointercancel', releasePointer);
    this.actionDiamond.addEventListener('lostpointercapture', releasePointer);
  }

  // ==========================================
  // True 8-Way D-Pad (Supports Diagonals & Sliding)
  // ==========================================
  bindEightWayDpad() {
    if (!this.dpadZone) return;
    const upEl = document.getElementById('btn-dpad-up');
    const downEl = document.getElementById('btn-dpad-down');
    const leftEl = document.getElementById('btn-dpad-left');
    const rightEl = document.getElementById('btn-dpad-right');
    const DPAD_MASK = (1 << BTN.DPAD_UP) | (1 << BTN.DPAD_DOWN) | (1 << BTN.DPAD_LEFT) | (1 << BTN.DPAD_RIGHT);

    let activePointerId = null;

    const applyMask = (mask) => {
      const prev = this.buttons & DPAD_MASK;
      if (prev === mask) return;
      this.buttons = (this.buttons & ~DPAD_MASK) | mask;

      upEl?.classList.toggle('active', Boolean(mask & (1 << BTN.DPAD_UP)));
      downEl?.classList.toggle('active', Boolean(mask & (1 << BTN.DPAD_DOWN)));
      leftEl?.classList.toggle('active', Boolean(mask & (1 << BTN.DPAD_LEFT)));
      rightEl?.classList.toggle('active', Boolean(mask & (1 << BTN.DPAD_RIGHT)));

      if (mask !== 0) this.hapticDpadStep();
      else this.hapticButtonRelease();
    };

    const computeMaskFromPoint = (clientX, clientY) => {
      const rect = this.dpadZone.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);

      // Small center hub deadzone (14% of radius)
      if (dist < rect.width * 0.11) return 0;

      // Angle in degrees: 0 = Right, 90 = Down, -90 = Up, +/-180 = Left
      const deg = Math.atan2(dy, dx) * (180 / Math.PI);
      let mask = 0;

      // Each cardinal spans +/-67.5 deg around its axis -> 45 deg diagonal overlap zones!
      if (deg >= -67.5 && deg <= 67.5) mask |= (1 << BTN.DPAD_RIGHT);
      if (deg >= 22.5 && deg <= 157.5) mask |= (1 << BTN.DPAD_DOWN);
      if (deg >= 112.5 || deg <= -112.5) mask |= (1 << BTN.DPAD_LEFT);
      if (deg <= -22.5 && deg >= -157.5) mask |= (1 << BTN.DPAD_UP);

      return mask;
    };

    this.dpadZone.addEventListener('pointerdown', (e) => {
      if (activePointerId !== null) return;
      e.preventDefault();
      activePointerId = e.pointerId;
      try { this.dpadZone.setPointerCapture(e.pointerId); } catch (_) {}
      applyMask(computeMaskFromPoint(e.clientX, e.clientY));
    });

    this.dpadZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      applyMask(computeMaskFromPoint(e.clientX, e.clientY));
    });

    const endDpad = (e) => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      try {
        if (this.dpadZone.hasPointerCapture(e.pointerId)) {
          this.dpadZone.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
      applyMask(0);
    };

    this.dpadZone.addEventListener('pointerup', endDpad);
    this.dpadZone.addEventListener('pointercancel', endDpad);
    this.dpadZone.addEventListener('lostpointercapture', endDpad);
  }

  // ==========================================
  // Hair-Trigger & Analog Racing Trigger Binding
  // ==========================================
  bindTrigger(el, triggerType) {
    if (!el) return;
    let activePointerId = null;
    let startY = 0;
    const maxAnalogTravel = 65; // px drag for 0 -> 100% in analog racing mode

    const updateTrigger = (val) => {
      val = Math.max(0.0, Math.min(1.0, val));
      if (triggerType === 'lt') {
        this.lt = val;
        if (this.ltFill) this.ltFill.style.height = (val * 100) + '%';
      } else {
        this.rt = val;
        if (this.rtFill) this.rtFill.style.height = (val * 100) + '%';
      }
      if (val > 0.65) this.startImpulseTriggerLoop();
    };

    el.addEventListener('pointerdown', (e) => {
      if (activePointerId !== null) return;
      e.preventDefault();
      activePointerId = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      startY = e.clientY;
      el.classList.add('active');

      if (this.triggerMode === 'hair') {
        // Instant 100% pull with zero drop on micro thumb movements
        updateTrigger(1.0);
        this.vibrate([26, 16, 20]);
        this.playTactileClick('trigger', 1.1);
      } else {
        // Analog Racing Mode: starts at 18% gentle throttle/brake, pull down smoothly to 100%
        updateTrigger(0.18);
        this.vibrate(14);
        this.playTactileClick('trigger', 0.7);
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      if (this.triggerMode === 'analog') {
        const deltaY = Math.max(0, e.clientY - startY);
        const val = Math.min(1.0, 0.18 + (deltaY / maxAnalogTravel) * 0.82);
        updateTrigger(val);
      }
    });

    const endTrigger = (e) => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      try {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch (_) {}
      updateTrigger(0.0);
      el.classList.remove('active');
      this.hapticButtonRelease();
    };

    el.addEventListener('pointerup', endTrigger);
    el.addEventListener('pointercancel', endTrigger);
    el.addEventListener('lostpointercapture', endTrigger);
  }

  // ==========================================
  // Dual Analog Thumbsticks (Fixed & Floating Origin)
  // ==========================================
  bindThumbstick(wrapper, knob, side) {
    if (!wrapper || !knob) return;
    let activePointerId = null;
    let originX = 0;
    let originY = 0;
    let maxRadius = 44;

    const setPosition = (dx, dy) => {
      const dist = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const clampedDist = Math.min(dist, maxRadius);

      let rawMag = clampedDist / maxRadius;
      const atEdge = rawMag >= 0.95;

      if (side === 'left') {
        if (atEdge && !this.leftStickAtEdge) this.hapticStickEdge();
        this.leftStickAtEdge = atEdge;
      } else {
        if (atEdge && !this.rightStickAtEdge) this.hapticStickEdge();
        this.rightStickAtEdge = atEdge;
      }

      // Smooth radial deadzone rescaling (prevents jump at deadzone boundary)
      let scaledMag = 0;
      if (rawMag > this.deadzone) {
        scaledMag = (rawMag - this.deadzone) / (1.0 - this.deadzone);
      }

      const normX = scaledMag * Math.cos(angle);
      const normY = -scaledMag * Math.sin(angle); // Up is +1.0

      const knobX = clampedDist * Math.cos(angle);
      const knobY = clampedDist * Math.sin(angle);
      knob.style.transform = `translate3d(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px, 0)`;

      if (side === 'left') {
        this.lx = normX;
        this.ly = normY;
      } else {
        this.rx = normX;
        this.ry = normY;
      }
    };

    wrapper.addEventListener('pointerdown', (e) => {
      if (activePointerId !== null) return;
      e.preventDefault();
      activePointerId = e.pointerId;
      try { wrapper.setPointerCapture(e.pointerId); } catch (_) {}
      wrapper.classList.add('active-stick');

      const rect = wrapper.getBoundingClientRect();
      maxRadius = Math.max(30, rect.width * 0.32);

      if (this.floatingSticks) {
        // Floating Stick mode: center stick right at initial thumb contact
        originX = e.clientX;
        originY = e.clientY;
      } else {
        originX = rect.left + rect.width / 2;
        originY = rect.top + rect.height / 2;
      }

      setPosition(e.clientX - originX, e.clientY - originY);
      this.vibrate(10);
    });

    wrapper.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      setPosition(e.clientX - originX, e.clientY - originY);
    });

    const resetStick = (e) => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      try {
        if (wrapper.hasPointerCapture(e.pointerId)) wrapper.releasePointerCapture(e.pointerId);
      } catch (_) {}
      wrapper.classList.remove('active-stick');
      setPosition(0, 0);
      knob.style.transform = 'translate3d(0, 0, 0)';
      if (side === 'left') this.leftStickAtEdge = false;
      else this.rightStickAtEdge = false;
    };

    wrapper.addEventListener('pointerup', resetStick);
    wrapper.addEventListener('pointercancel', resetStick);
    wrapper.addEventListener('lostpointercapture', resetStick);
  }

  // ==========================================
  // Binary Transmission Loop (60Hz / 120Hz)
  // ==========================================
  startTransmissionLoop() {
    const buffer = new ArrayBuffer(12);
    const view = new DataView(buffer);
    view.setUint8(0, 0x01);

    let lastSentButtons = -1;
    let lastLx = 999, lastLy = 999, lastRx = 999, lastRy = 999;
    let lastLt = 999, lastRt = 999;
    let heartbeatCounter = 0;

    const tick = () => {
      let gp = 0, gy = 0, gr = 0;
      let sendLx = this.lx;

      if (this.gyro.enabled) {
        if (this.gyro.mode === 'wheel') {
          gr = this.gyro.rollDelta;
          sendLx = gr;
        } else {
          gp = this.gyro.pitchDelta;
          gy = this.gyro.yawDelta;
          gr = this.gyro.rollDelta;
        }
      }

      const changed = (
        this.buttons !== lastSentButtons ||
        Math.abs(sendLx - lastLx) > 0.008 ||
        Math.abs(this.ly - lastLy) > 0.008 ||
        Math.abs(this.rx - lastRx) > 0.008 ||
        Math.abs(this.ry - lastRy) > 0.008 ||
        Math.abs(this.lt - lastLt) > 0.008 ||
        Math.abs(this.rt - lastRt) > 0.008 ||
        Math.abs(gp) > 0.015 ||
        Math.abs(gy) > 0.015 ||
        ++heartbeatCounter > 30
      );

      if (changed) {
        heartbeatCounter = 0;
        lastSentButtons = this.buttons;
        lastLx = sendLx;
        lastLy = this.ly;
        lastRx = this.rx;
        lastRy = this.ry;
        lastLt = this.lt;
        lastRt = this.rt;

        view.setUint16(1, this.buttons, true);
        view.setInt8(3, Math.round(sendLx * 127));
        view.setInt8(4, Math.round(this.ly * 127));
        view.setInt8(5, Math.round(this.rx * 127));
        view.setInt8(6, Math.round(this.ry * 127));
        view.setUint8(7, Math.round(this.lt * 255));
        view.setUint8(8, Math.round(this.rt * 255));
        view.setInt8(9, Math.round(gp * 127));
        view.setInt8(10, Math.round(gy * 127));
        view.setInt8(11, Math.round(gr * 127));

        this.connection.sendState(buffer);
      }

      requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  }

  // ==========================================
  // Header & Settings Handlers
  // ==========================================
  handleStatusChange(status) {
    if (!this.statusBadge || !this.statusText) return;
    if (status === 'connected') {
      this.statusBadge.className = 'status-badge connected';
      this.statusText.textContent = 'Connected';
    } else if (status === 'reconnecting' || status === 'connecting') {
      this.statusBadge.className = 'status-badge reconnecting';
      this.statusText.textContent = 'Reconnecting...';
    } else {
      this.statusBadge.className = 'status-badge';
      this.statusText.textContent = 'Offline (Tap)';
    }
  }

  handleServerStatus(data) {
    if (data.mode && this.modeBadge) {
      this.modeBadge.textContent = (data.mode === 'vigem') ? 'XBOX 360 PAD' : 'KB + MOUSE';
    }
    if (data.configured_mode) {
      this.pcConfiguredMode = data.configured_mode;
      const modeBtn = document.getElementById('btn-switch-pc-mode');
      if (modeBtn) {
        const labelMap = { auto: 'Mode: Auto', vigem: 'Mode: Xbox 360', kbm: 'Mode: KB & Mouse' };
        modeBtn.textContent = labelMap[data.configured_mode] || 'Mode: Auto';
      }
    }
    if (data.ips && Array.isArray(data.ips)) {
      const container = document.getElementById('detected-ips-list');
      if (container) {
        container.innerHTML = '';
        data.ips.forEach((ip) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-ip-select';
          const port = data.http_port || 8765;
          const host = `${ip}:${port}`;
          const isUsb = ip.startsWith('192.168.42.') || ip.startsWith('192.168.43.') || ip.startsWith('172.20.10.');
          btn.textContent = isUsb ? `🔌 ${host} (USB Cable)` : `📶 ${host} (WiFi / LAN)`;
          btn.onclick = () => {
            this.connection.reconnectTo(host);
            this.closeConnectionModal();
          };
          container.appendChild(btn);
        });
      }
    }
  }

  handleLatency(ms) {
    if (!this.latencyText) return;
    this.latencyText.textContent = `⚡ ${ms} ms`;
    if (ms <= 15) {
      this.latencyText.style.color = '#00ffaa';
    } else if (ms <= 45) {
      this.latencyText.style.color = '#00e5ff';
    } else {
      this.latencyText.style.color = '#ffaa00';
    }
  }

  cyclePcMode() {
    const order = ['auto', 'vigem', 'kbm'];
    const idx = order.indexOf(this.pcConfiguredMode);
    const next = order[(idx + 1) % order.length];
    this.pcConfiguredMode = next;
    this.connection.sendJson({ type: 'set_mode', mode: next });
    fetch(`/api/mode?set=${next}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((st) => this.handleServerStatus(st))
      .catch(() => {});
    this.hapticButtonPress();
  }

  toggleSound(btn) {
    this.soundEnabled = !this.soundEnabled;
    btn.classList.toggle('active', this.soundEnabled);
    if (this.soundEnabled) this.playTactileClick('button', 1.0);
    this.saveSettings();
  }

  toggleHaptic(btn) {
    this.hapticsEnabled = !this.hapticsEnabled;
    btn.classList.toggle('active', this.hapticsEnabled);
    if (this.hapticsEnabled) this.vibrate([28, 18, 45]);
    this.saveSettings();
  }

  async toggleGyro(btn) {
    if (!this.gyro.enabled) {
      const allowed = await this.gyro.requestPermissionAndEnable();
      if (allowed) {
        btn.classList.add('active');
        const recenterBtn = document.getElementById('btn-recenter-gyro');
        if (recenterBtn) recenterBtn.style.display = 'flex';
        this.vibrate(40);
        this.showToast(this.gyro.mode === 'wheel' ? 'Steering Wheel Mode ON' : 'Gyro Aiming ON', 1800);
      }
    } else {
      this.gyro.stopListening();
      btn.classList.remove('active');
      const recenterBtn = document.getElementById('btn-recenter-gyro');
      if (recenterBtn) recenterBtn.style.display = 'none';
      this.showToast('Motion Gyroscope OFF', 1400);
    }
  }

  toggleGyroMode() {
    this.gyro.mode = (this.gyro.mode === 'aim') ? 'wheel' : 'aim';
    const btn = document.getElementById('btn-gyro-mode');
    if (btn) {
      btn.textContent = (this.gyro.mode === 'wheel') ? 'Gyro: Wheel (Steer)' : 'Gyro: Aim (Right Stick)';
    }
    this.gyro.recenter();
    this.hapticButtonPress();
  }

  _renderTriggerModeLabel() {
    const btn = document.getElementById('btn-trigger-mode');
    const ltLbl = document.getElementById('lt-label');
    const rtLbl = document.getElementById('rt-label');
    if (this.triggerMode === 'analog') {
      if (btn) btn.textContent = 'Trigger: Analog Racing';
      if (ltLbl) ltLbl.textContent = 'SLIDE';
      if (rtLbl) rtLbl.textContent = 'SLIDE';
    } else {
      if (btn) btn.textContent = 'Trigger: Hair (Tap 100%)';
      if (ltLbl) ltLbl.textContent = 'TRIGGER';
      if (rtLbl) rtLbl.textContent = 'TRIGGER';
    }
  }

  toggleTriggerMode() {
    this.triggerMode = (this.triggerMode === 'hair') ? 'analog' : 'hair';
    this._renderTriggerModeLabel();
    this.hapticButtonPress();
    this.saveSettings();
  }

  _renderThemeLabels() {
    const a = document.getElementById('btn-a');
    const b = document.getElementById('btn-b');
    const x = document.getElementById('btn-x');
    const y = document.getElementById('btn-y');
    const themeBtn = document.getElementById('btn-toggle-theme');

    if (this.theme === 'playstation') {
      if (a) a.textContent = '✕';
      if (b) b.textContent = '○';
      if (x) x.textContent = '□';
      if (y) y.textContent = '△';
      if (themeBtn) themeBtn.textContent = 'Layout: PlayStation';
    } else {
      if (a) a.textContent = 'A';
      if (b) b.textContent = 'B';
      if (x) x.textContent = 'X';
      if (y) y.textContent = 'Y';
      if (themeBtn) themeBtn.textContent = 'Layout: Xbox';
    }
  }

  toggleTheme() {
    this.theme = (this.theme === 'xbox') ? 'playstation' : 'xbox';
    this._renderThemeLabels();
    this.hapticButtonPress();
    this.saveSettings();
  }

  openSettings() {
    this.settingsModal?.classList.add('open');
  }

  closeSettings() {
    this.settingsModal?.classList.remove('open');
  }

  openConnectionModal() {
    this.connection.fetchServerStatus();
    this.connectionModal?.classList.add('open');
  }

  closeConnectionModal() {
    this.connectionModal?.classList.remove('open');
  }

  applyCustomIp() {
    const input = document.getElementById('input-custom-ip');
    if (input && input.value.trim()) {
      let host = input.value.trim().replace(/^https?:\/\//i, '').replace(/^wss?:\/\//i, '').replace(/\/.*$/, '');
      if (!host.includes(':')) {
        host += ':8765';
      }
      this.connection.reconnectTo(host);
      this.closeConnectionModal();
      this.showToast(`Connecting to ${host}...`, 2000);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.nexusPad = new NexusGamepad();
});
