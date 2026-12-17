export class Cache {
	#entries = new Map();
	#weight = 0;
	#maxEntries;
	#maxWeight;
	#ttl;
	#now;
	#weigh;
	#onEvict;

	constructor(options = {}) {
		const { maxEntries = Infinity, maxWeight = Infinity, ttl = Infinity, now = Date.now, weigh = () => 1, onEvict } = options;
		if (!(maxEntries === Infinity || (Number.isInteger(maxEntries) && maxEntries > 0))) {
			throw new RangeError("maxEntries must be a positive integer or Infinity");
		}
		if (typeof maxWeight !== "number" || !(maxWeight > 0)) throw new RangeError("maxWeight must be greater than zero");
		if (typeof ttl !== "number" || !(ttl > 0)) throw new RangeError("ttl must be greater than zero");
		this.#maxEntries = maxEntries;
		this.#maxWeight = maxWeight;
		this.#ttl = ttl;
		this.#now = now;
		this.#weigh = weigh;
		this.#onEvict = onEvict;
	}

	#remove(key, entry, reason) {
		this.#entries.delete(key);
		this.#weight -= entry.weight;
		this.#onEvict?.(key, entry.value, reason);
	}

	#live(key) {
		const entry = this.#entries.get(key);
		if (!entry) return undefined;
		if (this.#now() >= entry.expires) {
			this.#remove(key, entry, "expired");
			return undefined;
		}
		return entry;
	}

	#pruneAt(time) {
		let removed = 0;
		for (const [key, entry] of this.#entries) {
			if (time >= entry.expires) {
				this.#remove(key, entry, "expired");
				removed++;
			}
		}
		return removed;
	}

	get(key) {
		const entry = this.#live(key);
		if (!entry) return undefined;
		this.#entries.delete(key);
		this.#entries.set(key, entry);
		return entry.value;
	}

	peek(key) {
		return this.#live(key)?.value;
	}

	has(key) {
		return this.#live(key) !== undefined;
	}

	set(key, value, options = {}) {
		const weight = options.weight ?? this.#weigh(value, key);
		if (typeof weight !== "number" || !(weight >= 0) || weight === Infinity) throw new RangeError("weight must be a finite number >= 0");
		const ttl = options.ttl ?? this.#ttl;
		if (typeof ttl !== "number" || !(ttl > 0)) throw new RangeError("ttl must be greater than zero");
		const time = this.#now();
		const old = this.#entries.get(key);
		const oldExpired = old !== undefined && time >= old.expires;
		if (weight > this.#maxWeight) {
			if (old) this.#remove(key, old, oldExpired ? "expired" : "deleted");
			return false;
		}
		if (old) {
			this.#entries.delete(key);
			this.#weight -= old.weight;
		}
		this.#entries.set(key, { value, weight, expires: time + ttl });
		this.#weight += weight;
		if (old) this.#onEvict?.(key, old.value, oldExpired ? "expired" : "replaced");
		if (this.#entries.size > this.#maxEntries || this.#weight > this.#maxWeight) {
			this.#pruneAt(time);
			for (const [oldestKey, oldest] of this.#entries) {
				if (this.#entries.size <= this.#maxEntries && this.#weight <= this.#maxWeight) break;
				this.#remove(oldestKey, oldest, "evicted");
			}
		}
		return true;
	}

	delete(key) {
		const entry = this.#entries.get(key);
		if (!entry) return false;
		const expired = this.#now() >= entry.expires;
		this.#remove(key, entry, expired ? "expired" : "deleted");
		return !expired;
	}

	clear() {
		const time = this.#now();
		const all = [...this.#entries];
		this.#entries.clear();
		this.#weight = 0;
		for (const [key, entry] of all) this.#onEvict?.(key, entry.value, time >= entry.expires ? "expired" : "cleared");
	}

	prune() {
		return this.#pruneAt(this.#now());
	}

	keys() {
		this.prune();
		return [...this.#entries.keys()].reverse();
	}

	get size() {
		this.prune();
		return this.#entries.size;
	}

	get totalWeight() {
		this.prune();
		return this.#weight;
	}
}
