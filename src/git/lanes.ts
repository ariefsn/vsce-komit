export interface Lane {
	lane: number;
	/** Counts up; whoever draws it picks the color. */
	color: number;
}

/** How to draw one row of the graph: a dot, with lines in from above and out below. */
export interface GraphRow extends Lane {
	/** Lines from the top of the row to the dot. */
	up: Lane[];
	/** Lines from the dot to the bottom, one for each parent. */
	down: Lane[];
	/** Lines that only pass by. */
	pass: Lane[];
}

/**
 * Gives every commit a lane. Expects children before their parents. A branch
 * keeps its lane until it ends, so lines go straight wherever they can.
 */
export function layOut(commits: { id: string; parents: string[] }[]): GraphRow[] {
	/** The commit each lane is on its way to. */
	const lanes: ({ to: string; color: number } | undefined)[] = [];
	let colors = 0;
	const free = () => {
		const index = lanes.findIndex(lane => !lane);
		return index < 0 ? lanes.length : index;
	};

	return commits.map(({ id, parents }) => {
		const up = lanes.flatMap((lane, index) => lane?.to === id ? [{ lane: index, color: lane.color }] : []);
		const own = up[0] ?? { lane: free(), color: colors++ };
		const pass = lanes.flatMap((lane, index) => lane && lane.to !== id ? [{ lane: index, color: lane.color }] : []);
		up.forEach(({ lane }) => { lanes[lane] = undefined; });

		const down = [...new Set(parents)].map((parent, i): Lane => {
			// The first parent goes on in the same lane, even when another one leads there too:
			// they meet at that commit, and no branch jumps sideways before it.
			const known = i > 0 ? lanes.findIndex(lane => lane?.to === parent) : -1;
			if (known >= 0) {
				return { lane: known, color: lanes[known]!.color };
			}
			const next = i === 0 ? own : { lane: free(), color: colors++ };
			lanes[next.lane] = { to: parent, color: next.color };
			return { ...next };
		});
		return { ...own, up, down, pass };
	});
}
