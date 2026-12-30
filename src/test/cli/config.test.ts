import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as assert from 'assert';
import { type CommandLine, commandLine, supported } from './fixture';

suite('komit config and provider', function () {
	if (!supported) {
		return;
	}
	this.timeout(60_000);
	let f: CommandLine;
	const service = `komit-test-${randomBytes(4).toString('hex')}`;
	const env = { KOMIT_KEYCHAIN_SERVICE: service };
	const stored = (id: string) => spawnSync('/usr/bin/security', ['find-generic-password', '-s', service, '-a', id, '-w'], { encoding: 'utf8' }).stdout.trim();
	setup(() => { f = commandLine(); });
	teardown(() => {
		f.remove();
		if (process.platform === 'darwin') {
			while (spawnSync('/usr/bin/security', ['delete-generic-password', '-s', service]).status === 0) { /* one at a time */ }
		}
	});
	const ok = async (args: string[], steps: [string, string][] = [], input?: string) => {
		const done = await f.typing(args, steps, env, input);
		assert.strictEqual(done.code, 0, done.err);
		assert.strictEqual(done.left, 0, done.err);
		return done;
	};

	test('sets, gets, lists and resets, with the checks of the panel', async () => {
		await ok(['config', 'set', 'bodyStyle', 'prose']);
		await ok(['config', 'set', 'komit.limits.bodyBullets', '1-3']);
		await ok(['config', 'set', 'conventionalCommits', 'off']);
		await ok(['config', 'set', 'excludeGlobs.additional', '**/a b.txt', '**/*.svg']);
		await ok(['config', 'set', 'prompt', '-'], [], 'Line one\n{{diff}}\n');
		const saved = f.config();
		assert.strictEqual(saved['komit.bodyStyle'], 'prose');
		assert.deepStrictEqual(saved['komit.limits.bodyBullets'], [1, 3]);
		assert.strictEqual(saved['komit.conventionalCommits'], false);
		assert.deepStrictEqual(saved['komit.excludeGlobs.additional'], ['**/a b.txt', '**/*.svg']);
		assert.match(String(saved['komit.prompt']), /^Line one\n\{\{diff\}\}/);
		assert.strictEqual(statSync(join(f.home, 'config.json')).mode & 0o777, 0o600);

		assert.strictEqual((await f.quietly(['config', 'get', 'excludeGlobs.additional'])).out, '**/a b.txt\n**/*.svg');
		assert.strictEqual((await f.quietly(['config', 'get', 'language'])).out, 'English');
		assert.match((await f.quietly(['config', 'list'])).out, /^\* bodyStyle +prose$/m);
		assert.strictEqual(JSON.parse((await f.quietly(['config', 'list', '--json'])).out)['agent.commit'], 'ask');
		await ok(['config', 'unset', 'bodyStyle']);
		assert.ok(!('komit.bodyStyle' in f.config()));

		for (const [args, problem] of [
			[['bodyStyle', 'poem'], /Use one of/], [['limits.subjectChars', '3'], /at least 20/], [['nope', '1'], /no setting "nope"/],
			[['activeProvider', 'x'], /komit provider/], [['language', 'a', 'b'], /one value/], [['signature', 'hello'], /not a git trailer/],
		] as const) {
			const { code, err } = await f.typing(['config', 'set', ...args], []);
			assert.strictEqual(code, 1);
			assert.match(err, problem);
		}
	});

	test('agents can read settings but not change them', async () => {
		const before = JSON.stringify(f.config());
		for (const args of [['config', 'set', 'agent.commit', 'allow'], ['config', 'unset', 'privacyNotice'], ['provider', 'use', 'fake'], ['provider', 'add', 'claude-cli'], ['provider', 'remove', 'fake']]) {
			for (const run of [f.quietly(args), f.typing(args, [], { CLAUDECODE: '1' })]) {
				const { code, err } = await run;
				assert.strictEqual(code, 1);
				assert.match(err, /only for you/);
			}
		}
		assert.strictEqual(JSON.stringify(f.config()), before);
		assert.strictEqual((await f.quietly(['provider', 'list', '--ids'])).out, 'fake');
	});

	test('adds, edits, uses and removes a provider', async () => {
		await ok(['provider', 'add', 'claude-cli']);
		assert.strictEqual(f.config()['komit.activeProvider'], 'claude-cli');
		await ok(['provider', 'edit', 'claude-cli', '--model', 'haiku', '--message-chars', '200']);
		await ok(['provider', 'edit', 'claude-cli', '--message-chars', '']);
		const [, claude] = f.config()['komit.providers'] as object[];
		assert.deepStrictEqual(claude, { id: 'claude-cli', label: 'Claude Code (subscription)', type: 'cli', command: 'claude', promptArgs: ['-p'], model: 'haiku' });
		assert.match((await f.typing(['provider', 'edit', 'claude-cli', '--url', 'https://x.test'], [])).err, /has no baseUrl/);

		await ok(['provider', 'use', 'fake']);
		await ok(['provider', 'use', 'claude-cli', '--for', 'pr']);
		const listed = await f.quietly(['provider', 'list']);
		assert.match(listed.out, /^\* fake +Fake\n {2}claude-cli +Claude Code \(subscription\) +haiku +for pr$/);
		await ok(['provider', 'use', '--for', 'pr']);
		assert.ok(!('komit.prProvider' in f.config()));

		const kept = await f.typing(['provider', 'remove', 'claude-cli'], [['y/N', 'n\n']], env);
		assert.strictEqual(kept.code, 1);
		if (process.platform === 'darwin') {
			await ok(['provider', 'remove', 'claude-cli'], [['y/N', 'y\n']]);
			assert.strictEqual((await f.quietly(['provider', 'list', '--ids'])).out, 'fake');
		}
	});

	test('a key is typed unseen or piped in, and kept in the keychain only', async function () {
		if (process.platform !== 'darwin') {
			this.skip();
		}
		const server = createServer((request, response) => {
			response.statusCode = request.headers.authorization === 'Bearer sk-typed-1' ? 200 : 401;
			response.end(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] }));
		});
		await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
		try {
			const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
			const stopped = await f.typing(['provider', 'add', '--name', 'My API', '--url', url], [['API key', 'sk-typed-1\n'], ['model-b[\\s\\S]*Model', '\x03']], env);
			assert.strictEqual(stopped.code, 130, stopped.err);
			assert.strictEqual(stored('my-api'), '', 'nothing is saved before the last answer');

			const added = await ok(['provider', 'add', '--name', 'My API', '--url', url], [['API key', 'sk-typed-1\n'], ['model-b[\\s\\S]*Model', '2\n']]);
			assert.ok(!`${added.err}${added.out}`.includes('sk-typed-1'));
			assert.strictEqual(stored('my-api'), 'sk-typed-1');
			assert.deepStrictEqual((f.config()['komit.providers'] as object[])[1], { id: 'my-api', label: 'My API', type: 'openai', baseUrl: url, model: 'model-b' });

			const piped = await ok(['provider', 'key', 'my api'], [], 'sk-piped-2\n');
			assert.ok(!piped.err.includes('sk-piped-2'));
			assert.strictEqual(stored('my-api'), 'sk-piped-2');
			assert.match((await f.quietly(['provider', 'list'], env)).out, /my-api.*key set/);
			const files = readdirSync(f.home).map(name => join(f.home, name)).filter(path => statSync(path).isFile());
			assert.ok(files.every(path => !/sk-(typed|piped)/.test(readFileSync(path, 'utf8'))));
			await ok(['provider', 'key', 'my-api', '--remove']);
			assert.strictEqual(stored('my-api'), '');
		} finally {
			server.close();
		}
	});

	test('the list of kinds can be answered by number', async () => {
		const { err } = await ok(['provider', 'add'], [['Which one\\?', '99\n'], ['Which one\\?', '2\n']]);
		assert.match(err, /Added Codex CLI/);
		assert.ok(existsSync(join(f.home, 'config.json')));
		assert.strictEqual(execFileSync('git', ['status', '--short'], { cwd: f.cwd, encoding: 'utf8' }), '');
	});
});
