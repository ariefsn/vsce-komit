const UNITS = [['year', 31_536_000], ['month', 2_592_000], ['day', 86_400], ['hour', 3600], ['minute', 60]] as const;

/** From seconds since 1970. */
export function ago(time: number): string {
	const seconds = Date.now() / 1000 - time;
	const [unit, size] = UNITS.find(([, s]) => seconds >= s) ?? [];
	if (!unit || !size) {
		return 'just now';
	}
	const n = Math.floor(seconds / size);
	return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}
