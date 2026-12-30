export type ForgeKind = 'github' | 'gitlab';

export interface RemoteLocation {
	host: string;
	/** owner/repo, or group/subgroup/repo on GitLab. */
	path: string;
}

/** What the current repository's remote allows. `reason` says why creating is not possible. */
export interface Forge {
	kind?: ForgeKind;
	/** PR on GitHub, MR on GitLab. */
	noun: 'PR' | 'MR';
	remote?: string;
	location?: RemoteLocation;
	/** The gh or glab binary. Only set when creating is possible. */
	cli?: string;
	reason?: string;
}

export interface PrRequest {
	title: string;
	body: string;
	base: string;
	draft: boolean;
}

/** Everything the confirmation has to show before anything leaves the machine. */
export interface PrPlan extends PrRequest {
	forge: Forge & Required<Pick<Forge, 'kind' | 'remote' | 'location' | 'cli'>>;
	head: string;
	headCommit: string;
	needsPush: boolean;
	/** Commits the push would upload. Undefined when the remote's state is unknown locally. */
	unpushed?: number;
	/** URL of an open PR for this branch, in which case nothing is created. */
	existing?: string;
}
