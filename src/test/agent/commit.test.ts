import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import * as assert from 'assert';
import { call } from '../../agent/client';
import { supported, useAgent } from './fixture';

suite('agent commits', function () {
	if (!supported) {
		return;
	}
	const f = useAgent();
	const { git, change, komit, setting, count } = f;

	test('komit commit writes a message, asks, and commits it', async () => {
		change('b.txt', 'two\n');
		const { code, out, err } = await komit(['commit']);
		assert.strictEqual(code, 0, err);
		assert.match(out, /^Committed [0-9a-f]{7} on main/);
		assert.strictEqual(git('log', '-1', '--format=%B'), 'feat: add things\n\n- One bullet');
		assert.strictEqual(f.asked.length, 1);
		assert.match(f.asked[0].detail, /Branch: main\nStaged: 1 file\n\nfeat: add things/);
		assert.strictEqual(execFileSync('cat', [join(f.dir, 'nested')], { encoding: 'utf8' }), '1');
	});

	test('declining leaves everything as it was', async () => {
		change('c.txt', 'x\n');
		const before = count();
		f.answer = async () => undefined;
		const { code, err } = await komit(['commit']);
		assert.strictEqual(code, 1);
		assert.match(err, /declined/);
		assert.strictEqual(count(), before);
		assert.strictEqual(git('diff', '--cached', '--name-only'), 'c.txt');
	});

	test('refuses a draft when something else has been staged since', async () => {
		change('d.txt', 'x\n');
		const before = count();
		const { draftId } = await call(f.home, 'generateCommit', { path: f.repoDir });
		change('secret.txt', 'x\n');
		await assert.rejects(call(f.home, 'commit', { draftId }), /not the ones this message was written for/);
		assert.strictEqual(f.asked.length, 0);
		assert.strictEqual(count(), before);
	});

	test('refuses when the staged changes move while the dialog is open', async () => {
		change('d.txt', 'x\n');
		const before = count();
		const { draftId } = await call(f.home, 'generateCommit', { path: f.repoDir });
		f.answer = async buttons => {
			change('late.txt', 'x\n');
			return buttons[0];
		};
		await assert.rejects(call(f.home, 'commit', { draftId }), /not the ones/);
		assert.strictEqual(count(), before);
	});

	test('a click after the agent has gone does nothing', async () => {
		change('e.txt', 'x\n');
		const before = count();
		const { draftId } = await call(f.home, 'generateCommit', { path: f.repoDir });
		const abort = new AbortController();
		let clicked!: () => void;
		const click = new Promise<void>(r => { clicked = r; });
		f.answer = async buttons => {
			abort.abort();
			await click;
			return buttons[0];
		};
		await assert.rejects(call(f.home, 'commit', { draftId }, abort.signal), /Cancelled/);
		await new Promise(r => setTimeout(r, 200));
		clicked();
		await new Promise(r => setTimeout(r, 800));
		assert.strictEqual(count(), before);
	});

	test('commits an edited message without the credit the agent added', async () => {
		change('f.txt', 'x\n');
		const { draftId } = await call(f.home, 'generateCommit', { path: f.repoDir, hint: 'because of f' });
		assert.match(execFileSync('cat', [join(f.dir, 'prompt')], { encoding: 'utf8' }), /because of f/);
		const done = await call(f.home, 'commit', { draftId, message: 'fix: edited\n\nCo-Authored-By: Claude <c@example.test>' });
		assert.strictEqual(git('log', '-1', '--format=%B'), 'fix: edited');
		assert.match(done.note ?? '', /do not amend/);
		await assert.rejects(call(f.home, 'commit', { draftId }), /no commit draft/);
	});

	test('the permission setting is obeyed', async () => {
		change('g.txt', 'x\n');
		const before = count();
		const { draftId } = await call(f.home, 'generateCommit', { path: f.repoDir });
		await setting('agent.commit', 'never');
		await assert.rejects(call(f.home, 'commit', { draftId }), /turned off/);
		assert.strictEqual(count(), before);
		await setting('agent.commit', 'allow');
		await call(f.home, 'commit', { draftId });
		assert.strictEqual(count(), before + 1);
		assert.strictEqual(f.asked.length, 0);
	});
});
