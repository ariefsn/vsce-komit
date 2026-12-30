import { readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { realPath } from '../core/paths';
import {
	chooseEndpoint,
	type Endpoint,
	endpointOfDraft,
	type Method,
	type Params,
	type Response,
	type Result,
	runDir,
} from './protocol';

/** Nobody answers at the address an editor left. */
export class Unreachable extends Error { }

export function readEndpoints(home: string): Endpoint[] {
	const dir = runDir(home);
	let names: string[];
	try {
		names = readdirSync(dir).filter(n => n.endsWith('.json'));
	} catch {
		return [];
	}

	return names.flatMap(name => {
		const file = join(dir, name);
		try {
			const endpoint = JSON.parse(readFileSync(file, 'utf8')) as Endpoint;
			if (isAlive(endpoint.pid)) {
				return [endpoint];
			}
			// Left behind by an editor that crashed.
			unlinkSync(file);
		} catch { /* being written or removed right now */ }
		return [];
	});
}

export function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

export async function call(home: string, method: Method, params: Params, signal?: AbortSignal): Promise<Result> {
	if (process.env.KOMIT_NESTED) {
		throw new Error('Komit started this agent to write a message, so it cannot call Komit back.');
	}

	const path = realPath(params.path ?? process.cwd());
	const endpoints = readEndpoints(home);
	const endpoint = params.draftId
		? endpoints.find(e => e.id === endpointOfDraft(params.draftId!))
		: chooseEndpoint(endpoints, path);

	if (!endpoint) {
		throw new Error(params.draftId
			? 'That draft is gone, because the editor window that made it was closed or reloaded. Generate it again.'
			: `No editor window with Komit has ${path} open. Open the repository in VS Code (or a compatible editor) with Komit installed, trust the folder, and try again.`);
	}
	return send(endpoint, method, { ...params, path }, signal);
}

export function send(endpoint: Endpoint, method: Method, params: Params, signal?: AbortSignal): Promise<Result> {
	return new Promise((resolve, reject) => {
		const socket = connect(endpoint.socket);
		let buffer = '';
		const abort = () => {
			socket.destroy();
			reject(new Error('Cancelled.'));
		};
		if (signal?.aborted) {
			return abort();
		}
		signal?.addEventListener('abort', abort, { once: true });

		socket.setEncoding('utf8');
		socket.on('connect', () => {
			socket.write(`${JSON.stringify({ token: endpoint.token, method, params })}\n`);
		});
		socket.on('data', chunk => {
			buffer += chunk;
			const end = buffer.indexOf('\n');
			if (end === -1) {
				return;
			}
			socket.end();
			const response = JSON.parse(buffer.slice(0, end)) as Response;
			if ('error' in response) {
				reject(new Error(response.error));
			} else {
				resolve(response.result);
			}
		});
		socket.on('error', err => reject(new Unreachable(`Could not reach Komit in the editor: ${err.message}`)));
		socket.on('close', () => {
			signal?.removeEventListener('abort', abort);
			// A no-op when a response has already settled it.
			reject(new Error('The editor closed the connection before answering.'));
		});
	});
}
