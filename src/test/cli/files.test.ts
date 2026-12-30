import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as assert from 'assert';
import { type CommandLine, commandLine, supported } from './fixture';

suite('komit pull, fetch, switch, stash and discard', function () {
	if (!supported) {
		return;
	}
	this.timeout(60_000);
	let f: CommandLine;
	setup(() => { f = commandLine(); });
	teardown(() => f.remove());
	const read = (name: string) => readFileSync(join(f.cwd, name), 'utf8');
	const branch = () => f.git('symbolic-ref', '--short', 'HEAD');
	const ok = async (args: string[], steps: [string, string][] = []) => {
		const done = await f.typing(args, steps);
		assert.strictEqual(done.code, 0, done.err);
		assert.strictEqual(done.left, 0, done.err);
		return done;
	};
	const no = async (args: string[], problem: RegExp, steps: [string, string][] = []) => {
		const done = await f.typing(args, steps);
		assert.strictEqual(done.code, 1, done.err);
		assert.match(done.err, problem);
		assert.strictEqual(done.left, 0, done.err);
	};
	/** Runs the way back that a command printed. */
	const paste = (err: string, start: string) => {
		const line = err.split('\n').find(l => l.includes(start))!;
		execFileSync('/bin/sh', ['-c', line.slice(line.indexOf(start))], { cwd: f.cwd });
	};

	/** Somebody else's clone of a bare origin. */
	function remote() {
		const [bare, other] = [join(f.dir, 'origin.git'), join(f.dir, 'other')];
		execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
		f.git('remote', 'add', 'origin', bare);
		f.git('push', '-q', '-u', 'origin', 'main');
		execFileSync('git', ['clone', '-q', bare, other], { stdio: 'pipe' });
		const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=O', '-c', 'user.email=o@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: other, encoding: 'utf8', stdio: 'pipe' });
		return (text: string, on = 'main') => {
			git('checkout', '-q', '-B', on);
			execFileSync('/bin/sh', ['-c', `printf '%s\\n' "$1" > a.txt`, 'sh', text], { cwd: other });
			git('commit', '-qam', `their ${text}`);
			git('push', '-q', 'origin', on);
		};
	}

	test('fetch only looks, pull brings it in', async () => {
		await no(['pull'], /does not follow one/);
		await no(['fetch'], /no remote/);
		const commit = remote();
		commit('two');
		assert.match((await ok(['fetch'])).err, /1 commit to pull/);
		assert.strictEqual(read('a.txt'), 'one\n');
		await ok(['pull']);
		assert.strictEqual(read('a.txt'), 'two\n');
		assert.match((await ok(['pull'])).err, /already up to date/);
	});

	test('pull asks how to join two sides, and explains a conflict in terms of git', async () => {
		f.git('config', 'pull.rebase', 'false');
		f.git('config', '--unset', 'pull.rebase');
		const commit = remote();
		commit('two');
		f.write('a.txt', 'mine\n');
		f.git('commit', '-qam', 'mine');
		const head = f.git('rev-parse', 'HEAD');
		const env = { GIT_CONFIG_GLOBAL: '/dev/null' };
		const declined = await f.typing(['pull'], [['Rebase[\\s\\S]*Choose', 'q\n']], env);
		assert.strictEqual(declined.code, 1, declined.err);
		assert.match(declined.err, /Nothing was pulled in/);
		assert.strictEqual(f.git('rev-parse', 'HEAD'), head);
		const { code, err } = await f.typing(['pull'], [['Choose', 'r\n']], env);
		assert.strictEqual(code, 1, err);
		assert.match(err, /conflicts in a\.txt[\s\S]*git rebase --continue[\s\S]*git rebase --abort/);
		await no(['pull'], /rebase is in progress/);
		f.git('rebase', '--abort');
		assert.strictEqual(f.git('rev-parse', 'HEAD'), head);
	});

	test('a push that is not agreed to ends with 1', async () => {
		remote();
		f.git('checkout', '-q', '-b', 'feat/x');
		await no(['push'], /Nothing was pushed/, [['y/N', 'n\n']]);
	});

	test('switches by name, by number, back, and to a branch of the remote', async () => {
		const commit = remote();
		commit('fix', 'fix');
		f.git('fetch', '-q');
		await ok(['switch', '-c', 'feat/new']);
		assert.strictEqual(branch(), 'feat/new');
		await ok(['switch', 'fix']);
		assert.strictEqual(branch(), 'fix');
		assert.strictEqual(f.git('config', 'branch.fix.remote'), 'origin');
		await ok(['switch', '-']);
		assert.strictEqual(branch(), 'feat/new');
		await no(['switch', 'nope'], /no branch nope/);
		await no(['switch', 'origin/fix'], /already have fix/);
		await no(['switch', '-c', 'main'], /already is a branch main/);
		await no(['switch'], /Still on feat\/new/, [['Which branch', '\n']]);
		await ok(['switch'], [['1 +fix[\\s\\S]*Which branch', '1\n']]);
		assert.strictEqual(branch(), 'fix');
	});

	test('changes in the way go into a stash after a yes, and can come along', async () => {
		f.git('checkout', '-q', '-b', 'other');
		f.write('b.txt', 'b\n');
		f.write('a.txt', 'other\n');
		f.git('add', '.');
		f.git('commit', '-qm', 'other');
		f.git('checkout', '-q', 'main');
		f.write('b.txt', 'my new file\n');
		await no(['switch', 'other'], /Still on main/, [['Stash & Switch\\? \\[y/N', 'n\n']]);
		assert.strictEqual(read('b.txt'), 'my new file\n');
		await ok(['switch', 'other'], [['Stash & Switch\\? \\[y/N', 'y\n'], ['Switched to other[\\s\\S]*|Restore Here', 'n\n']]);
		assert.strictEqual(branch(), 'other');
		assert.match(f.git('stash', 'list'), /before switching to other/);
		assert.strictEqual(read('b.txt'), 'b\n');
	});

	test('stashes, lists, shows, pops and drops', async () => {
		await no(['stash'], /nothing to stash/);
		f.write('new.txt', 'n\n');
		await no(['stash'], /only new files/);
		f.write('a.txt', 'two\n');
		assert.match((await ok(['stash', '-m', 'first one'])).err, /1 new file stayed/);
		await ok(['stash', '-u', '-m', 'the "second"']);
		assert.ok(!existsSync(join(f.cwd, 'new.txt')));

		const listed = await f.quietly(['stash', 'list']);
		assert.match(listed.out, /^0 {2}the "second" {2}\(on main, .*\)\n1 {2}first one/);
		assert.deepStrictEqual(JSON.parse((await f.quietly(['stash', 'show', '1', '--json'])).out).files, [{ path: 'a.txt', status: 'M' }]);
		await no(['stash', 'pop', '7'], /no stash 7/);
		await ok(['stash', 'apply', '1']);
		assert.strictEqual(read('a.txt'), 'two\n');
		await no(['stash', 'drop', '0'], /Nothing was dropped/, [['y/N', '\n']]);
		const dropped = await ok(['stash', 'drop'], [['the "second"[\\s\\S]*y/N', 'y\n']]);
		assert.strictEqual(f.git('stash', 'list').split('\n').length, 1);
		paste(dropped.err, 'git stash store');
		assert.match(f.git('stash', 'list'), /^stash@\{0\}: On main: the "second"/);
		await ok(['stash', 'pop']);
		assert.strictEqual(read('new.txt'), 'n\n');
		await ok(['stash', 'drop', '--all'], [['y/N', 'y\n']]);
		assert.strictEqual(f.git('stash', 'list'), '');
	});

	test('a stash that conflicts is kept', async () => {
		f.write('a.txt', 'stashed\n');
		await ok(['stash']);
		f.write('a.txt', 'committed\n');
		f.git('commit', '-qam', 'c');
		await no(['stash', 'pop'], /with conflicts in a\.txt[\s\S]*The stash was kept/);
		assert.notStrictEqual(f.git('stash', 'list'), '');
		await no(['stash', 'pop'], /still have conflicts/);
	});

	test('discards only what was named, leaves staged and new files, and says the way back', async () => {
		mkdirSync(join(f.cwd, 'src'));
		for (const name of ['src/b.txt', 'src/it\'s *.txt', 'gone.txt']) {
			f.write(name, 'base\n');
		}
		f.git('add', '.');
		f.git('commit', '-qm', 'more');
		f.write('a.txt', 'staged\n');
		f.git('add', 'a.txt');
		f.write('a.txt', 'staged and more\n');
		f.write('src/b.txt', 'changed\n');
		f.write('src/it\'s *.txt', 'changed\n');
		f.write('src/new.txt', 'new\n');
		rmSync(join(f.cwd, 'gone.txt'));

		await no(['discard', 'src'], /Nothing was discarded/, [['y/N', '\n']]);
		await no(['discard', 'src/new.txt'], /Only new files/);
		await no(['discard', 'nope.txt'], /no changes to discard/);
		const { err } = await ok(['discard', 'src'], [['b\\.txt[\\s\\S]*y/N', 'y\n']]);
		assert.strictEqual(read('src/b.txt'), 'base\n');
		assert.strictEqual(read('src/new.txt'), 'new\n');
		assert.strictEqual(read('a.txt'), 'staged and more\n');
		assert.match(err, /1 new file is left alone/);
		paste(err, 'git restore');
		assert.strictEqual(read('src/b.txt'), 'changed\n');
		assert.strictEqual(read('src/it\'s *.txt'), 'changed\n');

		await ok(['discard', 'gone.txt'], [['y/N', 'y\n']]);
		assert.strictEqual(read('gone.txt'), 'base\n');
		await ok(['discard'], [['3 files[\\s\\S]*y/N', 'y\n']]);
		assert.strictEqual(read('a.txt'), 'staged\n');
		assert.strictEqual(f.git('status', '--short'), 'M  a.txt\n?? src/new.txt');
	});

	test('agents and scripts can look at stashes and nothing else', async () => {
		f.write('a.txt', 'two\n');
		for (const args of [['pull'], ['fetch'], ['switch', 'main'], ['switch', '-c', 'x'], ['stash'], ['stash', 'pop'], ['stash', 'drop', '--all'], ['discard']]) {
			const { code, err } = await f.quietly(args);
			assert.strictEqual(code, 1);
			assert.match(err, /only for you, in a terminal/);
		}
		assert.strictEqual(read('a.txt'), 'two\n');
		assert.strictEqual((await f.quietly(['stash', 'list', '--json'])).out, '[]');
	});
});
