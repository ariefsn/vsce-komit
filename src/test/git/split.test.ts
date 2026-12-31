import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import * as assert from 'assert';
import { fairShares, newCommit, readAnswer, type SplitPlan } from '../../generate/split';
import type { GitAPI } from '../../git/api';
import { HookFailure } from '../../git/commit';
import { commitFiles, readSplitSource, splitDiffs } from '../../git/split';
import { commitFromPlan, commitSplit, SplitStopped } from '../../ui/split';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('split commits', function () {
	this.timeout(30_000);
	let t: TestRepository;
	setup(async () => { t = await openTestRepository(); });
	teardown(() => {
		t.restoreDialogs();
		t.remove();
	});

	const source = () => readSplitSource(t.api.git.path, t.cwd);
	const raw = (...args: string[]) => execFileSync('git', args, { cwd: t.cwd, encoding: 'utf8' });
	const tree = () => t.git('write-tree');
	const names = (rev: string) => raw('show', '--name-only', '--no-renames', '-z', '--format=', rev).split('\0').filter(Boolean).sort();
	async function plan(...groups: string[][]): Promise<SplitPlan> {
		const from = await source();
		const taken = new Set(groups.flat());
		return { source: from, commits: groups.map((files, i) => newCommit(`feat: part ${i + 1}`, files)), left: from.files.map(f => f.path).filter(f => !taken.has(f)) };
	}

	test('ends with exactly what was staged, and leaves unstaged work alone', async () => {
		for (const [name, text] of [['old name.txt', 'rename me\nplease\n'], ['gone.txt', 'x\n'], ['run.sh', '#!/bin/sh\n'], ['kind', 'file\n']]) {
			t.stage(name, text);
		}
		t.git('commit', '-qm', 'more');
		t.write('a.txt', 'one\nstaged\n');
		t.git('add', 'a.txt');
		t.write('a.txt', 'one\nstaged\nnot staged\n');
		t.git('mv', 'old name.txt', 'new "näme".txt');
		t.git('rm', '-q', 'gone.txt');
		chmodSync(join(t.cwd, 'run.sh'), 0o755);
		rmSync(join(t.cwd, 'kind'));
		symlinkSync('a.txt', join(t.cwd, 'kind'));
		t.git('add', 'run.sh', 'kind');
		t.stage('*.md', 'a star\n');
		t.write('later.txt', 'only announced\n');
		t.git('add', '-N', 'later.txt');
		const [before, status] = [tree(), t.git('diff', '--name-status')];

		const p = await plan(['a.txt', 'kind'], ['new "näme".txt', '*.md'], ['gone.txt', 'run.sh']);
		assert.deepStrictEqual(p.left, []);
		assert.strictEqual(p.source.all, false);
		const diffs = await splitDiffs(t.api.git.path, t.cwd, p.source);
		p.source.files.forEach((f, i) => assert.ok(diffs[i].includes(f.path.includes('"') ? 'rename from old name.txt' : f.path), f.path));

		assert.strictEqual((await commitSplit(t.api, t.repo, p, p.commits)).length, 3);
		assert.deepStrictEqual(names('HEAD~2'), ['a.txt', 'kind']);
		assert.deepStrictEqual(names('HEAD~1'), ['*.md', 'new "näme".txt', 'old name.txt'].sort());
		assert.deepStrictEqual(names('HEAD'), ['gone.txt', 'run.sh']);
		assert.strictEqual(t.git('rev-parse', 'HEAD^{tree}'), before);
		assert.strictEqual(tree(), before);
		assert.strictEqual(t.git('diff', '--cached', '--name-only'), '');
		assert.strictEqual(t.git('diff', '--name-status'), status);
		assert.strictEqual(readFileSync(join(t.cwd, 'a.txt'), 'utf8'), 'one\nstaged\nnot staged\n');
		assert.deepStrictEqual(p.commits, []);
	});

	test('names what it made, and offers to push after the last commit only', async () => {
		const remote = t.addRemote();
		await t.repo.status();
		// Other tests leave repositories open, which would put a name in front.
		const alone: GitAPI = Object.create(t.api, { repositories: { value: [t.repo] } });
		const offered: string[][] = [];
		const told = t.answer('showInformationMessage', buttons => {
			offered.push(buttons);
			return buttons.find(b => b === 'Push');
		});
		for (const name of ['b', 'c', 'd']) {
			t.write(name, name);
		}
		const p = await plan(['b'], ['c'], ['d']);
		p.commits[0].message = `feat: ${'x'.repeat(80)}\n\n- body`;
		await commitFromPlan(alone, t.repo, p, p.commits[0].id, () => undefined);
		await commitFromPlan(alone, t.repo, p, undefined, () => undefined);
		await until(() => remote.head() === t.git('rev-parse', 'HEAD'), 'The push');
		await until(() => told.length === 3, 'Saying so');
		assert.deepStrictEqual(told, [`Komit: committed "feat: ${'x'.repeat(54)}…" to main`, 'Komit: made 2 commits on main', 'Komit: pushed main to origin']);
		assert.deepStrictEqual(offered, [[], ['Push'], []]);
	});

	test('takes everything when nothing is staged, without staging it', async () => {
		t.write('a.txt', 'two\n');
		t.write('new.txt', 'n\n');
		t.write('other.txt', 'o\n');
		const p = await plan(['new.txt'], ['a.txt']);
		assert.strictEqual(p.source.all, true);
		assert.strictEqual(t.git('diff', '--cached', '--name-only'), '');
		assert.deepStrictEqual(p.left, ['other.txt']);
		await commitSplit(t.api, t.repo, p, p.commits);
		assert.strictEqual(t.git('status', '--short'), '?? other.txt');
		assert.strictEqual(t.git('show', 'HEAD:a.txt'), 'two');
	});

	test('a hook that stops the second commit leaves the first, and the rest staged', async () => {
		['b.txt', 'c.txt', 'd.txt'].forEach(n => t.stage(n, `${n}\n`));
		const before = tree();
		t.hook('pre-commit', '#!/bin/sh\ngit diff --cached --name-only | grep -q c.txt && { echo "no c today" >&2; exit 1; }; exit 0\n');
		const p = await plan(['b.txt'], ['c.txt'], ['d.txt']);
		await assert.rejects(commitSplit(t.api, t.repo, p, p.commits), (error: SplitStopped) =>
			error instanceof SplitStopped && error.reason instanceof HookFailure && error.made.length === 1 && /Made 1 of 3[\s\S]*no c today/.test(error.message));
		assert.strictEqual(t.count(), 2);
		assert.strictEqual(tree(), before);
		assert.strictEqual(t.git('diff', '--cached', '--name-only'), 'c.txt\nd.txt');
		assert.strictEqual(p.commits.length, 2);
		await commitSplit(t.api, t.repo, p, p.commits, { noHooks: true });
		assert.strictEqual(t.git('rev-parse', 'HEAD^{tree}'), before);
	});

	test('what a hook formats stays formatted', async () => {
		['b.txt', 'c.txt'].forEach(n => t.stage(n, `${n}\n`));
		t.hook('pre-commit', '#!/bin/sh\nfor f in $(git diff --cached --name-only); do tr a-z A-Z < "$f" > "$f.up"; mv "$f.up" "$f"; git add "$f"; done\n');
		const p = await plan(['b.txt'], ['c.txt']);
		await commitSplit(t.api, t.repo, p, p.commits);
		assert.strictEqual(t.git('show', 'HEAD:b.txt'), 'B.TXT');
		assert.strictEqual(t.git('show', 'HEAD:c.txt'), 'C.TXT');
		assert.strictEqual(t.git('status', '--short'), '');
	});

	test('stops when a hook changes a file of another commit', async () => {
		['b.txt', 'c.txt'].forEach(n => t.stage(n, `${n}\n`));
		t.hook('pre-commit', '#!/bin/sh\necho hooked > c.txt; git add c.txt\n');
		const p = await plan(['b.txt'], ['c.txt']);
		await assert.rejects(commitSplit(t.api, t.repo, p, p.commits), /hook also changed c\.txt/);
		assert.strictEqual(t.count(), 2);
		assert.strictEqual(p.commits.length, 1);
	});

	test('stops when the changes, the branch or the last commit are others by now', async () => {
		t.stage('b.txt', 'b\n');
		t.stage('c.txt', 'c\n');
		const stale = async (meddle: () => void) => {
			const p = await plan(['b.txt'], ['c.txt']);
			const head = () => t.git('rev-parse', 'main');
			meddle();
			const before = head();
			await assert.rejects(commitSplit(t.api, t.repo, p, p.commits), /Split them again/);
			assert.strictEqual(head(), before);
		};
		await stale(() => t.stage('b.txt', 'other\n'));
		await stale(() => t.git('checkout', '-q', '-b', 'side'));
		t.git('checkout', '-q', 'main');
		await stale(() => t.git('update-ref', 'HEAD', t.git('commit-tree', '-p', 'HEAD', '-m', 'new', 'HEAD^{tree}')));
		const fine = await plan(['b.txt']);
		t.stage('unrelated.txt', 'u\n');
		await commitSplit(t.api, t.repo, fine, fine.commits);
		assert.deepStrictEqual(names('HEAD'), ['b.txt']);
		assert.strictEqual(t.git('diff', '--cached', '--name-only'), 'c.txt\nunrelated.txt');
	});

	test('a file that becomes a folder, over two commits', async () => {
		t.git('rm', '-q', 'a.txt');
		mkdirSync(join(t.cwd, 'a.txt'));
		t.stage('a.txt/in.txt', 'quite something else\n');
		const p = await plan(['a.txt/in.txt'], ['a.txt']);
		const made = await commitSplit(t.api, t.repo, p, p.commits);
		assert.strictEqual(made.length, 1, 'the second has nothing left to do');
		assert.strictEqual(t.git('status', '--short'), '');
	});

	test('works before the first commit, and not during a merge', async () => {
		t.git('checkout', '-q', '--orphan', 'fresh');
		t.stage('b.txt', 'b\n');
		const p = await plan(['a.txt'], ['b.txt']);
		await commitSplit(t.api, t.repo, p, p.commits);
		assert.strictEqual(t.count(), 2);
		assert.strictEqual(t.git('status', '--short'), '');
		t.git('merge', '-q', '--no-commit', '--no-ff', '--allow-unrelated-histories', '-s', 'ours', 'main');
		await assert.rejects(source(), /merge is in progress/);
		const [first] = (await plan().catch(() => p)).source.files;
		assert.ok(first);
		await assert.rejects(commitFiles(t.api.git.path, t.cwd, p.source, ['a.txt'], 'x'), /Split them again/);
	});
});

suite('reading a division', () => {
	const files = ['a', 'b', 'c'].map(path => ({ path, letter: 'M' as const, entries: [] }));
	test('takes numbers or names, each file once, and drops what is not there', () => {
		const answer = 'Sure!\n```json\n{"commits":[{"files":[1,"b",9],"message":"feat: x\\n\\n- y\\n\\nCo-Authored-By: Bot <b@x.test>"},{"files":[1],"message":"dup"},{"files":[3],"message":""}]}\n```';
		assert.deepStrictEqual(readAnswer(answer, files), [{ message: 'feat: x\n\n- y', files: ['a', 'b'] }]);
	});
	test('knows an answer it cannot use', () => {
		for (const answer of ['', 'no', '{"commits": 1}', '{"commits": []}', '{"commits": [null, {}]}', '[1]', '{"commits": [{"files": [7], "message": "x"}]}']) {
			assert.strictEqual(readAnswer(answer, files), undefined, answer);
		}
	});
	test('cuts only the long diffs', () => {
		const [short, long, longer] = fairShares(['s'.repeat(10), 'l'.repeat(500), 'x'.repeat(5000)], 210);
		assert.strictEqual(short.length, 10);
		assert.match(long, /^l{100}\n\[Cut here/);
		assert.match(longer, /^x{100}\n\[Cut here/);
		assert.deepStrictEqual(fairShares(['aa', 'bb'], 100), ['aa', 'bb']);
	});
});
