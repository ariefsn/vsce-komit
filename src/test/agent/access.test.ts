import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as assert from 'assert';
import { call, readEndpoints, send } from '../../agent/client';
import { supported, useAgent } from './fixture';

suite('agent access', function () {
	if (!supported) {
		return;
	}
	const f = useAgent();
	const { script, change, komit } = f;

	test('the socket and its description are private to the user', () => {
		assert.strictEqual(statSync(join(f.home, 'run')).mode & 0o777, 0o700);
		assert.strictEqual(statSync(join(f.home, 'run', `${f.bridge.id}.json`)).mode & 0o777, 0o600);
	});

	test('says what to do when nothing is staged, and reports a failing hook', async () => {
		await assert.rejects(call(f.home, 'generateCommit', { path: f.repoDir }), /git add/);
		change('h.txt', 'x\n');
		const hook = join(f.repoDir, '.git', 'hooks', 'pre-commit');
		mkdirSync(join(f.repoDir, '.git', 'hooks'), { recursive: true });
		script(hook, 'echo "lint says no" >&2; exit 1');
		try {
			const { draftId } = await call(f.home, 'generateCommit', { path: f.repoDir });
			await assert.rejects(call(f.home, 'commit', { draftId }), /lint says no/);
		} finally {
			rmSync(hook);
		}
	});

	test('a repository nested in an open folder is not mistaken for it', async () => {
		const nested = join(f.repoDir, 'nested');
		mkdirSync(nested);
		execFileSync('git', ['init', '-q', '-b', 'other'], { cwd: nested });
		writeFileSync(join(nested, 'n.txt'), 'n\n');
		execFileSync('git', ['add', '.'], { cwd: nested });
		try {
			const result = await call(f.home, 'generateCommit', { path: nested });
			assert.strictEqual(result.repository, 'nested');
			assert.strictEqual(result.branch, 'other');
		} finally {
			rmSync(nested, { recursive: true, force: true });
		}
	});

	test('turns away a wrong token, an unknown path and a nested agent', async () => {
		const endpoint = readEndpoints(f.home).find(e => e.id === f.bridge.id)!;
		await assert.rejects(send({ ...endpoint, token: 'x' }, 'generateCommit', { path: f.repoDir }), /Not authorized/);
		await assert.rejects(call(f.home, 'generateCommit', { path: tmpdir() }), /No editor window/);
		const { code, err } = await komit(['message'], { KOMIT_NESTED: '1' });
		assert.strictEqual(code, 1);
		assert.match(err, /cannot call Komit back/);
	});

	test('serves its tools over MCP', async function () {
		this.timeout(30_000);
		change('m.txt', 'x\n');
		const rpc = (id: number | undefined, method: string, params: object) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
		const hello = rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
			+ rpc(undefined, 'notifications/initialized', {})
			+ rpc(2, 'tools/list', {});
		const { out, err } = await komit(['mcp'], {}, hello
			+ rpc(3, 'tools/call', { name: 'komit_generate_commit', arguments: { repoPath: f.repoDir } })
			+ rpc(4, 'tools/call', { name: 'komit_commit', arguments: { draftId: 'nope' } }));
		const replies = new Map(out.trim().split('\n').map(l => JSON.parse(l)).map(r => [r.id, r.result]));
		assert.strictEqual(replies.get(1).serverInfo.name, 'komit', err);
		assert.deepStrictEqual(replies.get(2).tools.map((t: { name: string }) => t.name),
			['komit_generate_commit', 'komit_commit', 'komit_generate_pr', 'komit_create_pr']);
		assert.strictEqual(JSON.parse(replies.get(3).content[0].text).message, 'feat: add things\n\n- One bullet');
		assert.strictEqual(replies.get(4).isError, true);

		const nested = await komit(['mcp'], { KOMIT_NESTED: '1' }, hello);
		assert.deepStrictEqual(JSON.parse(nested.out.trim().split('\n')[1]).result.tools, []);
	});
});
