import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { KomitError } from '../../core/errors';
import { contains, realPath } from '../../core/paths';
import { type GitChange, GitStatus } from '../../git/api';
import { backUpFiles, discardFiles } from '../../git/discard';
import { conflictedPaths } from '../../git/operation';
import { runGit } from '../../git/run';
import { canStashStaged, dropStash, listStashes, type Stash, stashFiles, type StashWhat } from '../../git/stash';
import { unstagedChanges } from '../../git/staging';
import { confirmDiscard } from '../../ui/discard';
import { apply, pop, stash } from '../../ui/stash';
import type { Values } from '../options';
import { note, result } from '../print';
import { session } from '../session';
import { type Desk, plural, Stopped } from './shared';

/** For a command the user can paste. */
const quote = (text: string) => /^[\w./:@{}=+-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;

const isNew = ({ status }: GitChange) => status === GitStatus.Untracked || status === GitStatus.IntentToAdd;

/** Also for a file that was deleted, whose folder may be reached through a link. */
function absolute(from: string, path: string): string {
	const full = isAbsolute(path) ? path : join(realPath(from), path);
	const real = realPath(full);
	return real === full ? join(realPath(dirname(full)), basename(full)) : real;
}

/** `komit discard`. New files stay: outside the editor there is no Trash to rely on. */
export async function discardCommand({ api, repo }: Desk, from: string, paths: string[]): Promise<void> {
	const cwd = repo.rootUri.fsPath;
	const wanted = paths.map(path => ({ path, full: absolute(from, path) }));
	const changes = unstagedChanges(repo);
	for (const { path, full } of wanted) {
		if (!changes.some(c => contains(full, c.uri.fsPath))) {
			throw new KomitError(`${path} has no changes to discard. What is staged is left alone.`);
		}
	}
	const chosen = changes.filter(c => !wanted.length || wanted.some(({ full }) => contains(full, c.uri.fsPath)));
	const edited = chosen.filter(c => !isNew(c));
	const added = chosen.length - edited.length;
	const left = added ? `${plural(added, 'new file')} ${added === 1 ? 'is' : 'are'} left alone. Delete ${added === 1 ? 'it' : 'them'} yourself if you do not need ${added === 1 ? 'it' : 'them'}.` : '';
	if (!edited.length) {
		throw new KomitError(left ? `Only new files here: ${left}` : 'There are no changes to discard.');
	}
	if (!await confirmDiscard(api, repo, edited, [])) {
		throw new Stopped('Nothing was discarded.');
	}

	const names = edited.map(c => relative(cwd, c.uri.fsPath).split(sep).join('/'));
	// Taken now, not when asking: the files may have changed in the meantime.
	const backup = await backUpFiles(api.git.path, cwd);
	await discardFiles(api.git.path, cwd, names);
	await repo.status();
	note(`Discarded the changes in ${names.length === 1 ? names[0] : plural(names.length, 'file')}.${left ? ` ${left}` : ''}`);
	if (backup) {
		const which = names.length > 5 ? ':/' : names.map(name => quote(/[*?[\\]/.test(name) ? `:(top,literal)${name}` : `:/${name}`)).join(' ');
		note(`To bring them back: git restore --source=${backup.slice(0, 12)} -- ${which}`);
	}
}

/** By its number in the list, as git writes it or alone. The latest when left out. */
async function find({ api, repo }: Desk, given = '0'): Promise<Stash> {
	const all = await listStashes(api.git.path, repo.rootUri.fsPath);
	if (!all.length) {
		throw new KomitError('There are no stashes.');
	}
	const number = /^(?:stash@\{)?(\d+)\}?$/.exec(given)?.[1];
	const found = number === undefined ? undefined : all[Number(number)];
	if (!found) {
		throw new KomitError(`There is no stash ${given}. "komit stash list" shows them by number.`);
	}
	return found;
}

async function save(desk: Desk, values: Values): Promise<void> {
	const { api, repo } = desk;
	if (values.untracked && values.staged) {
		throw new KomitError('Use --untracked or --staged, not both.');
	}
	const what: StashWhat = values.untracked ? 'untracked' : values.staged ? 'staged' : 'tracked';
	if (what === 'staged' && !await canStashStaged(api.git.path, repo.rootUri.fsPath)) {
		throw new KomitError('--staged needs Git 2.35 or newer.');
	}
	const added = unstagedChanges(repo).filter(isNew).length;
	await stash(api, repo, what, values.message).catch((error: Error) => {
		throw what === 'tracked' && added ? new KomitError('There are only new files. Add --untracked to stash them too.') : error;
	});
	if (what === 'tracked' && added) {
		note(`${plural(added, 'new file')} stayed. Use --untracked to stash new files too.`);
	}
}

async function list({ api, repo, json }: Desk): Promise<void> {
	const all = await listStashes(api.git.path, repo.rootUri.fsPath);
	if (json) {
		result(JSON.stringify(all.map(({ id, name, branch, time }, number) =>
			({ number, name, branch, date: new Date(time * 1000).toISOString(), commit: id })), null, 2));
	} else if (all.length) {
		result(all.map(({ name, branch, time }, number) =>
			`${number}  ${name.split('\n')[0]}  (${[branch && `on ${branch}`, new Date(time * 1000).toLocaleString()].filter(Boolean).join(', ')})`).join('\n'));
	} else {
		note('There are no stashes.');
	}
}

async function show(desk: Desk, given?: string): Promise<void> {
	const { api, repo, json } = desk;
	const one = await find(desk, given);
	const files = await stashFiles(api.git.path, repo.rootUri.fsPath, one.id);
	if (json) {
		result(JSON.stringify({ name: one.name, branch: one.branch, commit: one.id, files: files.map(({ path, letter }) => ({ path, status: letter })) }, null, 2));
		return;
	}
	note(one.name);
	result(files.map(({ letter, path }) => `${letter}  ${path}`).join('\n'));
	note(`\nTo see what changed: git stash show -p ${one.id.slice(0, 12)}`);
}

async function drop(desk: Desk, given: string | undefined, all: boolean): Promise<void> {
	const { api, repo } = desk;
	const cwd = repo.rootUri.fsPath;
	if (all && given) {
		throw new KomitError('Name one stash or use --all, not both.');
	}
	const first = await find(desk, given);
	const doomed = all ? await listStashes(api.git.path, cwd) : [first];
	const picked = await session().dialogs.ask({
		text: all ? `Drop ${doomed.length === 1 ? 'the only stash' : `all ${doomed.length} stashes`}?` : `Drop the stash "${first.name}"?`,
		detail: 'The changes in it are not in your files.', buttons: ['Drop'],
	});
	if (!picked) {
		throw new Stopped('Nothing was dropped.');
	}
	for (const one of doomed) {
		await dropStash(api.git.path, cwd, one.id);
		note(`Dropped "${one.name}". To bring it back: git stash store -m ${quote(one.subject)} ${one.id.slice(0, 12)}`);
	}
}

/** Its own words, as there is no Conflicts card to point at. */
async function explainConflicts({ api, repo }: Desk, error: Error): Promise<never> {
	const paths = await conflictedPaths(api.git.path, repo.rootUri.fsPath);
	throw paths.length
		? new KomitError(`The stash was applied with conflicts in ${paths.join(', ')}. Resolve them and stage the files with git add. The stash was kept.`)
		: error;
}

/** `komit stash …` */
export async function stashCommand(desk: Desk, action: string | undefined, given: string | undefined, values: Values): Promise<void> {
	const { api, repo } = desk;
	switch (action) {
		case 'list': return list(desk);
		case 'show': return show(desk, given);
		case 'drop': return drop(desk, given, values.all === true);
		case 'apply':
		case 'pop': {
			const conflicted = (await runGit(api.git.path, repo.rootUri.fsPath, ['ls-files', '-u'])).trim();
			if (conflicted) {
				throw new KomitError('Some files still have conflicts. Resolve those first.');
			}
			const { id } = await find(desk, given);
			return (action === 'pop' ? pop : apply)(api, repo, id).catch(error => explainConflicts(desk, error));
		}
		default: return save(desk, values);
	}
}
