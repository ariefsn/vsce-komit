import { busyLine, repoBar, unavailable } from '../components/common';
import { providerLine } from '../components/provider-line';
import { button, h, select } from '../dom';
import { act, later, send, store, type PrState, type State } from '../store';

/** Marks buttons that work only once there is a title. */
const NEEDS_TITLE = { 'data-needs-title': true };

export function prView(state: State) {
	const problem = unavailable(state);
	if (problem || !state.pr) {
		return [problem];
	}
	const p = state.pr;
	const { noun } = p;
	const busy = p.generating || p.creating;
	return [
		repoBar(state),
		h('label', { for: 'base' }, 'Merge into'),
		p.bases.length
			? select(p.bases.map(b => [b, b] as const), p.base, value => act({ type: 'base', value }), { id: 'base', disabled: busy })
			: h('p', { class: 'muted none' }, p.loading ? 'Looking for branches…' : 'No other branch to compare against'),
		p.generating
			? busyLine(`Generating ${noun} description…`, { type: 'cancelPr' })
			: button(p.title ? 'Generate again' : 'Generate description', { type: 'generatePr' }, {
				class: p.title ? 'secondary' : 'primary', disabled: busy || !p.base,
			}),
		...textFields(state.root, p, busy),
		...createSection(state.root, p, busy),
		p.url && h('p', { class: 'note' }, button(p.url, { type: 'openUrl' }, { class: 'link wrap' })),
		providerLine(state, 'pr', busy),
	].filter(child => child !== '');
}

function textFields(root: string | undefined, p: PrState, busy: boolean) {
	const typed = (field: 'title' | 'body') => (e: Event) => {
		p[field] = (e.target as HTMLInputElement | HTMLTextAreaElement).value;
		sendText(root, p);
		syncButtons();
	};
	const heading = (id: string, label: string, copy: string, type: 'copyTitle' | 'copyBody') =>
		h('div', { class: 'row heading' }, h('label', { for: id, class: 'grow' }, label),
			button(copy, { type }, { class: 'link', disabled: !p.title, ...NEEDS_TITLE }));
	return [
		heading('title', 'Title', 'Copy title', 'copyTitle'),
		h('input', { id: 'title', type: 'text', value: p.title, disabled: busy, oninput: typed('title') }),
		heading('body', 'Description', 'Copy description', 'copyBody'),
		h('textarea', { id: 'body', rows: '14', value: p.body, disabled: busy, oninput: typed('body') }),
		button('Open in editor', { type: 'openPr' }, { class: 'secondary', disabled: !p.title, ...NEEDS_TITLE }),
	];
}

function createSection(root: string | undefined, p: PrState, busy: boolean) {
	const { noun } = p;
	return [
		h('label', { class: 'check' },
			h('input', {
				id: 'draft', type: 'checkbox', checked: p.draft, disabled: busy || !p.canCreate,
				onchange: (e: Event) => {
					p.draft = (e.target as HTMLInputElement).checked;
					sendText(root, p);
				},
			}),
			'Create as draft'),
		button(p.creating ? `Creating ${noun}…` : `Create ${noun}`, { type: 'createPr' }, {
			class: p.title ? 'primary' : 'secondary', disabled: busy || !p.canCreate || !p.title,
			...(p.canCreate ? NEEDS_TITLE : {}),
		}),
		p.canCreate
			? h('p', { class: 'muted small' }, `On ${p.target}. You confirm before anything is pushed or created.`)
			: !p.loading && h('p', { class: 'note' }, `${p.reason ?? ''} Copy the title and description into the web form instead.`),
	];
}

function sendText(root: string | undefined, { title, body, draft }: PrState): void {
	const seq = ++store.seq;
	later('pr', () => send({ type: 'prText', root, title, body, draft, seq }));
}

/** Typing the first or last letter of a title changes which buttons work, without a redraw. */
function syncButtons(): void {
	for (const el of document.querySelectorAll<HTMLButtonElement>('[data-needs-title]')) {
		el.disabled = !store.state?.pr?.title;
	}
}
