import { gitError } from './commit';
import { KomitError } from './errors';
import { exec, findBinary } from './exec';
import type { GitAPI, GitRepository } from './git/api';
import { runGit } from './git/repository';

export type ForgeKind = 'github' | 'gitlab';

export interface RemoteLocation {
	host: string;
	/** owner/repo, or group/subgroup/repo on GitLab. */
	path: string;
}

/** What the current repository's remote allows. `reason` says why creating is not possible. */
export interface Forge {
	kind?: ForgeKind;
	/** PR on GitHub, MR on GitLab. */
	noun: 'PR' | 'MR';
	remote?: string;
	location?: RemoteLocation;
	/** The gh or glab binary. Only set when creating is possible. */
	cli?: string;
	reason?: string;
}

/** Reads the host and path from an https, ssh or scp-style (git@host:path) remote URL. */
export function parseRemoteUrl(url: string): RemoteLocation | undefined {
	const text = url.trim();
	let host: string;
	let path: string;

	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
		let parsed: URL;
		try {
			parsed = new URL(text);
		} catch {
			return undefined;
		}
		if (!['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol)) {
			return undefined;
		}
		// A web port belongs to the host; an ssh port says nothing about the site.
		host = parsed.protocol.startsWith('http') ? parsed.host : parsed.hostname;
		path = decodeURIComponent(parsed.pathname);
	} else {
		const match = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\\)(.+)$/.exec(text);
		if (!match || match[1].length === 1) { // C:\repo is a Windows path
			return undefined;
		}
		[, host, path] = match;
	}

	path = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
	return host && !host.startsWith('-') && path.includes('/')
		? { host: host.toLowerCase(), path }
		: undefined;
}

const CLI: Record<ForgeKind, string> = { github: 'gh', gitlab: 'glab' };
const NAME: Record<ForgeKind, string> = { github: 'GitHub', gitlab: 'GitLab' };

const nounFor = (kind: ForgeKind) => kind === 'gitlab' ? 'MR' as const : 'PR' as const;

/** Neither CLI may stop to ask something: there is no terminal to answer in. */
const QUIET: NodeJS.ProcessEnv = {
	GH_PROMPT_DISABLED: '1',
	GH_NO_UPDATE_NOTIFIER: '1',
	GLAB_NO_PROMPT: '1',
	GLAB_CHECK_UPDATE: 'false',
	NO_COLOR: '1',
};

function knownKind(host: string): ForgeKind | undefined {
	return host === 'github.com' ? 'github' : host === 'gitlab.com' ? 'gitlab' : undefined;
}

async function loggedIn(cli: string, host: string): Promise<boolean> {
	return (await exec(cli, ['auth', 'status', '--hostname', host], { env: QUIET, timeoutMs: 15_000 })).code === 0;
}

/** The branch's own remote, then origin, then whatever there is. */
async function pickRemote(gitPath: string, cwd: string, branch: string | undefined): Promise<string | undefined> {
	const remotes = (await runGit(gitPath, cwd, ['remote']).catch(() => ''))
		.split('\n').map(r => r.trim()).filter(Boolean);
	const own = branch
		? (await runGit(gitPath, cwd, ['config', '--get', `branch.${branch}.remote`]).catch(() => '')).trim()
		: '';
	return [own, 'origin'].find(r => remotes.includes(r)) ?? remotes[0];
}

/** `git@work:me/repo` uses an alias from ~/.ssh/config; ssh knows the real host. */
async function resolveAlias(host: string): Promise<string> {
	if (host.includes('.')) {
		return host;
	}
	const { code, stdout } = await exec('ssh', ['-G', host], { timeoutMs: 5_000 });
	const real = code === 0 ? /^hostname (\S+)$/m.exec(stdout)?.[1] : undefined;
	return real?.toLowerCase() ?? host;
}

export async function detectForge(api: GitAPI, repo: GitRepository): Promise<Forge> {
	const cwd = repo.rootUri.fsPath;
	const remote = await pickRemote(api.git.path, cwd, repo.state.HEAD?.name);
	if (!remote) {
		return { noun: 'PR', reason: 'This repository has no remote.' };
	}

	const url = await runGit(api.git.path, cwd, ['remote', 'get-url', remote]).catch(() => '');
	const parsed = parseRemoteUrl(url);
	if (!parsed) {
		return { noun: 'PR', remote, reason: `The URL of "${remote}" is not a GitHub or GitLab address.` };
	}
	const location = { ...parsed, host: await resolveAlias(parsed.host) };

	const known = knownKind(location.host);
	if (known) {
		const noun = nounFor(known);
		const cli = await findBinary(CLI[known]);
		if (!cli) {
			return { kind: known, noun, remote, location, reason: `The ${NAME[known]} CLI (${CLI[known]}) is not installed.` };
		}
		if (!await loggedIn(cli, location.host)) {
			return { kind: known, noun, remote, location, reason: `${CLI[known]} is not logged in. Run "${CLI[known]} auth login" in a terminal.` };
		}
		return { kind: known, noun, remote, location, cli };
	}

	// A self-hosted server does not say what it runs, but the CLI that is logged
	// in to it does.
	for (const kind of ['gitlab', 'github'] as const) {
		const cli = await findBinary(CLI[kind]);
		if (cli && await loggedIn(cli, location.host)) {
			return { kind, noun: nounFor(kind), remote, location, cli };
		}
	}
	return { noun: 'PR', remote, location, reason: `Neither gh nor glab is logged in to ${location.host}.` };
}

export interface PrRequest {
	title: string;
	body: string;
	base: string;
	draft: boolean;
}

/** Everything the confirmation has to show before anything leaves the machine. */
export interface PrPlan extends PrRequest {
	forge: Forge & Required<Pick<Forge, 'kind' | 'remote' | 'location' | 'cli'>>;
	head: string;
	headCommit: string;
	needsPush: boolean;
	/** Commits the push would upload. Undefined when the remote's state is unknown locally. */
	unpushed?: number;
	/** URL of an open PR for this branch, in which case nothing is created. */
	existing?: string;
}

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

/** Both CLIs accept the full address, which keeps self-hosted servers unambiguous. */
function repoArg({ kind, location }: PrPlan['forge']): string {
	return kind === 'github' ? `${location.host}/${location.path}` : `https://${location.host}/${location.path}`;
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

/** The body goes in over stdin or as a single argument, never through a shell. */
export function createArgs(plan: Pick<PrPlan, 'forge' | 'title' | 'body' | 'base' | 'head' | 'draft'>): { args: string[]; input?: string } {
	const { forge, title, body, base, head, draft } = plan;
	if (forge.kind === 'github') {
		return {
			args: [
				'pr', 'create', '--repo', repoArg(forge), `--head=${head}`, `--base=${base}`,
				`--title=${title}`, '--body-file=-', ...(draft ? ['--draft'] : []),
			],
			input: body,
		};
	}
	return {
		args: [
			'mr', 'create', '--repo', repoArg(forge), `--source-branch=${head}`, `--target-branch=${base}`,
			`--title=${title}`, `--description=${body || ' '}`, ...(draft ? ['--draft'] : []), '--yes',
		],
	};
}

/** Pushes when needed, then opens the PR. Call only after the user has agreed to the plan. */
export async function createPr(api: GitAPI, repo: GitRepository, plan: PrPlan): Promise<string> {
	const cwd = repo.rootUri.fsPath;
	const now = (await runGit(api.git.path, cwd, ['rev-parse', 'HEAD'])).trim();
	const branch = (await runGit(api.git.path, cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim();
	if (now !== plan.headCommit || branch !== plan.head) {
		throw new KomitError('The branch changed while the confirmation was open. Nothing was pushed or created; try again.');
	}

	if (plan.needsPush) {
		try {
			await repo.push(plan.forge.remote, plan.head, true);
		} catch (error) {
			throw gitError(`Could not push ${plan.head}, so no ${plan.forge.noun} was created`, error);
		}
	}

	const { args, input } = createArgs(plan);
	const { code, stdout, stderr } = await exec(plan.forge.cli, args, { cwd, input, env: QUIET });
	const url = /https?:\/\/\S+\/(?:pull|merge_requests)\/\d+/.exec(stdout)?.[0]
		?? /https?:\/\/\S+\/(?:pull|merge_requests)\/\d+/.exec(stderr)?.[0];
	if (code !== 0) {
		throw cliError(plan.forge, stderr || stdout);
	}
	if (!url) {
		throw new KomitError(`${CLI[plan.forge.kind]} finished without returning a link.`, [], `${stdout}\n${stderr}`.trim());
	}
	return url;
}

function cliError(forge: PrPlan['forge'], text: string): KomitError {
	const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
	return new KomitError(`${CLI[forge.kind]} failed: ${lines[0] ?? 'no details given'}`, [], lines.length > 1 ? text.trim() : undefined);
}
