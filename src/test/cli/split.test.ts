import * as assert from 'assert';
import type { SplitPlan } from '../../generate/split';
import { readPlan, writePlan } from '../../cli/split-text';
import { type CommandLine, commandLine, supported } from './fixture';

suite('komit split', function () {
	if (!supported) {
		return;
	}
	this.timeout(60_000);
	let f: CommandLine;
	const answers = (json: string) => f.script('model', `cat > "${f.dir}/prompt"; cat <<'ANSWER'\n${json}\nANSWER`);
	setup(() => {
		f = commandLine();
		for (const name of ['b.txt', 'c.txt', 'd.txt']) {
			f.write(name, `${name}\n`);
		}
		f.write('yarn.lock', 'secret-lock-content\n');
		f.write('.env', 'TOKEN=secret-token\n');
		answers('{"commits":[{"files":[1,2],"message":"feat: b and c\\n\\n- Two files"},{"files":[3],"message":"docs: d"}]}');
	});
	teardown(() => f.remove());

	test('shows the commits, makes them all, and leaves excluded files out', async () => {
		const { code, out, err } = await f.typing(['split', '--hint', 'keep d apart'], [['Not in any commit[\\s\\S]*Choose', 'c\n']]);
		assert.strictEqual(code, 0, err);
		assert.match(out, /^Committed [0-9a-f]{7} feat: b and c\nCommitted [0-9a-f]{7} docs: d$/);
		assert.strictEqual(f.git('show', '--name-only', '--format=%B', 'HEAD~1'), 'feat: b and c\n\n- Two files\n\n\nb.txt\nc.txt');
		assert.strictEqual(f.git('status', '--short'), '?? .env\n?? yarn.lock');
		assert.match(f.prompt(), /keep d apart/);
		assert.ok(!/secret|yarn\.lock|\.env/.test(f.prompt()));
	});

	test('edits as text, says what is wrong with it, and cancels without a trace', async () => {
		const wrong = f.script('wrong', `if [ -e "${f.dir}/again" ]; then sed -i.bak 's/^nope$/c.txt/' "$1"; else touch "${f.dir}/again"; sed -i.bak -e 's/^c.txt$/nope/' -e 's/^docs: d/docs: better/' "$1"; fi`);
		const { code, err } = await f.typing(['split'], [['Choose', 'e\n'], ['nope is not one[\\s\\S]*y/N', 'y\n'], ['docs: better[\\s\\S]*Choose', 'q\n']], { GIT_EDITOR: wrong });
		assert.strictEqual(code, 1, err);
		assert.match(err, /Nothing was committed/);
		assert.strictEqual(f.count(), 1);
		assert.strictEqual(f.git('diff', '--cached', '--name-only'), '');
	});

	test('goes on without hooks for what is left', async () => {
		f.hook('pre-commit', 'git diff --cached --name-only | grep -q d.txt && { echo "no d" >&2; exit 1; }; exit 0');
		const { code, err, out } = await f.typing(['split'], [['Choose', 'c\n'], ['no d[\\s\\S]*1 commit left[\\s\\S]*Choose', 'n\n']]);
		assert.strictEqual(code, 0, err);
		assert.strictEqual(out.split('\n').length, 2);
		assert.strictEqual(f.count(), 3);
	});

	test('tries once more when the answer makes no sense', async () => {
		f.script('model', `cat > "${f.dir}/prompt"; if [ -e "${f.dir}/tried" ]; then echo '{"commits":[{"files":[1,2,3],"message":"feat: all"}]}'; else touch "${f.dir}/tried"; echo hello; fi`);
		assert.strictEqual(JSON.parse((await f.typing(['split', '--json'], [])).out).commits.length, 1);
		answers('hello');
		assert.match((await f.typing(['split'], [])).err, /did not return commits/);
		f.stage('b.txt', 'b\n');
		assert.match((await f.typing(['split'], [])).err, /only one file/);
	});

	test('agents and scripts may look, and commit when allowed', async () => {
		const { out, err } = await f.quietly(['split', '--json']);
		assert.deepStrictEqual(JSON.parse(out || err).leftOut, ['.env', 'yarn.lock']);
		assert.match((await f.quietly(['split'])).err, /needs the user's yes/);
		assert.strictEqual(f.count(), 1);
		f.settings({ 'komit.agent.commit': 'allow' });
		const made = await f.quietly(['split']);
		assert.strictEqual(made.code, 0, made.err);
		assert.strictEqual(f.count(), 3);
	});

	test('the text can be read back, whatever the names', () => {
		const files = ['a.txt', ' space ', 'say "hi"', '"quoted"', 'new\nline', 'left.txt', '# hash'].map(path => ({ path, letter: 'M' as const, entries: [] }));
		const plan = {
			source: { files }, left: ['left.txt'],
			commits: [{ id: 1, message: 'feat: x\n\n# not a comment', files: files.slice(0, 5).map(x => x.path) }, { id: 2, message: 'fix: y', files: ['# hash'] }],
		} as unknown as SplitPlan;
		const same = readPlan(writePlan(plan), plan);
		assert.deepStrictEqual(same.commits.map(({ message, files }) => ({ message, files })), plan.commits.map(({ message, files }) => ({ message, files })));
		assert.deepStrictEqual(same.left, ['left.txt']);
		assert.throws(() => readPlan('=== commit ===\nx\n--- files ---\na.txt\na.txt', plan), /twice/);
		assert.throws(() => readPlan('=== commit ===\n\n--- files ---\na.txt', plan), /no message/);
		assert.strictEqual(readPlan('=== commit ===\nx\n--- files ---\na.txt', plan).left.length, 6);
	});
});
