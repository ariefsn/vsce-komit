type Listener<T> = (event: T) => unknown;

export class Disposable {
	constructor(private readonly undo: () => unknown) { }
	dispose(): void {
		this.undo();
	}
}

export class EventEmitter<T> {
	private readonly listeners = new Set<Listener<T>>();

	readonly event = (listener: Listener<T>): Disposable => {
		this.listeners.add(listener);
		return new Disposable(() => this.listeners.delete(listener));
	};

	fire(event: T): void {
		[...this.listeners].forEach(listener => listener(event));
	}

	dispose(): void {
		this.listeners.clear();
	}
}

export class CancellationError extends Error {
	constructor() {
		super('Canceled');
		this.name = 'Canceled';
	}
}

export class CancellationTokenSource {
	private readonly cancelled = new EventEmitter<void>();
	readonly token = { isCancellationRequested: false, onCancellationRequested: this.cancelled.event };

	cancel(): void {
		if (!this.token.isCancellationRequested) {
			this.token.isCancellationRequested = true;
			this.cancelled.fire();
		}
	}

	dispose(): void {
		this.cancelled.dispose();
	}
}
