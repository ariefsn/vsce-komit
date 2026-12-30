import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as assert from 'assert';
import * as vscode from 'vscode';
import { Bridge } from '../../agent/bridge';
import { installLauncher, launcherPath } from '../../agent/launcher';
import { AgentService } from '../../agent/service';
import { type KeyStore, useKeys } from '../../core/keys';
import { getGitAPI, type GitAPI, type GitRepository } from '../../git/api';

/** The stand-ins for the model, gh and glab are shell scripts. */
export const supported = process.platform !== 'win32';

/**
 * Sets up a suite where everything but the provider and the dialog is real: the
 * built command, the socket, the Git extension and a repository on disk.
 */
export function useAgent() {
	let dir: string;
	let repoDir: string;
	let home: string;
	let api: GitAPI;
	let repo: GitRepository;
	let bridge: Bridge;
	let asked: { text: string; detail: string; buttons: string[] }[];
	let answer: (buttons: string[]) => Promise<string | undefined>;
	const original = vscode.window.showWarningMessage;
	const oldPath = process.env.PATH;

	const git = (...args: string[]) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
	const script = (path: string, body: string) => {
		writeFileSync(path, `#!/bin/sh\n${body}\n`);
		chmodSync(path, 0o755);
	};
	const change = (name: string, text: string) => {
		writeFileSync(join(repoDir, name), text);
		git('add', name);
	};
	const komit = (args: string[], env: NodeJS.ProcessEnv = {}, input?: string) =>
		new Promise<{ code: number | null; out: string; err: string }>(done => {
			const child = spawn(launcherPath(home), args, { cwd: repoDir, env: { ...process.env, KOMIT_HOME: '', ...env } });
			let out = '';
			let err = '';
			child.stdout.on('data', c => { out += c; });
			child.stderr.on('data', c => { err += c; });
			child.on('close', code => done({ code, out, err }));
			if (input === undefined) {
				child.stdin.end();
			} else {
				child.stdin.write(input);
				// Closing stdin ends an MCP server, so leave it time to answer.
				setTimeout(() => child.stdin.end(), 6000);
			}
		});
	const setting = (key: string, value: unknown) =>
		vscode.workspace.getConfiguration('komit').update(key, value, vscode.ConfigurationTarget.Global);

	suiteSetup(async function () {
		this.timeout(60_000);
		dir = realpathSync(mkdtempSync(join(tmpdir(), 'komit-')));
		repoDir = join(dir, 'repo');
		home = join(dir, 'home');
		mkdirSync(repoDir);
		mkdirSync(join(dir, 'bin'));
		git('init', '-q', '-b', 'main');
		git('config', 'user.name', 'Test');
		git('config', 'user.email', 'test@example.test');
		git('config', 'commit.gpgsign', 'false');
		git('config', 'core.sshCommand', 'false'); // no test may reach a real server
		change('a.txt', 'one\n');
		git('commit', '-q', '-m', 'chore: start');

		script(join(dir, 'model'), `cat > "${dir}/prompt"; printf '%s' "$KOMIT_NESTED" > "${dir}/nested"; sleep "$(cat ${dir}/delay 2>/dev/null || echo 0)"
printf 'feat: add things\\n\\n- One bullet\\n\\nCo-Authored-By: Bot <b@example.test>\\n'`);
		await setting('providers', [{ id: 'fake', label: 'Fake', type: 'cli', command: join(dir, 'model') }]);
		await setting('activeProvider', 'fake');
		await setting('privacyNotice', 'never');

		api = (await getGitAPI())!;
		repo = (await api.openRepository!(vscode.Uri.file(repoDir)))!;
		assert.ok(repo, 'the Git extension opened the repository');

		const memento = { get: () => undefined, update: async () => undefined, keys: () => [] };
		useKeys({ get: async () => undefined } as unknown as KeyStore);
		const context = { globalState: memento, workspaceState: memento } as unknown as vscode.ExtensionContext;
		const service: AgentService = new AgentService(context, () => bridge.id);
		bridge = new Bridge(home, (m, p, t) => service.handle(m, p, t));
		await bridge.start();
		bridge.setRoots([repoDir]);
		installLauncher(home, resolve(__dirname, '../../../dist/agent.js'));
	});

	suiteTeardown(async () => {
		(vscode.window as { showWarningMessage: unknown }).showWarningMessage = original;
		bridge?.dispose();
		for (const key of ['providers', 'activeProvider', 'privacyNotice', 'agent.commit', 'agent.createPr']) {
			await setting(key, undefined);
		}
		rmSync(dir, { recursive: true, force: true });
	});

	setup(async () => {
		asked = [];
		answer = async buttons => buttons[0];
		(vscode.window as { showWarningMessage: unknown }).showWarningMessage =
			async (text: string, options: { detail?: string } | string, ...buttons: string[]) => {
				if (typeof options === 'string' || options === undefined) {
					return undefined; // a plain notification
				}
				asked.push({ text, detail: options.detail ?? '', buttons });
				return answer(buttons);
			};
		await setting('agent.commit', undefined);
		await setting('agent.createPr', undefined);
	});

	teardown(() => {
		process.env.PATH = oldPath;
		rmSync(join(dir, 'delay'), { force: true });
		git('reset', '-q', '--hard');
	});

	const count = () => Number(git('rev-list', '--count', 'HEAD'));
	return {
		git, script, change, komit, setting, count,
		oldPath,
		get dir() { return dir; },
		get repoDir() { return repoDir; },
		get home() { return home; },
		get repo() { return repo; },
		get bridge() { return bridge; },
		/** Every dialog shown in the current test. */
		get asked() { return asked; },
		/** How the user reacts to a dialog. Accepts by default. */
		set answer(react: typeof answer) { answer = react; },
	};
}
