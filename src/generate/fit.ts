const LIST_ITEM = /^\s*(?:[-*+]\s|\d+[.)]\s)/;

/** A prose line cut shorter than this reads as a fragment, so drop it instead. */
const MIN_PROSE_CHARS = 20;

/** Cuts at the last word that fits, never mid-word unless one word is longer than `max`. */
function cutAtWord(text: string, max: number): string {
	if (text.length <= max) {
		return text;
	}
	const head = text.slice(0, Math.max(0, max));
	const space = head.lastIndexOf(' ');
	const cut = space > max / 2 ? head.slice(0, space) : head;
	return cut.replace(/[\s,;:–—-]+$/, '');
}

/**
 * Makes the message fit `budget` characters, for komit.limits.messageChars.
 * Body lines go first, from the bottom up, because the subject carries the most
 * meaning; a prose paragraph is shortened at a word boundary rather than lost.
 * Only when the subject alone is too long is it cut.
 *
 * A budget of 0 or less means the signature has already used the whole limit:
 * the subject is returned as it is, since cutting it to nothing helps no one.
 */
export function fitMessage(message: string, budget: number): string {
	if (message.length <= budget) {
		return message;
	}

	const lines = message.split('\n');
	const subject = lines[0];
	if (budget <= 0) {
		return subject;
	}

	const body = lines.slice(1);
	while (body.length > 0) {
		while (body.length > 0 && body[body.length - 1].trim() === '') {
			body.pop();
		}
		if (body.length === 0) {
			break;
		}

		const text = [subject, ...body].join('\n');
		if (text.length <= budget) {
			return text;
		}

		const last = body[body.length - 1];
		if (!LIST_ITEM.test(last)) {
			const room = budget - (text.length - last.length);
			const cut = cutAtWord(last, room);
			if (cut.length >= MIN_PROSE_CHARS && cut.length < last.length) {
				body[body.length - 1] = cut;
				return [subject, ...body].join('\n');
			}
		}
		body.pop();
	}

	return cutAtWord(subject, budget);
}
