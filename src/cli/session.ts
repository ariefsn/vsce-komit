import { AsyncLocalStorage } from 'node:async_hooks';

/** One question. Undefined as the answer means no. */
export interface Question {
	text: string;
	detail?: string;
	buttons: string[];
}

/** How the command line reaches a person, whether in a terminal or through an agent. */
export interface Dialogs {
	ask(question: Question): Promise<string | undefined>;
	/** Shows a longer text, before the question that is about it. */
	show(text: string): void;
}

/** What a single request is about. An MCP server can have several running, each for its own repository. */
export interface Session {
	home: string;
	/** The repository whose own settings count. */
	root?: string;
	dialogs: Dialogs;
	/** The user said no to something that had to be decided. */
	declined?: boolean;
}

const sessions = new AsyncLocalStorage<Session>();

export function inSession<T>(session: Session, work: () => Promise<T>): Promise<T> {
	return sessions.run(session, work);
}

export function session(): Session {
	const current = sessions.getStore();
	if (!current) {
		throw new Error('Nothing is running yet.');
	}
	return current;
}
