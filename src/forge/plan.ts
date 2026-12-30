import { KomitError } from '../core/errors';
import { exec } from '../core/exec';
import type { GitAPI, GitRepository } from '../git/api';
import { runGit } from '../git/run';
import { cliError, QUIET, repoArg } from './cli';
import { detectForge } from './detect';
import type { ForgeKind, PrPlan, PrRequest } from './types';

export async function planPr(api: GitAPI, repo: GitRepository, request: PrRequest): Promise<PrPlan> {
	const cwd = repo.rootUri.fsPath;
	const git = (...args: string[]) => runGit(api.git.path, cwd, args);

	const title = request.title.trim();
	if (!title) {
		throw new KomitError('The title is empty.');
	}

	// Read from git, not repo.state, which can trail behind a commit made outside the editor.
	const head = (await git('symbolic-ref', '--short', '-q', 'HEAD').catch(() => '')).trim();
	if (!head) {
		throw new KomitError('No branch is checked out, so there is nothing to open a pull request from.');
	}

	const forge = await detectForge(api, repo);
	if (!forge.cli || !forge.kind || !forge.remote || !forge.location) {
		throw new KomitError(`Cannot create the ${forge.noun}: ${forge.reason ?? 'unknown host.'} Copy the title and description into the web form instead.`);
	}

	const remotes = (await git('remote')).split('\n').map(r => r.trim()).filter(Boolean);
	const base = baseOnRemote(request.base, remotes, forge.remote);
	if (base === head) {
		throw new KomitError(`${head} is both the source and the target branch.`);
	}

	const headCommit = (await git('rev-parse', 'HEAD')).trim();
	const { needsPush, unpushed } = await pushState(git, forge.remote, head, headCommit);

	const ready = forge as PrPlan['forge'];
	return {
		title,
		body: request.body.trim(),
		base,
		draft: request.draft,
		forge: ready,
		head,
		headCommit,
		needsPush,
		unpushed,
		existing: await openPr(ready, cwd, head),
	};
}

/** `origin/main` is how git names the base locally; the server only knows `main`. */
export function baseOnRemote(base: string, remotes: string[], remote: string): string {
	const owner = remotes
		.filter(r => base.startsWith(`${r}/`))
		.sort((a, b) => b.length - a.length)[0];
	if (!owner) {
		return base;
	}
	if (owner !== remote) {
		throw new KomitError(`${base} is on "${owner}" but this branch goes to "${remote}". Komit cannot open a pull request from a fork yet.`);
	}
	return base.slice(owner.length + 1);
}

type Git = (...args: string[]) => Promise<string>;

/** Asks the server, because the local copy of a remote branch may be out of date or already deleted there. */
async function pushState(git: Git, remote: string, head: string, commit: string) {
	const listed = await git('ls-remote', '--heads', remote, `refs/heads/${head}`).catch(() => undefined);
	const sha = listed === undefined
		? (await git('rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${head}`).catch(() => '')).trim()
		: listed.trim().split(/\s/)[0];

	if (sha === commit) {
		return { needsPush: false, unpushed: 0 };
	}
	const range = sha ? [`${sha}..HEAD`] : ['HEAD', '--not', `--remotes=${remote}`];
	const count = await git('rev-list', '--count', ...range).catch(() => '');
	return { needsPush: true, unpushed: count ? Number(count.trim()) : undefined };
}

async function openPr(forge: PrPlan['forge'], cwd: string, head: string): Promise<string | undefined> {
	const args = forge.kind === 'github'
		? ['pr', 'list', '--repo', repoArg(forge), '--head', head, '--state', 'open', '--json', 'url,isCrossRepository']
		: ['mr', 'list', '--repo', repoArg(forge), '--source-branch', head, '--output', 'json'];
	const { code, stdout, stderr } = await exec(forge.cli, args, { cwd, env: QUIET });
	if (code !== 0) {
		throw cliError(forge, stderr || stdout);
	}
	return parseOpenPr(forge.kind, stdout);
}

export function parseOpenPr(kind: ForgeKind, json: string): string | undefined {
	let list: unknown;
	try {
		list = JSON.parse(json || '[]');
	} catch {
		return undefined;
	}
	if (!Array.isArray(list)) {
		return undefined;
	}
	if (kind === 'github') {
		// A fork can have a branch of the same name; that is somebody else's PR.
		return list.find(pr => !pr.isCrossRepository)?.url;
	}
	return list.find(mr => mr.source_project_id === mr.target_project_id)?.web_url;
}
