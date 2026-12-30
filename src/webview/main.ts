import './styles/index.css';
import { startMenus } from './components/menu';
import { render } from './render';
import { flush, send, store, type State } from './store';
import { startTooltips } from './tooltip';
import { noticeAdded } from './views/add-provider';

store.redraw = render;
startTooltips();
startMenus();

window.addEventListener('message', event => {
	if (event.data?.type === 'state') {
		receive(event.data.state as State);
	}
});
window.addEventListener('blur', flush);

function receive(next: State): void {
	const { state, seq } = store;
	// Keep text that is newer here than in this state.
	if (state && next.seq < seq && next.root === state.root) {
		if (next.commit && state.commit) {
			next.commit.message = state.commit.message;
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
	}
	store.redrawAnyway = false;
	store.state = next;
	render();
}

send({ type: 'tab', value: store.tab, seq: 0 });
