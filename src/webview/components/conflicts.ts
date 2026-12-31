import { button, h } from '../dom';
import { act, type CommitState } from '../store';
import { fileIcon, statusLetter } from './file-icon';

const NAMES = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' };

/** Only there while a merge or the like waits for the user, or a stash did not fit. */
export function conflictsCard({ conflicts, operation }: CommitState, busy: boolean): HTMLElement | false {
	if (!operation && !conflicts.length) {
		return false;
	}
	const name = operation && NAMES[operation];
	return h('section', { class: 'card files conflicts', 'aria-label': 'Conflicts' },
		h('div', { class: 'row head' },
			h('h2', { class: 'grow' }, name ? `${name} in progress` : 'Conflicts',
				conflicts.length > 0 && h('span', { class: 'badge' }, String(conflicts.length)))),
		conflicts.length
			? h('ul', { 'data-scroll': 'conflicts' }, conflicts.map(f => h('li', { class: 'row' },
				h('button', {
					type: 'button', class: 'file grow', id: `conflict|${f.path}`, title: `Resolve ${f.folder ? `${f.folder}/` : ''}${f.name}`,
					onclick: () => act({ type: 'openConflict', path: f.path }),
				}, fileIcon(f.name), h('span', { class: 'name' }, f.name), h('span', { class: 'folder' }, f.folder)),
				button('✓', { type: 'resolveConflict', path: f.path }, {
					class: 'icon', disabled: busy, title: 'Mark as resolved', 'aria-label': `Mark ${f.name} as resolved`,
				}),
				statusLetter('!', 'Conflict'))))
			: h('p', { class: 'muted none' }, `All conflicts are resolved. Continue to finish the ${operation}.`),
		operation && h('div', { class: 'row actions' },
			button('Continue', { type: 'continueOperation' }, {
				class: 'primary grow', disabled: busy || conflicts.length > 0, title: conflicts.length ? 'Resolve every file first' : undefined,
			}),
			button('Abort', { type: 'abortOperation' }, { class: 'secondary grow', disabled: busy })));
}
