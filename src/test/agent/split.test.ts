import { join } from 'node:path';
import * as assert from 'assert';
import { call } from '../../agent/client';
import { supported, useAgent } from './fixture';

suite('agent split', function () {
	if (!supported) {
		return;
	}
	this.timeout(30_000);
	const f = useAgent();
	const { git, change, count, script, setting } = f;
	const names = ['s1.txt', 's2.txt', 's3.txt'];
	setup(() => {
		script(join(f.dir, 'split-model'), 'cat > /dev/null; echo \'{"commits":[{"files":[1],"message":"feat: one"},{"files":[2,3],"message":"feat: two"}]}\'');
		names.forEach(n => change(n, `${n} ${Math.random()}\n`));
	});
	const useModel = () => setting('providers', [{ id: 'fake', label: 'Fake', type: 'cli', command: join(f.dir, 'split-model') }]);

	test('one dialog shows every commit, and a no makes none', async () => {
		await useModel();
		const before = count();
		const draft = await call(f.home, 'split', { path: f.repoDir });
		assert.deepStrictEqual(draft.commits, [{ message: 'feat: one', files: ['s1.txt'] }, { message: 'feat: two', files: ['s2.txt', 's3.txt'] }]);
		f.answer = async () => undefined;
		await assert.rejects(call(f.home, 'commit', { draftId: draft.draftId }), /declined/);
		assert.strictEqual(count(), before);
		assert.strictEqual(f.asked.length, 1);
		assert.match(f.asked[0].detail, /1\. feat: one[\s\S]*s1\.txt[\s\S]*2\. feat: two[\s\S]*s3\.txt/);
		assert.strictEqual(f.asked[0].buttons[0], 'Commit All (2)');

		f.answer = async buttons => buttons[0];
		const done = await call(f.home, 'commit', { draftId: draft.draftId });
		assert.strictEqual(done.commits?.length, 2);
		assert.strictEqual(count(), before + 2);
		await assert.rejects(call(f.home, 'commit', { draftId: draft.draftId }), /no commit draft/);
	});

	test('the agent can change the division, within what was changed', async () => {
		await useModel();
		const { draftId } = await call(f.home, 'split', { path: f.repoDir });
		await assert.rejects(call(f.home, 'commit', { draftId, commits: [{ message: 'x', files: ['a.txt'] }] }), /not one of the changed files/);
		await assert.rejects(call(f.home, 'commit', { draftId, commits: [{ message: 'x', files: ['s1.txt'] }, { message: 'y', files: ['s1.txt'] }] }), /two commits/);
		assert.strictEqual(f.asked.length, 0);
		const done = await call(f.home, 'commit', { draftId, commits: [{ message: 'feat: mine\n\nCo-Authored-By: Claude <c@example.test>', files: ['s2.txt', 's1.txt'] }] });
		assert.deepStrictEqual(done.leftOut, ['s3.txt']);
		assert.match(f.asked[0].detail, /Not in any commit:\n +s3\.txt/);
		assert.strictEqual(git('log', '-1', '--format=%B'), 'feat: mine');
		assert.strictEqual(git('diff', '--cached', '--name-only'), 's3.txt');
	});

	test('the permission setting is obeyed', async () => {
		await useModel();
		const before = count();
		const { draftId } = await call(f.home, 'split', { path: f.repoDir });
		await setting('agent.commit', 'never');
		await assert.rejects(call(f.home, 'commit', { draftId }), /turned off/);
		assert.strictEqual(count(), before);
	});
});
