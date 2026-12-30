import * as assert from 'assert';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { commitStaged, HookFailure } from '../../git/commit';
import { changeableCommit, undoCommit } from '../../git/last-commit';
import { commitFromBox, undoLastCommit } from '../../ui/commit';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('commit, amend and undo', function () {
	this.timeout(60_000);
	if (process.platform === 'win32') {
		return; // the hooks are shell scripts
	}
	let t: TestRepository;
	setup(async () => { t = await openTestRepository(); });
	teardown(() => {
		t.restoreDialogs();
		t.remove();
	});
	const box = (text: string) => { t.repo.inputBox.value = text; };
	const refreshed = () => t.repo.status();

	test('amends the content, the message, or only one of them', async () => {
		t.stage('b.txt', 'b\n');
		t.git('commit', '-q', '-m', 'feat: two', '-m', 'body');
		const parent = t.git('rev-parse', 'HEAD~1');

		t.stage('c.txt', 'c\n');
		box('');
		await commitFromBox(t.api, t.repo, { amend: true });
		assert.strictEqual(t.git('log', '-1', '--format=%B'), 'feat: two\n\nbody', 'an empty box keeps the message');
		assert.strictEqual(t.git('show', '--format=', '--name-only', 'HEAD'), 'b.txt\nc.txt');

		box('feat: renamed');
		await commitFromBox(t.api, t.repo, { amend: true });
		assert.strictEqual(t.subject(), 'feat: renamed');
		assert.strictEqual(t.git('rev-parse', 'HEAD~1'), parent);
		assert.strictEqual(t.repo.inputBox.value, '');
		await assert.rejects(commitStaged(t.api, t.repo, '', { amend: true }), /nothing to amend/);
	});
	test('the first commit can be amended but not undone', async () => {
		await commitStaged(t.api, t.repo, 'chore: begin', { amend: true });
		assert.deepStrictEqual([t.subject(), t.count()], ['chore: begin', 1]);
		await assert.rejects(undoLastCommit(t.api, t.repo), /first one/);
	});
	test('undo stages the changes again and brings the message back', async () => {
		t.stage('b.txt', 'b\n');
		t.git('commit', '-q', '-m', 'feat: two', '-m', 'body');
		t.write('b.txt', 'b\nnot staged\n');
		t.stage('c.txt', 'c\n');
		box('');
		await undoLastCommit(t.api, t.repo);
		assert.strictEqual(t.count(), 1);
		assert.strictEqual(t.git('diff', '--cached', '--name-status'), 'A\tb.txt\nA\tc.txt');
		assert.strictEqual(t.git('diff', '--name-only'), 'b.txt', 'work in progress is untouched');
		assert.strictEqual(t.repo.inputBox.value, 'feat: two\n\nbody');
	});
	test('undo asks before it replaces text, and can be called off', async () => {
		t.stage('b.txt', 'b\n');
		t.git('commit', '-q', '-m', 'feat: two');
		box('my notes');
		t.answer('showWarningMessage', () => undefined);
		await undoLastCommit(t.api, t.repo);
		assert.deepStrictEqual([t.count(), t.repo.inputBox.value], [2, 'my notes']);
		t.answer('showWarningMessage', buttons => buttons[1]);
		await undoLastCommit(t.api, t.repo);
		assert.deepStrictEqual([t.count(), t.repo.inputBox.value], [1, 'my notes']);
	});
	test('undo does nothing when another commit came in between', async () => {
		t.stage('b.txt', 'b\n');
		t.git('commit', '-q', '-m', 'feat: two');
		const seen = await changeableCommit(t.api.git.path, t.cwd, 'undo');
		t.stage('c.txt', 'c\n');
		t.git('commit', '-q', '-m', 'feat: three');
		await assert.rejects(undoCommit(t.api.git.path, t.cwd, seen), /another one by now/);
		assert.strictEqual(t.subject(), 'feat: three');
	});
	test('refuses a commit that is on a remote, a merge, and a commit in the middle of a rebase', async () => {
		const refuses = async (why: RegExp) => {
			const before = t.git('rev-parse', 'HEAD');
			await assert.rejects(commitStaged(t.api, t.repo, 'x', { amend: true }), why);
			await assert.rejects(undoLastCommit(t.api, t.repo), why);
			assert.strictEqual(t.git('rev-parse', 'HEAD'), before);
		};
		t.stage('b.txt', 'b\n');
		t.git('commit', '-q', '-m', 'feat: two');
		t.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
		await refuses(/already on origin\/main/);

		t.git('checkout', '-q', '-b', 'side', 'HEAD~1');
		t.stage('b.txt', 'other\n');
		t.git('commit', '-q', '-m', 'feat: side');
		assert.throws(() => t.git('rebase', 'main'));
		await refuses(/a rebase is in progress/);
		t.git('rebase', '--abort');
		assert.throws(() => t.git('merge', 'main'));
		await refuses(/a merge is in progress/);
		t.git('add', 'b.txt');
		t.git('commit', '-q', '-m', 'merge');
		await refuses(/merge commit/);
	});

	for (const name of ['pre-commit', 'prepare-commit-msg', 'commit-msg']) {
		test(`offers to skip a failing ${name} hook, for the same changes only`, async () => {
			t.hook(name, '#!/bin/sh\necho "says no" >&2\nexit 1\n');
			t.hook('post-commit', '#!/bin/sh\ntouch post-ran\n');
			t.stage('b.txt', 'b\n');
			await refreshed();
			box('feat: two');
			let pick: (value: string | undefined) => void = () => undefined;
			const shown = t.answer('showErrorMessage', () => new Promise(resolve => { pick = resolve; }));

			await commitFromBox(t.api, t.repo);
			await until(() => shown.length === 1, 'the offer');
			assert.match(shown[0], /a hook stopped the commit.*says no/);
			assert.strictEqual(t.count(), 1);
			pick('Commit (No Hooks)');
			await until(() => t.count() === 2, 'the commit');
			assert.strictEqual(t.subject(), 'feat: two');
			assert.ok(!existsSync(join(t.cwd, 'post-ran')), 'no hook at all ran');
			await until(() => t.repo.inputBox.value === '', 'emptying the box');

			t.stage('c.txt', 'c\n');
			await refreshed();
			box('feat: three');
			await commitFromBox(t.api, t.repo);
			await until(() => shown.length === 2, 'the second offer');
			t.stage('d.txt', 'd\n');
			pick('Commit (No Hooks)');
			await until(() => shown.length === 3, 'the refusal');
			assert.match(shown[2], /changed since the hook failed/);
			assert.strictEqual(t.count(), 2);
		});
	}
	test('knows a hook that cannot start from a problem of git itself', async () => {
		t.stage('b.txt', 'b\n');
		t.hook('pre-commit', '#!/no/such/program\n');
		await assert.rejects(commitStaged(t.api, t.repo, 'x'), HookFailure);
		t.hook('pre-commit', '#!/bin/sh\nexit 0\n');
		t.git('config', 'commit.gpgsign', 'true');
		t.git('config', 'gpg.program', 'false');
		await assert.rejects(commitStaged(t.api, t.repo, 'x'), error => !(error instanceof HookFailure));
	});
	test('still signs a commit without hooks', async () => {
		execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(t.cwd, '.git', 'key')]);
		t.git('config', 'commit.gpgsign', 'true');
		t.git('config', 'gpg.format', 'ssh');
		t.git('config', 'user.signingkey', join(t.cwd, '.git', 'key.pub'));
		t.stage('b.txt', 'b\n');
		await commitStaged(t.api, t.repo, 'feat: signed', { noHooks: true });
		assert.match(t.git('cat-file', 'commit', 'HEAD'), /BEGIN SSH SIGNATURE/);
	});
	test('amends without hooks, and never retries on its own', async () => {
		t.hook('pre-commit', '#!/bin/sh\nexit 1\n');
		await assert.rejects(commitStaged(t.api, t.repo, 'chore: x', { amend: true }), HookFailure);
		await commitStaged(t.api, t.repo, 'chore: "quoted" $HOME\n\n- `x`', { amend: true, noHooks: true });
		assert.strictEqual(t.git('log', '-1', '--format=%B'), 'chore: "quoted" $HOME\n\n- `x`');
		assert.strictEqual(t.count(), 1);
		assert.strictEqual(t.git('config', 'core.hooksPath'), '.git/hooks', 'the setting of the repository stays');
	});
});
