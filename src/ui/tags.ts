import * as vscode from 'vscode';
import { providerTimeoutMs } from '../core/config';
import { KomitError } from '../core/errors';
import { keys } from '../core/keys';
import { suggestTagMessage } from '../generate/tag-message';
import type { GitAPI, GitRepository } from '../git/api';
import { headCommit } from '../git/staging';
import { createTag, deleteRemoteTag, deleteTag, listTags, pushTag, remoteTags, restoreTag, stateOf, type Tag, tagRemote, tagsStartWork } from '../git/tags';
import { createProvider } from '../providers/create';
import { profileFor } from '../providers/profiles';
import { about, said, showErrorOf } from './announce';
import { exclusively } from './busy';
import { acknowledgeDestination } from './privacy';


function change(repo: GitRepository, work: (cwd: string) => Promise<void>): Promise<void> {
	return exclusively(repo, 'tag', () => work(repo.rootUri.fsPath).finally(() => repo.status()));
}

export function requireRemote(repo: GitRepository): string {
	const remote = tagRemote(repo);
	if (!remote) {
		throw new KomitError('This repository has no remote. Add one first.');
	}
	return remote;
}

async function find(api: GitAPI, cwd: string, name: string): Promise<Tag> {
	const tag = (await listTags(api.git.path, cwd)).find(t => t.name === name);
	if (!tag) {
		throw new KomitError(`There is no tag ${name} here.`);
	}
	return tag;
}

/** At the last commit unless another one is given. */
export function addTag(api: GitAPI, repo: GitRepository, name: string, message: string, commit?: string): Promise<void> {
	return change(repo, async cwd => {
		const at = commit ?? await headCommit(api.git.path, cwd).catch(() => { throw new KomitError('There is no commit to tag yet.'); });
		await createTag(api.git.path, cwd, name.trim(), at, message);
		said(api, repo, `created the tag ${name.trim()} at ${at.slice(0, 7)}`);
	});
}

/** One tag by its name, or all that the remote does not have. Always asks. */
export function pushTags(api: GitAPI, repo: GitRepository, only?: string): Promise<void> {
	return change(repo, async cwd => {
		const remote = requireRemote(repo);
		const tags = only === undefined ? await listTags(api.git.path, cwd) : [await find(api, cwd, only)];
		const there = await remoteTags(api.git.path, cwd, remote);
		const clash = tags.filter(t => stateOf(t, there) === 'different');
		if (only !== undefined && clash.length) {
			throw new KomitError(`${remote} already has another tag called ${only}, and Komit never replaces one. Use another name, or delete it there first.`);
		}
		const waiting = tags.filter(t => stateOf(t, there) === 'missing');
		if (!waiting.length) {
			said(api, repo, only === undefined ? `${remote} has all of your tags` : `${remote} already has ${only}`);
			return;
		}
		const names = waiting.slice(0, 15).map(t => t.name);
		const accept = waiting.length === 1 ? 'Push Tag' : 'Push Tags';
		const picked = await vscode.window.showWarningMessage(
			waiting.length === 1 ? `Push the tag ${names[0]} to ${remote}?` : `Push ${waiting.length} tags to ${remote}?`,
			{
				modal: true,
				detail: [
					...(waiting.length > 1 ? [[...names, ...(waiting.length > names.length ? [`and ${waiting.length - names.length} more`] : [])].join('\n')] : []),
					'Commits that the tags need are sent along. Others can see them from then on.',
					...(await tagsStartWork(cwd) ? ['This repository has workflows that a tag may start, such as a release.'] : []),
					...(clash.length ? [`Left out, because ${remote} has other tags with these names: ${clash.map(t => t.name).join(', ')}`] : []),
				].join('\n\n'),
			}, accept);
		if (picked !== accept) {
			return;
		}
		// Again by name: a tag may have been moved while the dialog was up.
		for (const tag of waiting) {
			if ((await find(api, cwd, tag.name)).id !== tag.id) {
				throw new KomitError(`The tag ${tag.name} changed in the meantime, so it was not pushed. Try again.`);
			}
			await pushTag(repo, remote, tag.name);
		}
		said(api, repo, waiting.length === 1 ? `pushed the tag ${names[0]} to ${remote}` : `pushed ${waiting.length} tags to ${remote}`);
	});
}

/** Only here. What is on the remote stays there. */
export function removeTag(api: GitAPI, repo: GitRepository, name: string): Promise<void> {
	return change(repo, async cwd => {
		const tag = await find(api, cwd, name);
		const accept = 'Delete Tag';
		const picked = await vscode.window.showWarningMessage(`Delete the tag ${name}?`, {
			modal: true, detail: `It points at ${tag.commit.slice(0, 7)}. Only the tag on this computer goes; one on a remote stays.`,
		}, accept);
		if (picked !== accept) {
			return;
		}
		await deleteTag(api.git.path, cwd, tag);
		const undo = 'Undo';
		// Not awaited: it is done, whatever happens to this notification.
		vscode.window.showInformationMessage(about(api, repo, `deleted the tag ${name}. It pointed at ${tag.commit.slice(0, 7)}.`), undo).then(async choice => {
			if (choice === undo) {
				await change(repo, () => restoreTag(api.git.path, cwd, tag));
			}
		}).then(undefined, showErrorOf(api, repo));
	});
}

/** Only on the remote. The tag here stays. */
export function removeRemoteTag(api: GitAPI, repo: GitRepository, name: string): Promise<void> {
	return change(repo, async cwd => {
		const remote = requireRemote(repo);
		if (!(await remoteTags(api.git.path, cwd, remote)).has(name)) {
			throw new KomitError(`${remote} has no tag ${name}.`);
		}
		const accept = `Delete on ${remote}`;
		const picked = await vscode.window.showWarningMessage(`Delete the tag ${name} on ${remote}?`, {
			modal: true, detail: 'It goes for everyone, and a release that was made from it may lose its tag. The tag on this computer stays.',
		}, accept);
		if (picked === accept) {
			await deleteRemoteTag(repo, remote, name);
			said(api, repo, `deleted the tag ${name} on ${remote}`);
		}
	});
}

/** Undefined when the user did not agree to send the commit messages. */
export async function proposeTagMessage(
	context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository, token: vscode.CancellationToken, commit?: string,
): Promise<string | undefined> {
	const profile = profileFor('commit');
	if (!profile) {
		throw new KomitError('Add a provider in the Providers tab first.');
	}
	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
	const language = vscode.workspace.getConfiguration('komit').get<string>('language') ?? 'English';
	return await acknowledgeDestination(context, provider, 'commit messages')
		? suggestTagMessage(api, repo, provider, token, language, commit ?? await headCommit(api.git.path, repo.rootUri.fsPath))
		: undefined;
}
