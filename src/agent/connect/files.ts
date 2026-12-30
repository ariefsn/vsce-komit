import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { KomitError } from '../../core/errors';
import { NAME } from './types';

/** Adds or removes the komit server in a `{ "mcpServers": … }` file, leaving the rest as it was. */
export function mergeServers(json: string, entry: object | undefined): string {
	const text = json.trim();
	const config: unknown = text ? JSON.parse(text) : {};
	if (!isRecord(config) || (config.mcpServers !== undefined && !isRecord(config.mcpServers))) {
		throw new Error('it does not have the expected structure');
	}
	const servers: Record<string, unknown> = { ...(config.mcpServers as Record<string, unknown> | undefined) };
	if (entry) {
		servers[NAME] = entry;
	} else {
		delete servers[NAME];
	}
	return `${JSON.stringify({ ...config, mcpServers: servers }, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const readText = (path: string) => readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
	if (error.code === 'ENOENT') {
		return '';
	}
	throw error;
});

export async function writeText(path: string, text: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const mode = await stat(path).then(s => s.mode & 0o777, () => 0o600);
	const temporary = `${path}.${process.pid}.tmp`;
	await writeFile(temporary, text, { mode });
	await rename(temporary, path);
}

export async function hasServer(path: string): Promise<boolean> {
	try {
		const config: unknown = JSON.parse(await readText(path) || '{}');
		return isRecord(config) && isRecord(config.mcpServers) && NAME in config.mcpServers;
	} catch {
		return false;
	}
}

export async function editServers(path: string, entry: object | undefined): Promise<void> {
	let next: string;
	try {
		next = mergeServers(await readText(path), entry);
	} catch (error) {
		throw new KomitError(`${path} was left alone because ${(error as Error).message}`);
	}
	await writeText(path, next);
}
