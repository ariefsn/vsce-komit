import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import * as assert from 'assert';
import { call } from '../../agent/client';
import { supported, useAgent } from './fixture';

suite('agent pull requests', function () {
	if (!supported) {
		return;
	}
	const f = useAgent();
	const { git, script, change } = f;

	for (const kind of ['github', 'gitlab'] as const) {
		test(`writes and creates a ${kind} request, pushing first`, async function () {
			this.timeout(30_000);
			const cli = kind === 'github' ? 'gh' : 'glab';
			const url = kind === 'github' ? 'https://github.com/me/repo/pull/7' : 'https://gitlab.com/me/repo/-/merge_requests/7';
			script(join(f.dir, 'bin', cli), `case "$2" in status) exit 0;; list) echo '[]';; create) printf '%s\\n' "$@" > "${f.dir}/args"; cat > "${f.dir}/body"; echo "${url}";; esac`);
			process.env.PATH = `${join(f.dir, 'bin')}:${f.oldPath}`;

			const bare = join(f.dir, `${kind}.git`);
			execFileSync('git', ['init', '-q', '--bare', bare]);
			git('remote', 'add', 'origin', `git@${kind}.com:me/repo.git`);
			// `remote get-url` applies insteadOf, so only the push address is redirected.
			git('config', 'remote.origin.pushurl', bare);
			git('checkout', '-q', '-b', `feat/${kind}`);
			change(`${kind}.txt`, 'x\n');
			git('commit', '-q', '-m', 'feat: x');
			await f.repo.status();
			try {
				const draft = await call(f.home, 'generatePr', { path: f.repoDir, base: 'main' });
				assert.strictEqual(draft.title, 'feat: add things');
				assert.strictEqual(draft.body, '- One bullet');

				f.answer = async () => undefined;
				await assert.rejects(call(f.home, 'createPr', { draftId: draft.draftId }), /declined/);
				assert.strictEqual(execFileSync('git', ['branch', '--list'], { cwd: bare, encoding: 'utf8' }), '');

				f.answer = async buttons => buttons[0];
				const made = await call(f.home, 'createPr', { draftId: draft.draftId, draft: true });
				assert.strictEqual(made.url, url);
				assert.match(f.asked[1].buttons[0], /^Push & Create (PR|MR)$/);
				assert.match(f.asked[1].detail, new RegExp(`feat/${kind} → main\n\\d+ commits will be pushed to origin first`));
				assert.match(execFileSync('git', ['branch', '--list'], { cwd: bare, encoding: 'utf8' }), new RegExp(`feat/${kind}`));
				assert.match(execFileSync('cat', [join(f.dir, 'args')], { encoding: 'utf8' }), /--draft/);
			} finally {
				git('checkout', '-q', 'main');
				git('remote', 'remove', 'origin');
			}
		});
	}
});
