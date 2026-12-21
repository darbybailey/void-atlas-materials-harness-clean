/** Boot: load data with progress, pick the backend, render the desk. */
import './styles.css';
import { render } from 'preact';
import { html } from './ui.ts';
import { loadDesk } from './data.ts';
import { detectBackend } from './backend.ts';
import { backend, candidatesReady, needId, setFocus, setStore, tick } from './state.ts';
import { App } from './app.ts';

const msg = document.getElementById('boot-msg')!;
const bar = document.getElementById('boot-bar') as HTMLElement;

(async () => {
  try {
    const { store, candidates } = await loadDesk((m, f) => { msg.textContent = m; bar.style.width = `${Math.round(f * 100)}%`; });
    setStore(store);
    setFocus({ kind: 'need', id: needId.value }, false);
    document.getElementById('boot')?.remove();
    render(html`<${App}/>`, document.getElementById('app')!);
    candidates.then(() => { candidatesReady.value = true; tick.value++; }).catch(e => { console.error(e); });
    const b = await detectBackend(() => { tick.value++; });
    backend.value = b;
    b.ready.then(() => { tick.value++; }).catch(() => {});
  } catch (e) {
    msg.textContent = `The desk could not load its data: ${e instanceof Error ? e.message : String(e)}`;
  }
})();
