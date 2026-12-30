import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as assert from 'assert';
import * as vscode from 'vscode';
import { getGitAPI, type GitAPI, type GitRepository } from '../../git/api';

type Dialog = 'showWarningMessage' | 'showErrorMessage' | 'showInformationMessage';

/** A repository on disk with one commit, opened by the real Git extension. */
export async function openTestRepository() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'komit-git-')));
	const cwd = join(dir, 'repo');
	mkdirSync(cwd);
	const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	const write = (name: string, text: string) => writeFileSync(join(cwd, name), text);
	const stage = (name: string, text: string) => {
		write(name, text);
		git('add', name);
	};
	git('init', '-q', '-b', 'main');
	git('config', 'user.name', 'Test');
	git('config', 'user.email', 'test@example.test');
	git('config', 'commit.gpgsign', 'false');
	git('config', 'core.hooksPath', '.git/hooks'); // not whatever this machine has set globally
	git('config', 'core.sshCommand', 'false'); // no test may reach a real server
	stage('a.txt', 'one\n');
	git('commit', '-q', '-m', 'chore: start');

	const api: GitAPI = (await getGitAPI())!;
	const repo: GitRepository = (await api.openRepository!(vscode.Uri.file(cwd)))!;
	assert.ok(repo, 'the Git extension opened the repository');

	const originals = { showWarningMessage: vscode.window.showWarningMessage, showErrorMessage: vscode.window.showErrorMessage, showInformationMessage: vscode.window.showInformationMessage };
	return {
		api, repo, cwd, git, write, stage,
		subject: () => git('log', '-1', '--format=%s'),
		count: () => Number(git('rev-list', '--count', 'HEAD')),
		hook(name: string, body: string) {
			const path = join(cwd, '.git', 'hooks', name);
			mkdirSync(join(cwd, '.git', 'hooks'), { recursive: true });
			writeFileSync(path, body);
			chmodSync(path, 0o755);
		},
		/** A bare repository next to this one, as its origin, and a second clone to push from. */
		addRemote() {
			const bare = join(dir, 'origin.git');
			const other = join(dir, 'other');
			execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
			git('remote', 'add', 'origin', bare);
			git('push', '-q', '-u', 'origin', 'main');
			execFileSync('git', ['clone', '-q', bare, other]);
			const elsewhere = (...args: string[]) => execFileSync('git', [
				'-c', 'user.name=Other', '-c', 'user.email=o@example.test', '-c', 'commit.gpgsign=false', ...args,
			], { cwd: other, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
			return {
				/** Somebody else commits a file and pushes it. */
				commit(name: string, text: string, branch = 'main') {
					elsewhere('fetch', '-q');
					elsewhere('checkout', '-q', '-B', branch, elsewhere('branch', '-r', '--list', `origin/${branch}`) ? `origin/${branch}` : 'origin/main');
					writeFileSync(join(other, name), text);
					elsewhere('add', name);
					elsewhere('commit', '-q', '-m', `their ${name}`);
					elsewhere('push', '-q', 'origin', branch);
				},
				head: (branch = 'main') => execFileSync('git', ['--git-dir', bare, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`], { encoding: 'utf8' }).trim(),
				has(branch: string) {
					return execFileSync('git', ['--git-dir', bare, 'branch', '--list', branch], { encoding: 'utf8' }).trim() !== '';
				},
			};
		},
		removeHooks: () => rmSync(join(cwd, '.git', 'hooks'), { recursive: true, force: true }),
		/** Answers the next dialogs of this kind, and returns what they said. */
		answer(dialog: Dialog, react: (buttons: string[]) => string | undefined | Promise<string | undefined>): string[] {
			const shown: string[] = [];
			(vscode.window as unknown as Record<Dialog, unknown>)[dialog] = async (text: string, ...rest: unknown[]) => {
				shown.push(text);
				return react(rest.filter((r): r is string => typeof r === 'string'));
			};
			return shown;
		},
		restoreDialogs: () => { Object.assign(vscode.window, originals); },
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
}

export type TestRepository = Awaited<ReturnType<typeof openTestRepository>>;

export async function until(done: () => boolean, what = 'It'): Promise<void> {
	for (const end = Date.now() + 8000; !done(); await new Promise(resolve => setTimeout(resolve, 40))) {
		assert.ok(Date.now() < end, `${what} did not happen in time`);
	}
}
