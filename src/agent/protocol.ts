import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

/**
 * What the extension and the `komit` command say to each other: one JSON object
 * per line over a local socket, one request per connection. Closing the
 * connection cancels the request. This file must not import vscode, since the
 * command runs outside the editor.
 */

export type Method = 'generateCommit' | 'commit' | 'generatePr' | 'createPr';

export interface Request {
	token: string;
	method: Method;
	params: Params;
}

export interface Params {
	/** Any path inside the repository. */
	path?: string;
	draftId?: string;
	/** generateCommit: what the change is for, when the diff alone does not say. */
	hint?: string;
	/** commit: replaces the generated message. */
	message?: string;
	/** generatePr */
	base?: string;
	/** createPr */
	title?: string;
	body?: string;
	draft?: boolean;
}

export type Response =
	| { result: Result }
	| { error: string };

export interface Result {
	draftId?: string;
	repository?: string;
	branch?: string;
	message?: string;
	commit?: string;
	title?: string;
	body?: string;
	base?: string;
	url?: string;
	/** Something the agent should know, such as a PR that was already open. */
	note?: string;
}

/** One editor window that is listening. Written next to its socket. */
export interface Endpoint {
	id: string;
	pid: number;
	socket: string;
	token: string;
	roots: string[];
	/** When the window last had focus, to break a tie between two editors. */
	focusedAt: number;
}

export function komitHome(): string {
	return process.env.KOMIT_HOME || join(homedir(), '.komit');
}

export function runDir(home: string): string {
	return join(home, 'run');
}

export function realPath(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return path;
	}
}

export function contains(root: string, path: string): boolean {
	return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** The window whose folder most closely encloses the path, then the one used last. */
export function chooseEndpoint(endpoints: Endpoint[], path: string): Endpoint | undefined {
	const depth = (e: Endpoint) => Math.max(-1, ...e.roots.filter(r => contains(r, path)).map(r => r.length));
	return endpoints
		.filter(e => depth(e) >= 0)
		.sort((a, b) => depth(b) - depth(a) || b.focusedAt - a.focusedAt)[0];
}

/** Draft ids carry the window they came from, so a follow-up call finds it without a path. */
export function endpointOfDraft(draftId: string): string {
	return draftId.split('.')[0];
}
