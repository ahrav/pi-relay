import assert from "node:assert/strict";

export default (check, m) => {
	const at = (iso) => new Date(iso);
	const invalid = (expression) => assert.throws(() => m.matches(expression, at("2024-01-01T00:00:00Z")), SyntaxError, `expected SyntaxError for ${JSON.stringify(expression)}`);
	const yes = (expression, iso) => assert.equal(m.matches(expression, at(iso)), true, `${expression} should match ${iso}`);
	const no = (expression, iso) => assert.equal(m.matches(expression, at(iso)), false, `${expression} should not match ${iso}`);
	const next = (expression, iso, expected) => {
		const result = m.nextRun(expression, at(iso));
		assert.equal(result === null ? null : result.toISOString(), expected, `nextRun(${expression}, ${iso})`);
	};

	check("x01-type", () => assert.throws(() => m.matches(5, at("2024-01-01T00:00:00Z")), TypeError));
	check("x01-four-fields", () => invalid("* * * *"));
	check("x01-six-fields", () => invalid("* * * * * *"));
	check("x01-empty", () => invalid(""));
	check("x01-whitespace", () => yes(" \t30\t9  *\t* *  ", "2024-03-05T09:30:00Z"));
	check("x01-newline-separator", () => invalid("30 9 *\n* *"));
	check("x02-minute-range", () => invalid("60 * * * *"));
	check("x02-hour-range", () => invalid("* 24 * * *"));
	check("x02-day-zero", () => invalid("* * 0 * *"));
	check("x02-day-32", () => invalid("* * 32 * *"));
	check("x02-month-zero", () => invalid("* * * 0 *"));
	check("x02-month-13", () => invalid("* * * 13 *"));
	check("x02-weekday-8", () => invalid("* * * * 8"));
	check("x03-list", () => {
		yes("0,15,45 * * * *", "2024-03-05T09:45:00Z");
		no("0,15,45 * * * *", "2024-03-05T09:30:00Z");
	});
	check("x03-empty-item", () => invalid("0,,15 * * * *"));
	check("x03-trailing-comma", () => invalid("0, * * * *"));
	check("x03-list-with-star", () => yes("5,* * * * *", "2024-03-05T09:33:00Z"));
	check("x04-range", () => {
		yes("* 9-17 * * *", "2024-03-05T17:59:00Z");
		no("* 9-17 * * *", "2024-03-05T18:00:00Z");
	});
	check("x04-star-step", () => {
		yes("*/15 * * * *", "2024-03-05T09:45:00Z");
		yes("*/15 * * * *", "2024-03-05T09:00:00Z");
		no("*/15 * * * *", "2024-03-05T09:50:00Z");
	});
	check("x04-star-step-from-minimum", () => {
		yes("0 0 */10 * *", "2024-03-01T00:00:00Z");
		yes("0 0 */10 * *", "2024-03-11T00:00:00Z");
		yes("0 0 */10 * *", "2024-03-31T00:00:00Z");
		no("0 0 */10 * *", "2024-03-10T00:00:00Z");
	});
	check("x04-range-step", () => {
		yes("10-30/10 * * * *", "2024-03-05T09:30:00Z");
		no("10-30/10 * * * *", "2024-03-05T09:40:00Z");
		no("10-30/10 * * * *", "2024-03-05T09:00:00Z");
	});
	check("x04-range-step-not-aligned", () => {
		yes("5-20/7 * * * *", "2024-03-05T09:19:00Z");
		no("5-20/7 * * * *", "2024-03-05T09:20:00Z");
	});
	check("x04-value-step", () => {
		yes("50/5 * * * *", "2024-03-05T09:55:00Z");
		yes("50/5 * * * *", "2024-03-05T09:50:00Z");
		no("50/5 * * * *", "2024-03-05T09:45:00Z");
		no("50/5 * * * *", "2024-03-05T09:00:00Z");
	});
	check("x04-two-slashes", () => invalid("1/2/3 * * * *"));
	check("x04-two-dashes", () => invalid("1-2-3 * * * *"));
	check("x05-reversed-range", () => invalid("* 17-9 * * *"));
	check("x05-negative", () => invalid("-1 * * * *"));
	check("x05-decimal", () => invalid("1.5 * * * *"));
	check("x05-plus", () => invalid("+5 * * * *"));
	check("x05-name-in-wrong-field", () => invalid("MON * * * *"));
	check("x05-leading-zeros", () => yes("05 09 * * *", "2024-03-05T09:05:00Z"));
	check("x06-month-names", () => {
		yes("0 0 1 JAN *", "2024-01-01T00:00:00Z");
		yes("0 0 1 dec *", "2024-12-01T00:00:00Z");
		no("0 0 1 Feb *", "2024-03-01T00:00:00Z");
	});
	check("x06-weekday-names", () => {
		yes("0 0 * * SUN", "2024-03-03T00:00:00Z");
		yes("0 0 * * sat", "2024-03-02T00:00:00Z");
		no("0 0 * * Mon", "2024-03-05T00:00:00Z");
	});
	check("x06-name-range", () => {
		yes("0 0 * * MON-FRI", "2024-03-08T00:00:00Z");
		no("0 0 * * mon-fri", "2024-03-09T00:00:00Z");
		yes("0 0 1 MAR-may *", "2024-04-01T00:00:00Z");
	});
	check("x06-reversed-name-range", () => invalid("0 0 * * FRI-MON"));
	check("x06-unknown-name", () => invalid("0 0 * * MONDAY"));
	check("x06-month-name-in-weekday", () => invalid("0 0 * * JAN"));
	check("x07-step-zero", () => invalid("*/0 * * * *"));
	check("x07-step-name", () => invalid("0 0 * * */MON"));
	check("x07-step-empty", () => invalid("*/ * * * *"));
	check("x07-step-larger-than-range", () => {
		yes("*/90 * * * *", "2024-03-05T09:00:00Z");
		no("*/90 * * * *", "2024-03-05T09:30:00Z");
	});
	check("x08-seven-is-sunday", () => {
		yes("0 0 * * 7", "2024-03-03T00:00:00Z");
		no("0 0 * * 7", "2024-03-02T00:00:00Z");
	});
	check("x08-range-to-seven", () => {
		yes("0 0 * * 5-7", "2024-03-03T00:00:00Z");
		yes("0 0 * * 5-7", "2024-03-01T00:00:00Z");
		no("0 0 * * 5-7", "2024-03-04T00:00:00Z");
	});
	check("x08-step-over-seven", () => {
		yes("0 0 * * 1/3", "2024-03-03T00:00:00Z");
		yes("0 0 * * 1/3", "2024-03-07T00:00:00Z");
		no("0 0 * * 1/3", "2024-03-05T00:00:00Z");
	});
	check("x10-both-restricted-or", () => {
		yes("0 0 13 * FRI", "2024-03-13T00:00:00Z");
		yes("0 0 13 * FRI", "2024-03-08T00:00:00Z");
		no("0 0 13 * FRI", "2024-03-12T00:00:00Z");
	});
	check("x10-only-day-of-month", () => {
		yes("0 0 13 * *", "2024-03-13T00:00:00Z");
		no("0 0 13 * *", "2024-03-08T00:00:00Z");
	});
	check("x10-only-day-of-week", () => {
		yes("0 0 * * FRI", "2024-03-08T00:00:00Z");
		no("0 0 * * FRI", "2024-03-13T00:00:00Z");
	});
	check("x09-step-star-is-restricted", () => {
		yes("0 0 */2 * MON", "2024-03-04T00:00:00Z");
		yes("0 0 */2 * MON", "2024-03-05T00:00:00Z");
		no("0 0 */2 * MON", "2024-03-06T00:00:00Z");
	});
	check("x09-full-range-is-restricted", () => {
		yes("0 0 1-31 * MON", "2024-03-06T00:00:00Z");
		yes("0 0 30 * 0-6", "2024-02-10T00:00:00Z");
	});

	check("m01-date-type", () => assert.throws(() => m.matches("* * * * *", "2024-01-01"), TypeError));
	check("m01-date-number", () => assert.throws(() => m.matches("* * * * *", 0), TypeError));
	check("m01-invalid-date", () => assert.throws(() => m.matches("* * * * *", new Date(Number.NaN)), RangeError));
	check("m01-expression-first", () => assert.throws(() => m.matches("bad", "not a date"), SyntaxError));
	check("m02-ignores-seconds", () => yes("30 9 * * *", "2024-03-05T09:30:59.999Z"));
	check("m02-uses-utc", () => yes("0 23 31 12 *", "2024-12-31T23:00:00Z"));

	check("n01-errors", () => {
		assert.throws(() => m.nextRun("* * * *", new Date()), SyntaxError);
		assert.throws(() => m.nextRun("* * * * *", "2024-01-01"), TypeError);
		assert.throws(() => m.nextRun("* * * * *", new Date(Number.NaN)), RangeError);
	});
	check("n02-strictly-after", () => next("30 9 * * *", "2024-03-05T09:30:00.000Z", "2024-03-06T09:30:00.000Z"));
	check("n02-every-minute-on-boundary", () => next("* * * * *", "2024-03-05T09:30:00.000Z", "2024-03-05T09:31:00.000Z"));
	check("n02-mid-minute", () => next("* * * * *", "2024-03-05T09:30:30.500Z", "2024-03-05T09:31:00.000Z"));
	check("n02-one-ms-before", () => next("30 9 * * *", "2024-03-05T09:29:59.999Z", "2024-03-05T09:30:00.000Z"));
	check("n02-hour-rollover", () => next("15 * * * *", "2024-03-05T09:20:00Z", "2024-03-05T10:15:00.000Z"));
	check("n02-day-rollover", () => next("0 0 * * *", "2024-02-28T12:00:00Z", "2024-02-29T00:00:00.000Z"));
	check("n02-month-rollover", () => next("0 0 1 * *", "2024-01-31T12:00:00Z", "2024-02-01T00:00:00.000Z"));
	check("n02-year-rollover", () => next("0 0 1 1 *", "2024-06-01T00:00:00Z", "2025-01-01T00:00:00.000Z"));
	check("n02-day-31-skips-short-months", () => next("0 0 31 * *", "2024-03-31T00:00:00Z", "2024-05-31T00:00:00.000Z"));
	check("n02-leap-day", () => next("0 0 29 2 *", "2021-01-01T00:00:00Z", "2024-02-29T00:00:00.000Z"));
	check("n02-leap-day-across-2100", () => next("0 0 29 2 *", "2097-01-01T00:00:00Z", "2104-02-29T00:00:00.000Z"));
	check("n02-weekday", () => next("0 9 * * MON", "2024-03-05T10:00:00Z", "2024-03-11T09:00:00.000Z"));
	check("n02-or-day-rule", () => next("0 0 13 * FRI", "2024-03-08T00:00:00Z", "2024-03-13T00:00:00.000Z"));
	check("n02-or-day-rule-weekday-first", () => next("0 0 13 * FRI", "2024-03-13T00:00:00Z", "2024-03-15T00:00:00.000Z"));
	check("n02-last-minute-of-year", () => next("59 23 31 12 *", "2024-12-31T23:59:00Z", "2025-12-31T23:59:00.000Z"));
	check("n02-step-hours", () => next("0 */6 * * *", "2024-03-05T18:00:00Z", "2024-03-06T00:00:00.000Z"));
	check("n02-new-date-and-after-unchanged", () => {
		const after = at("2024-03-05T09:30:00Z");
		const result = m.nextRun("* * * * *", after);
		assert.ok(result instanceof Date);
		assert.notEqual(result, after);
		assert.equal(after.toISOString(), "2024-03-05T09:30:00.000Z");
	});
	check("n03-february-30", () => next("0 0 30 2 *", "2024-01-01T00:00:00Z", null));
	check("n03-april-31", () => next("0 0 31 4,6,9,11 *", "2024-01-01T00:00:00Z", null));
};
