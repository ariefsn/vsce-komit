import * as assert from 'assert';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type * as vscode from 'vscode';
import { bin, discardChanges } from '../../ui/discard';
import { openTestRepository, type TestRepository, until } from './fixture';

suite('discard', function () {
	this.timeout(60_000);
	let t: TestRepository;
	let undo: (() => void) | undefined;
	let trashed: string[];
	const put = bin.put;
	setup(async () => {
		t = await openTestRepository();
		undo = undefined;
		trashed = [];
		bin.put = async (uri: vscode.Uri) => {
			trashed.push(uri.fsPath.slice(t.cwd.length + 1));
			rmSync(uri.fsPath);
		};
		t.answer('showWarningMessage', buttons => buttons[0]);
		t.answer('showInformationMessage', buttons => new Promise(resolve => { undo = () => resolve(buttons[0]); }));
	});
	teardown(() => {
		bin.put = put;
		t.restoreDialogs();
		t.remove();
	});
	const read = (name: string) => readFileSync(join(t.cwd, name), 'utf8');
	const discard = (...names: string[]) =>
		discardChanges(t.api, t.repo, path => !names.length || names.includes(path.slice(t.cwd.length + 1)));

	test('does nothing without a yes, and says how much is at stake', async () => {
		t.write('a.txt', 'work\n');
		t.write('new.txt', 'n\n');
		const asked = t.answer('showWarningMessage', () => undefined);
		await discard();
		assert.match(asked[0], /Discard the changes in 2 files/);
		assert.deepStrictEqual([read('a.txt'), read('new.txt')], ['work\n', 'n\n']);
	});
	test('goes back to what is staged, not further, and can be undone', async () => {
		t.stage('a.txt', 'staged\n');
		t.write('a.txt', 'staged\nwork\n');
		t.stage('gone.txt', 'g\n');
		t.git('commit', '-q', '-m', 'gone', '--', 'gone.txt');
		rmSync(join(t.cwd, 'gone.txt'));
		await discard();
		assert.deepStrictEqual([read('a.txt'), existsSync(join(t.cwd, 'gone.txt'))], ['staged\n', true]);
		assert.strictEqual(t.git('diff', '--cached', '--name-only'), 'a.txt');
		assert.strictEqual(t.git('stash', 'list'), '', 'the copy for undo is not a stash');

		undo!();
		await until(() => read('a.txt') === 'staged\nwork\n', 'the undo');
		await until(() => !existsSync(join(t.cwd, 'gone.txt')), 'deleting it again');
		assert.strictEqual(t.git('show', ':a.txt'), 'staged');
	});
	test('touches only the chosen files, whatever their names', async () => {
		for (const name of ['*.txt', 'ü "q".txt', 'b.txt']) {
			t.stage(name, 'old\n');
		}
		t.git('commit', '-q', '-m', 'names');
		for (const name of ['*.txt', 'ü "q".txt', 'b.txt']) {
			t.write(name, 'work\n');
		}
		await discard('*.txt', 'ü "q".txt');
		assert.deepStrictEqual(['*.txt', 'ü "q".txt', 'b.txt'].map(read), ['old\n', 'old\n', 'work\n']);
	});
	test('puts new files in the Trash, but no repository', async () => {
		t.write('new.txt', 'n\n');
		t.write('later.txt', 'l\n');
		t.git('add', '-N', 'later.txt');
		mkdirSync(join(t.cwd, 'inner'));
		t.git('init', '-q', 'inner');
		t.write('inner/x', 'x\n');
		// The editor may leave the repository out by itself. If it does not, Komit has to.
		await discard().catch(error => assert.match(String(error), /1 file could not be moved to the Trash/));
		assert.deepStrictEqual(trashed.sort(), ['later.txt', 'new.txt']);
		assert.ok(existsSync(join(t.cwd, 'inner', 'x')));
		assert.strictEqual(t.git('status', '--short'), '?? inner/');
	});
	test('does not undo over newer work', async () => {
		t.write('a.txt', 'work\n');
		await discard();
		t.write('a.txt', 'newer\n');
		const errors = t.answer('showErrorMessage', () => undefined);
		undo!();
		await until(() => errors.length === 1, 'the refusal');
		assert.match(errors[0], /changed again/);
		assert.strictEqual(read('a.txt'), 'newer\n');
	});
	test('copies the files as they are when the user agrees, not when the dialog opened', async () => {
		t.write('a.txt', 'work\n');
		t.answer('showWarningMessage', buttons => {
			t.write('a.txt', 'more work\n');
			return buttons[0];
		});
		await discard();
		undo!();
		await until(() => read('a.txt') === 'more work\n', 'the undo');
	});
});
