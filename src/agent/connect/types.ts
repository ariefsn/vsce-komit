import { komitHome } from '../../core/paths';
import { launcherPath } from '../launcher';

export const NAME = 'komit';

export interface Agent {
	id: string;
	label: string;
	/** Undefined when it is not on this machine. */
	find(): Promise<string | undefined>;
	connected(): Promise<boolean>;
	/** Shown to the user before anything is written. */
	describe(found: string, connect: boolean): string;
	connect(found: string): Promise<void>;
	disconnect(found: string): Promise<void>;
}

export const launcher = () => launcherPath(komitHome());

export function standardEntry(command: string) {
	return { command, args: ['mcp'] };
}
