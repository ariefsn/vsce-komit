import * as vscode from 'vscode';
import { providerTimeoutMs } from '../../core/config';
import { KomitError } from '../../core/errors';
import { keys } from '../../core/keys';
import { prTask, tasks } from '../../core/tasks';
import { createPr as createOnForge } from '../../forge/create';
import { planPr } from '../../forge/plan';
import { joinPr, splitPr, writePrDescription } from '../../generate/pr';
import type { GitRepository } from '../../git/api';
import { createProvider } from '../../providers/create';
import { profileFor } from '../../providers/profiles';
import { about } from '../../ui/announce';
import { confirmPr } from '../../ui/confirm';
import { acknowledgeDestination } from '../../ui/privacy';
import type { RepoHandlers, Session } from '../session';

export const prHandlers: RepoHandlers = {
	base(session, repo, { value }) {
		session.pr.draft(repo).base = String(value);
	},

	prText(session, repo, { title, body, draft }) {
		Object.assign(session.pr.draft(repo), { title: String(title ?? ''), body: String(body ?? ''), draft: draft === true });
	},

	generatePr,
	cancelPr: (_session, repo) => tasks.cancel(prTask(repo.rootUri)),
	copyTitle: (session, repo) => copy(session.pr.draft(repo).title, 'title'),
	copyBody: (session, repo) => copy(session.pr.draft(repo).body, 'description'),

	async openPr(session, repo) {
		const document = await vscode.workspace.openTextDocument({ content: joinPr(session.pr.draft(repo)), language: 'markdown' });
		await vscode.window.showTextDocument(document, { preview: false });
	},

	createPr,

	async openUrl(session, repo) {
		const { url } = session.pr.draft(repo);
		if (url) {
			await vscode.env.openExternal(vscode.Uri.parse(url));
		}
	},
};

async function copy(text: string, what: string): Promise<void> {
	await vscode.env.clipboard.writeText(text);
	vscode.window.setStatusBarMessage(`Komit: ${what} copied`, 2500);
}

async function generatePr(session: Session, repo: GitRepository): Promise<void> {
	const { base } = session.pr.describe(repo, true);
	if (!base) {
		throw new KomitError('Pick the branch to compare against first.');
	}
	const profile = profileFor('pr');
	if (!profile) {
		throw new KomitError('Add a provider in the Providers tab first.');
	}
	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
	if (!await acknowledgeDestination(session.context, provider, 'branch diff and commit messages')) {
		return;
	}

	const draft = session.pr.draft(repo);
	const text = await tasks.run(prTask(repo.rootUri), token =>
		writePrDescription(session.context, session.api!, repo, base, provider, token));
	if (text) {
		Object.assign(draft, splitPr(text), { base, url: undefined });
	}
}

async function createPr(session: Session, repo: GitRepository): Promise<void> {
	const { pr } = session;
	if (pr.creating) {
		return;
	}
	const draft = pr.draft(repo);
	pr.creating = true;
	session.update();
	try {
		const plan = await planPr(session.api!, repo, {
			title: draft.title,
			body: draft.body,
			base: pr.describe(repo, true).base,
			draft: draft.draft,
		});
		if (plan.existing) {
			draft.url = plan.existing;
			vscode.window.showInformationMessage(about(session.api!, repo, `this branch already has an open ${plan.forge.noun}.`));
			return;
		}
		if (!await confirmPr(plan, false)) {
			return;
		}
		draft.url = await createOnForge(session.api!, repo, plan);
		vscode.window.showInformationMessage(about(session.api!, repo, `${plan.forge.noun} created.`), 'Open in Browser').then(choice => {
			if (choice && draft.url) {
				vscode.env.openExternal(vscode.Uri.parse(draft.url));
			}
		});
	} finally {
		pr.creating = false;
	}
}
