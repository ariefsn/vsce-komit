import type { AgentAction, AgentPermission } from '../agent/permission';
import type { FormValue } from '../core/setting-values';
import type { StashWhat } from '../git/stash';
import type { NewProvider } from '../providers/add';
import type { ProfileField } from '../providers/fields';
import type { ProviderTask } from '../providers/profiles';
import type { FileView } from './file-view';

/**
 * Everything the webview can send. Both sides compile against this, but the
 * webview is still not trusted: handlers check the values they are given.
 */
export type GlobalMessage =
	| { type: 'tab'; value: string }
	| { type: 'refresh' }
	/** Starts the page over, for when something went wrong in it. */
	| { type: 'reloadPanel' }
	| { type: 'selectRepo'; root: string }
	| { type: 'command'; value: string }
	| { type: 'fileView'; value: FileView }
	| { type: 'agentPermission'; field: AgentAction; value: AgentPermission }
	| ({ type: 'addProvider' } & NewProvider)
	/** Looks for CLIs on this machine, for the form that adds a provider. */
	| { type: 'findPresets' }
	| { type: 'loadModels'; id: string }
	| { type: 'provider'; id: string; action: 'activate' | 'delete' | 'removeKey' }
	/** The only message with a secret in it. It goes straight to storage and never comes back. */
	| { type: 'provider'; id: string; action: 'saveKey'; value: string }
	| { type: 'provider'; id: string; action: 'field'; field: ProfileField; value: string }
	/** Picked below the main button of a tab: for that task if it has a provider of its own, else the active one. */
	| { type: 'useProvider'; task: ProviderTask; id: string }
	/** An empty id means the same as active. */
	| { type: 'taskProvider'; task: ProviderTask; id: string }
	| { type: 'setting'; key: string; value: FormValue }
	| { type: 'resetSetting'; key: string }
	| { type: 'settingScope'; value: SettingScope }
	| { type: 'connectAgent'; id: string }
	| { type: 'copyAgentSetup'; value: 'mcp' | 'cli' }
	| { type: 'repoPrompt' | 'addCoauthor' };

export type SettingScope = 'user' | 'workspace';

/** One file, everything in a folder, or, with neither named, everything. */
export interface Selection {
	path?: string;
	folder?: string;
}

/** Messages about one repository, which they name in `root`. */
export type RepoMessage =
	| { type: 'message'; value: string }
	| ({ type: 'stage' } & Selection)
	| ({ type: 'unstage' } & Selection)
	| ({ type: 'discard' } & Selection)
	| { type: 'openConflict' | 'resolveConflict'; path: string }
	| { type: 'continueOperation' | 'abortOperation' }
	| { type: 'stash'; what: StashWhat; name: string }
	| { type: 'applyStash' | 'popStash' | 'dropStash' | 'showStash'; id: string }
	| { type: 'openStashFile'; id: string; path: string }
	| { type: 'dropAllStashes' | 'proposeStash' | 'cancelStashProposal' }
	| { type: 'open'; path: string; staged: boolean }
	| { type: 'openFile'; path: string }
	| { type: 'generate' | 'regenerate' | 'cancel' | 'undoCommit' }
	| { type: 'commit'; how?: 'amend' | 'noHooks' | 'push' }
	| { type: 'split' | 'cancelSplit' | 'closeSplit' }
	| { type: 'splitMessage'; commit: number; value: string }
	| { type: 'splitMove'; path: string; to: number | 'new' | 'left' }
	| { type: 'splitOrder'; commit: number; by: number }
	| { type: 'splitRemove'; commit: number }
	/** All of them when none is named. */
	| { type: 'splitCommit'; commit?: number }
	| { type: 'graphScope'; all: boolean }
	/** Empty goes back to the graph. */
	| { type: 'graphSearch'; value: string }
	| { type: 'graphMore' | 'askTags' | 'pushAllTags' | 'cancelTagMessage' }
	| { type: 'showCommit' | 'copyCommit'; id: string }
	| { type: 'openCommitFile'; id: string; path: string }
	/** At the last commit when none is named. */
	| { type: 'createTag'; name: string; message: string; id?: string }
	| { type: 'proposeTagMessage'; id?: string }
	| { type: 'pushTag' | 'deleteTag' | 'deleteRemoteTag'; name: string }
	| { type: 'push' | 'pull' | 'fetch' | 'loadBranches' | 'proposeBranch' | 'cancelProposal' }
	| { type: 'switchBranch' | 'createBranch'; name: string }
	| { type: 'base'; value: string }
	| { type: 'prText'; title: string; body: string; draft: boolean }
	| { type: 'generatePr' | 'cancelPr' | 'copyTitle' | 'copyBody' | 'openPr' | 'createPr' | 'openUrl' };

export type PanelMessage = GlobalMessage | RepoMessage;

/** What travels: `seq` counts edits, so an answer built before the last one can be told apart. */
export type Envelope = PanelMessage & { root?: string; seq?: number };

export type MessageOf<T extends PanelMessage['type']> = Extract<PanelMessage, { type: T }>;
