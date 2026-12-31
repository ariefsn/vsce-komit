import * as assert from 'assert';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import { AnthropicProvider } from '../providers/anthropic';
import { OpenAiProvider } from '../providers/openai';
import type { ProviderProfile } from '../providers/types';

suite('requests to an API', () => {
	let server: Server;
	let sent: Record<string, unknown>;
	let answer: { status: number; body: unknown };
	let profile: ProviderProfile;
	const token = new vscode.CancellationTokenSource().token;

	setup(async () => {
		server = createServer((request, response) => {
			let body = '';
			request.on('data', chunk => { body += chunk; });
			request.on('end', () => {
				sent = JSON.parse(body);
				response.statusCode = answer.status;
				response.end(JSON.stringify(answer.body));
			});
		});
		await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
		profile = { id: 'x', label: 'X', type: 'openai', model: 'm', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
	});
	teardown(() => server.close());
	const fails = async (given: ProviderProfile = profile) => {
		const error = await new OpenAiProvider(given, '', 5000, 64).generate('hi', token).then(() => undefined, e => e);
		assert.ok(error instanceof KomitError);
		return error;
	};

	test('an extra body goes along, but never replaces what Komit sets', async () => {
		const extraBody = { thinking: { type: 'disabled' }, model: 'other', messages: [], max_tokens: 9 };
		answer = { status: 200, body: { choices: [{ message: { content: 'ok' } }], content: [{ type: 'text', text: 'ok' }] } };
		for (const Provider of [OpenAiProvider, AnthropicProvider]) {
			assert.strictEqual(await new Provider({ ...profile, extraBody }, '', 5000, 64).generate('hi', token), 'ok');
			assert.deepStrictEqual(sent, { thinking: { type: 'disabled' }, model: 'm', messages: [{ role: 'user', content: 'hi' }], max_tokens: 64 });
		}
	});
	test('a refusal names the extra fields without what is in them', async () => {
		answer = { status: 400, body: { error: 'unknown field' } };
		const error = await fails({ ...profile, extraBody: { secret: 'abc123' } });
		assert.match(error.message, /Extra body of "X"/);
		assert.match(error.details!, /Extra body: secret/);
		assert.ok(!`${error.message}${error.details}`.includes('abc123'));
	});
	test('offers to raise max tokens only when they ran out', async () => {
		answer = { status: 200, body: { choices: [{ finish_reason: 'length', message: { content: null } }] } };
		assert.deepStrictEqual((await fails()).actions, [{ title: 'Raise Max Tokens', command: 'komit.editMaxTokens', args: ['x'] }]);
		answer = { status: 200, body: { choices: [{ finish_reason: 'stop', message: { content: '' } }] } };
		assert.deepStrictEqual((await fails()).actions, []);
		answer = { status: 500, body: {} };
		assert.deepStrictEqual((await fails()).actions, []);
	});
});
