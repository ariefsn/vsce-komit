import type { GitRepository } from '../../git/api';
import { naming } from '../../ui/announce';
import type { Envelope } from '../messages';
import type { GlobalHandlers, RepoHandlers, Session } from '../session';
import { changeHandlers } from './changes';
import { commitHandlers } from './commit';
import { generalHandlers } from './general';
import { graphHandlers } from './graph';
import { prHandlers } from './pr';
import { providerHandlers } from './providers';
import { settingsHandlers } from './settings';
import { splitHandlers } from './split';
import { syncHandlers } from './sync';

const globalHandlers: GlobalHandlers = { ...generalHandlers, ...providerHandlers, ...settingsHandlers };
const repoHandlers: RepoHandlers = { ...commitHandlers, ...prHandlers, ...syncHandlers, ...changeHandlers, ...splitHandlers, ...graphHandlers };

type AnyGlobal = (session: Session, message: Envelope) => unknown;
type AnyRepo = (session: Session, repo: GitRepository, message: Envelope) => unknown;

const own = (handlers: object, type: string): unknown =>
	Object.hasOwn(handlers, type) ? (handlers as Record<string, unknown>)[type] : undefined;

/** Routes a message to its handler. An unknown type does nothing. */
export async function dispatch(session: Session, message: Envelope): Promise<void> {
	if (typeof message.seq === 'number') {
		session.seq = message.seq;
	}

	const global = own(globalHandlers, message.type) as AnyGlobal | undefined;
	if (global) {
		await global(session, message);
		return;
	}
	const forRepo = own(repoHandlers, message.type) as AnyRepo | undefined;
	if (forRepo) {
		const repo = session.requireRepo(message.root);
		await naming(session.api!, repo, () => forRepo(session, repo, message));
	}
}
