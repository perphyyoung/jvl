import '@vscode-elements/elements';
import { createApp } from 'vue';
import App from './App.vue';
import { log } from './bridge';
import './styles.css';
import type { CommitDetailsState, JvlWebviewState } from '@shared/types';

type WebviewState = JvlWebviewState | CommitDetailsState;

function readInitialState(): WebviewState | undefined {
  const element = document.getElementById('__INITIAL_STATE__');
  if (!element?.textContent) {
    return undefined;
  }
  try {
    return JSON.parse(element.textContent) as WebviewState;
  } catch (err: unknown) {
    log('error', `[ui] invalid initial state: ${String(err)}`);
    return undefined;
  }
}

window.addEventListener('error', (event) => {
  log('error', `[ui] ${event.message}`);
});

window.addEventListener('unhandledrejection', (event) => {
  log('error', `[ui] unhandled rejection: ${String(event.reason)}`);
});

createApp(App, { initialState: readInitialState() }).mount('#root');
