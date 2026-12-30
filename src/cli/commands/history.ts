import { KomitError } from '../../core/errors';
import { readGraph, readLabels, unpushed } from '../../git/graph';
import { runGit } from '../../git/run';
import { headCommit } from '../../git/staging';
import { deleteTag, listTags, remoteTags, stateOf, type Tag } from '../../git/tags';
import { addTag, pushTags, removeRemoteTag, requireRemote } from '../../ui/tags';
import type { Values } from '../options';
import { note, printable, result } from '../print';
import { session } from '../session';
import { type Desk, Stopped } from './shared';

const DEFAULT_COUNT = 30;
const MAX_COUNT = 5000;

/** Colors for a person's terminal. The text is made harmless first, so the only codes in it are these. */
const colored = () => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code: number, text: string) => colored() ? `\x1b[${code}m${printable(text)}\x1b[0m` : printable(text);

/** `komit graph`. Git draws the lines, as nobody does it better in plain text. */
export async function graphCommand({ api, repo, json }: Desk, all: boolean, count: string | undefined): Promise<void> {
	const limit = count === undefined ? DEFAULT_COUNT : Number(count);
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_COUNT) {
		throw new KomitError(`--limit takes a whole number from 1 to ${MAX_COUNT}.`);
	}
	const cwd = repo.rootUri.fsPath;
	const { path } = api.git;
	const [{ commits, more }, labels, waiting] = await Promise.all([readGraph(path, cwd, all, limit), readLabels(path, cwd), unpushed(path, cwd, all)]);
	if (json) {
		result(JSON.stringify(commits.map(({ id, parents, author, time, subject }) => ({
			commit: id, parents, author, date: new Date(time * 1000).toISOString(), subject, refs: (labels.get(id) ?? []).map(l => l.name), pushed: !waiting.has(id),
		})), null, 2));
		return;
	}
	if (!commits.length) {
		note('There are no commits yet.');
		return;
	}
	const lines = await runGit(path, cwd, ['log', '--graph', '--topo-order', '--no-show-signature', '--no-color', `--max-count=${limit}`,
		'--format=%x1f%H%x1f%ar%x1f%an%x1f%s', ...(all ? ['--branches', '--remotes', '--tags'] : []), 'HEAD', '--']);
	process.stdout.write(`${lines.trimEnd().split('\n').map(line => {
		const [drawing, id, ago, author, ...subject] = line.split('\x1f');
		if (!id) {
			return printable(drawing);
		}
		const names = (labels.get(id) ?? []).map(({ kind, name }) => paint(kind === 'tag' ? 32 : kind === 'remote' ? 35 : kind === 'head' ? 36 : 34, `[${name}]`));
		return [`${printable(drawing)}${paint(33, id.slice(0, 7))}`, ...(waiting.has(id) ? ['↑'] : []), ...names, printable(subject.join(' ')), paint(90, `(${author}, ${ago})`)].join(' ');
	}).join('\n')}\n`);
	if (more || waiting.size) {
		note([more && `Older commits are left out. Use --limit to see more.`, waiting.size && '↑ is on no remote yet.'].filter(Boolean).join('\n'));
	}
}

const EXPLAINED = { same: 'pushed', missing: 'not pushed', different: 'the remote has another tag with this name' };

async function list({ api, repo, json }: Desk, ask: boolean): Promise<void> {
	const cwd = repo.rootUri.fsPath;
	const tags = await listTags(api.git.path, cwd);
	const there = ask ? await remoteTags(api.git.path, cwd, requireRemote(repo)) : undefined;
	const elsewhere = [...there?.keys() ?? []].filter(name => !tags.some(t => t.name === name));
	if (json) {
		result(JSON.stringify([
			...tags.map(t => ({ name: t.name, commit: t.commit, message: t.message, date: new Date(t.time * 1000).toISOString(), ...(there ? { remote: stateOf(t, there) } : {}) })),
			...elsewhere.map(name => ({ name, remote: 'only' })),
		], null, 2));
		return;
	}
	if (!tags.length && !elsewhere.length) {
		note('There are no tags.');
		return;
	}
	const width = Math.max(...tags.map(t => t.name.length), ...elsewhere.map(n => n.length)) + 2;
	result([
		...tags.map(t => `${t.name.padEnd(width)}${t.commit.slice(0, 7)}  ${[there && `(${EXPLAINED[stateOf(t, there)]})`, t.message].filter(Boolean).join('  ')}`.trimEnd()),
		...elsewhere.map(name => `${name.padEnd(width)}(only on the remote)`),
	].join('\n'));
}

async function remove(desk: Desk, name: string, onRemote: boolean): Promise<void> {
	const { api, repo } = desk;
	if (onRemote) {
		await removeRemoteTag(api, repo, name);
		stopIfDeclined('Nothing was deleted.');
		return;
	}
	const cwd = repo.rootUri.fsPath;
	const tag: Tag | undefined = (await listTags(api.git.path, cwd)).find(t => t.name === name);
	if (!tag) {
		throw new KomitError(`There is no tag ${name} here. To delete it on the remote, add --remote.`);
	}
	const picked = await session().dialogs.ask({
		text: `Delete the tag ${name}?`, detail: `It points at ${tag.commit.slice(0, 7)}. Only the tag on this computer goes; one on a remote stays.`, buttons: ['Delete Tag'],
	});
	if (!picked) {
		throw new Stopped('Nothing was deleted.');
	}
	await deleteTag(api.git.path, cwd, tag);
	// By its own id, so that one with a message comes back whole.
	note(`Deleted ${name}. To bring it back: git update-ref refs/tags/${/^[\w./-]+$/.test(name) ? name : `'${name.replace(/'/g, `'\\''`)}'`} ${tag.id}`);
}

function stopIfDeclined(what: string): void {
	if (session().declined) {
		throw new Stopped(what);
	}
}

/** `komit tag …` */
export async function tagCommand(desk: Desk, action: string | undefined, name: string | undefined, values: Values): Promise<void> {
	const { api, repo } = desk;
	switch (action) {
		case 'list': return list(desk, values.remote === true);
		case 'delete': return remove(desk, name!, values.remote === true);
		case 'push':
			if (Boolean(name) === Boolean(values.all)) {
				throw new KomitError('Say which tag to push, or use --all for every tag the remote does not have.');
			}
			await pushTags(api, repo, name);
			return stopIfDeclined('Nothing was pushed.');
	}
	if (!name) {
		if (values.message !== undefined || values.at !== undefined) {
			throw new KomitError('Give the tag a name, such as "komit tag v1.0.0".');
		}
		return list(desk, false);
	}
	const at = values.at === undefined ? await headCommit(api.git.path, repo.rootUri.fsPath).catch(() => { throw new KomitError('There is no commit to tag yet.'); })
		: (await runGit(api.git.path, repo.rootUri.fsPath, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${values.at}^{commit}`])
			.catch(() => { throw new KomitError(`There is no commit ${values.at}.`); })).trim();
	await addTag(api, repo, name, values.message ?? '', at);
	note(`It is only on this computer. To share it: komit tag push ${name}`);
}
