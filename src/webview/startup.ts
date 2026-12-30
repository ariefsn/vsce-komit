import { h } from './dom';
import { send, store } from './store';

declare const KOMIT_BUILD: string;

/** How long the extension may take to answer before the panel says so. */
const PATIENCE_MS = 8000;
const RETRY_MS = 1500;

const app = document.getElementById('app')!;

/** Something to read and do, where there would otherwise be an empty panel. */
export function showTrouble(title: string, text: string, reloadWindow = false): void {
	app.replaceChildren(h('div', { class: 'trouble', role: 'alert' },
		h('p', { class: 'trouble-title' }, title),
		h('p', {}, text),
		h('button', {
			type: 'button', class: 'primary',
			onclick: () => send(reloadWindow ? { type: 'command', value: 'workbench.action.reloadWindow' } : { type: 'reloadPanel' }),
		}, reloadWindow ? 'Reload Window' : 'Reload Panel')));
}

/**
 * Asks for the first state, again and again until it comes: a single message can
 * get lost while the editor is still putting the panel in place. False when the
 * extension is of another build, which happens after an update without a reload.
 */
export function start(): boolean {
	if (document.body.dataset.build !== KOMIT_BUILD) {
		showTrouble('Komit was updated', 'Reload the window to finish. If the button does nothing, run "Developer: Reload Window".', true);
		return false;
	}
	const ask = () => send({ type: 'tab', value: store.tab, seq: 0 });
	const started = Date.now();
	const timer = setInterval(() => {
		if (store.state) {
			clearInterval(timer);
			return;
		}
		if (Date.now() - started > PATIENCE_MS && !app.querySelector('.trouble')) {
			showTrouble('Komit does not answer', 'It may still be starting. If this stays, run "Developer: Reload Window".');
		}
		ask();
	}, RETRY_MS);
	ask();
	return true;
}
