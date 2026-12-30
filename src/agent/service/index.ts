import type * as vscode from 'vscode';
import type { Method, Params, Result } from '../protocol';
import { commit, generateCommit } from './commit';
import { Drafts } from './drafts';
import { createPr, generatePr } from './pr';
import { commitSplitDraft, split } from './split';

const METHODS = { generateCommit, commit, generatePr, createPr, split };

/** What an agent can ask for. Nothing permanent happens here without the user's say. */
export class AgentService {
	private readonly drafts: Drafts;

	constructor(private readonly context: vscode.ExtensionContext, windowId: () => string) {
		this.drafts = new Drafts(windowId);
	}

	handle(method: Method, params: Params, token: vscode.CancellationToken): Promise<Result> {
		if (method === 'commit' && this.drafts.isSplit(params.draftId)) {
			return commitSplitDraft(this.drafts, params, token);
		}
		return METHODS[method](this.context, this.drafts, params, token);
	}
}
