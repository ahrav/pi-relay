const NUMBER = "0|[1-9]\\d*";
const IDENTIFIERS = "[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*";
const VERSION = new RegExp(`^(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})(?:-(${IDENTIFIERS}))?(?:\\+(${IDENTIFIERS}))?$`);
const PART = `${NUMBER}|[xX*]`;
const PARTIAL = new RegExp(`^(${PART})(?:\\.(${PART}))?(?:\\.(${PART}))?$`);

function safeNumber(digits) {
	const value = Number(digits);
	if (!Number.isSafeInteger(value)) throw new SyntaxError(`number is too large: ${digits}`);
	return value;
}

export function parse(version) {
	if (typeof version !== "string") throw new TypeError("version must be a string");
	const match = VERSION.exec(version);
	if (!match) throw new SyntaxError(`invalid version: ${version}`);
	const prerelease = (match[4] === undefined ? [] : match[4].split(".")).map((identifier) => {
		if (!/^\d+$/.test(identifier)) return identifier;
		if (identifier.length > 1 && identifier[0] === "0") throw new SyntaxError(`invalid version: ${version}`);
		return safeNumber(identifier);
	});
	return {
		major: safeNumber(match[1]),
		minor: safeNumber(match[2]),
		patch: safeNumber(match[3]),
		prerelease,
		build: match[5] === undefined ? [] : match[5].split("."),
	};
}

function compareParsed(a, b) {
	for (const key of ["major", "minor", "patch"]) {
		if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
	}
	const left = a.prerelease;
	const right = b.prerelease;
	if (left.length === 0 || right.length === 0) {
		if (left.length === right.length) return 0;
		return left.length === 0 ? 1 : -1;
	}
	for (let index = 0; index < Math.min(left.length, right.length); index++) {
		const x = left[index];
		const y = right[index];
		if (x === y) continue;
		const xNumeric = typeof x === "number";
		const yNumeric = typeof y === "number";
		if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
		return x < y ? -1 : 1;
	}
	if (left.length === right.length) return 0;
	return left.length < right.length ? -1 : 1;
}

export function compare(a, b) {
	return compareParsed(parse(a), parse(b));
}

function version(major, minor, patch) {
	return { major, minor, patch, prerelease: [], build: [] };
}

/** Parses a version or partial version. Wildcard and missing parts are null. */
function parsePartial(text) {
	if (VERSION.test(text)) return { full: true, version: parse(text) };
	const match = PARTIAL.exec(text);
	if (!match) throw new SyntaxError(`invalid version in range: ${text}`);
	const parts = [match[1], match[2], match[3]].map((part) => (part === undefined || /^[xX*]$/.test(part) ? null : safeNumber(part)));
	if ((parts[0] === null && parts[1] !== null) || (parts[1] === null && parts[2] !== null)) {
		throw new SyntaxError(`a number cannot follow a wildcard: ${text}`);
	}
	return { full: false, major: parts[0], minor: parts[1], patch: parts[2] };
}

/** The lowest version a partial covers. */
function floor(partial) {
	return version(partial.major ?? 0, partial.minor ?? 0, partial.patch ?? 0);
}

/** The lowest version above everything a partial covers. */
function ceiling(partial) {
	return partial.minor === null ? version(partial.major + 1, 0, 0) : version(partial.major, partial.minor + 1, 0);
}

function xRange(partial) {
	if (partial.major === null) return [];
	return [
		{ operator: ">=", version: floor(partial) },
		{ operator: "<", version: ceiling(partial) },
	];
}

function requireMajor(partial, text) {
	if (!partial.full && partial.major === null) throw new SyntaxError(`operator needs a major number: ${text}`);
}

function caretUpper(major, minor, patch) {
	if (major !== 0) return version(major + 1, 0, 0);
	if (minor === null) return version(1, 0, 0);
	if (minor !== 0) return version(0, minor + 1, 0);
	if (patch === null) return version(0, 1, 0);
	return version(0, 0, patch + 1);
}

function parseComparator(token) {
	const match = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(token);
	const operator = match[1] ?? "=";
	const partial = parsePartial(match[2]);
	if (operator === "=") return partial.full ? [{ operator: "=", version: partial.version }] : xRange(partial);
	requireMajor(partial, token);
	switch (operator) {
		case ">":
			return partial.full ? [{ operator: ">", version: partial.version }] : [{ operator: ">=", version: ceiling(partial) }];
		case ">=":
			return [{ operator: ">=", version: partial.full ? partial.version : floor(partial) }];
		case "<":
			return [{ operator: "<", version: partial.full ? partial.version : floor(partial) }];
		case "<=":
			return partial.full ? [{ operator: "<=", version: partial.version }] : [{ operator: "<", version: ceiling(partial) }];
		case "~": {
			if (!partial.full) return xRange(partial);
			const lower = partial.version;
			return [
				{ operator: ">=", version: lower },
				{ operator: "<", version: version(lower.major, lower.minor + 1, 0) },
			];
		}
		default: {
			const lower = partial.full ? partial.version : floor(partial);
			const upper = partial.full ? caretUpper(lower.major, lower.minor, lower.patch) : caretUpper(partial.major, partial.minor, partial.patch);
			return [
				{ operator: ">=", version: lower },
				{ operator: "<", version: upper },
			];
		}
	}
}

function parseHyphen(lowerText, upperText) {
	const lower = parsePartial(lowerText);
	const upper = parsePartial(upperText);
	const comparators = [];
	if (lower.full) comparators.push({ operator: ">=", version: lower.version });
	else if (lower.major !== null) comparators.push({ operator: ">=", version: floor(lower) });
	if (upper.full) comparators.push({ operator: "<=", version: upper.version });
	else if (upper.major !== null) comparators.push({ operator: "<", version: ceiling(upper) });
	return comparators;
}

function parseRange(range) {
	if (typeof range !== "string") throw new TypeError("range must be a string");
	return range.split("||").map((set) => {
		const tokens = set.split(/[ \t]+/).filter((token) => token !== "");
		if (tokens.length === 3 && tokens[1] === "-") return parseHyphen(tokens[0], tokens[2]);
		return tokens.flatMap(parseComparator);
	});
}

function test(comparator, candidate) {
	const order = compareParsed(candidate, comparator.version);
	switch (comparator.operator) {
		case "=":
			return order === 0;
		case "<":
			return order < 0;
		case "<=":
			return order <= 0;
		case ">":
			return order > 0;
		default:
			return order >= 0;
	}
}

function sameTuple(a, b) {
	return a.major === b.major && a.minor === b.minor && a.patch === b.patch;
}

function satisfiesSets(candidate, sets) {
	return sets.some((set) => {
		if (!set.every((comparator) => test(comparator, candidate))) return false;
		if (candidate.prerelease.length === 0) return true;
		return set.some((comparator) => comparator.version.prerelease.length > 0 && sameTuple(comparator.version, candidate));
	});
}

export function satisfies(candidate, range) {
	return satisfiesSets(parse(candidate), parseRange(range));
}

export function maxSatisfying(versions, range) {
	const sets = parseRange(range);
	let best = null;
	let bestParsed = null;
	for (const text of versions) {
		let parsed;
		try {
			parsed = parse(text);
		} catch {
			continue;
		}
		if (!satisfiesSets(parsed, sets)) continue;
		if (bestParsed === null || compareParsed(parsed, bestParsed) > 0) {
			best = text;
			bestParsed = parsed;
		}
	}
	return best;
}
