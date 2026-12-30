import { randomBytes } from 'node:crypto';
import { KomitError } from '../../core/errors';
import type { SplitPlan } from '../../generate/split';

export interface CommitDraft {
	kind: 'commit';
	root: string;
	message: string;
	/** What was staged when the message was written. */
	tree: string;
}

export interface PrDraft {
	kind: 'pr';
	root: string;
	text: string;
	base: string;
	/** What was committed when the description was written. */
	head: string;
}

export interface SplitDraft {
	kind: 'split';
	root: string;
	/** Loses each commit once it is made, so that the draft can be used again for the rest. */
	plan: SplitPlan;
}

type Draft = CommitDraft | PrDraft | SplitDraft;

const MAX_DRAFTS = 50;

/** Generated text waiting for the agent to come back for it. Gone when the window closes. */
export class Drafts {
	private readonly drafts = new Map<string, Draft>();

	constructor(private readonly windowId: () => string) { }

	add(draft: Draft): string {
		const id = `${this.windowId()}.${randomBytes(6).toString('hex')}`;
		this.drafts.set(id, draft);
		if (this.drafts.size > MAX_DRAFTS) {
			this.drafts.delete(this.drafts.keys().next().value!);
		}
		return id;
	}

	get<K extends Draft['kind']>(id: string | undefined, kind: K): Extract<Draft, { kind: K }> {
		const draft = id ? this.drafts.get(id) : undefined;
		if (draft?.kind !== kind) {
			throw new KomitError(`There is no ${kind === 'pr' ? 'pull request' : 'commit'} draft with that id. Generate one first.`);
		}
		return draft as Extract<Draft, { kind: K }>;
	}

	isSplit(id: string | undefined): boolean {
		return this.drafts.get(id ?? '')?.kind === 'split';
	}

	delete(id: string | undefined): void {
		this.drafts.delete(id ?? '');
	}
}
