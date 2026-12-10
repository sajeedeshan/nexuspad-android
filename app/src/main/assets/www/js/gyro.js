/**
 * NexusPad Gyroscope & Motion Controls
 * Supports:
 * 1. Gyro Aiming (Subtle phone tilt nudges right stick / mouse for sniper accuracy)
 * 2. Steering Wheel Mode (Hold phone in landscape, tilt left/right to steer car)
 */

class NexusGyro {
  constructor(options = {}) {
    this.enabled = false;
    this.mode = 'aim'; // 'aim' or 'wheel'
    this.sensitivity = 1.5;
    this.deadzone = 1.2; // degrees

    // Calibrated screen-space baseline angles
    this.baseRoll = 0;
    this.basePitch = 0;
    this.lastScreenRoll = 0;
    this.lastScreenPitch = 0;
    this.hasSample = false;

    // Processed delta outputs (-1.0 to 1.0)
    this.pitchDelta = 0;
    this.yawDelta = 0;
    this.rollDelta = 0;

    this.hasPermission = false;
    this.onWarning = options.onWarning || (() => {});

    // Single bound listener reference so removeEventListener works properly
    this._boundHandler = (e) => this.handleOrientation(e);
    this._checkTimer = null;
  }

  _getScreenAngle() {
    if (screen.orientation && typeof screen.orientation.angle === 'number') {
      return screen.orientation.angle;
    }
    if (typeof window.orientation === 'number') {
      return window.orientation;
    }
    return window.innerWidth >= window.innerHeight ? 90 : 0;
  }

  async requestPermissionAndEnable() {
    if (typeof DeviceOrientationEvent === 'undefined') {
      this.onWarning('Motion sensors are not available on this device/browser.');
      return false;
    }

    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const response = await DeviceOrientationEvent.requestPermission();
        if (response !== 'granted') {
          this.onWarning('Gyroscope permission was denied.');
          return false;
        }
      } catch (err) {
        this.onWarning('Gyroscope requires HTTPS or localhost on iOS.');
        return false;
      }
    }

    this.hasPermission = true;
    this.startListening();
    return true;
  }

  startListening() {
    this.stopListening();
    this.enabled = true;
    this.hasSample = false;
    window.addEventListener('deviceorientation', this._boundHandler, false);

    // Recenter once initial sensor samples arrive, and warn if browser blocks HTTP sensors
    this._checkTimer = setTimeout(() => {
      if (!this.enabled) return;
      if (!this.hasSample) {
        this.onWarning('No gyro data received. Note: Chrome/Safari may require USB ADB (localhost) or HTTPS for motion sensors.');
      } else {
        this.recenter();
      }
    }, 600);
  }

  stopListening() {
    this.enabled = false;
    if (this._checkTimer) {
      clearTimeout(this._checkTimer);
      this._checkTimer = null;
    }
    window.removeEventListener('deviceorientation', this._boundHandler, false);
    this.pitchDelta = 0;
    this.yawDelta = 0;
    this.rollDelta = 0;
  }

  recenter() {
    this.baseRoll = this.lastScreenRoll;
    this.basePitch = this.lastScreenPitch;
    this.pitchDelta = 0;
    this.yawDelta = 0;
    this.rollDelta = 0;
  }

  handleOrientation(event) {
    if (!this.enabled) return;
    if (event.beta === null && event.gamma === null) return;

    const beta = event.beta || 0;   // [-180, 180]
    const gamma = event.gamma || 0; // [-90, 90]
    const angle = this._getScreenAngle();

    // Transform raw device axes into consistent landscape screen-space roll & pitch
    let screenRoll = gamma;
    let screenPitch = beta;

    if (angle === 90) {
      screenRoll = beta;
      screenPitch = -gamma;
    } else if (angle === -90 || angle === 270) {
      screenRoll = -beta;
      screenPitch = gamma;
    } else if (angle === 180) {
      screenRoll = -gamma;
      screenPitch = -beta;
    }

    const firstSample = !this.hasSample;
    this.hasSample = true;
    this.lastScreenRoll = screenRoll;
    this.lastScreenPitch = screenPitch;

    if (firstSample) {
      this.baseRoll = screenRoll;
      this.basePitch = screenPitch;
    }

    let dRoll = screenRoll - this.baseRoll;
    let dPitch = screenPitch - this.basePitch;

    // Wrap around +/-180 discontinuities
    if (dRoll > 180) dRoll -= 360;
    if (dRoll < -180) dRoll += 360;
    if (dPitch > 180) dPitch -= 360;
    if (dPitch < -180) dPitch += 360;

    if (Math.abs(dRoll) < this.deadzone) dRoll = 0;
    if (Math.abs(dPitch) < this.deadzone) dPitch = 0;

    const maxTilt = Math.max(8.0, 28.0 / this.sensitivity);
    this.rollDelta = Math.max(-1.0, Math.min(1.0, dRoll / maxTilt));
    this.pitchDelta = Math.max(-1.0, Math.min(1.0, dPitch / maxTilt));
    this.yawDelta = this.rollDelta;
  }
}
