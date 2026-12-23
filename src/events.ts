import { EventEmitter } from 'node:events';
import type { PaymentStatus } from './db.js';

export interface SessionStatusEvent {
  sessionId: string;
  status: PaymentStatus;
  paidAt: string | null;
}

export class SessionEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(event: SessionStatusEvent): void {
    this.emitter.emit(`session:${event.sessionId}`, event);
  }

  subscribe(sessionId: string, listener: (event: SessionStatusEvent) => void): () => void {
    const channel = `session:${sessionId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }
}
