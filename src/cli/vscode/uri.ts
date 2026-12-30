import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Files only: the command line has nothing else to point at. */
export class Uri {
	readonly scheme = 'file';

	private constructor(readonly fsPath: string) { }

	static file(path: string): Uri {
		return new Uri(resolve(path));
	}

	static joinPath(base: Uri, ...parts: string[]): Uri {
		return new Uri(join(base.fsPath, ...parts));
	}

	get path(): string {
		return this.fsPath.replace(/\\/g, '/');
	}

	toString(): string {
		return pathToFileURL(this.fsPath).toString();
	}
}
