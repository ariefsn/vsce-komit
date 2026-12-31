import { h } from './dom';
import { captureFocus, restoreFocus } from './focus';
import { loadIconFonts } from './components/file-icon';
import { withoutTooltip } from './tooltip';
import { openTab, store, TABS, type State, type Tab } from './store';
import { commitView } from './views/commit';
import { graphView } from './views/graph';
import { prView } from './views/pr';
import { providersView } from './views/providers';
import { settingsView } from './views/settings';

const app = document.getElementById('app')!;

const VIEWS: Record<Tab, (state: State) => (Node | false | undefined)[]> = {
	commit: commitView,
	pr: prView,
	graph: graphView,
	providers: providersView,
	settings: settingsView,
};

/** Draws everything anew, then puts focus, cursor and scroll positions back. */
export function render(): void {
	const { state, tab } = store;
	if (!state) {
		return;
	}
	loadIconFonts();
	const focus = captureFocus(app);
	const scrolled = [...app.querySelectorAll('[data-scroll]')]
		.map(el => [el.getAttribute('data-scroll'), el.scrollTop] as const);
	const page = document.scrollingElement;
	const aside = app.querySelector('.tabs')?.scrollLeft ?? 0;
	const top = page?.scrollTop ?? 0;

	app.classList.toggle('fill', tab === 'graph');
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
	showTab(aside);
	withoutTooltip(() => restoreFocus(focus));
}

/** The row of tabs scrolls sideways in a narrow panel. The open one has to stay in sight. */
function showTab(aside: number): void {
	const row = app.querySelector<HTMLElement>('.tabs')!;
	const open = document.getElementById(`tab-${store.tab}`)!;
	row.scrollLeft = Math.min(open.offsetLeft, Math.max(aside, open.offsetLeft + open.offsetWidth - row.clientWidth));
}

function moveTab(event: KeyboardEvent): void {
	const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
	if (step) {
		const index = TABS.findIndex(([id]) => id === store.tab);
		openTab(TABS[(index + step + TABS.length) % TABS.length][0]);
		document.getElementById(`tab-${store.tab}`)?.focus();
	}
}
