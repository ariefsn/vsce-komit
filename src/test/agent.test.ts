import * as assert from 'assert';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as vscode from 'vscode';
import { Bridge } from '../agent/bridge';
import { call, readEndpoints, send } from '../agent/client';
import { installLauncher, launcherPath } from '../agent/launcher';
import { AgentService } from '../agent/service';
import { getGitAPI, type GitAPI, type GitRepository } from '../git/api';

/**
 * Everything but the provider and the dialog is real: the built command, the
 * socket, the Git extension and a repository on disk.
 */
suite('agents', function () {
	if (process.platform === 'win32') {
		return; // The stand-ins below are shell scripts.
	}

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
		const context = { secrets: { get: async () => undefined }, globalState: memento, workspaceState: memento } as unknown as vscode.ExtensionContext;
		const service: AgentService = new AgentService(context, () => bridge.id);
		bridge = new Bridge(home, (m, p, t) => service.handle(m, p, t));
		await bridge.start();
		bridge.setRoots([repoDir]);
		installLauncher(home, resolve(__dirname, '../../dist/agent.js'));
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

	test('the socket and its description are private to the user', () => {
		assert.strictEqual(statSync(join(home, 'run')).mode & 0o777, 0o700);
		assert.strictEqual(statSync(join(home, 'run', `${bridge.id}.json`)).mode & 0o777, 0o600);
	});

	test('komit commit writes a message, asks, and commits it', async () => {
		change('b.txt', 'two\n');
		const { code, out, err } = await komit(['commit']);
		assert.strictEqual(code, 0, err);
		assert.match(out, /^Committed [0-9a-f]{7} on main/);
		assert.strictEqual(git('log', '-1', '--format=%B'), 'feat: add things\n\n- One bullet');
		assert.strictEqual(asked.length, 1);
		assert.match(asked[0].detail, /Branch: main\nStaged: 1 file\n\nfeat: add things/);
		assert.strictEqual(execFileSync('cat', [join(dir, 'nested')], { encoding: 'utf8' }), '1');
	});

	test('declining leaves everything as it was', async () => {
		change('c.txt', 'x\n');
		const before = count();
		answer = async () => undefined;
		const { code, err } = await komit(['commit']);
		assert.strictEqual(code, 1);
		assert.match(err, /declined/);
		assert.strictEqual(count(), before);
		assert.strictEqual(git('diff', '--cached', '--name-only'), 'c.txt');
	});

	test('refuses a draft when something else has been staged since', async () => {
		change('d.txt', 'x\n');
		const before = count();
		const { draftId } = await call(home, 'generateCommit', { path: repoDir });
		change('secret.txt', 'x\n');
		await assert.rejects(call(home, 'commit', { draftId }), /not the ones this message was written for/);
		assert.strictEqual(asked.length, 0);
		assert.strictEqual(count(), before);
	});

	test('refuses when the staged changes move while the dialog is open', async () => {
		change('d.txt', 'x\n');
		const before = count();
		const { draftId } = await call(home, 'generateCommit', { path: repoDir });
		answer = async buttons => {
			change('late.txt', 'x\n');
			return buttons[0];
		};
		await assert.rejects(call(home, 'commit', { draftId }), /not the ones/);
		assert.strictEqual(count(), before);
	});

	test('a click after the agent has gone does nothing', async () => {
		change('e.txt', 'x\n');
		const before = count();
		const { draftId } = await call(home, 'generateCommit', { path: repoDir });
		const abort = new AbortController();
		let clicked!: () => void;
		const click = new Promise<void>(r => { clicked = r; });
		answer = async buttons => {
			abort.abort();
			await click;
			return buttons[0];
		};
		await assert.rejects(call(home, 'commit', { draftId }, abort.signal), /Cancelled/);
		await new Promise(r => setTimeout(r, 200));
		clicked();
		await new Promise(r => setTimeout(r, 800));
		assert.strictEqual(count(), before);
	});

	test('commits an edited message without the credit the agent added', async () => {
		change('f.txt', 'x\n');
		const { draftId } = await call(home, 'generateCommit', { path: repoDir, hint: 'because of f' });
		assert.match(execFileSync('cat', [join(dir, 'prompt')], { encoding: 'utf8' }), /because of f/);
		const done = await call(home, 'commit', { draftId, message: 'fix: edited\n\nCo-Authored-By: Claude <c@example.test>' });
		assert.strictEqual(git('log', '-1', '--format=%B'), 'fix: edited');
		assert.match(done.note ?? '', /do not amend/);
		await assert.rejects(call(home, 'commit', { draftId }), /no commit draft/);
	});

	test('the permission setting is obeyed', async () => {
		change('g.txt', 'x\n');
		const before = count();
		const { draftId } = await call(home, 'generateCommit', { path: repoDir });
		await setting('agent.commit', 'never');
		await assert.rejects(call(home, 'commit', { draftId }), /turned off/);
		assert.strictEqual(count(), before);
		await setting('agent.commit', 'allow');
		await call(home, 'commit', { draftId });
		assert.strictEqual(count(), before + 1);
		assert.strictEqual(asked.length, 0);
	});

	test('says what to do when nothing is staged, and reports a failing hook', async () => {
		await assert.rejects(call(home, 'generateCommit', { path: repoDir }), /git add/);
		change('h.txt', 'x\n');
		const hook = join(repoDir, '.git', 'hooks', 'pre-commit');
		mkdirSync(join(repoDir, '.git', 'hooks'), { recursive: true });
		script(hook, 'echo "lint says no" >&2; exit 1');
		try {
			const { draftId } = await call(home, 'generateCommit', { path: repoDir });
			await assert.rejects(call(home, 'commit', { draftId }), /lint says no/);
		} finally {
			rmSync(hook);
		}
	});

	test('a repository nested in an open folder is not mistaken for it', async () => {
		const nested = join(repoDir, 'nested');
		mkdirSync(nested);
		execFileSync('git', ['init', '-q', '-b', 'other'], { cwd: nested });
		writeFileSync(join(nested, 'n.txt'), 'n\n');
		execFileSync('git', ['add', '.'], { cwd: nested });
		try {
			const result = await call(home, 'generateCommit', { path: nested });
			assert.strictEqual(result.repository, 'nested');
			assert.strictEqual(result.branch, 'other');
		} finally {
			rmSync(nested, { recursive: true, force: true });
		}
	});

	test('turns away a wrong token, an unknown path and a nested agent', async () => {
		const endpoint = readEndpoints(home).find(e => e.id === bridge.id)!;
		await assert.rejects(send({ ...endpoint, token: 'x' }, 'generateCommit', { path: repoDir }), /Not authorized/);
		await assert.rejects(call(home, 'generateCommit', { path: tmpdir() }), /No editor window/);
		const { code, err } = await komit(['message'], { KOMIT_NESTED: '1' });
		assert.strictEqual(code, 1);
		assert.match(err, /cannot call Komit back/);
	});

	test('serves its tools over MCP', async function () {
		this.timeout(30_000);
		change('m.txt', 'x\n');
		const rpc = (id: number | undefined, method: string, params: object) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
		const hello = rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
			+ rpc(undefined, 'notifications/initialized', {})
			+ rpc(2, 'tools/list', {});
		const { out, err } = await komit(['mcp'], {}, hello
			+ rpc(3, 'tools/call', { name: 'komit_generate_commit', arguments: { repoPath: repoDir } })
			+ rpc(4, 'tools/call', { name: 'komit_commit', arguments: { draftId: 'nope' } }));
		const replies = new Map(out.trim().split('\n').map(l => JSON.parse(l)).map(r => [r.id, r.result]));
		assert.strictEqual(replies.get(1).serverInfo.name, 'komit', err);
		assert.deepStrictEqual(replies.get(2).tools.map((t: { name: string }) => t.name),
			['komit_generate_commit', 'komit_commit', 'komit_generate_pr', 'komit_create_pr']);
		assert.strictEqual(JSON.parse(replies.get(3).content[0].text).message, 'feat: add things\n\n- One bullet');
		assert.strictEqual(replies.get(4).isError, true);

		const nested = await komit(['mcp'], { KOMIT_NESTED: '1' }, hello);
		assert.deepStrictEqual(JSON.parse(nested.out.trim().split('\n')[1]).result.tools, []);
	});

	for (const kind of ['github', 'gitlab'] as const) {
		test(`writes and creates a ${kind} request, pushing first`, async function () {
			this.timeout(30_000);
			const cli = kind === 'github' ? 'gh' : 'glab';
			const url = kind === 'github' ? 'https://github.com/me/repo/pull/7' : 'https://gitlab.com/me/repo/-/merge_requests/7';
			script(join(dir, 'bin', cli), `case "$2" in status) exit 0;; list) echo '[]';; create) printf '%s\\n' "$@" > "${dir}/args"; cat > "${dir}/body"; echo "${url}";; esac`);
			process.env.PATH = `${join(dir, 'bin')}:${oldPath}`;

			const bare = join(dir, `${kind}.git`);
			execFileSync('git', ['init', '-q', '--bare', bare]);
			git('remote', 'add', 'origin', `git@${kind}.com:me/repo.git`);
			// `remote get-url` applies insteadOf, so only the push address is redirected.
			git('config', 'remote.origin.pushurl', bare);
			git('checkout', '-q', '-b', `feat/${kind}`);
			change(`${kind}.txt`, 'x\n');
			git('commit', '-q', '-m', 'feat: x');
			await repo.status();
			try {
				const draft = await call(home, 'generatePr', { path: repoDir, base: 'main' });
				assert.strictEqual(draft.title, 'feat: add things');
				assert.strictEqual(draft.body, '- One bullet');

				answer = async () => undefined;
				await assert.rejects(call(home, 'createPr', { draftId: draft.draftId }), /declined/);
				assert.strictEqual(execFileSync('git', ['branch', '--list'], { cwd: bare, encoding: 'utf8' }), '');

				answer = async buttons => buttons[0];
				const made = await call(home, 'createPr', { draftId: draft.draftId, draft: true });
				assert.strictEqual(made.url, url);
				assert.match(asked[1].buttons[0], /^Push & Create (PR|MR)$/);
				assert.match(asked[1].detail, new RegExp(`feat/${kind} → main\n\\d+ commits will be pushed to origin first`));
				assert.match(execFileSync('git', ['branch', '--list'], { cwd: bare, encoding: 'utf8' }), new RegExp(`feat/${kind}`));
				assert.match(execFileSync('cat', [join(dir, 'args')], { encoding: 'utf8' }), /--draft/);
			} finally {
				git('checkout', '-q', 'main');
				git('remote', 'remove', 'origin');
			}
		});
	}
});
