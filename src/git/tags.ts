import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KomitError } from '../core/errors';
import type { GitRepository } from './api';
import { changeWithGit, gitError, gitOutput, runGit } from './run';
import { upstreamOf } from './sync';

export interface Tag {
	name: string;
	/** The tag itself, which for one with a message is not the commit. */
	id: string;
	commit: string;
	/** First line of its message. Empty for a lightweight tag. */
	message: string;
	time: number;
}

/** `different` means the remote has the name for something else. */
export type RemoteState = 'same' | 'missing' | 'different';

/** Newest first. */
export async function listTags(gitPath: string, cwd: string): Promise<Tag[]> {
	const out = await runGit(gitPath, cwd, ['for-each-ref', '--sort=-creatordate',
		'--format=%(refname:lstrip=2)%09%(objectname)%09%(*objectname)%09%(creatordate:unix)%09%(objecttype)%09%(contents:subject)', 'refs/tags']);
	return out.split('\n').filter(Boolean).map(line => {
		const [name, id, peeled, time, type, ...message] = line.split('\t');
		return { name, id, commit: peeled || id, time: Number(time), message: type === 'tag' ? message.join(' ') : '' };
	});
}

/** Where tags go: to the remote of the branch, else origin, else the only one there is. */
export function tagRemote(repo: GitRepository): string | undefined {
	const remotes = (repo.state.remotes ?? []).map(r => r.name);
	return [upstreamOf(repo)?.remote, 'origin'].find(r => r !== undefined && remotes.includes(r)) ?? remotes[0];
}

/** Asks the server, by tag name. */
export async function remoteTags(gitPath: string, cwd: string, remote: string): Promise<Map<string, string>> {
	try {
		const out = await changeWithGit(gitPath, cwd, ['ls-remote', '--tags', '--refs', remote]);
		return new Map(out.split('\n').filter(Boolean).map(line => {
			const [id, ref] = line.split('\t');
			return [ref.slice('refs/tags/'.length), id];
		}));
	} catch (error) {
		throw gitError(`Could not ask ${remote} for its tags`, error);
	}
}

export function stateOf(tag: Tag, remote: Map<string, string>): RemoteState {
	const there = remote.get(tag.name);
	return there === undefined ? 'missing' : there === tag.id ? 'same' : 'different';
}

export async function tagNameProblem(gitPath: string, cwd: string, name: string): Promise<string | undefined> {
	if (!name) {
		return 'Enter a name for the tag.';
	}
	const valid = !name.startsWith('-') && await runGit(gitPath, cwd, ['check-ref-format', `refs/tags/${name}`]).then(() => true, () => false);
	if (!valid) {
		return `"${name}" cannot be the name of a tag.`;
	}
	return await runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', `refs/tags/${name}`]).then(() => `There already is a tag ${name}.`, () => undefined);
}

/** With a message it becomes an annotated tag, which keeps who made it and when. */
export async function createTag(gitPath: string, cwd: string, name: string, commit: string, message = ''): Promise<void> {
	const problem = await tagNameProblem(gitPath, cwd, name);
	if (problem) {
		throw new KomitError(problem);
	}
	try {
		await (message.trim()
			// Lines with # are part of the message: nobody saw a comment to leave out.
			? changeWithGit(gitPath, cwd, ['tag', '--annotate', '--cleanup=whitespace', '--file=-', name, commit], message)
			// Signing needs a message, so a lightweight tag cannot follow tag.gpgSign.
			: changeWithGit(gitPath, cwd, ['tag', '--no-sign', name, commit]));
	} catch (error) {
		throw gitError(`Could not create the tag ${name}`, error);
	}
}

/** Removes it here only, and only while it is still the same tag. */
export async function deleteTag(gitPath: string, cwd: string, { name, id }: Tag): Promise<void> {
	try {
		await changeWithGit(gitPath, cwd, ['update-ref', '-d', `refs/tags/${name}`, id]);
	} catch (error) {
		throw gitError(`Could not delete the tag ${name}`, error);
	}
}

/** Undoes `deleteTag`. An empty old value means it must not exist by now. */
export async function restoreTag(gitPath: string, cwd: string, { name, id }: Tag): Promise<void> {
	try {
		await changeWithGit(gitPath, cwd, ['update-ref', `refs/tags/${name}`, id, '0'.repeat(id.length)]);
	} catch (error) {
		throw gitError(`Could not bring the tag ${name} back`, error);
	}
}

/** Sends one tag. Never forces, so a tag that is there already stays as it is. */
export async function pushTag(repo: GitRepository, remote: string, name: string): Promise<void> {
	try {
		await repo.push(remote, `refs/tags/${name}`, false);
	} catch (error) {
		throw /already exists/.test(gitOutput(error))
			? new KomitError(`${remote} already has another tag called ${name}, and Komit never replaces one. Use another name, or delete it there first.`)
			: gitError(`Could not push the tag ${name}`, error);
	}
}

export async function deleteRemoteTag(repo: GitRepository, remote: string, name: string): Promise<void> {
	try {
		await repo.push(remote, `:refs/tags/${name}`, false);
	} catch (error) {
		throw gitError(`Could not delete the tag ${name} on ${remote}`, error);
	}
}

/** Whether pushing a tag may set something off, such as a release. Goes by the files, so it is a hint and no more. */
export async function tagsStartWork(cwd: string): Promise<boolean> {
	const read = (path: string) => readFile(join(cwd, path), 'utf8').catch(() => '');
	if (await read('.gitlab-ci.yml')) {
		return true;
	}
	const names = await readdir(join(cwd, '.github', 'workflows')).catch((): string[] => []);
	const files = await Promise.all(names.filter(n => /\.ya?ml$/.test(n)).map(n => read(join('.github', 'workflows', n))));
	// Triggered by tags by name, or by every push without saying which.
	return files.some(text => /^\s*['"]?tags(-ignore)?['"]?\s*:/m.test(text)
		|| /^['"]?on['"]?\s*:\s*(\[[^\]]*\b(push|create)\b|(push|create)\s*$)/m.test(text)
		|| /^\s+(push|create)\s*:\s*$(?!\n\s+['"]?(branches|paths))/m.test(text));
}
