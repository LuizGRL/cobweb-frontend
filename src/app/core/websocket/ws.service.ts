import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

export type WsConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface WsEnvelope<T = unknown> {
  type: string;
  payload: T;
}

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000];

// Thin wrapper around the gateway's WebSocket protocol (see
// cobweb/internal/ws/protocol.go). Every frame is a JSON envelope
// { type, payload }; there is no app-level heartbeat and no "who's already
// here" snapshot on channel.join, only forward events from that point on.
@Injectable({ providedIn: 'root' })
export class WsService {
  private readonly auth = inject(AuthService);

  private socket: WebSocket | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  private readonly joinedChannels = new Set<string>();

  private readonly eventsSubject = new Subject<WsEnvelope>();
  readonly events$ = this.eventsSubject.asObservable();

  readonly connectionState = signal<WsConnectionState>('idle');
  readonly isConnected = computed(() => this.connectionState() === 'open');

  connect(): void {
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const token = this.auth.token;
    if (!token) return;

    this.intentionalClose = false;
    this.connectionState.set(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${protocol}://${location.host}${environment.wsPath}?token=${encodeURIComponent(token)}`;
    const socket = new WebSocket(url);
    this.socket = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.connectionState.set('open');
      // Reconnection shouldn't require components to re-run: replay the
      // channel joins we already know about instead of a full resync.
      for (const channelId of this.joinedChannels) {
        this.rawSend('channel.join', { channel_id: channelId });
      }
    };

    socket.onmessage = (event) => {
      try {
        const envelope = JSON.parse(event.data) as WsEnvelope;
        this.eventsSubject.next(envelope);
      } catch {
        // Malformed frame: ignore rather than crash the socket loop.
      }
    };

    socket.onclose = () => {
      this.socket = null;
      if (this.intentionalClose) {
        this.connectionState.set('closed');
        return;
      }
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    this.joinedChannels.clear();
    this.socket?.close();
    this.socket = null;
    this.connectionState.set('closed');
  }

  joinChannel(channelId: string): void {
    this.joinedChannels.add(channelId);
    this.rawSend('channel.join', { channel_id: channelId });
  }

  leaveChannel(channelId: string): void {
    this.joinedChannels.delete(channelId);
    this.rawSend('channel.leave', { channel_id: channelId });
  }

  sendTyping(channelId: string): void {
    this.rawSend('typing', { channel_id: channelId });
  }

  sendRead(channelId: string, messageId: number): void {
    this.rawSend('channel.read', { channel_id: channelId, message_id: messageId });
  }

  /** Observable of payloads for a given envelope type, e.g. on<Message>('message.new'). */
  on<T>(type: string): Observable<T> {
    return this.events$.pipe(
      filter((envelope) => envelope.type === type),
      map((envelope) => envelope.payload as T),
    );
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.connectionState.set('reconnecting');
    const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private rawSend(type: string, payload: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type, payload }));
    }
  }
}
