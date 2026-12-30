import * as assert from 'assert';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { currentOperation } from '../../git/operation';
import { abortCurrent, continueCurrent, markResolved } from '../../ui/operation';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('conflicts', function () {
	this.timeout(60_000);
	let t: TestRepository;
	setup(async () => {
		t = await openTestRepository();
		t.git('checkout', '-q', '-b', 'side');
		t.stage('a.txt', 'side\n');
		t.git('commit', '-q', '-m', 'side one');
		t.stage('a.txt', 'side two\n');
		t.git('commit', '-q', '-m', 'side two');
		t.git('checkout', '-q', 'main');
		t.stage('a.txt', 'main\n');
		t.git('commit', '-q', '-m', 'main one');
	});
	teardown(() => {
		t.restoreDialogs();
		t.remove();
	});
	const stop = async (...args: string[]) => {
		assert.throws(() => t.git(...args));
		await t.repo.status();
		await until(() => t.repo.state.mergeChanges.length > 0, 'seeing the conflict');
	};
	const operation = () => currentOperation(t.api.git.path, t.cwd);
	const resolve = (name = 'a.txt') => markResolved(t.api, t.repo, join(t.cwd, name));

	test('a merge: resolve, continue with the message from the box', async () => {
		await stop('merge', 'side');
		await assert.rejects(continueCurrent(t.api, t.repo), /1 file still has conflicts/);
		const asked = t.answer('showWarningMessage', () => undefined);
		await resolve();
		assert.match(asked[0], /still has conflict markers/);
		assert.match(t.git('status', '--short'), /^UU/);
		t.write('a.txt', 'both\n');
		await resolve();
		assert.strictEqual(asked.length, 1);
		t.repo.inputBox.value = 'merge: side into main';
		await continueCurrent(t.api, t.repo);
		assert.deepStrictEqual([t.subject(), t.git('log', '-1', '--format=%P').split(' ').length, await operation(), t.repo.inputBox.value],
			['merge: side into main', 2, undefined, '']);
	});
	test('a rebase: stops at each commit and keeps the messages', async () => {
		t.git('checkout', '-q', 'side');
		await stop('rebase', 'main');
		t.write('a.txt', 'main and side\n');
		await resolve();
		await assert.rejects(continueCurrent(t.api, t.repo), /next commit of the rebase has conflicts too/);
		await t.repo.status();
		t.write('a.txt', 'main and side two\n');
		await resolve();
		await continueCurrent(t.api, t.repo);
		assert.strictEqual(t.git('log', '-3', '--format=%s'), 'side two\nside one\nmain one');
		assert.strictEqual(await operation(), undefined);
	});
	test('abort asks, and goes back to before', async () => {
		const head = t.git('rev-parse', 'HEAD');
		for (const [name, args] of [['Merge', ['merge', 'side']], ['Cherry-pick', ['cherry-pick', 'side']]] as const) {
			await stop(...args);
			t.answer('showWarningMessage', () => undefined);
			await abortCurrent(t.api, t.repo);
			assert.ok(await operation());
			t.answer('showWarningMessage', buttons => {
				assert.strictEqual(buttons[0], `Abort ${name}`);
				return buttons[0];
			});
			await abortCurrent(t.api, t.repo);
			assert.deepStrictEqual([await operation(), t.git('status', '--short'), t.git('rev-parse', 'HEAD')], [undefined, '', head]);
		}
		await assert.rejects(abortCurrent(t.api, t.repo), /nothing to abort/);
		await assert.rejects(continueCurrent(t.api, t.repo), /nothing to continue/);
	});
	for (const answer of ['Keep File', 'Delete File']) {
		test(`changed here, deleted there: ${answer}`, async () => {
			t.git('checkout', '-q', '-b', 'del', 'HEAD~1');
			t.git('rm', '-q', 'a.txt');
			t.git('commit', '-q', '-m', 'delete');
			t.git('checkout', '-q', 'main');
			await stop('merge', 'del');
			t.answer('showWarningMessage', () => undefined);
			await resolve();
			assert.ok(t.repo.state.mergeChanges.length > 0);
			t.answer('showWarningMessage', () => answer);
			await resolve();
			await continueCurrent(t.api, t.repo);
			assert.strictEqual(existsSync(join(t.cwd, 'a.txt')), answer === 'Keep File');
			assert.strictEqual(t.git('status', '--short'), '');
		});
	}
	test('takes no path that is not in conflict', async () => {
		await stop('merge', 'side');
		await assert.rejects(resolve('b.txt'), /no conflict any more/);
	});
});
