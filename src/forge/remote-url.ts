import type { RemoteLocation } from './types';

/** Reads the host and path from an https, ssh or scp-style (git@host:path) remote URL. */
export function parseRemoteUrl(url: string): RemoteLocation | undefined {
	const text = url.trim();
	let host: string;
	let path: string;

	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
		let parsed: URL;
		try {
			parsed = new URL(text);
		} catch {
			return undefined;
		}
		if (!['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol)) {
			return undefined;
		}
		// A web port belongs to the host; an ssh port says nothing about the site.
		host = parsed.protocol.startsWith('http') ? parsed.host : parsed.hostname;
		path = decodeURIComponent(parsed.pathname);
	} else {
		const match = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\\)(.+)$/.exec(text);
		if (!match || match[1].length === 1) { // C:\repo is a Windows path
			return undefined;
		}
		[, host, path] = match;
	}

	path = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
	return host && !host.startsWith('-') && path.includes('/')
		? { host: host.toLowerCase(), path }
		: undefined;
}
