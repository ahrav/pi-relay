const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MINUTE = 60_000;
const SEARCH_LIMIT = 8 * 366 * 24 * 60 * MINUTE;

const FIELDS = [
	{ name: "minute", min: 0, max: 59 },
	{ name: "hour", min: 0, max: 23 },
	{ name: "day of month", min: 1, max: 31 },
	{ name: "month", min: 1, max: 12, names: MONTHS, nameOffset: 1 },
	{ name: "day of week", min: 0, max: 7, names: DAYS, nameOffset: 0 },
];

function parseValue(text, field) {
	if (/^\d+$/.test(text)) {
		const value = Number(text);
		if (value < field.min || value > field.max) throw new SyntaxError(`${field.name} value out of range: ${text}`);
		return value;
	}
	const index = field.names ? field.names.indexOf(text.toUpperCase()) : -1;
	if (index === -1) throw new SyntaxError(`invalid ${field.name} value: ${text}`);
	return index + field.nameOffset;
}

function parseField(text, field) {
	const values = new Set();
	for (const item of text.split(",")) {
		if (item === "") throw new SyntaxError(`empty item in ${field.name}`);
		const pieces = item.split("/");
		if (pieces.length > 2) throw new SyntaxError(`invalid ${field.name} item: ${item}`);
		const [rangeText, stepText] = pieces;
		let step = 1;
		if (stepText !== undefined) {
			if (!/^\d+$/.test(stepText)) throw new SyntaxError(`invalid step: ${item}`);
			step = Number(stepText);
			if (step < 1) throw new SyntaxError(`step must be at least 1: ${item}`);
		}
		let start = field.min;
		let end = field.max;
		if (rangeText !== "*") {
			const bounds = rangeText.split("-");
			if (bounds.length > 2) throw new SyntaxError(`invalid ${field.name} item: ${item}`);
			start = parseValue(bounds[0], field);
			if (bounds.length === 2) end = parseValue(bounds[1], field);
			else if (stepText === undefined) end = start;
			if (start > end) throw new SyntaxError(`range start is after its end: ${item}`);
		}
		for (let value = start; value <= end; value += step) values.add(value);
	}
	return values;
}

function parseExpression(expression) {
	if (typeof expression !== "string") throw new TypeError("expression must be a string");
	const fields = expression.split(/[ \t]+/).filter((field) => field !== "");
	if (fields.length !== 5) throw new SyntaxError("expression must have five fields");
	const [minutes, hours, daysOfMonth, months, daysOfWeek] = fields.map((text, index) => parseField(text, FIELDS[index]));
	if (daysOfWeek.has(7)) {
		daysOfWeek.delete(7);
		daysOfWeek.add(0);
	}
	return { minutes, hours, daysOfMonth, months, daysOfWeek, bothDaysRestricted: fields[2] !== "*" && fields[4] !== "*" };
}

function checkDate(date) {
	if (!(date instanceof Date)) throw new TypeError("date must be a Date");
	if (Number.isNaN(date.getTime())) throw new RangeError("date is invalid");
}

function dayMatches(schedule, date) {
	const dayOfMonth = schedule.daysOfMonth.has(date.getUTCDate());
	const dayOfWeek = schedule.daysOfWeek.has(date.getUTCDay());
	return schedule.bothDaysRestricted ? dayOfMonth || dayOfWeek : dayOfMonth && dayOfWeek;
}

export function matches(expression, date) {
	const schedule = parseExpression(expression);
	checkDate(date);
	return (
		schedule.minutes.has(date.getUTCMinutes()) &&
		schedule.hours.has(date.getUTCHours()) &&
		schedule.months.has(date.getUTCMonth() + 1) &&
		dayMatches(schedule, date)
	);
}

export function nextRun(expression, after) {
	const schedule = parseExpression(expression);
	checkDate(after);
	const limit = after.getTime() + SEARCH_LIMIT;
	let time = Math.floor(after.getTime() / MINUTE) * MINUTE + MINUTE;
	while (time <= limit) {
		const date = new Date(time);
		const year = date.getUTCFullYear();
		const month = date.getUTCMonth();
		const day = date.getUTCDate();
		const hour = date.getUTCHours();
		if (!schedule.months.has(month + 1)) time = Date.UTC(year, month + 1, 1);
		else if (!dayMatches(schedule, date)) time = Date.UTC(year, month, day + 1);
		else if (!schedule.hours.has(hour)) time = Date.UTC(year, month, day, hour + 1);
		else if (!schedule.minutes.has(date.getUTCMinutes())) time += MINUTE;
		else return date;
	}
	return null;
}
