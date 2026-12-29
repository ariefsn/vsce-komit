import { h } from './dom';
import { captureFocus, restoreFocus } from './focus';
import { flush, remember, send, store, TABS, type State, type Tab } from './store';
import { commitView } from './views/commit';
import { prView } from './views/pr';
import { providersView } from './views/providers';
import { settingsView } from './views/settings';

const app = document.getElementById('app')!;

const VIEWS: Record<Tab, (state: State) => (Node | false | undefined)[]> = {
	commit: commitView,
	pr: prView,
	providers: providersView,
	settings: settingsView,
};

/** Draws everything anew, then puts focus, cursor and scroll positions back. */
export function render(): void {
	const { state, tab } = store;
	if (!state) {
		return;
	}
	const focus = captureFocus(app);
	const scrolled = [...app.querySelectorAll('[data-scroll]')]
		.map(el => [el.getAttribute('data-scroll'), el.scrollTop] as const);
	const page = document.scrollingElement;
	const top = page?.scrollTop ?? 0;

	app.replaceChildren(
		h('div', { class: 'tabs', role: 'tablist', onkeydown: moveTab }, TABS.map(([id, label]) =>
			h('button', {
				type: 'button', role: 'tab', id: `tab-${id}`, 'aria-selected': String(id === tab), 'aria-controls': 'view',
				tabindex: id === tab ? '0' : '-1', onclick: () => openTab(id),
			}, id === 'pr' && state.pr?.noun === 'MR' ? 'MR' : label))),
		h('main', { id: 'view', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` }, VIEWS[tab](state)),
	);

	for (const [name, position] of scrolled) {
		const el = app.querySelector(`[data-scroll="${name}"]`);
		if (el) {
			el.scrollTop = position;
		}
	}
	if (page) {
		page.scrollTop = top;
	}
	restoreFocus(focus);
}

function openTab(id: Tab): void {
	flush();
	store.tab = id;
	remember();
	send({ type: 'tab', value: id });
	render();
}

function moveTab(event: KeyboardEvent): void {
	const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
	if (step) {
		const index = TABS.findIndex(([id]) => id === store.tab);
		openTab(TABS[(index + step + TABS.length) % TABS.length][0]);
		document.getElementById(`tab-${store.tab}`)?.focus();
	}
}
