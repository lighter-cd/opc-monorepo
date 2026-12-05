import { EventEmitter } from 'node:events';

export type HubEventName =
  | 'device'
  | 'task'
  | 'task.event'
  | 'overview'
  | 'capacity'
  | 'interaction'
  | 'capability'
  | 'project.candidate'
  | 'project.candidates';

export interface HubMessage {
  name: HubEventName;
  data: unknown;
}

/** 进程内事件总线：所有实时更新都从这里流向 SSE。 */
export class Hub {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  publish(name: HubEventName, data: unknown): void {
    this.emitter.emit('event', { name, data } satisfies HubMessage);
  }

  subscribe(listener: (message: HubMessage) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}
