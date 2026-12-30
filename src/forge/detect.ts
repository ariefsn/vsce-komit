import { exec, findBinary } from '../core/exec';
import type { GitAPI, GitRepository } from '../git/api';
import { runGit } from '../git/run';
import { CLI, loggedIn, NAME, nounFor } from './cli';
import { parseRemoteUrl } from './remote-url';
import type { Forge, ForgeKind } from './types';

function knownKind(host: string): ForgeKind | undefined {
	return host === 'github.com' ? 'github' : host === 'gitlab.com' ? 'gitlab' : undefined;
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
