import * as assert from 'assert';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readCommit, readGraph, readLabels, searchCommits, unpushed } from '../../git/graph';
import { type GraphRow, layOut } from '../../git/lanes';
import { createTag, listTags, remoteTags, stateOf, tagNameProblem, tagsStartWork } from '../../git/tags';
import { workOf } from '../../ui/busy';
import { addTag, pushTags, removeRemoteTag, removeTag } from '../../ui/tags';
import { openTestRepository, type TestRepository, until } from './fixture';

const commits = (text: string) => text.trim().split('\n').map(line => {
	const [id, ...parents] = line.trim().split(' ');
	return { id, parents };
});

suite('graph lanes', () => {
	/** Every line that leaves a row at the bottom has to arrive at the top of the next one, in the same color. */
	function connected(rows: GraphRow[]) {
		rows.slice(1).forEach((row, i) => {
			const list = (lanes: { lane: number; color: number }[]) => [...new Set(lanes.map(l => `${l.lane}:${l.color}`))].sort();
			assert.deepStrictEqual(list([...row.pass, ...row.up]), list([...rows[i].pass, ...rows[i].down]), `row ${i + 1}`);
		});
	}
	test('one line stays in one lane', () => {
		const rows = layOut(commits('c b\nb a\na'));
		assert.deepStrictEqual(rows.map(r => [r.lane, r.color]), [[0, 0], [0, 0], [0, 0]]);
		assert.deepStrictEqual(rows[2].down, []);
		connected(rows);
	});
	test('a merge opens a lane and closes it where the branch began', () => {
		const rows = layOut(commits('m a2 b1\nb1 a1\na2 a1\na1'));
		assert.deepStrictEqual(rows.map(r => r.lane), [0, 1, 0, 0]);
		assert.deepStrictEqual(rows[0].down, [{ lane: 0, color: 0 }, { lane: 1, color: 1 }]);
		assert.deepStrictEqual(rows[3].up.map(l => l.lane), [0, 1], 'both lanes end in the commit they share');
		connected(rows);
	});
	test('parallel branches, an octopus, two roots and a cut-off end stay connected', () => {
		const rows = layOut(commits('x r1\no a b c\nc r1\nb r1\na r1\nr1 r0\nz missing\nr0'));
		connected(rows);
		assert.strictEqual(new Set(rows.slice(0, 2).map(r => r.lane)).size, 2);
		assert.strictEqual(rows[1].down.length, 3);
		assert.deepStrictEqual(rows.at(-1)!.pass.length, 1, 'the line to a commit that is not loaded goes on');
	});
	test('a lane that is free is used again', () => {
		assert.deepStrictEqual(layOut(commits('b\na')).map(r => r.lane), [0, 0]);
	});
});

suite('graph and tags', function () {
	this.timeout(30_000);
	let t: TestRepository;
	setup(async () => { t = await openTestRepository(); });
	teardown(() => {
		t.restoreDialogs();
		t.remove();
	});
	const path = () => t.api.git.path;
	const commit = (name: string, text = `${name}\n`) => {
		t.stage(name, text);
		t.git('commit', '-qm', `add ${name}`);
		return t.git('rev-parse', 'HEAD');
	};

	test('reads history, labels and what is not pushed', async () => {
		t.addRemote();
		const b = commit('b.txt');
		t.git('checkout', '-q', '-b', 'side', 'HEAD~1');
		commit('c.txt');
		t.git('tag', 'v1', b);
		t.write('a.txt', 'stashed\n');
		t.git('stash');
		const { commits: all, more } = await readGraph(path(), t.cwd, true, 50);
		assert.deepStrictEqual(all.map(c => c.subject).sort(), ['add b.txt', 'add c.txt', 'chore: start'], 'a stash is no part of it');
		assert.strictEqual(more, false);
		assert.strictEqual((await readGraph(path(), t.cwd, false, 1)).more, true);
		const labels = await readLabels(path(), t.cwd);
		assert.deepStrictEqual(labels.get(b), [{ kind: 'branch', name: 'main' }, { kind: 'tag', name: 'v1' }]);
		assert.deepStrictEqual(labels.get(t.git('rev-parse', 'HEAD')), [{ kind: 'head', name: 'side' }]);
		assert.deepStrictEqual(labels.get(all.at(-1)!.id), [{ kind: 'remote', name: 'origin/main' }]);
		assert.strictEqual((await unpushed(path(), t.cwd, true)).size, 2);
		assert.strictEqual((await unpushed(path(), t.cwd, false)).size, 1);
		t.git('checkout', '-q', '--detach');
		assert.deepStrictEqual((await readLabels(path(), t.cwd)).get(t.git('rev-parse', 'HEAD'))![0], { kind: 'head', name: 'HEAD' });
	});

	test('reads what a commit did, the first one and a merge included', async () => {
		const first = await readCommit(path(), t.cwd, t.git('rev-parse', 'HEAD'));
		assert.deepStrictEqual(first.files, [{ letter: 'A', path: 'a.txt' }]);
		t.git('mv', 'a.txt', 'new name.txt');
		t.git('commit', '-qm', 'rename\n\nwith a body');
		const renamed = await readCommit(path(), t.cwd, t.git('rev-parse', 'HEAD'));
		assert.deepStrictEqual(renamed.files, [{ letter: 'R', from: 'a.txt', path: 'new name.txt' }]);
		assert.strictEqual(renamed.message, 'rename\n\nwith a body');
		t.git('checkout', '-q', '-b', 'side', 'HEAD~1');
		commit('s.txt');
		t.git('merge', '-q', '--no-edit', 'main');
		assert.deepStrictEqual((await readCommit(path(), t.cwd, t.git('rev-parse', 'HEAD'))).files.map(f => f.letter), ['R']);
		await assert.rejects(readCommit(path(), t.cwd, '--output=x'), /not a commit/);
	});

	test('searches messages, authors and ids, everywhere or on this branch', async () => {
		const b = commit('b.txt');
		t.git('commit', '-q', '--allow-empty', '-m', 'fix: 100% [odd] .*', '-m', 'Hidden in the body');
		t.git('checkout', '-q', '-b', 'side', 'HEAD~2');
		t.git('-c', 'user.name=Somebody Else', 'commit', '-q', '--allow-empty', '-m', 'docs: side');
		const find = async (text: string, all = true) => (await searchCommits(path(), t.cwd, all, text, 50)).map(c => c.subject);
		assert.deepStrictEqual(await find('ADD B'), ['add b.txt']);
		assert.deepStrictEqual(await find('in the  body'), ['fix: 100% [odd] .*']);
		assert.deepStrictEqual(await find('[odd] .*'), ['fix: 100% [odd] .*'], 'no pattern, just text');
		assert.deepStrictEqual(await find('somebody'), ['docs: side']);
		assert.deepStrictEqual(await find(b.slice(0, 8)), ['add b.txt']);
		assert.deepStrictEqual(await find('add b', false), [], 'not on this branch');
		assert.strictEqual((await find('example.test')).length, 4, 'found twice is shown once');
		for (const none of ['', '  ', 'nowhere', '--all', '-n1']) {
			assert.deepStrictEqual(await find(none), [], none);
		}
	});

	test('an empty repository has an empty graph', async () => {
		t.git('checkout', '-q', '--orphan', 'fresh');
		assert.deepStrictEqual(await readGraph(path(), t.cwd, false, 10), { commits: [], more: false });
	});

	test('creates light and annotated tags, and turns down bad names', async () => {
		t.git('config', 'tag.gpgSign', 'true');
		await createTag(path(), t.cwd, 'light', 'HEAD');
		t.git('config', 'tag.gpgSign', 'false');
		await createTag(path(), t.cwd, 'v1', 'HEAD', 'First\n\n# kept\n- a');
		assert.strictEqual(t.git('cat-file', '-t', 'light'), 'commit');
		assert.strictEqual(t.git('tag', '-l', '--format=%(contents)', 'v1'), 'First\n\n# kept\n- a');
		assert.deepStrictEqual((await listTags(path(), t.cwd)).map(x => [x.name, x.commit, x.message]).sort(),
			[['light', t.git('rev-parse', 'HEAD'), ''], ['v1', t.git('rev-parse', 'HEAD'), 'First']]);
		for (const name of ['', '-d', 'a b', 'x..y', 'x.lock', '/x']) {
			assert.ok(await tagNameProblem(path(), t.cwd, name), name);
		}
		await assert.rejects(createTag(path(), t.cwd, 'v1', 'HEAD'), /already is a tag/);
	});

	test('pushes after a yes, and never replaces a tag on the remote', async () => {
		t.addRemote();
		await t.repo.status();
		const tags = async () => [...(await remoteTags(path(), t.cwd, 'origin')).keys()].sort();
		await addTag(t.api, t.repo, 'v1', 'One');
		await addTag(t.api, t.repo, 'v2', '');
		const asked = t.answer('showWarningMessage', () => undefined);
		await pushTags(t.api, t.repo);
		assert.deepStrictEqual(await tags(), []);
		assert.match(asked[0], /Push 2 tags to origin/);
		t.answer('showWarningMessage', buttons => buttons[0]);
		await pushTags(t.api, t.repo, 'v1');
		assert.deepStrictEqual(await tags(), ['v1']);
		await pushTags(t.api, t.repo);
		assert.deepStrictEqual(await tags(), ['v1', 'v2']);

		const there = await remoteTags(path(), t.cwd, 'origin');
		commit('later.txt');
		t.git('tag', '-f', 'v1');
		assert.strictEqual(stateOf((await listTags(path(), t.cwd)).find(x => x.name === 'v1')!, there), 'different');
		await assert.rejects(pushTags(t.api, t.repo, 'v1'), /never replaces one/);
		assert.strictEqual((await remoteTags(path(), t.cwd, 'origin')).get('v1'), there.get('v1'));
	});

	test('deletes here or there, never both, and brings a tag back whole', async () => {
		t.addRemote();
		await t.repo.status();
		await addTag(t.api, t.repo, 'v1', 'With a message');
		const id = t.git('rev-parse', 'v1');
		t.answer('showWarningMessage', buttons => buttons[0]);
		await pushTags(t.api, t.repo, 'v1');
		// Later, as a person would: the first action has to be over.
		t.answer('showInformationMessage', buttons => new Promise(done => setTimeout(() => done(buttons.find(b => b === 'Undo')), 600)));
		await removeTag(t.api, t.repo, 'v1');
		await until(() => t.git('tag') === 'v1', 'Bringing the tag back');
		await until(() => workOf(t.repo) === undefined, 'Finishing that');
		assert.strictEqual(t.git('rev-parse', 'v1'), id);
		await removeRemoteTag(t.api, t.repo, 'v1');
		assert.strictEqual((await remoteTags(path(), t.cwd, 'origin')).size, 0);
		assert.strictEqual(t.git('tag'), 'v1');
		await assert.rejects(removeRemoteTag(t.api, t.repo, 'v1'), /has no tag v1/);
	});

	test('knows workflows that a tag may start', async () => {
		const flow = join('.github', 'workflows');
		mkdirSync(join(t.cwd, flow), { recursive: true });
		const cases: [string, boolean][] = [
			['on:\n  push:\n    tags:\n      - v*\n', true], ['on: push\n', true], ['on: [push, pull_request]\n', true], ['on:\n  push:\n  pull_request:\n', true],
			['on:\n  push:\n    branches: [main]\n', false], ['on: pull_request\n', false],
		];
		for (const [text, expected] of cases) {
			t.write(join(flow, 'x.yml'), text);
			assert.strictEqual(await tagsStartWork(t.cwd), expected, text);
		}
		t.write('.gitlab-ci.yml', 'build: {}\n');
		assert.strictEqual(await tagsStartWork(t.cwd), true);
	});
});
