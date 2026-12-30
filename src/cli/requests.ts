import { statSync } from 'node:fs';
import type * as vscode from 'vscode';
import { call, readEndpoints, Unreachable } from '../agent/client';
import { chooseEndpoint, endpointOfDraft, type Method, type Params, type Result } from '../agent/protocol';
import { AgentService } from '../agent/service';
import { realPath } from '../core/paths';
import { runGit } from '../git/run';
import { gitApi } from './git';
import { type Dialogs, inSession } from './session';
import { CancellationError, CancellationTokenSource } from './vscode/events';
import { Uri } from './vscode/uri';

/** In the place of a window's id, for drafts that live in this process. */
const HERE = 'here';

export type Requests = (method: Method, params: Params, signal?: AbortSignal) => Promise<Result>;

/** The root of the repository a path is in, as Git writes it. */
export async function repositoryRoot(path: string): Promise<string> {
	const cwd = realPath(path);
	if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
		throw new Error(`There is no folder ${path}.`);
	}
	const top = await runGit(gitApi().git.path, cwd, ['rev-parse', '--show-toplevel']).catch((error: Error) => {
		throw new Error(/not a git repository/i.test(error.message) ? `${path} is not inside a Git repository.` : error.message);
	});
	return top.replace(/\r?\n$/, '');
}

export function editorHas(home: string, path: string): boolean {
	return chooseEndpoint(readEndpoints(home), realPath(path)) !== undefined;
}

/** Answers agents and scripts: through the editor that has the repository open, or else right here. */
export function requests(home: string, context: vscode.ExtensionContext, dialogs: Dialogs): Requests {
	const service = new AgentService(context, () => HERE);

	const here = async (method: Method, params: Params, signal?: AbortSignal) => {
		let root: string | undefined;
		if (!params.draftId) {
			root = await repositoryRoot(params.path!);
			await gitApi().openRepository!(Uri.file(root) as unknown as vscode.Uri);
		}
		const source = new CancellationTokenSource();
		const cancel = () => source.cancel();
		signal?.addEventListener('abort', cancel, { once: true });
		if (signal?.aborted) {
			cancel();
		}
		try {
			return await inSession({ home, root, dialogs }, () =>
				service.handle(method, params, source.token as unknown as vscode.CancellationToken));
		} catch (error) {
			throw error instanceof CancellationError ? new Error('Cancelled.') : error;
		} finally {
			signal?.removeEventListener('abort', cancel);
			source.dispose();
		}
	};

	return async (method, params, signal) => {
		if (process.env.KOMIT_NESTED) {
			throw new Error('Komit started this agent to write a message, so it cannot call Komit back.');
		}
		if (params.draftId) {
			return endpointOfDraft(params.draftId) === HERE ? here(method, params, signal) : call(home, method, params, signal);
		}
		if (!editorHas(home, params.path!)) {
			return here(method, params, signal);
		}
		return call(home, method, params, signal).catch(error => {
			// An editor that crashed can leave its address behind.
			if (error instanceof Unreachable) {
				return here(method, params, signal);
			}
			throw error;
		});
	};
}
