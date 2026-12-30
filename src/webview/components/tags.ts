import { ago } from '../ago';
import { button, chevron, h, iconButton } from '../dom';
import { act, closedByDefault, isOpened, store, toggle, type State } from '../store';
import { busyLine } from './common';

type Tags = NonNullable<State['tags']>;
type Tag = Tags['list'][number];

const PUSH = 'M8 13V4M4.5 7.5L8 4l3.5 3.5M3 2h10';
const DELETE = 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9M7 7v4M9 7v4';
const CLOUD = 'M5 12h6.5a2.5 2.5 0 0 0 .3-5A4 4 0 0 0 4.2 7.5A2.3 2.3 0 0 0 5 12zM6.5 8l3 3M9.5 8l-3 3';

const STATES = {
	same: ['On the remote', 'pushed'], missing: ['Only on this computer', 'not pushed'],
	different: ['The remote has another tag with this name', 'differs'], elsewhere: ['Only on the remote', 'remote only'],
} as const;

/** Opens the form, for a commit of the graph or for the last one. */
export function startTag(tags: Tags, commit?: { id: string; subject: string }): void {
	store.tagForm = { name: '', message: '', commit, seen: tags.proposal?.id ?? 0 };
	store.redraw();
	document.getElementById('tag-name')?.focus();
	document.getElementById('tag-name')?.scrollIntoView({ block: 'nearest' });
}

export function tagsCard(tags: Tags, busy: boolean): HTMLElement {
	const key = `${store.state?.root}|tags`;
	const open = isOpened(key);
	const { list, remote, asking, problem, waiting } = tags;
	return h('section', { class: 'card files tags', 'aria-label': 'Tags' },
		h('div', { class: 'row head' },
			h('h2', { class: 'grow' }, h('button', {
				type: 'button', class: 'toggle', id: key, 'aria-expanded': String(open),
				onclick: () => {
					// Goes over the network, so only once somebody looks.
					if (!open && remote) {
						act({ type: 'askTags' });
					}
					toggle(closedByDefault(key));
				},
			}, chevron(open), 'Tags', h('span', { class: 'badge' }, String(tags.total)))),
			open && remote && button(asking ? 'Checking…' : 'Check', { type: 'askTags' }, { class: 'link', disabled: asking, title: `Asks ${remote} which tags it has` }),
			!store.tagForm && h('button', { type: 'button', class: 'link', id: 'tag-start', disabled: busy, onclick: () => startTag(tags) }, 'Create Tag')),
		tagForm(tags, busy),
		open && problem !== undefined && h('p', { class: 'note tag-note' }, problem),
		open && (list.length
			? h('ul', { 'data-scroll': 'tags' }, list.map(t => row(t, remote, busy)),
				tags.more > 0 && h('li', { class: 'muted none' }, `and ${tags.more} more`))
			: h('p', { class: 'muted none' }, 'No tags yet')),
		open && Boolean(waiting) && h('div', { class: 'row actions' },
			button(`Push Tags (${waiting})`, { type: 'pushAllTags' }, { class: 'secondary grow', disabled: busy, title: `Sends all tags that ${remote} does not have, after asking` })));
}

function row({ name, commit, message, time, state }: Tag, remote: string | undefined, busy: boolean): HTMLElement {
	const [explained, short] = state ? STATES[state] : [undefined, undefined];
	const facts = [short, commit.slice(0, 7), time ? ago(time) : ''].filter(Boolean).join(' · ');
	return h('li', { class: 'row' },
		h('span', { class: 'grow tag-text', title: [name, message, explained].filter(Boolean).join('\n') },
			h('span', { class: 'name block' }, name, message && h('span', { class: 'muted' }, `  ${message}`)),
			h('span', { class: `small name block ${state === 'different' ? 'warn' : 'muted'}` }, facts)),
		state !== 'elsewhere' && state !== 'same' && remote && iconButton(`Push to ${remote}`, PUSH, () => act({ type: 'pushTag', name }), {
			disabled: busy || state === 'different', 'aria-label': `Push ${name}`,
		}),
		(state === 'same' || state === 'different' || state === 'elsewhere') && iconButton(`Delete on ${remote}`, CLOUD, () => act({ type: 'deleteRemoteTag', name }), {
			disabled: busy, 'aria-label': `Delete ${name} on ${remote}`,
		}),
		state !== 'elsewhere' && iconButton('Delete here', DELETE, () => act({ type: 'deleteTag', name }), { disabled: busy, 'aria-label': `Delete ${name} here` }));
}

function tagForm(tags: Tags, busy: boolean): HTMLElement | false {
	const form = store.tagForm;
	if (!form) {
		return false;
	}
	const { proposal, proposing } = tags;
	if (proposal && proposal.id > form.seen) {
		Object.assign(form, { message: proposal.name, seen: proposal.id });
	}
	const close = () => {
		store.tagForm = undefined;
		store.redraw();
		document.getElementById('tag-start')?.focus();
	};
	const id = form.commit?.id;
	const create = () => {
		if (form.name.trim()) {
			act({ type: 'createTag', name: form.name.trim(), message: form.message, id });
			close();
		}
	};
	const keys = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			close();
		} else if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey)) {
			// Closing moves focus to a button, which this same key press would then click.
			e.preventDefault();
			create();
		}
	};
	return h('div', { class: 'field stash-form', onkeydown: keys },
		h('p', { class: 'muted small ellipsis' }, form.commit ? `At ${form.commit.id.slice(0, 7)} ${form.commit.subject}` : 'At the last commit'),
		h('label', { for: 'tag-name' }, 'Name'),
		h('input', {
			id: 'tag-name', type: 'text', value: form.name, autocomplete: 'off', placeholder: 'v1.0.0',
			oninput: (e: Event) => {
				form.name = (e.target as HTMLInputElement).value;
				(document.getElementById('tag-create') as HTMLButtonElement).disabled = busy || !form.name.trim();
			},
		}),
		h('label', { for: 'tag-message' }, 'Message (optional)'),
		h('textarea', {
			id: 'tag-message', rows: '4', value: form.message, disabled: proposing, placeholder: 'With one, the tag also keeps who made it and when',
			oninput: (e: Event) => { form.message = (e.target as HTMLTextAreaElement).value; },
		}),
		proposing
			? busyLine('Writing a message…', { type: 'cancelTagMessage' })
			: h('div', { class: 'row' },
				h('button', { type: 'button', id: 'tag-create', class: 'primary grow', disabled: busy || !form.name.trim(), onclick: create }, 'Create Tag'),
				button('Generate', { type: 'proposeTagMessage', id }, { class: 'secondary', disabled: busy, title: 'Writes the message from the commits since the tag before' }),
				h('button', { type: 'button', class: 'link', onclick: close }, 'Cancel')));
}
