/**
 * NexusPad Connection Manager
 * Ultra-low latency binary WebSocket client with clean socket switching,
 * automatic fallback port recovery, wake-up reconnection, and RTT telemetry.
 */

class NexusConnection {
  constructor(options = {}) {
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onRumble = options.onRumble || (() => {});
    this.onLatency = options.onLatency || (() => {});
    this.onServerStatus = options.onServerStatus || (() => {});

    this.ws = null;
    this.isConnected = false;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.lastPingSent = 0;
    this.latency = 0;
    this.serverIps = [];
    this.failCount = 0;

    // Unified port detection (supports ?host=IP:PORT for bundled Android app assets)
    const params = new URLSearchParams(window.location.search);
    const queryHost = params.get('host');
    const defaultHost = queryHost || window.location.host || 'localhost:8765';
    this.primaryHost = defaultHost;
    this.wsUrl = this._buildWsUrl(defaultHost);

    // Reconnect immediately if phone screen wakes up or WiFi reconnects
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !this.isConnected) {
        this.connect();
      }
    });
    window.addEventListener('online', () => {
      if (!this.isConnected) this.connect();
    });

    this.connect();
    this.fetchServerStatus();
  }

  _buildWsUrl(hostWithPort) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${hostWithPort}`;
  }

  fetchServerStatus() {
    const httpBase = (window.location.protocol === 'file:' || window.location.search.includes('host='))
      ? `http://${this.primaryHost}`
      : '';
    fetch(`${httpBase}/api/status`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (data.ips) {
          this.serverIps = data.ips;
        }
        this.onServerStatus(data);
      })
      .catch(() => {});
  }

  _cleanupSocket() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPingLoop();
    if (this.ws) {
      // Detach handlers first so closing an old socket never clobbers a new connection
      this.ws.onopen = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }
    this.isConnected = false;
  }

  reconnectTo(newHost) {
    this._cleanupSocket();
    this.primaryHost = newHost;
    this.failCount = 0;
    this.wsUrl = this._buildWsUrl(newHost);
    console.log('[NexusPad] Switching target server to:', this.wsUrl);
    this.connect();
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.onStatusChange('connecting');

    try {
      const socket = new WebSocket(this.wsUrl);
      socket.binaryType = 'arraybuffer';
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.isConnected = true;
        this.failCount = 0;
        this.onStatusChange('connected');
        this.startPingLoop();
        this.fetchServerStatus();
        console.log('[NexusPad] Connected to PC server:', this.wsUrl);
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        this.ws = null;
        this.isConnected = false;
        this.stopPingLoop();
        this.failCount++;

        // Automatic fallback between unified port (8765) and mirror port (8766) if proxy/browser blocks upgrade
        if (this.failCount % 2 === 1 && window.location.protocol !== 'https:') {
          const parts = this.primaryHost.split(':');
          const hostname = parts[0];
          const basePort = parseInt(parts[1] || '8765', 10);
          const altPort = (this.wsUrl.endsWith(`:${basePort}`)) ? (basePort + 1) : basePort;
          this.wsUrl = this._buildWsUrl(`${hostname}:${altPort}`);
        } else {
          this.wsUrl = this._buildWsUrl(this.primaryHost);
        }

        this.onStatusChange('disconnected');
        this.scheduleReconnect();
      };

      socket.onerror = () => {
        // Handled cleanly in onclose
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        this.handleMessage(event);
      };
    } catch (e) {
      console.error('[NexusPad] WebSocket init error:', e);
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.onStatusChange('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1500);
  }

  startPingLoop() {
    this.stopPingLoop();
    const sendPing = () => {
      if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.lastPingSent = performance.now();
        // Pack [0x02, prev_rtt_low, prev_rtt_high, 0] so PC server & dashboard see phone latency
        const rtt = Math.min(4999, Math.max(0, this.latency | 0));
        const pingBuf = new Uint8Array([0x02, rtt & 0xff, (rtt >> 8) & 0xff, 0]);
        this.ws.send(pingBuf.buffer);
      }
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 1000);
  }

  stopPingLoop() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  handleMessage(event) {
    if (event.data instanceof ArrayBuffer) {
      const bytes = new Uint8Array(event.data);
      const type = bytes[0];

      if (type === 0x01 && bytes.length >= 3) {
        // Force-feedback Rumble: [0x01, large_motor, small_motor]
        this.onRumble(bytes[1], bytes[2]);
      } else if (type === 0x02) {
        if (this.lastPingSent > 0) {
          this.latency = Math.max(1, Math.round(performance.now() - this.lastPingSent));
          this.onLatency(this.latency);
        }
      }
    } else if (typeof event.data === 'string') {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'pong') {
          if (this.lastPingSent > 0) {
            this.latency = Math.max(1, Math.round(performance.now() - this.lastPingSent));
            this.onLatency(this.latency);
          }
        } else if (msg.type === 'status' && msg.data) {
          this.onServerStatus(msg.data);
        }
      } catch (e) {}
    }
  }

  sendState(buffer) {
    if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(buffer);
      } catch (e) {}
    }
  }

  sendJson(obj) {
    if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(obj));
      } catch (e) {}
    }
  }
}
