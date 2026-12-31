import type { Envelope, PanelMessage } from '../panel/messages';
import type { PanelState } from '../panel/state';

/** State as it arrives: JSON, so with nothing in it that could not be sent. */
export type State = PanelState;
export type CommitState = NonNullable<State['commit']>;
export type PrState = NonNullable<State['pr']>;
export type ProviderState = State['providers'][number];

interface Host {
	postMessage(message: Envelope): void;
	getState(): Saved | undefined;
	setState(state: Saved): void;
}

/** Kept by the editor while the panel is hidden and across reloads. */
interface Saved {
	tab?: string;
	expanded?: string | null;
	collapsed?: string[];
	splitTree?: boolean;
}

declare function acquireVsCodeApi(): Host;

const host = acquireVsCodeApi();
const saved = host.getState() ?? {};

export const TABS = [['commit', 'Commit'], ['pr', 'PR'], ['graph', 'Graph'], ['providers', 'Providers'], ['settings', 'Settings']] as const;
export type Tab = typeof TABS[number][0];

export const store = {
	tab: (TABS.find(([id]) => id === saved.tab)?.[0] ?? 'commit') as Tab,
	/** Id of the provider whose fields are showing. */
	expanded: saved.expanded ?? null,
	/** Collapsed cards and folders. Everything not in here is open. */
	collapsed: new Set(saved.collapsed ?? []),
	/** How the files of a split show. On its own, as its commits are mostly small and spread over many folders. */
	splitTree: saved.splitTree ?? false,
	/** Which commits of a split are open, by their id. The others have not been drawn yet. */
	splitOpen: new Map<number, boolean>(),
	state: undefined as State | undefined,
	/**
	 * Text is sent with a number. State that has not seen the latest number yet
	 * was built before the last keystroke, and must not overwrite it.
	 */
	seq: 0,
	/**
	 * Set after saving a field: a refused value leaves the state as it was, and
	 * the field still has to go back to it.
	 */
	redrawAnyway: false,
	/** The next provider to appear is one added here, and should open. */
	openWhenAdded: false,
	/** Id of the menu that is open. */
	menu: undefined as string | undefined,
	/** The form for a new branch, while it is open. `seen` is the last proposed name it took over. */
	newBranch: undefined as { name: string; seen: number } | undefined,
	/** The form for naming a stash, while it is open. */
	stashForm: undefined as { name: string; seen: number } | undefined,
	/** The form for a new tag, while it is open. Without a commit it goes to the last one. */
	tagForm: undefined as { name: string; message: string; commit?: { id: string; subject: string }; seen: number } | undefined,
	/** What is typed in the search of the history. Undefined takes over what the extension has. */
	graphSearch: undefined as string | undefined,
	/** Id of the commit whose message shows in full. */
	wholeMessage: undefined as string | undefined,
	/** Draws everything again. Set by render.ts, which depends on the views. */
	redraw: () => { },
};

export function remember(): void {
	host.setState({ tab: store.tab, expanded: store.expanded, collapsed: [...store.collapsed], splitTree: store.splitTree });
}

export const isOpen = (key: string) => !store.collapsed.has(key);

export function toggle(key: string): void {
	if (!store.collapsed.delete(key)) {
		store.collapsed.add(key);
	}
	remember();
	store.redraw();
}

/** For cards that start closed. The same set holds them, under a key that says so. */
export const closedByDefault = (key: string) => `open:${key}`;
export const isOpened = (key: string) => store.collapsed.has(closedByDefault(key));

export const send = (message: Envelope) => host.postMessage(message);

const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; action: () => void }>();

/** Sends once typing pauses. A later call with the same key replaces the earlier one. */
export function later(key: string, action: () => void): void {
	clearTimeout(pending.get(key)?.timer);
	pending.set(key, { action, timer: setTimeout(() => run(key), 250) });
}

function run(key: string): void {
	const entry = pending.get(key);
	if (entry) {
		clearTimeout(entry.timer);
		pending.delete(key);
		entry.action();
	}
}

export function flush(): void {
	[...pending.keys()].forEach(run);
}

export function openTab(id: Tab): void {
	flush();
	store.tab = id;
	remember();
	send({ type: 'tab', value: id });
	store.redraw();
}

/** For buttons: whatever is still being typed goes first, so the action sees it. */
export function act(message: PanelMessage & { root?: string }): void {
	flush();
	send({ root: store.state?.root, ...message });
}
