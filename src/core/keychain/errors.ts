/** This machine has no keychain to use. Unlike a locked one, waiting or retrying does not help. */
export class KeychainUnavailable extends Error { }

/** An HTTP header can hold nothing else either. The length is what `security` can read in one line. */
export function checkKey(key: string): void {
	if (!/^[\x20-\x7e]+$/.test(key)) {
		throw new Error('An API key can only have plain letters, digits and symbols. Check what was pasted.');
	}
	if (key.length > 1500) {
		throw new Error('That is too long for an API key. Check what was pasted.');
	}
}

export function checkId(id: string): void {
	if (!/^[^\x00-\x1f\x7f]{1,200}$/.test(id)) {
		throw new Error('The id of this provider cannot be used to store a key.');
	}
}
