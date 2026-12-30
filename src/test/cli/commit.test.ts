import * as assert from 'assert';
import { type CommandLine, commandLine, supported } from './fixture';

suite('komit in a terminal', function () {
	if (!supported) {
		return;
	}
	this.timeout(60_000);
	let f: CommandLine;
	setup(() => { f = commandLine(); });
	teardown(() => f.remove());

	test('writes a message, shows it, and commits after a yes', async () => {
		f.stage('b.txt', 'two\n');
		const { code, out, err, left } = await f.typing([], [['Choose', 'c\n']]);
		assert.strictEqual(code, 0, err);
		assert.strictEqual(left, 0);
		assert.match(out, /^Committed [0-9a-f]{7} on main$/);
		assert.match(err, /feat: add things 1/);
		assert.strictEqual(f.git('log', '-1', '--format=%B'), 'feat: add things 1\n\n- One bullet');
		assert.ok(!f.where().startsWith(f.cwd), 'the AI CLI does not run inside the repository');
	});

	test('cancel, Ctrl+C and Ctrl+D commit nothing', async () => {
		f.stage('b.txt', 'two\n');
		for (const [key, expected] of [['q\n', 1], ['\x03', 130], ['\x04', 1]] as const) {
			const { code, err } = await f.typing(['commit'], [['Choose', key]]);
			assert.strictEqual(code, expected, err);
			assert.strictEqual(f.count(), 1);
		}
		assert.strictEqual(f.git('diff', '--cached', '--name-only'), 'b.txt');
	});

	test('Ctrl+C stops a message that is being written', async () => {
		f.stage('b.txt', 'two\n');
		f.script('model', 'cat > /dev/null; sleep 20');
		const { code, err, late } = await f.typing([], [['Writing', '\x03']]);
		assert.strictEqual(late, false);
		assert.strictEqual(code, 130, err);
		assert.match(err, /Cancelled/);
	});

	test('regenerates and edits before committing', async () => {
		f.stage('b.txt', 'two\n');
		const editor = f.script('editor', 'printf "\\n- Mine\\n" >> "$1"');
		const { code, err } = await f.typing([], [['Choose', 'r\n'], ['things 2[\\s\\S]*Choose', 'e\n'], ['Mine[\\s\\S]*Choose', 'c\n']], { GIT_EDITOR: editor });
		assert.strictEqual(code, 0, err);
		assert.strictEqual(f.git('log', '-1', '--format=%B'), 'feat: add things 2\n\n- One bullet\n\n- Mine');
	});

	test('offers to stage when nothing is, and takes no for an answer', async () => {
		f.write('new.txt', 'x\n');
		const no = await f.typing([], [['y/N', '\n']]);
		assert.strictEqual(no.code, 1, no.err);
		assert.strictEqual(f.git('diff', '--cached', '--name-only'), '');
		const yes = await f.typing([], [['y/N', 'y\n'], ['Choose', 'c\n']]);
		assert.strictEqual(yes.code, 0, yes.err);
		assert.strictEqual(f.git('show', '--name-only', '--format='), 'new.txt');
	});

	test('a hook that says no leads back to the message, and can be skipped', async () => {
		f.hook('pre-commit', 'echo "lint says no" >&2; exit 1');
		f.stage('b.txt', 'two\n');
		const { code, err } = await f.typing([], [['Choose', 'c\n'], ['lint says no[\\s\\S]*Choose', 'n\n']]);
		assert.strictEqual(code, 0, err);
		assert.strictEqual(f.count(), 2);
	});

	test('-a, -m, --no-hooks and --amend work together without a question', async () => {
		f.hook('pre-commit', 'exit 1');
		f.write('a.txt', 'changed\n');
		f.write('new.txt', 'x\n');
		const made = await f.typing(['commit', '-a', '-m', 'fix: mine', '--no-verify'], []);
		assert.strictEqual(made.code, 0, made.err);
		assert.strictEqual(f.subject(), 'fix: mine');
		assert.strictEqual(f.git('show', '--name-only', '--format='), 'a.txt', 'a new file stays out, as with git');
		assert.strictEqual(f.prompt(), '');

		const amended = await f.typing(['commit', '--amend', '--no-hooks', '-m', 'fix: better'], []);
		assert.strictEqual(amended.code, 0, amended.err);
		assert.strictEqual(f.subject(), 'fix: better');
		assert.strictEqual(f.count(), 2);
	});

	test('notices when something else gets staged while it asks', async () => {
		f.stage('b.txt', 'two\n');
		const editor = f.script('editor', `echo x > "${f.cwd}/late.txt"; git -C "${f.cwd}" add late.txt`);
		const { err } = await f.typing([], [['1 staged file[\\s\\S]*Choose', 'e\n'], ['2 staged files[\\s\\S]*Choose', 'q\n']], { GIT_EDITOR: editor });
		assert.match(err, /2 staged files/);
		assert.strictEqual(f.count(), 1);
	});

	test('undo prints the message and leaves the changes staged', async () => {
		f.stage('b.txt', 'two\n');
		f.git('commit', '-q', '-m', 'feat: too early');
		const { code, out, err } = await f.typing(['undo'], []);
		assert.strictEqual(code, 0, err);
		assert.strictEqual(out, 'feat: too early');
		assert.strictEqual(f.count(), 1);
		assert.strictEqual(f.git('diff', '--cached', '--name-only'), 'b.txt');
	});

	test('publishes a branch only after asking, and never forces', async () => {
		const none = await f.typing(['push'], []);
		assert.match(none.err, /no remote/);
		assert.strictEqual(none.code, 1);
		const bare = `${f.dir}/origin.git`;
		f.git('init', '-q', '--bare', bare);
		f.git('remote', 'add', 'origin', bare);
		const no = await f.typing(['push'], [['y/N', 'n\n']]);
		assert.strictEqual(f.git('ls-remote', bare), '', no.err);
		f.stage('b.txt', 'two\n');
		const { code, err } = await f.typing(['commit', '--push', '-m', 'feat: b'], [['Publish main[\\s\\S]*y/N', 'y\n']]);
		assert.strictEqual(code, 0, err);
		assert.match(f.git('ls-remote', bare), new RegExp(f.git('rev-parse', 'HEAD')));
	});

	test('codes hidden in a message do not reach the terminal', async () => {
		f.stage('b.txt', 'two\n');
		f.script('model', 'cat > /dev/null; printf "feat: x\\033[2Ky\\n"');
		const { err } = await f.typing([], [['Choose', 'q\n']]);
		assert.ok(!err.includes('\x1b[2K'));
		assert.match(err, /feat: x\ufffd\[2Ky/);
	});
});
