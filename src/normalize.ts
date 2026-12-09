import { stripAttribution } from './attribution';

const PREAMBLES = [
	/^here(?:'s| is) (?:the |a )?(?:suggested |proposed )?commit message:?\s*/i,
	/^(?:suggested |proposed )?commit message:?\s*/i,
	/^sure[,!.]?\s*/i,
];

/**
 * Cleans model output before it goes into the commit box (FR-15), including the
 * trailers and credits the model added of its own accord (FR-9a).
 */
export function normalize(raw: string): string {
	let text = raw.replace(/\r\n/g, '\n').trim();

	// A preamble hides the fence from the fence stripper and a fence hides the
	// preamble from the preamble strippers, so run both until nothing changes.
	for (let previous = ''; previous !== text; ) {
		previous = text;
		text = stripCodeFence(text.trim());
		for (const preamble of PREAMBLES) {
			text = text.replace(preamble, '');
		}
	}

	text = stripWrappingQuotes(text.trim());

	text = text
		.split('\n')
		.map(line => line.replace(/\s+$/, ''))
		.join('\n')
		.trim();

	// Before unwrap: "🤖 Generated with ..." starts no block of its own, so once
	// unwrap has run it is already folded onto the trailer above it.
	return stripPostamble(unwrap(stripAttribution(text)));
}

const LIST_OR_HEADING = /^(?:[-*+]\s|\d+[.)]\s|#|>)/;
const TRAILER = /^[A-Za-z][A-Za-z-]*:\s/;

/** Starts a block of its own, so it never continues the line above. */
function startsBlock(line: string): boolean {
	return LIST_OR_HEADING.test(line) || TRAILER.test(line);
}

/**
 * Models often satisfy a character limit by hard-wrapping a bullet across
 * lines. The commit box and `git log` soft-wrap already, so those breaks are
 * noise: fold every continuation line back onto the line it belongs to.
 */
function unwrap(text: string): string {
	const out: string[] = [];
	let fenced = false;

	for (const line of text.split('\n')) {
		if (line.trimStart().startsWith('```')) {
			fenced = !fenced;
			out.push(line);
			continue;
		}

		const previous = out[out.length - 1];
		const continuation = !fenced
			&& line.trim() !== ''
			&& previous !== undefined
			&& previous.trim() !== ''
			&& !startsBlock(line.trimStart());

		if (continuation) {
			out[out.length - 1] = `${previous} ${line.trimStart()}`;
		} else {
			out.push(line);
		}
	}

	return out.join('\n');
}

/**
 * Openings that only ever introduce the model talking about its own answer.
 * Words that plausibly open a real body -- "however", "actually", a bare
 * "revised" -- are deliberately absent.
 */
const COMMENTARY = [
	/^notes?:/i,
	/^p\.?s\.?\b/i,
	/^here(?:'s| is)\b/i,
	/^alternatively\b/i,
	/^alternative(?: version)?:/i,
	/^or[,:]\s/i,
	/^if you (?:prefer|want|need)\b/i,
	/^(?:sorry|apologies)\b/i,
	/^let me know\b/i,
	/^(?:revised|shorter|updated|corrected)\b.*\bversion\b/i,
];

/**
 * A model that second-guesses a format rule tends to answer twice: the message,
 * a line explaining itself, then another message. Keep the first one and drop
 * everything from the explanation on.
 */
function stripPostamble(text: string): string {
	const lines = text.split('\n');
	const subject = lines[0]?.trim();
	let fenced = false;

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i].trim();

		if (line.startsWith('```')) {
			fenced = !fenced;
			continue;
		}

		// Only a paragraph of its own can be commentary; a bullet is body text.
		const opensParagraph = line !== '' && lines[i - 1].trim() === '';
		if (fenced || !opensParagraph || LIST_OR_HEADING.test(line)) {
			continue;
		}

		if (line === subject || COMMENTARY.some(marker => marker.test(line))) {
			return lines.slice(0, i).join('\n').trimEnd();
		}
	}

	return text;
}

const LEADING_FENCE = /^```[^\n]*\n([\s\S]*?)\n?[^\S\n]*```[^\S\n]*(?=\n|$)/;

/**
 * Models fence their answer -- sometimes the whole message, sometimes only the
 * subject with the bullets left outside. Unwrap a fence that opens the response
 * and keep what follows it; a fence further down belongs to the body.
 */
function stripCodeFence(text: string): string {
	return text.replace(LEADING_FENCE, '$1');
}

function stripWrappingQuotes(text: string): string {
	const pairs: [string, string][] = [['"', '"'], ["'", "'"], ['`', '`']];
	for (const [open, close] of pairs) {
		if (text.length > 1 && text.startsWith(open) && text.endsWith(close)) {
			const inner = text.slice(1, -1);
			// Only strip when the quotes actually wrap the whole string.
			if (!inner.includes(close)) {
				return inner;
			}
		}
	}
	return text;
}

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
