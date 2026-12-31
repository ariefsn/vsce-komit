import { ago } from '../ago';
import { repoBar, unavailable } from '../components/common';
import { commitMessage } from '../components/commit-message';
import { foldButton, indent, viewButton } from '../components/file-group';
import { fileIcon, statusLetter } from '../components/file-icon';
import { fileTree } from '../components/file-tree';
import { graphLines, lanesIn, linesBelow, tallLines } from '../components/graph-lines';
import { startTag, tagsCard } from '../components/tags';
import { button, h, select } from '../dom';
import { act, later, send, store, type State } from '../store';

type Graph = NonNullable<State['graph']>;
type Commit = Graph['commits'][number];
type Tags = NonNullable<State['tags']>;

const KINDS = { head: 'Checked out', branch: 'Branch', remote: 'Remote branch', tag: 'Tag' };
/** What fits next to a message in a narrow panel. The rest is in the details. */
const MAX_LABELS = 2;
/** As many as the extension sends. */
const SEARCH_LIMIT = 200;

export function graphView(state: State) {
	const problem = unavailable(state);
	const { graph, tags } = state;
	if (problem) {
		return [problem];
	}
	if (!graph || !tags) {
		return [repoBar(state), h('p', { class: 'empty' }, 'Reading the history…')];
	}
	const busy = Boolean(state.sync?.busy);
	const searching = graph.search !== '';
	const lanes = lanesIn(graph.commits.flatMap(c => c.row ?? []));
	const more = graph.more && button(graph.loading ? 'Loading…' : 'Load more', { type: 'graphMore' }, { id: 'graph-more', class: 'secondary', disabled: graph.loading });
	const history = graph.commits.length > 0 && h('div', { class: 'history', 'data-scroll': `history-${graph.all ? 'all' : 'one'}${searching ? `-search-${searches}` : ''}` },
		h('ul', { class: 'graph' }, graph.commits.flatMap(c => row(c, graph, tags, lanes, busy))),
		searching && graph.commits.length >= SEARCH_LIMIT && h('p', { class: 'muted small' }, `Only the latest ${SEARCH_LIMIT} are shown.`),
		more);
	loadAhead(history, more, `${state.root}|${graph.all}|${graph.commits.length}`, graph.loading);
	return [
		repoBar(state),
		tagsCard(tags, busy),
		h('div', { class: 'row' },
			h('h2', {}, 'History'),
			searchBox(graph.search),
			select([['all', 'All branches'], ['one', 'This branch']], graph.all ? 'all' : 'one', value => act({ type: 'graphScope', all: value === 'all' }), {
				id: 'graph-scope', class: 'scope', 'aria-label': 'What to show',
			})),
		graph.problem !== undefined && h('p', { class: 'note' }, graph.problem),
		history || (!graph.problem && h('p', { class: 'empty', role: 'status' }, nothing(graph))),
	];
}

function nothing({ search, loading }: Graph): string {
	if (loading) {
		return search ? 'Searching…' : 'Reading the history…';
	}
	return search ? `No commit has “${search.trim()}” in its message, author or SHA.` : 'No commits yet.';
}

/** Another search starts at the top of its results. */
let searches = 0;

function searchBox(answered: string): HTMLElement {
	store.graphSearch ??= answered;
	const ask = (value: string) => {
		store.graphSearch = value;
		const root = store.state?.root;
		later('graph-search', () => {
			searches++;
			send({ type: 'graphSearch', root, value });
		});
	};
	return h('input', {
		id: 'graph-search', type: 'text', class: 'grow', value: store.graphSearch, placeholder: 'Search', 'aria-label': 'Search messages, authors and SHAs',
		title: 'Message, author or SHA', autocomplete: 'off', spellcheck: 'false',
		oninput: (e: Event) => ask((e.target as HTMLInputElement).value),
		onkeydown: (e: KeyboardEvent) => {
			const field = e.target as HTMLInputElement;
			if (e.key === 'Escape' && field.value) {
				field.value = '';
				ask('');
			}
		},
	});
}

let watcher: IntersectionObserver | undefined;
/** What was on screen when more was last asked for, as the panel can be drawn again before the answer. */
let askedAt = '';

/** Loads more shortly before the end comes into sight. */
function loadAhead(list: HTMLElement | false, more: HTMLElement | false, at: string, loading: boolean): void {
	watcher?.disconnect();
	if (!list || !more || loading) {
		return;
	}
	watcher = new IntersectionObserver(entries => {
		if (entries.some(e => e.isIntersecting) && askedAt !== at) {
			askedAt = at;
			act({ type: 'graphMore' });
		}
	}, { root: list, rootMargin: '0px 0px 400px 0px' });
	watcher.observe(more);
}

function row(commit: Commit, graph: Graph, tags: Tags, lanes: number, busy: boolean): HTMLElement[] {
	const { id, subject, author, time, labels, unpushed } = commit;
	const open = graph.open?.id === id;
	const shown = open ? labels : labels.slice(0, MAX_LABELS);
	const lines = commit.row && (open ? tallLines : graphLines)(commit.row, lanes, unpushed);
	return [
		h('li', { class: open ? 'commit open' : 'commit' },
			lines,
			h('button', { type: 'button', class: 'file grow', id: `commit|${id}`, 'aria-expanded': String(open), title: open ? undefined : subject, onclick: () => act({ type: 'showCommit', id }) },
				h('span', { class: 'grow' },
					h('span', { class: open ? 'whole-title' : 'row labels' },
						shown.map(label), labels.length > shown.length && h('span', { class: 'muted small' }, `+${labels.length - shown.length}`),
						h('span', { class: open ? '' : 'name grow' }, subject)),
					h('span', { class: 'muted small name block' }, [unpushed && 'not pushed', author, ago(time)].filter(Boolean).join(' · '))))),
		...(open ? [h('li', { class: 'commit beside-lines' }, commit.row && linesBelow(commit.row, lanes), details(commit, graph.open!, tags, busy))] : []),
	];
}

const label = ({ kind, name }: Commit['labels'][number]) => h('span', { class: `ref l-${kind}`, title: `${KINDS[kind]}: ${name}` }, name);

/** What the row above does not say already. */
function details(commit: Commit, open: NonNullable<Graph['open']>, tags: Tags, busy: boolean): HTMLElement {
	const { id, subject, time, parents } = commit;
	if (open.message === undefined) {
		return h('p', { class: 'muted grow commit-loading' }, 'Loading…');
	}
	const file = (f: NonNullable<typeof open.files>[number], depth: number) => h('li', { class: `row ${indent(depth)}` }, h('button', {
		type: 'button', class: 'file grow', id: `commit-file|${f.path}`, title: f.from ? `${f.from} → ${f.path}` : f.path,
		onclick: () => act({ type: 'openCommitFile', id, path: f.path }),
	},
		fileIcon(f.name), h('span', { class: f.letter === 'D' ? 'name gone' : 'name' }, f.name),
		!open.tree && h('span', { class: 'folder' }, f.folder)),
		statusLetter(f.letter));
	const facts = [new Date(time * 1000).toLocaleString(), id.slice(0, 12), open.email].filter(Boolean).join(' · ');
	return h('div', { class: 'grow card commit-details' },
		h('div', { class: 'commit-about' },
			commitMessage(id, open.message),
			h('p', { class: 'muted small wrap' }, facts, parents.length > 1 && ' · merge, compared with its first parent'),
			h('div', { class: 'row' },
				button('Copy SHA', { type: 'copyCommit', id }, { class: 'link' }),
				h('button', { type: 'button', class: 'link', disabled: busy, onclick: () => startTag(tags, { id, subject }) }, 'Create Tag…'))),
		h('div', { class: 'commit-files' },
			h('div', { class: 'row' },
				h('p', { class: 'muted small grow' }, open.total ? `${open.total} file${open.total === 1 ? '' : 's'}` : 'No files changed'),
				open.tree && open.tree.folders.length > 0 && foldButton('commit-files', `commit|${id}|`, open.tree),
				open.total > 0 && viewButton('commit-files')),
			h('ul', {},
				open.tree ? fileTree(open.tree, `commit|${id}|`, 0, file) : open.files?.map(f => file(f, 0)),
				open.files && open.total > open.files.length && h('li', { class: 'row d0 muted small' }, `and ${open.total - open.files.length} more`))));
}
