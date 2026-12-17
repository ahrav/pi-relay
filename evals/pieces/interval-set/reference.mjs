function checkInteger(value) {
	if (typeof value !== "number") throw new TypeError("bounds must be numbers");
	if (!Number.isSafeInteger(value)) throw new RangeError("bounds must be safe integers");
}

function checkBounds(start, end) {
	checkInteger(start);
	checkInteger(end);
	if (start > end) throw new RangeError("start must not be greater than end");
}

export class IntervalSet {
	#items = [];

	constructor(intervals = []) {
		for (const [start, end] of intervals) this.add(start, end);
	}

	static #check(other) {
		if (!(other instanceof IntervalSet)) throw new TypeError("argument must be an IntervalSet");
	}

	add(start, end) {
		checkBounds(start, end);
		if (start === end) return this;
		const out = [];
		let low = start;
		let high = end;
		let placed = false;
		for (const [a, b] of this.#items) {
			if (b < low) {
				out.push([a, b]);
			} else if (a > high) {
				if (!placed) {
					out.push([low, high]);
					placed = true;
				}
				out.push([a, b]);
			} else {
				low = Math.min(low, a);
				high = Math.max(high, b);
			}
		}
		if (!placed) out.push([low, high]);
		this.#items = out;
		return this;
	}

	remove(start, end) {
		checkBounds(start, end);
		if (start === end) return this;
		const out = [];
		for (const [a, b] of this.#items) {
			if (b <= start || a >= end) {
				out.push([a, b]);
				continue;
			}
			if (a < start) out.push([a, start]);
			if (b > end) out.push([end, b]);
		}
		this.#items = out;
		return this;
	}

	has(value) {
		checkInteger(value);
		return this.#items.some(([a, b]) => a <= value && value < b);
	}

	intersects(start, end) {
		checkBounds(start, end);
		if (start === end) return false;
		return this.#items.some(([a, b]) => a < end && start < b);
	}

	contains(start, end) {
		checkBounds(start, end);
		if (start === end) return true;
		return this.#items.some(([a, b]) => a <= start && end <= b);
	}

	toArray() {
		return this.#items.map(([a, b]) => [a, b]);
	}

	*[Symbol.iterator]() {
		yield* this.toArray();
	}

	get size() {
		return this.#items.reduce((total, [a, b]) => total + (b - a), 0);
	}

	get isEmpty() {
		return this.#items.length === 0;
	}

	union(other) {
		IntervalSet.#check(other);
		const out = new IntervalSet(this.#items);
		for (const [a, b] of other.#items) out.add(a, b);
		return out;
	}

	intersection(other) {
		IntervalSet.#check(other);
		const out = new IntervalSet();
		for (const [a, b] of this.#items) {
			for (const [c, d] of other.#items) {
				const low = Math.max(a, c);
				const high = Math.min(b, d);
				if (low < high) out.#items.push([low, high]);
			}
		}
		return out;
	}

	difference(other) {
		IntervalSet.#check(other);
		const out = new IntervalSet(this.#items);
		for (const [a, b] of other.#items) out.remove(a, b);
		return out;
	}

	complement(start, end) {
		checkBounds(start, end);
		return new IntervalSet([[start, end]]).difference(this);
	}

	equals(other) {
		if (!(other instanceof IntervalSet) || other.#items.length !== this.#items.length) return false;
		return this.#items.every(([a, b], index) => a === other.#items[index][0] && b === other.#items[index][1]);
	}
}
