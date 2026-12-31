import * as assert from 'assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanStashName } from '../../generate/stash-name';
import { listStashes, parseSubject, stashFiles } from '../../git/stash';
import { apply, drop, pop, stash } from '../../ui/stash';
import { workOf } from '../../ui/busy';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('stashes', function () {
	this.timeout(60_000);
	let t: TestRepository;
	setup(async () => { t = await openTestRepository(); });
	teardown(() => {
		t.restoreDialogs();
		t.remove();
	});
	const read = (name: string) => readFileSync(join(t.cwd, name), 'utf8');
	const list = () => listStashes(t.api.git.path, t.cwd);
	const names = async () => (await list()).map(s => s.name);
	const status = () => t.git('status', '--short');

	test('puts away tracked, new, or only staged changes', async () => {
		await assert.rejects(stash(t.api, t.repo, 'untracked'), /nothing to stash/);
		t.write('new.txt', 'n\n');
		await assert.rejects(stash(t.api, t.repo, 'tracked'), /New files are only included with/);
		t.write('a.txt', 'work\n');
		await stash(t.api, t.repo, 'tracked', '  my work ');
		assert.strictEqual(status(), '?? new.txt');
		await stash(t.api, t.repo, 'untracked');
		assert.strictEqual(status(), '');
		t.stage('b.txt', 'staged\n');
		t.write('a.txt', 'left\n');
		await stash(t.api, t.repo, 'staged', 'only b');
		assert.strictEqual(status(), 'M a.txt');

		const found = await list();
		assert.deepStrictEqual(found.map(s => [s.name, s.branch]), [['only b', 'main'], ['After chore: start', 'main'], ['my work', 'main']]);
		const files = await Promise.all(found.map(s => stashFiles(t.api.git.path, t.cwd, s.id)));
		assert.deepStrictEqual(files.map(f => f.map(x => x.letter + x.path)), [['Ab.txt'], ['Unew.txt'], ['Ma.txt']]);
	});
	test('apply keeps it, pop drops it, and what was staged is staged again', async () => {
		t.stage('b.txt', 'b\n');
		t.write('a.txt', 'work\n');
		await stash(t.api, t.repo, 'tracked', 'x');
		await apply(t.api, t.repo);
		assert.deepStrictEqual([status(), await names()], ['M a.txt\nA  b.txt', ['x']]);
		t.git('reset', '-q', '--hard');
		await pop(t.api, t.repo);
		assert.deepStrictEqual([status(), await names()], ['M a.txt\nA  b.txt', []]);
		await assert.rejects(pop(t.api, t.repo), /no stashes/);
	});
	test('finds the right one after the numbers have shifted', async () => {
		t.write('a.txt', 'first\n');
		await stash(t.api, t.repo, 'tracked', 'first');
		const [first] = await list();
		t.write('a.txt', 'second\n');
		t.git('stash', 'push', '-q', '-m', 'from a terminal');
		await pop(t.api, t.repo, first.id);
		assert.deepStrictEqual([read('a.txt'), await names()], ['first\n', ['from a terminal']]);
		await assert.rejects(apply(t.api, t.repo, first.id), /That stash is gone/);
	});
	test('a stash that does not fit is kept', async () => {
		t.write('a.txt', 'stashed\n');
		await stash(t.api, t.repo, 'tracked', 'x');
		t.write('a.txt', 'busy\n');
		await assert.rejects(pop(t.api, t.repo), /Nothing was applied/);
		assert.deepStrictEqual([read('a.txt'), await names()], ['busy\n', ['x']]);
		t.git('commit', '-qam', 'other');
		await assert.rejects(pop(t.api, t.repo), /have conflicts.*was kept/);
		assert.deepStrictEqual(await names(), ['x']);
		t.git('reset', '-q', '--hard');

		t.write('new.txt', 'n\n');
		await stash(t.api, t.repo, 'untracked', 'new');
		t.write('new.txt', 'taken\n');
		await assert.rejects(pop(t.api, t.repo), /already exist here/);
		assert.deepStrictEqual([read('new.txt'), await names()], ['taken\n', ['new', 'x']]);
	});
	test('drops one or all after asking, and brings them back in order', async () => {
		for (const name of ['one', 'two', 'three']) {
			t.write('new.txt', `${name}\n`);
			await stash(t.api, t.repo, 'untracked', name);
		}
		const all = await list();
		t.answer('showWarningMessage', () => undefined);
		await drop(t.api, t.repo);
		assert.strictEqual((await list()).length, 3);

		let undo: () => void = () => undefined;
		t.answer('showInformationMessage', buttons => new Promise(resolve => { undo = () => resolve(buttons[0]); }));
		const asked = t.answer('showWarningMessage', buttons => buttons[0]);
		await drop(t.api, t.repo, all[1].id);
		assert.match(asked[0], /"two"/);
		assert.deepStrictEqual(await names(), ['three', 'one']);
		undo();
		await until(() => t.git('stash', 'list').split('\n').length === 3, 'the undo');
		assert.deepStrictEqual(await names(), ['two', 'three', 'one']);

		await until(() => workOf(t.repo) === undefined, 'finishing the undo');
		const before = await list();
		await drop(t.api, t.repo);
		assert.deepStrictEqual(await names(), []);
		undo();
		await until(() => t.git('stash', 'list').split('\n').length === 3, 'the second undo');
		assert.deepStrictEqual(await list(), before.map((s, i) => ({ ...s, id: before[i].id })));
		await until(() => workOf(t.repo) === undefined, 'finishing the second undo');
		await pop(t.api, t.repo, before[2].id);
		assert.ok(existsSync(join(t.cwd, 'new.txt')) && read('new.txt') === 'one\n');
	});
	test('reads the lines git writes, and what a model answers', () => {
		assert.deepStrictEqual(parseSubject('On feat/a: b: c'), { name: 'b: c', branch: 'feat/a' });
		assert.deepStrictEqual(parseSubject('WIP on (no branch): 1a2b3c4 fix: x'), { name: 'After fix: x', branch: '' });
		assert.deepStrictEqual(parseSubject('custom'), { name: 'custom', branch: '' });
		assert.strictEqual(cleanStashName('Here is a name:\n\n- "Discount rules for the cart."\n'), 'Discount rules for the cart');
	});
});
