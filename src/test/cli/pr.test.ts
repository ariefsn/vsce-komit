import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as assert from 'assert';
import { type CommandLine, commandLine, supported } from './fixture';

suite('komit pr in a terminal', function () {
	if (!supported) {
		return;
	}
	this.timeout(60_000);
	const url = 'https://github.com/me/repo/pull/7';
	let f: CommandLine;
	let bare: string;
	const gh = (open: string) => f.script('gh', `case "$2" in status) exit 0;; list) echo '${open}';; create) printf '%s\\n' "$@" > "${f.dir}/args"; cat > "${f.dir}/body"; echo "${url}";; esac`);

	setup(() => {
		f = commandLine();
		bare = join(f.dir, 'origin.git');
		f.git('init', '-q', '--bare', bare);
		f.git('remote', 'add', 'origin', 'git@github.com:me/repo.git');
		f.git('config', 'remote.origin.pushurl', bare);
		f.git('checkout', '-q', '-b', 'feat/x');
		f.stage('x.txt', 'x\n');
		f.git('commit', '-q', '-m', 'feat: x');
		gh('[]');
	});
	teardown(() => f.remove());

	test('prints a description and says what it compared with', async () => {
		const { code, out, err } = await f.typing(['pr'], []);
		assert.strictEqual(code, 0, err);
		assert.match(out, /^feat: add things 1\n\n- One bullet$/);
		assert.match(err, /against main/);
		assert.match((await f.typing(['pr', '--base', 'nope'], [])).err, /no branch called "nope"/);
	});

	test('creates one after a yes, with what was edited, and pushes first', async () => {
		const no = await f.typing(['pr', 'create'], [['Choose', 'q\n']]);
		assert.strictEqual(no.code, 1, no.err);
		assert.strictEqual(f.git('ls-remote', bare), '');
		assert.ok(!existsSync(join(f.dir, 'args')));

		const editor = f.script('editor', 'printf "feat: mine\\n\\nMy words\\n" > "$1"');
		const { code, out, err } = await f.typing(['pr', 'create', '--draft'], [['Choose', 'e\n'], ['My words[\\s\\S]*Choose', 'p\n']], { GIT_EDITOR: editor });
		assert.strictEqual(code, 0, err);
		assert.strictEqual(out, url);
		assert.match(err, /Create a draft PR on github\.com\?[\s\S]*feat\/x → main[\s\S]*will be pushed to origin first/);
		assert.match(readFileSync(join(f.dir, 'args'), 'utf8'), /--title=feat: mine[\s\S]*--draft/);
		assert.strictEqual(readFileSync(join(f.dir, 'body'), 'utf8'), 'My words');
		assert.match(f.git('ls-remote', bare), /feat\/x/);
	});

	test('finds an open one before asking a provider, and needs a yes without a terminal', async () => {
		assert.match((await f.quietly(['pr', 'create'])).err, /needs the user's yes/);
		gh(`[{"url":"${url}","isCrossRepository":false}]`);
		const { code, out, err } = await f.typing(['pr', 'create'], []);
		assert.strictEqual(code, 0, err);
		assert.strictEqual(out, url);
		assert.match(err, /already has an open PR/);
		assert.strictEqual(f.prompt(), '');
	});
});
