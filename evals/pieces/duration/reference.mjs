const UNITS = [
	["w", 604800000],
	["d", 86400000],
	["h", 3600000],
	["m", 60000],
	["s", 1000],
	["ms", 1],
];
const RANK = new Map(UNITS.map(([unit], index) => [unit, index]));
const SIZE = new Map(UNITS);

export function parseDuration(text) {
	if (typeof text !== "string") throw new TypeError("duration must be a string");
	let rest = text.replace(/^[ \t]+|[ \t]+$/g, "");
	if (rest === "") throw new SyntaxError("empty duration");
	let sign = 1;
	if (rest[0] === "+" || rest[0] === "-") {
		if (rest[0] === "-") sign = -1;
		rest = rest.slice(1);
	}
	const segment = /(\d+)(?:\.(\d+))?(ms|[wdhms])/y;
	let position = 0;
	let lastRank = -1;
	let sawFraction = false;
	let total = 0;
	let count = 0;
	while (position < rest.length) {
		if (count > 0) {
			while (rest[position] === " " || rest[position] === "\t") position++;
		}
		segment.lastIndex = position;
		const match = segment.exec(rest);
		if (!match) throw new SyntaxError(`invalid duration at offset ${position}`);
		if (sawFraction) throw new SyntaxError("only the last segment may have a fraction");
		const rank = RANK.get(match[3]);
		if (rank <= lastRank) throw new SyntaxError("units must be in descending order");
		lastRank = rank;
		if (match[2] !== undefined) sawFraction = true;
		total += Number(match[2] === undefined ? match[1] : `${match[1]}.${match[2]}`) * SIZE.get(match[3]);
		position = segment.lastIndex;
		count++;
	}
	if (count === 0) throw new SyntaxError("duration has no segment");
	const magnitude = Math.round(total);
	if (magnitude > Number.MAX_SAFE_INTEGER) throw new RangeError("duration is too large");
	const value = sign * magnitude;
	return value === 0 ? 0 : value;
}

export function formatDuration(ms) {
	if (typeof ms !== "number") throw new TypeError("duration must be a number");
	if (!Number.isSafeInteger(ms)) throw new RangeError("duration must be a safe integer");
	if (ms === 0) return "0ms";
	let rest = Math.abs(ms);
	let out = ms < 0 ? "-" : "";
	for (const [unit, size] of UNITS) {
		const count = Math.floor(rest / size);
		if (count > 0) {
			out += `${count}${unit}`;
			rest -= count * size;
		}
	}
	return out;
}
