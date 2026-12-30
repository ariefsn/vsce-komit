import { ago } from '../ago';
import { repoBar, unavailable } from '../components/common';
import { graphLines, lanesIn, linesBelow } from '../components/graph-lines';
import { startTag, tagsCard } from '../components/tags';
import { button, h, select } from '../dom';
import { act, type State } from '../store';

type Graph = NonNullable<State['graph']>;
type Commit = Graph['commits'][number];
type Tags = NonNullable<State['tags']>;

const KINDS = { head: 'Checked out', branch: 'Branch', remote: 'Remote branch', tag: 'Tag' };
/** What fits next to a message in a narrow panel. The rest is in the details. */
const MAX_LABELS = 2;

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
	const lanes = lanesIn(graph.commits.map(c => c.row));
	return [
		repoBar(state),
		tagsCard(tags, busy),
		h('div', { class: 'row' },
			h('h2', { class: 'grow' }, 'History'),
			select([['all', 'All branches'], ['one', 'This branch']], graph.all ? 'all' : 'one', value => act({ type: 'graphScope', all: value === 'all' }), {
				id: 'graph-scope', class: 'scope', 'aria-label': 'What to show',
			})),
		graph.problem !== undefined && h('p', { class: 'note' }, graph.problem),
		graph.commits.length
			? h('ul', { class: 'graph' }, graph.commits.flatMap(c => row(c, graph, tags, lanes, busy)))
			: !graph.problem && h('p', { class: 'empty' }, graph.loading ? 'Reading the history…' : 'No commits yet.'),
		graph.more && button(graph.loading ? 'Loading…' : 'Load more', { type: 'graphMore' }, { id: 'graph-more', class: 'secondary', disabled: graph.loading }),
	];
}

function row(commit: Commit, graph: Graph, tags: Tags, lanes: number, busy: boolean): HTMLElement[] {
	const { id, subject, author, time, labels, unpushed } = commit;
	const open = graph.open?.id === id;
	const shown = labels.slice(0, MAX_LABELS);
	return [
		h('li', { class: open ? 'commit open' : 'commit' },
			graphLines(commit.row, lanes, unpushed),
			h('button', { type: 'button', class: 'file grow', id: `commit|${id}`, 'aria-expanded': String(open), title: subject, onclick: () => act({ type: 'showCommit', id }) },
				h('span', { class: 'grow' },
					h('span', { class: 'row labels' },
						shown.map(label), labels.length > shown.length && h('span', { class: 'muted small' }, `+${labels.length - shown.length}`),
						h('span', { class: 'name grow' }, subject)),
					h('span', { class: 'muted small name block' }, [unpushed && 'not pushed', author, ago(time)].filter(Boolean).join(' · '))))),
		...(open ? [h('li', { class: 'commit beside-lines' }, linesBelow(commit.row, lanes), details(commit, graph.open!, tags, busy))] : []),
	];
}

const label = ({ kind, name }: Commit['labels'][number]) => h('span', { class: `label l-${kind}`, title: `${KINDS[kind]}: ${name}` }, name);

function details(commit: Commit, open: NonNullable<Graph['open']>, tags: Tags, busy: boolean): HTMLElement {
	const { id, subject, author, time, labels, parents } = commit;
	if (open.message === undefined) {
		return h('p', { class: 'muted grow' }, 'Loading…');
	}
	return h('div', { class: 'grow commit-details' },
		labels.length > MAX_LABELS && h('div', { class: 'all-labels' }, labels.map(label)),
		h('p', { class: 'commit-message' }, open.message),
		h('p', { class: 'muted small' }, `${author} <${open.email}>`, h('br'), new Date(time * 1000).toLocaleString(), h('br'), id.slice(0, 12), parents.length > 1 && ' · merge, compared with its first parent'),
		h('div', { class: 'row' },
			button('Copy SHA', { type: 'copyCommit', id }, { class: 'link' }),
			h('button', { type: 'button', class: 'link', disabled: busy, onclick: () => startTag(tags, { id, subject }) }, 'Create Tag…')),
		open.files?.length
			? h('ul', { class: 'commit-files' }, open.files.map(f => h('li', {}, h('button', {
				type: 'button', class: 'file grow', id: `commit-file|${f.path}`, title: f.from ? `${f.from} → ${f.path}` : f.path,
				onclick: () => act({ type: 'openCommitFile', id, path: f.path }),
			}, h('span', { class: `letter s-${f.letter}` }, f.letter), h('span', { class: f.letter === 'D' ? 'name gone' : 'name' }, f.name), h('span', { class: 'folder' }, f.folder)))),
				open.total > open.files.length && h('li', { class: 'muted small' }, `and ${open.total - open.files.length} more`))
			: h('p', { class: 'muted small' }, 'No files changed.'));
}
