import './styles/index.css';
import { startMenus } from './components/menu';
import { render } from './render';
import { flush, openTab, send, store, TABS, type State } from './store';
import { showTrouble, start } from './startup';
import { startTooltips } from './tooltip';
import { noticeAdded } from './views/add-provider';

store.redraw = render;
startTooltips();
startMenus();

window.addEventListener('message', event => {
	if (event.data?.type === 'state' && current) {
		try {
			receive(event.data.state as State);
			switchTo(event.data.openTab);
		} catch (error) {
			showTrouble('Komit could not draw its panel', error instanceof Error ? error.message : String(error));
			throw error;
		}
	}
});
window.addEventListener('blur', flush);

/** The extension asks for a tab, such as PR after a push, until it hears that the tab is open. */
function switchTo(wanted: unknown): void {
	const tab = TABS.find(([id]) => id === wanted)?.[0];
	if (tab === store.tab) {
		send({ type: 'tab', value: tab });
	} else if (tab) {
		openTab(tab);
	}
}

function receive(next: State): void {
	const { state, seq } = store;
	// Keep text that is newer here than in this state.
	if (state && next.seq < seq && next.root === state.root) {
		if (next.commit && state.commit) {
			next.commit.message = state.commit.message;
			next.commit.split.plan?.commits.forEach(c => {
				c.message = state.commit!.split.plan?.commits.find(old => old.id === c.id)?.message ?? c.message;
			});
		}
		if (next.pr && state.pr) {
			const { title, body, draft } = state.pr;
			Object.assign(next.pr, { title, body, draft });
		}
	}
	if (!store.redrawAnyway && JSON.stringify(next) === JSON.stringify(state)) {
		return;
	}
	noticeAdded(state, next);
	if (state && (state.root !== next.root || state.branch !== next.branch)) {
		store.newBranch = undefined;
	}
	if (state && state.root !== next.root) {
		store.stashForm = undefined;
		store.tagForm = undefined;
		store.graphSearch = undefined;
	}
	store.redrawAnyway = false;
	store.state = next;
	render();
}

const current = start();
