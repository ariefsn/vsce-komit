import * as assert from 'assert';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { cleanBranchName, suggestBranchName } from '../../generate/branch-name';
import { switchableBranches } from '../../git/switch';
import type { Provider } from '../../providers/types';
import { startBranch, switchTo } from '../../ui/branch';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('branches', function () {
	this.timeout(60_000);
	let t: TestRepository;
	const information = vscode.window.showInformationMessage;
	setup(async () => { t = await openTestRepository(); });
	teardown(() => {
		Object.assign(vscode.window, { showInformationMessage: information });
		t.restoreDialogs();
		t.remove();
	});
	const current = () => t.git('branch', '--show-current');
	/** A branch on which a.txt differs and u.txt exists. */
	const side = () => {
		t.git('checkout', '-q', '-b', 'side');
		t.stage('a.txt', 'side\n');
		t.stage('u.txt', 'side\n');
		t.git('commit', '-q', '-m', 'side');
		t.git('checkout', '-q', 'main');
	};

	test('lists local ones, and remote ones that are not here yet', async () => {
		const remote = t.addRemote();
		remote.commit('x.txt', 'x\n', 'team/fix');
		t.git('fetch', '-q');
		t.git('remote', 'set-head', 'origin', 'main');
		assert.deepStrictEqual(await switchableBranches(t.api.git.path, t.cwd), { local: ['main'], remote: ['origin/team/fix'] });
		await switchTo(t.api, t.repo, 'origin/team/fix');
		assert.deepStrictEqual([current(), t.git('rev-parse', '--abbrev-ref', '@{u}')], ['team/fix', 'origin/team/fix']);
	});
	test('takes changes along when it can, and never confuses a branch with a file', async () => {
		t.git('branch', 'a.txt');
		t.write('a.txt', 'work\n');
		await switchTo(t.api, t.repo, 'a.txt');
		assert.deepStrictEqual([current(), t.git('status', '--short')], ['a.txt', 'M a.txt']);
		await assert.rejects(switchTo(t.api, t.repo, 'gone'), /no branch gone/);
	});
	test('offers to stash what is in the way, and can bring it back', async () => {
		side();
		t.stage('b.txt', 'staged\n');
		t.write('a.txt', 'work\n');
		t.answer('showWarningMessage', () => undefined);
		await switchTo(t.api, t.repo, 'side');
		assert.deepStrictEqual([current(), t.git('stash', 'list')], ['main', '']);

		const told: string[] = [];
		Object.assign(vscode.window, { showInformationMessage: async (text: string) => { told.push(text); } });
		t.answer('showWarningMessage', buttons => buttons[0]);
		await switchTo(t.api, t.repo, 'side');
		assert.deepStrictEqual([current(), t.git('status', '--short')], ['side', '']);
		assert.match(told[0], /Your changes are in a stash/);
		t.git('checkout', '-q', 'main');
		t.git('stash', 'pop', '--index');
		assert.strictEqual(t.git('status', '--short'), 'M a.txt\nA  b.txt');
	});
	test('stashes new files when those are in the way, and restores the right stash', async () => {
		side();
		t.write('u.txt', 'new\n');
		let restore: (choice: string | undefined) => void = () => undefined;
		Object.assign(vscode.window, { showInformationMessage: (_text: string, ...buttons: string[]) => new Promise(resolve => { restore = () => resolve(buttons[0]); }) });
		t.answer('showWarningMessage', buttons => buttons[0]);
		await switchTo(t.api, t.repo, 'side');
		assert.strictEqual(current(), 'side');
		t.git('checkout', '-q', 'main');
		t.write('a.txt', 'another\n');
		t.git('stash', '-q');
		restore(undefined);
		await until(() => existsSync(join(t.cwd, 'u.txt')), 'the restore');
		await until(() => t.git('stash', 'list').split('\n').length === 1, 'dropping it');
		assert.strictEqual(t.git('status', '--short'), '?? u.txt');
	});
	test('creates one with the changes on it, and refuses a bad or taken name', async () => {
		t.stage('b.txt', 'b\n');
		for (const [name, why] of [['', /Enter a name/], ['a b', /cannot be/], ['-x', /cannot be/], ['@{-1}', /cannot be/], ['x..y', /cannot be/], ['main', /already is/]] as const) {
			await assert.rejects(startBranch(t.api, t.repo, name), why);
		}
		await startBranch(t.api, t.repo, ' feat/new ');
		assert.deepStrictEqual([current(), t.git('status', '--short')], ['feat/new', 'A  b.txt']);
	});
	test('stays put while a merge waits', async () => {
		side();
		t.stage('a.txt', 'main\n');
		t.git('commit', '-q', '-m', 'main');
		assert.throws(() => t.git('merge', 'side'));
		await assert.rejects(switchTo(t.api, t.repo, 'side'), /merge is in progress/);
		await assert.rejects(startBranch(t.api, t.repo, 'new'), /merge is in progress/);
	});

	test('proposes a name from the changes, without what is excluded', async () => {
		let prompt = '';
		const provider = { destination: 'Test', generate: async (text: string) => { prompt = text; return '`feat/add-things`\n'; } } as unknown as Provider;
		const ask = () => suggestBranchName(t.api, t.repo, provider, new vscode.CancellationTokenSource().token);
		await assert.rejects(ask(), /no changes/);
		t.write('new.txt', 'secret-free\n');
		t.write('.env', 'TOKEN=hunter2\n');
		t.write('a.txt', 'changed\n');
		assert.strictEqual(await ask(), 'feat/add-things');
		assert.ok(prompt.includes('new.txt') && prompt.includes('+changed') && !prompt.includes('.env') && !prompt.includes('hunter2'), prompt);
		t.git('add', 'new.txt');
		await ask();
		assert.ok(prompt.includes('+secret-free') && !prompt.includes('+changed'), 'only what is staged');
	});
	test('cleans up what a model answers', () => {
		for (const [answer, name] of [
			['feat/add-login', 'feat/add-login'], ['```\nfix/x\n```', 'fix/x'], ['Branch name: "feat/Add login!"', 'feat/Add-login'],
			['Here is one:\n\n- `docs/readme`', 'docs/readme'], ['../../etc', 'etc'], ['-rf', 'rf'], ['a..b//c.lock', 'a.b/c'], ['???', ''],
		]) {
			assert.strictEqual(cleanBranchName(answer), name, answer);
		}
	});
});
