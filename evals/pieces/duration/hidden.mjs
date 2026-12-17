import assert from "node:assert/strict";

export default (check, m) => {
	const syntax = (text) => assert.throws(() => m.parseDuration(text), SyntaxError, `expected SyntaxError for ${JSON.stringify(text)}`);

	check("p01-type-number", () => assert.throws(() => m.parseDuration(5), TypeError));
	check("p01-type-null", () => assert.throws(() => m.parseDuration(null), TypeError));
	check("p02-trim", () => assert.equal(m.parseDuration(" \t1h\t "), 3600000));
	check("p02-empty", () => syntax(""));
	check("p02-only-space", () => syntax(" \t "));
	check("p03-plus", () => assert.equal(m.parseDuration("+2s"), 2000));
	check("p03-minus", () => assert.equal(m.parseDuration("-1h30m"), -5400000));
	check("p03-space-after-sign", () => syntax("- 1h"));
	check("p03-sign-inside", () => syntax("1h-30m"));
	check("p03-double-sign", () => syntax("--1h"));
	check("p04-sign-only", () => syntax("-"));
	check("p04-space-before-unit", () => syntax("1 h"));
	check("p04-bare-number", () => syntax("90"));
	check("p04-bare-unit", () => syntax("h"));
	check("p05-leading-zeros", () => assert.equal(m.parseDuration("007s"), 7000));
	check("p05-leading-dot", () => syntax(".5h"));
	check("p05-trailing-dot", () => syntax("1.h"));
	check("p05-exponent", () => syntax("1e3ms"));
	check("p05-underscore", () => syntax("1_000ms"));
	check("p06-uppercase", () => syntax("1H"));
	check("p06-ms", () => assert.equal(m.parseDuration("250ms"), 250));
	check("p06-m-then-ms", () => assert.equal(m.parseDuration("1m500ms"), 60500));
	check("p06-all-units", () => assert.equal(m.parseDuration("1w1d1h1m1s1ms"), 694861001));
	check("p07-spaces-between", () => assert.equal(m.parseDuration("1h \t 30m  15s"), 5415000));
	check("p08-ascending", () => syntax("1m1h"));
	check("p08-duplicate", () => syntax("1h1h"));
	check("p08-duplicate-ms", () => syntax("5ms5ms"));
	check("p08-s-after-ms", () => syntax("1ms1s"));
	check("p09-fraction-first", () => syntax("1.5h30m"));
	check("p09-fraction-last", () => assert.equal(m.parseDuration("1h30.5m"), 5430000));
	check("p09-fraction-single", () => assert.equal(m.parseDuration("1.25s"), 1250));
	check("p10-half-up", () => assert.equal(m.parseDuration("1.5ms"), 2));
	check("p10-half-up-even", () => assert.equal(m.parseDuration("2.5ms"), 3));
	check("p10-round-down", () => assert.equal(m.parseDuration("0.4ms"), 0));
	check("p10-negative-half", () => assert.equal(m.parseDuration("-1.5ms"), -2));
	check("p11-negative-zero", () => assert.ok(Object.is(m.parseDuration("-0s"), 0)));
	check("p11-negative-rounds-to-zero", () => assert.ok(Object.is(m.parseDuration("-0.4ms"), 0)));
	check("p12-max-safe", () => assert.equal(m.parseDuration("9007199254740991ms"), Number.MAX_SAFE_INTEGER));
	check("p12-over-max", () => assert.throws(() => m.parseDuration("9007199254740992ms"), RangeError));
	check("p12-weeks-over-max", () => assert.throws(() => m.parseDuration("-20000000w"), RangeError));
	check("p13-unknown-unit", () => syntax("1y"));
	check("p13-trailing-garbage", () => syntax("1h!"));
	check("p13-newline", () => syntax("1h\n"));

	check("f01-string", () => assert.throws(() => m.formatDuration("1000"), TypeError));
	check("f01-undefined", () => assert.throws(() => m.formatDuration(undefined), TypeError));
	check("f02-fraction", () => assert.throws(() => m.formatDuration(1.5), RangeError));
	check("f02-nan", () => assert.throws(() => m.formatDuration(Number.NaN), RangeError));
	check("f02-infinity", () => assert.throws(() => m.formatDuration(Number.POSITIVE_INFINITY), RangeError));
	check("f02-unsafe", () => assert.throws(() => m.formatDuration(2 ** 53), RangeError));
	check("f03-zero", () => assert.equal(m.formatDuration(0), "0ms"));
	check("f03-negative-zero", () => assert.equal(m.formatDuration(-0), "0ms"));
	check("f04-negative", () => assert.equal(m.formatDuration(-5400000), "-1h30m"));
	check("f05-all-units", () => assert.equal(m.formatDuration(694861001), "1w1d1h1m1s1ms"));
	check("f05-omits-zero", () => assert.equal(m.formatDuration(604800001), "1w1ms"));
	check("f05-example", () => assert.equal(m.formatDuration(90061001), "1d1h1m1s1ms"));
	check("f05-large-weeks", () => assert.equal(m.formatDuration(Number.MAX_SAFE_INTEGER), "14892855w6d8h59m991ms"));
	check("f06-round-trip", () => {
		for (const n of [1, -1, 999, 1000, 59999, 86399999, -604800000, 123456789012, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER]) {
			assert.equal(m.parseDuration(m.formatDuration(n)), n);
		}
	});
};
