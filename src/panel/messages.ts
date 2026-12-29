import type { AgentAction, AgentPermission } from '../agent/permission';
import type { ProfileField } from '../providers/fields';
import type { FileView } from './file-view';

/**
 * Everything the webview can send. Both sides compile against this, but the
 * webview is still not trusted: handlers check the values they are given.
 */
export type GlobalMessage =
	| { type: 'tab'; value: string }
	| { type: 'refresh' }
	| { type: 'selectRepo'; root: string }
	| { type: 'command'; value: string }
	| { type: 'fileView'; value: FileView }
	| { type: 'agentPermission'; field: AgentAction; value: AgentPermission }
	| { type: 'addProvider' }
	| { type: 'provider'; id: string; action: 'activate' | 'delete' | 'apiKey' | 'model' }
	| { type: 'provider'; id: string; action: 'field'; field: ProfileField; value: string };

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
	| { type: 'open'; path: string; staged: boolean }
	| { type: 'openFile'; path: string }
	| { type: 'generate' | 'regenerate' | 'cancel' | 'commit' }
	| { type: 'base'; value: string }
	| { type: 'prText'; title: string; body: string; draft: boolean }
	| { type: 'generatePr' | 'cancelPr' | 'copyTitle' | 'copyBody' | 'openPr' | 'createPr' | 'openUrl' };

export type PanelMessage = GlobalMessage | RepoMessage;

/** What travels: `seq` counts edits, so an answer built before the last one can be told apart. */
export type Envelope = PanelMessage & { root?: string; seq?: number };

export type MessageOf<T extends PanelMessage['type']> = Extract<PanelMessage, { type: T }>;
