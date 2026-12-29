import * as assert from 'assert';
import { createArgs } from '../forge/create';
import { baseOnRemote, parseOpenPr } from '../forge/plan';
import { parseRemoteUrl } from '../forge/remote-url';
import type { PrPlan } from '../forge/types';

suite('forge', () => {
	test('reads every common remote form', () => {
		const github = { host: 'github.com', path: 'me/repo' };
		assert.deepStrictEqual(parseRemoteUrl('git@github.com:me/repo.git'), github);
		assert.deepStrictEqual(parseRemoteUrl('https://github.com/me/repo.git'), github);
		assert.deepStrictEqual(parseRemoteUrl('https://token@GitHub.com/me/repo/'), github);
		assert.deepStrictEqual(parseRemoteUrl('ssh://git@github.com:22/me/repo.git'), github);
		assert.deepStrictEqual(parseRemoteUrl('git@gitlab.com:group/sub/repo.git'), { host: 'gitlab.com', path: 'group/sub/repo' });
		assert.deepStrictEqual(parseRemoteUrl('https://git.corp.test:8443/a/b.git'), { host: 'git.corp.test:8443', path: 'a/b' });
	});

	test('turns down what is not a hosted repository', () => {
		for (const url of ['/srv/repo.git', '../repo', 'file:///srv/me/repo', 'C:\\work\\repo', 'C:/work/repo', '', '-oProxy=x:a/b', 'https://github.com/']) {
			assert.strictEqual(parseRemoteUrl(url), undefined, url);
		}
	});

	test('strips the remote from the base', () => {
		assert.strictEqual(baseOnRemote('origin/main', ['origin'], 'origin'), 'main');
		assert.strictEqual(baseOnRemote('release/v2', ['origin'], 'origin'), 'release/v2');
		assert.throws(() => baseOnRemote('upstream/main', ['origin', 'upstream'], 'origin'), /fork/);
	});

	const plan = (kind: 'github' | 'gitlab', draft = false) => ({
		forge: { kind, noun: 'PR', remote: 'origin', cli: 'x', location: { host: `${kind}.com`, path: 'me/repo' } } as PrPlan['forge'],
		title: '--web $(rm -rf /)', body: 'Line 1\n"quoted"', base: 'main', head: 'feat/x', draft,
	});

	test('builds gh arguments, with the body on stdin', () => {
		const { args, input } = createArgs(plan('github', true));
		assert.deepStrictEqual(args, ['pr', 'create', '--repo', 'github.com/me/repo', '--head=feat/x', '--base=main',
			'--title=--web $(rm -rf /)', '--body-file=-', '--draft']);
		assert.strictEqual(input, 'Line 1\n"quoted"');
	});

	test('builds glab arguments', () => {
		assert.deepStrictEqual(createArgs(plan('gitlab')).args, ['mr', 'create', '--repo', 'https://gitlab.com/me/repo',
			'--source-branch=feat/x', '--target-branch=main', '--title=--web $(rm -rf /)', '--description=Line 1\n"quoted"', '--yes']);
	});

	test('finds an open PR, but not one from a fork', () => {
		assert.strictEqual(parseOpenPr('github', '[{"url":"f","isCrossRepository":true},{"url":"own","isCrossRepository":false}]'), 'own');
		assert.strictEqual(parseOpenPr('gitlab', '[{"web_url":"f","source_project_id":2,"target_project_id":1},{"web_url":"own","source_project_id":1,"target_project_id":1}]'), 'own');
		assert.strictEqual(parseOpenPr('github', '[]'), undefined);
		assert.strictEqual(parseOpenPr('gitlab', 'not json'), undefined);
	});
});
