import * as vscode from 'vscode';
import { showError } from '../core/errors';
import { keys } from '../core/keys';
import { tasks } from '../core/tasks';
import type { GitAPI, GitRepository } from '../git/api';
import { onDidChangeWork } from '../ui/busy';
import { dispatch } from './handlers';
import { panelHtml } from './html';
import type { Envelope } from './messages';
import { Session } from './session';
import { buildState } from './state';

export const PANEL_VIEW = 'komit.panel';
export const PANEL_VIEW_SECONDARY = 'komit.panelSecondary';

/** The Komit tab. One instance serves both possible locations; only one of them is ever shown. */
export class Panel implements vscode.WebviewViewProvider, vscode.Disposable {
	private readonly assets: vscode.Uri;
	private view: vscode.WebviewView | undefined;
	private readonly session: Session;
	private readonly disposables: vscode.Disposable[] = [];
	private readonly repoListeners = new Map<string, vscode.Disposable>();
	/** The page itself is waiting for an answer. */
	private asked = false;
	private timer: NodeJS.Timeout | undefined;

	constructor(context: vscode.ExtensionContext, api: GitAPI | undefined) {
		this.assets = vscode.Uri.joinPath(context.extensionUri, 'dist');
		const update = () => this.update();
		this.session = new Session(context, api, update);
		this.disposables.push(
			tasks.onDidChange(update),
			onDidChangeWork(() => {
				// Not everything Komit does is noticed by the editor, such as a new tag.
				const repo = this.session.repo();
				if (repo) {
					this.session.invalidate(repo);
				}
				update();
			}),
			keys().onDidChange(update),
			vscode.workspace.onDidChangeConfiguration(e => {
				if (e.affectsConfiguration('komit')) {
					// komit.baseBranch may have changed the suggestion.
					this.session.pr.invalidate();
					update();
				}
			}),
			vscode.workspace.onDidGrantWorkspaceTrust(update),
			// The commit box has no change event, so what is typed there is picked up by looking.
			new vscode.Disposable(() => clearInterval(poll)),
		);
		const poll = setInterval(() => {
			if (this.view?.visible && this.session.repo()?.inputBox.value !== this.session.lastMessage) {
				update();
			}
		}, 700);

		if (api) {
			this.watchRepositories(api);
		}
	}

	private watchRepositories(api: GitAPI): void {
		const watch = (repo: GitRepository) => {
			const key = repo.rootUri.toString();
			this.repoListeners.get(key)?.dispose();
			this.repoListeners.set(key, repo.state.onDidChange(() => {
				this.session.invalidate(repo);
				this.update();
			}));
		};
		api.repositories.forEach(watch);
		this.disposables.push(
			api.onDidOpenRepository(repo => {
				watch(repo);
				this.update();
			}),
			api.onDidCloseRepository(repo => {
				this.repoListeners.get(repo.rootUri.toString())?.dispose();
				this.repoListeners.delete(repo.rootUri.toString());
				this.update();
			}),
		);
	}

	/** Loads the page again and reads everything anew, without restarting the editor. */
	async refresh(): Promise<void> {
		this.session.pr.invalidate();
		const repo = this.session.repo();
		if (repo) {
			this.session.invalidate(repo);
		}
		if (this.view) {
			this.view.webview.html = panelHtml(this.view.webview, this.assets);
		}
		await repo?.status();
		this.update();
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		view.webview.options = { enableScripts: true, localResourceRoots: [this.assets] };
		view.webview.onDidReceiveMessage((message: Envelope) => {
			dispatch(this.session, message)
				// Not awaited: showError only settles once its notification is dismissed.
				.catch(error => { void showError(error); })
				// Whoever asks is there to see the answer, whatever the editor says about it.
				.finally(() => this.update(true));
		});
		// After the listener, so that the first message cannot be missed.
		view.webview.html = panelHtml(view.webview, this.assets);
		view.onDidChangeVisibility(() => this.update());
		view.onDidDispose(() => {
			if (this.view === view) {
				this.view = undefined;
			}
		});
	}

	/** Bursts of git events end in one redraw. */
	private update(asked = false): void {
		clearTimeout(this.timer);
		this.asked ||= asked;
		this.timer = setTimeout(() => {
			this.post().catch(showError);
		}, 60);
	}

	private async post(): Promise<void> {
		const view = this.view;
		const asked = this.asked;
		this.asked = false;
		if (view && (view.visible || asked)) {
			await view.webview.postMessage({ type: 'state', state: await buildState(this.session) });
		}
	}

	dispose(): void {
		clearTimeout(this.timer);
		this.disposables.forEach(d => d.dispose());
		this.repoListeners.forEach(d => d.dispose());
	}
}
