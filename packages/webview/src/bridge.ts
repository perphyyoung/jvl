export interface VsCodeApi {
  postMessage(message: unknown): void;
  getState<T>(): T | undefined;
  setState<T>(state: T): void;
}

export type WebviewLogLevel = 'debug' | 'info' | 'warn' | 'error';

let api: VsCodeApi | undefined;

function getApi(): VsCodeApi {
  if (!api) {
    const acquire = (window as unknown as { acquireVsCodeApi: () => VsCodeApi }).acquireVsCodeApi;
    api = acquire();
  }
  return api;
}

export function post(message: unknown): void {
  getApi().postMessage(message);
}

export function getState<T>(): T | undefined {
  return getApi().getState<T>();
}

export function setState<T>(state: T): void {
  getApi().setState(state);
}

export function onHostMessage(handler: (message: unknown) => void): () => void {
  const listener = (event: MessageEvent) => handler(event.data);
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

export function log(level: WebviewLogLevel, message: string): void {
  post({ type: 'log', payload: { level, message } });
}
