import type { SocketEnvelope } from "../types";

type Listener = (event: SocketEnvelope) => void;

function buildUrl(token: string) {
  const configured = import.meta.env.VITE_WS_URL as string | undefined;
  const fallback = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/api/v1/ws`;
  let base = configured || fallback;
  if (base.startsWith("/")) {
    base = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}${base}`;
  }
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}token=${encodeURIComponent(token)}`;
}

class RealtimeClient {
  private socket: WebSocket | null = null;
  private token: string | null = null;
  private listeners = new Set<Listener>();
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private attempts = 0;
  private manualClose = false;
  private lastActivity = 0;

  connect(token: string) {
    if (this.token === token && this.socket && this.socket.readyState <= WebSocket.OPEN) {
      return;
    }

    this.token = token;
    this.manualClose = false;
    this.open();
  }

  disconnect() {
    this.manualClose = true;
    this.token = null;
    this.clearTimers();
    this.socket?.close();
    this.socket = null;
    this.emit({ event: "socket.status", version: 1, data: { connected: false } });
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(event: string, data: Record<string, unknown>) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({ event, version: 1, data }));
    return true;
  }

  private open() {
    if (!this.token) return;
    this.clearSocket();
    this.emit({ event: "socket.status", version: 1, data: { connected: false, connecting: true } });

    let socket: WebSocket;
    try {
      socket = new WebSocket(buildUrl(this.token));
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.attempts = 0;
      this.lastActivity = Date.now();
      this.emit({ event: "socket.status", version: 1, data: { connected: true } });
      this.startHeartbeat();
    };

    socket.onmessage = (incoming) => {
      this.lastActivity = Date.now();
      try {
        const envelope = JSON.parse(String(incoming.data)) as SocketEnvelope;
        if (envelope && typeof envelope.event === "string") this.emit(envelope);
      } catch {
        // Ignore frames that are not valid JSON.
      }
    };

    socket.onerror = () => {
      socket.close();
    };

    socket.onclose = () => {
      this.clearTimers();
      this.emit({ event: "socket.status", version: 1, data: { connected: false } });
      if (!this.manualClose) this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.manualClose || this.reconnectTimer !== null) return;
    this.attempts += 1;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempts, 5));
    const jitter = Math.round(Math.random() * 400);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay + jitter);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastActivity > 70_000) {
        this.socket.close();
        return;
      }
      this.send("ping", {});
    }, 25_000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers() {
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearSocket() {
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onerror = null;
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
  }

  private emit(event: SocketEnvelope) {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // A failing listener must not stop the others.
      }
    });
  }
}

export const realtime = new RealtimeClient();
