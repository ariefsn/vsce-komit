import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import * as assert from 'assert';
import { type CommandLine, commandLine, supported } from './fixture';

suite('komit graph and tag', function () {
	if (!supported) {
		return;
	}
	this.timeout(60_000);
	let f: CommandLine;
	let bare: string;
	setup(() => {
		f = commandLine();
		bare = join(f.dir, 'origin.git');
		f.git('init', '-q', '--bare', bare);
		f.git('remote', 'add', 'origin', bare);
		f.git('push', '-q', '-u', 'origin', 'main');
		f.stage('b.txt', 'b\n');
		f.git('commit', '-q', '-m', 'feat: b \x1b[31mred');
		f.git('branch', 'side', 'HEAD~1');
	});
	teardown(() => f.remove());
	const remote = () => execFileSync('git', ['--git-dir', bare, 'tag'], { encoding: 'utf8' }).trim();

	test('shows the history, to anybody, without codes from a message', async () => {
		const { code, out, err } = await f.quietly(['graph']);
		assert.strictEqual(code, 0, err);
		assert.match(out, /^\* [0-9a-f]{7} ↑ \[main\] feat: b \ufffd\[31mred \(Test, .* ago\)\n\* [0-9a-f]{7} \[side\] \[origin\/main\] chore: start/);
		const json = JSON.parse((await f.quietly(['graph', '--all', '-n', '1', '--json'])).out);
		assert.strictEqual(json.length, 1);
		assert.deepStrictEqual([json[0].refs, json[0].pushed], [['main'], false]);
		assert.match((await f.quietly(['graph', '-n', '0'])).err, /whole number/);
	});

	test('creates, lists, pushes and deletes tags', async () => {
		assert.match((await f.quietly(['tag', 'v1'])).err, /only for you/);
		assert.strictEqual((await f.typing(['tag', 'v0', '--at', 'side'], [])).code, 0);
		const made = await f.typing(['tag', 'v1', '-m', 'First one'], []);
		assert.match(made.err, /created the tag v1[\s\S]*komit tag push v1/);
		assert.match((await f.typing(['tag', 'v2', '--at', 'nope'], [])).err, /no commit nope/);
		assert.match((await f.quietly(['tag', 'list'])).out, /^v1 +[0-9a-f]{7} {2}First one$/m);

		const no = await f.typing(['tag', 'push', 'v1'], [['y/N', '\n']]);
		assert.strictEqual(no.code, 1, no.err);
		assert.strictEqual(remote(), '');
		assert.match((await f.typing(['tag', 'push'], [])).err, /Say which tag/);
		assert.strictEqual((await f.typing(['tag', 'push', 'v1'], [['y/N', 'y\n']])).code, 0);
		assert.strictEqual(remote(), 'v1');
		// Tags of the same second come in the order of their names, so nothing is said about the order here.
		const listed = (await f.quietly(['tag', 'list', '--remote'])).out;
		assert.match(listed, /^v1 .*\(pushed\)/m);
		assert.match(listed, /^v0 .*\(not pushed\)/m);

		const gone = await f.typing(['tag', 'delete', 'v1'], [['y/N', 'y\n']]);
		assert.strictEqual(gone.code, 0, gone.err);
		assert.strictEqual(f.git('tag'), 'v0');
		assert.strictEqual(remote(), 'v1');
		assert.match((await f.quietly(['tag', 'list', '--remote'])).out, /v1 +\(only on the remote\)/);
		execFileSync('/bin/sh', ['-c', /git update-ref .*/.exec(gone.err)![0]], { cwd: f.cwd });
		assert.strictEqual(f.git('cat-file', '-t', 'v1'), 'tag');
		assert.strictEqual((await f.typing(['tag', 'delete', 'v1', '--remote'], [['y/N', 'y\n']])).code, 0);
		assert.strictEqual(remote(), '');
		assert.match(f.git('tag'), /v1/);
	});
});
