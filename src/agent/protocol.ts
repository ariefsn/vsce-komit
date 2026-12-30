import { join } from 'node:path';
import { contains } from '../core/paths';

/**
 * What the extension and the `komit` command say to each other: one JSON object
 * per line over a local socket, one request per connection. Closing the
 * connection cancels the request. This file must not import vscode, since the
 * command runs outside the editor.
 */

export type Method = 'generateCommit' | 'commit' | 'generatePr' | 'createPr' | 'split';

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
	/** commit, for a draft of split: replaces all of its commits. */
	commits?: ProposedCommit[];
	/** generatePr */
	base?: string;
	/** createPr */
	title?: string;
	body?: string;
	draft?: boolean;
}

export interface ProposedCommit {
	message: string;
	/** Relative to the repository. */
	files: string[];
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
	/** split: what it proposes. commit: what was made of that. */
	commits?: (ProposedCommit | { commit: string; message: string })[];
	/** Files that none of the proposed commits has. */
	leftOut?: string[];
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

export function runDir(home: string): string {
	return join(home, 'run');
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
