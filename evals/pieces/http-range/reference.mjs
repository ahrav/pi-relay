const IGNORE = "ignore";
const DIGITS = /^\d+$/;

function trim(text) {
	return text.replace(/^[ \t]+|[ \t]+$/g, "");
}

function toNumber(digits) {
	const value = Number(digits);
	return value > Number.MAX_SAFE_INTEGER ? Number.POSITIVE_INFINITY : value;
}

function checkSize(size) {
	if (!Number.isSafeInteger(size) || size < 0) throw new RangeError("size must be a non-negative safe integer");
}

function combineRanges(ranges) {
	const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
	const out = [{ ...sorted[0] }];
	for (const next of sorted.slice(1)) {
		const current = out[out.length - 1];
		if (next.start <= current.end + 1) current.end = Math.max(current.end, next.end);
		else out.push({ ...next });
	}
	return out;
}

export function parseRange(header, size, options = {}) {
	checkSize(size);
	if (header === undefined || header === null) return { type: IGNORE };
	if (typeof header !== "string") throw new TypeError("header must be a string");
	const maxRanges = options.maxRanges ?? 16;
	const text = trim(header);
	const equals = text.indexOf("=");
	if (equals === -1) return { type: IGNORE };
	if (text.slice(0, equals).toLowerCase() !== "bytes") return { type: IGNORE };
	const specs = text
		.slice(equals + 1)
		.split(",")
		.map(trim)
		.filter((spec) => spec !== "");
	if (specs.length === 0 || specs.length > maxRanges) return { type: IGNORE };
	const ranges = [];
	for (const spec of specs) {
		const dash = spec.indexOf("-");
		if (dash === -1) return { type: IGNORE };
		const first = spec.slice(0, dash);
		const last = spec.slice(dash + 1);
		if (first === "") {
			if (!DIGITS.test(last)) return { type: IGNORE };
			const suffix = toNumber(last);
			if (suffix === 0 || size === 0) continue;
			ranges.push({ start: Math.max(0, size - suffix), end: size - 1 });
			continue;
		}
		if (!DIGITS.test(first)) return { type: IGNORE };
		if (last !== "" && !DIGITS.test(last)) return { type: IGNORE };
		const start = toNumber(first);
		const end = last === "" ? Number.POSITIVE_INFINITY : toNumber(last);
		if (end < start) return { type: IGNORE };
		if (start >= size) continue;
		ranges.push({ start, end: Math.min(end, size - 1) });
	}
	if (ranges.length === 0) return { type: "unsatisfiable" };
	return { type: "ranges", ranges: options.combine === true ? combineRanges(ranges) : ranges };
}

export function contentRange(range, size) {
	const { start, end } = range;
	const valid = Number.isSafeInteger(size) && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end && end < size;
	if (!valid) throw new RangeError("range does not fit the size");
	return `bytes ${start}-${end}/${size}`;
}

export function unsatisfiedContentRange(size) {
	checkSize(size);
	return `bytes */${size}`;
}
