import * as assert from 'assert';
import type { GitAPI, GitRepository } from '../../git/api';
import { showError } from '../../core/errors';
import { naming } from '../../ui/announce';
import { commitFromBox } from '../../ui/commit';
import { fetchBranches, pullBranch, pushBranch } from '../../ui/sync';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('push, pull and fetch', function () {
	this.timeout(60_000);
	if (process.platform === 'win32') {
		return; // the hooks are shell scripts
	}
	let t: TestRepository;
	let remote: ReturnType<TestRepository['addRemote']>;
	setup(async () => {
		t = await openTestRepository();
		remote = t.addRemote();
		await t.repo.status();
	});
	teardown(() => {
		t.restoreDialogs();
		t.remove();
	});
	const commit = (name: string) => {
		t.stage(name, `${name}\n`);
		t.git('commit', '-q', '-m', `add ${name}`);
		return t.git('rev-parse', 'HEAD');
	};
	const push = () => pushBranch(t.api, t.repo);
	const pull = () => pullBranch(t.api, t.repo);

	test('pushes without asking when the branch is on the remote', async () => {
		const asked = t.answer('showWarningMessage', () => undefined);
		const head = commit('b.txt');
		await push();
		assert.strictEqual(remote.head(), head);
		await push();
		assert.deepStrictEqual(asked, []);
	});
	test('asks before a new branch goes out, and then follows it', async () => {
		t.git('checkout', '-q', '-b', 'feat/new');
		const head = commit('b.txt');
		t.answer('showWarningMessage', () => undefined);
		await push();
		assert.ok(!remote.has('feat/new'));
		const asked = t.answer('showWarningMessage', buttons => buttons[0]);
		await push();
		assert.match(asked[0], /Publish feat\/new/);
		assert.strictEqual(remote.head('feat/new'), head);
		assert.strictEqual(t.git('rev-parse', '--abbrev-ref', '@{u}'), 'origin/feat/new');
	});
	test('a branch started from origin/main does not end up on main by itself', async () => {
		t.git('checkout', '-q', '-b', 'fix', '--track', 'origin/main');
		const main = remote.head();
		const head = commit('b.txt');
		const offered: string[] = [];
		const asked = t.answer('showWarningMessage', buttons => {
			offered.push(...buttons);
			return buttons[0];
		});
		await push();
		assert.match(asked[0], /follows origin\/main/);
		assert.deepStrictEqual(offered, ['Push to origin/fix', 'Push to origin/main']);
		assert.deepStrictEqual([remote.head(), remote.head('fix')], [main, head]);
	});
	test('never forces: stops when the remote is ahead, known or not', async () => {
		remote.commit('theirs.txt', 'x\n');
		const theirs = remote.head();
		commit('b.txt');
		await assert.rejects(push(), /has commits that you do not have. Pull first/);
		await fetchBranches(t.api, t.repo);
		await assert.rejects(push(), /has 1 commit that you do not have. Pull first/);
		assert.strictEqual(remote.head(), theirs);
	});
	test('offers to skip a failing pre-push hook, for the same commits only', async () => {
		t.hook('pre-push', '#!/bin/sh\necho "tests fail" >&2\nexit 1\n');
		const before = remote.head();
		commit('b.txt');
		let pick: (value: string | undefined) => void = () => undefined;
		const shown = t.answer('showErrorMessage', () => new Promise(resolve => { pick = resolve; }));
		await push();
		await until(() => shown.length === 1, 'the offer');
		assert.match(shown[0], /pre-push hook stopped the push.*tests fail/);
		const newer = commit('c.txt');
		pick('Push (No Hooks)');
		await until(() => shown.length === 2, 'the refusal');
		assert.match(shown[1], /new commits since the hook failed/);
		assert.strictEqual(remote.head(), before);

		await push();
		await until(() => shown.length === 3, 'the second offer');
		pick('Push (No Hooks)');
		await until(() => remote.head() === newer, 'the push');
	});
	test('does not skip the hook where Git LFS needs it', async () => {
		t.stage('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
		t.git('commit', '-q', '-m', 'chore: lfs');
		t.hook('pre-push', '#!/bin/sh\nexit 1\n');
		await assert.rejects(push(), /uses Git LFS/);
	});
	test('says so when the server refuses, without blaming a hook here', async () => {
		t.hook('pre-push', '#!/bin/sh\nexit 0\n');
		t.git('--git-dir', '../origin.git', 'config', 'receive.denyDeletes', 'true');
		t.git('--git-dir', '../origin.git', 'config', 'receive.maxInputSize', '1');
		commit('b.txt');
		await assert.rejects(push(), error => error instanceof Error && error.constructor.name === 'KomitError' && /git push failed/.test(error.message));
	});
	test('commit & push, and what is left when only the commit works', async () => {
		t.stage('b.txt', 'b\n');
		await t.repo.status();
		t.repo.inputBox.value = 'feat: b';
		await commitFromBox(t.api, t.repo, { push: true });
		assert.strictEqual(remote.head(), t.git('rev-parse', 'HEAD'));

		remote.commit('theirs.txt', 'x\n');
		t.stage('c.txt', 'c\n');
		await t.repo.status();
		t.repo.inputBox.value = 'feat: c';
		await assert.rejects(commitFromBox(t.api, t.repo, { push: true }), /^KomitError: Committed, but not pushed\. .*Pull first/);
		assert.strictEqual(t.subject(), 'feat: c');
	});

	test('says once that it worked, and what is left when it did not', async () => {
		const buttons: string[][] = [];
		const told = t.answer('showInformationMessage', offered => {
			buttons.push(offered);
			return undefined;
		});
		// Other tests leave repositories open, which would put a name in front.
		const having = (...repositories: GitRepository[]): GitAPI => Object.create(t.api, { repositories: { value: repositories } });
		const alone = having(t.repo);
		const box = async (name: string) => {
			t.stage(name, `${name}\n`);
			await t.repo.status();
			t.repo.inputBox.value = `feat: ${name}`;
		};
		await box('b.txt');
		await commitFromBox(alone, t.repo);
		await pushBranch(alone, t.repo);
		await pushBranch(alone, t.repo);
		await box('c.txt');
		await commitFromBox(alone, t.repo, { push: true });
		assert.deepStrictEqual(told.splice(0), ['Komit: committed to main', 'Komit: pushed main to origin', 'Komit: committed and pushed main to origin']);

		t.git('checkout', '-q', '-b', 'feat/new');
		t.answer('showWarningMessage', () => undefined);
		await box('d.txt');
		await commitFromBox(alone, t.repo, { push: true });
		t.repo.inputBox.value = 'feat: better';
		await commitFromBox(alone, t.repo, { amend: true });
		assert.deepStrictEqual(told.splice(0), ['Komit: committed to feat/new, but did not push', 'Komit: amended the last commit on feat/new']);

		t.git('checkout', '-q', 'main');
		remote.commit('theirs.txt', 'x\n');
		await box('e.txt');
		await assert.rejects(commitFromBox(alone, t.repo, { push: true }));
		assert.deepStrictEqual(told, [], 'the error says it all');

		await box('f.txt');
		await commitFromBox(having(t.repo, t.repo), t.repo);
		assert.strictEqual(told.at(-1), 'Komit: [repo] committed to main', 'names the repository when there are more');
		const failed = t.answer('showErrorMessage', () => undefined);
		const work = () => Promise.reject(new Error('no luck'));
		for (const api of [alone, having(t.repo, t.repo)]) {
			await naming(api, t.repo, work).catch(showError);
		}
		assert.deepStrictEqual(failed, ['Komit: no luck', 'Komit: [repo] no luck']);
		assert.ok(buttons.every(b => !b.length), 'no pull request on a remote that is just a folder');
	});
	test('offers a pull request after a push, but not on the branch others merge into', async () => {
		const buttons: string[][] = [];
		t.answer('showInformationMessage', offered => {
			buttons.push(offered);
			return undefined;
		});
		t.git('remote', 'set-url', 'origin', 'https://gitlab.example.test/me/repo.git');
		t.git('remote', 'set-url', '--push', 'origin', '../origin.git');
		commit('b.txt');
		await push();
		t.git('checkout', '-q', '-b', 'feat/new');
		t.answer('showWarningMessage', offered => offered[0]);
		commit('c.txt');
		await push();
		t.git('remote', 'set-url', 'origin', 'git@github.com:me/repo.git');
		commit('d.txt');
		await push();
		assert.deepStrictEqual(buttons, [[], ['Create MR'], ['Create PR']]);
	});

	test('pulls what is new, and leaves local changes in peace', async () => {
		remote.commit('theirs.txt', 'x\n');
		t.write('a.txt', 'mine\n');
		await pull();
		assert.strictEqual(t.git('rev-parse', 'HEAD'), remote.head());
		assert.strictEqual(t.git('status', '--short'), 'M a.txt');
		remote.commit('a.txt', 'theirs\n');
		const head = t.git('rev-parse', 'HEAD');
		await assert.rejects(pull(), /would overwrite changes you have not committed/);
		assert.strictEqual(t.git('rev-parse', 'HEAD'), head);
	});
	for (const how of ['Merge', 'Rebase', undefined]) {
		test(`when both sides moved it asks: ${how ?? 'no answer'}`, async () => {
			remote.commit('theirs.txt', 'x\n');
			const mine = commit('b.txt');
			const asked = t.answer('showWarningMessage', () => how);
			await pull();
			assert.match(asked[0], /both have new commits/);
			const parents = t.git('log', '-1', '--format=%P').split(' ').length;
			if (how === 'Merge') {
				assert.deepStrictEqual([parents, t.count()], [2, 4]);
			} else if (how === 'Rebase') {
				assert.deepStrictEqual([parents, t.count(), t.git('rev-parse', 'HEAD~1')], [1, 3, remote.head()]);
			} else {
				assert.strictEqual(t.git('rev-parse', 'HEAD'), mine);
			}
		});
	}
	test('does not ask when git was told, and explains a conflict', async () => {
		t.git('config', 'pull.rebase', 'false');
		remote.commit('a.txt', 'theirs\n');
		t.stage('a.txt', 'mine\n');
		t.git('commit', '-q', '-m', 'mine');
		const asked = t.answer('showWarningMessage', () => undefined);
		await assert.rejects(pull(), /stopped on conflicts/);
		assert.deepStrictEqual(asked, []);
		assert.match(t.git('status', '--short'), /^(UU|AA) a.txt/);
	});
	test('fetch changes no file', async () => {
		remote.commit('theirs.txt', 'x\n');
		const head = t.git('rev-parse', 'HEAD');
		await fetchBranches(t.api, t.repo);
		assert.deepStrictEqual([t.git('rev-parse', 'HEAD'), t.repo.state.HEAD?.behind], [head, 1]);
	});
});
