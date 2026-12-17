import assert from "node:assert/strict";

export default (check, m) => {
	const invalidVersion = (text) => assert.throws(() => m.parse(text), SyntaxError, `expected SyntaxError for ${JSON.stringify(text)}`);
	const invalidRange = (range) => assert.throws(() => m.satisfies("1.0.0", range), SyntaxError, `expected SyntaxError for range ${JSON.stringify(range)}`);
	const yes = (version, range) => assert.equal(m.satisfies(version, range), true, `${version} should satisfy ${JSON.stringify(range)}`);
	const no = (version, range) => assert.equal(m.satisfies(version, range), false, `${version} should not satisfy ${JSON.stringify(range)}`);

	check("v01-leading-v", () => invalidVersion("v1.2.3"));
	check("v01-whitespace", () => invalidVersion(" 1.2.3"));
	check("v01-two-parts", () => invalidVersion("1.2"));
	check("v01-four-parts", () => invalidVersion("1.2.3.4"));
	check("v01-empty-prerelease", () => invalidVersion("1.2.3-"));
	check("v01-empty-build", () => invalidVersion("1.2.3+"));
	check("v02-leading-zero", () => invalidVersion("1.02.3"));
	check("v02-zero-parts", () => assert.deepStrictEqual(m.parse("0.0.0"), { major: 0, minor: 0, patch: 0, prerelease: [], build: [] }));
	check("v02-too-large", () => invalidVersion("9007199254740993.0.0"));
	check("v02-max-safe", () => assert.equal(m.parse("9007199254740991.0.0").major, 9007199254740991));
	check("v03-empty-identifier", () => invalidVersion("1.2.3-a..b"));
	check("v03-bad-character", () => invalidVersion("1.2.3-a_b"));
	check("v03-numeric-leading-zero", () => invalidVersion("1.2.3-01"));
	check("v03-numeric-leading-zero-later", () => invalidVersion("1.2.3-rc.007"));
	check("v03-alphanumeric-leading-zero", () => assert.deepStrictEqual(m.parse("1.2.3-0a.01x").prerelease, ["0a", "01x"]));
	check("v03-hyphen-identifier", () => assert.deepStrictEqual(m.parse("1.2.3--.-1").prerelease, ["-", "-1"]));
	check("v03-numeric-too-large", () => invalidVersion("1.2.3-9007199254740993"));
	check("v04-build-leading-zero", () => assert.deepStrictEqual(m.parse("1.2.3+001.sha-5").build, ["001", "sha-5"]));
	check("v04-build-empty-identifier", () => invalidVersion("1.2.3+a..b"));
	check("v05-shape", () => assert.deepStrictEqual(m.parse("1.2.3-beta.10.x+build.7"), { major: 1, minor: 2, patch: 3, prerelease: ["beta", 10, "x"], build: ["build", "7"] }));
	check("v05-numeric-zero", () => assert.deepStrictEqual(m.parse("1.2.3-0").prerelease, [0]));
	check("v06-type", () => assert.throws(() => m.parse(123), TypeError));

	check("o01-result-values", () => {
		assert.equal(m.compare("1.0.0", "2.0.0"), -1);
		assert.equal(m.compare("2.0.0", "1.0.0"), 1);
		assert.equal(m.compare("1.0.0", "1.0.0"), 0);
	});
	check("o01-invalid", () => assert.throws(() => m.compare("1.0.0", "1.0"), SyntaxError));
	check("o02-numeric-not-lexical", () => assert.equal(m.compare("1.9.0", "1.10.0"), -1));
	check("o02-patch", () => assert.equal(m.compare("1.2.10", "1.2.9"), 1));
	check("o03-prerelease-lower", () => assert.equal(m.compare("1.0.0-alpha", "1.0.0"), -1));
	check("o03-release-higher", () => assert.equal(m.compare("1.0.0", "1.0.0-rc.1"), 1));
	check("o04-spec-chain", () => {
		const chain = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
		for (let i = 0; i + 1 < chain.length; i++) {
			assert.equal(m.compare(chain[i], chain[i + 1]), -1, `${chain[i]} < ${chain[i + 1]}`);
			assert.equal(m.compare(chain[i + 1], chain[i]), 1, `${chain[i + 1]} > ${chain[i]}`);
		}
	});
	check("o04-numeric-below-alpha", () => assert.equal(m.compare("1.0.0-999", "1.0.0-a"), -1));
	check("o04-numeric-as-number", () => assert.equal(m.compare("1.0.0-2", "1.0.0-10"), -1));
	check("o04-ascii-order", () => assert.equal(m.compare("1.0.0-Beta", "1.0.0-alpha"), -1));
	check("o04-fewer-identifiers-lower", () => assert.equal(m.compare("1.0.0-a.b", "1.0.0-a.b.0"), -1));
	check("o04-digit-prefix-string", () => assert.equal(m.compare("1.0.0-1a", "1.0.0-2"), 1));
	check("o05-build-ignored", () => assert.equal(m.compare("1.0.0+a", "1.0.0+b"), 0));
	check("o05-build-ignored-prerelease", () => assert.equal(m.compare("1.0.0-rc.1+x", "1.0.0-rc.1"), 0));

	check("r01-or", () => {
		yes("1.2.3", "1.2.3 || 2.x");
		yes("2.5.0", "1.2.3||2.x");
		no("3.0.0", "1.2.3 || 2.x");
	});
	check("r01-set-trim", () => yes("1.2.3", "  >=1.0.0\t<2.0.0  "));
	check("r02-and", () => {
		yes("1.5.0", ">=1.2.0 <2.0.0");
		no("2.0.0", ">=1.2.0 <2.0.0");
		no("1.1.9", ">=1.2.0   <2.0.0");
	});
	check("r02-empty-range", () => {
		yes("1.2.3", "");
		yes("0.0.1", "   ");
	});
	check("r02-empty-set-in-or", () => yes("9.9.9", "1.0.0 || "));
	check("r03-space-after-operator", () => invalidRange(">= 1.2.3"));
	check("r03-unknown-operator", () => invalidRange("!1.2.3"));
	check("r03-double-operator", () => invalidRange(">>1.2.3"));
	check("r03-leading-v", () => invalidRange("v1.2.3"));
	check("r03-garbage", () => invalidRange("latest"));
	check("r04-number-after-wildcard", () => invalidRange("1.x.3"));
	check("r04-partial-with-prerelease", () => invalidRange("1.2-beta"));
	check("r04-partial-leading-zero", () => invalidRange("01.2"));
	check("r04-four-parts", () => invalidRange("1.2.3.4"));
	check("r04-build-ignored", () => yes("1.2.3", "=1.2.3+build"));
	check("r05-exact", () => {
		yes("1.2.3", "1.2.3");
		yes("1.2.3+meta", "=1.2.3");
		no("1.2.4", "1.2.3");
	});
	check("r05-comparisons", () => {
		yes("1.2.4", ">1.2.3");
		no("1.2.3", ">1.2.3");
		yes("1.2.3", ">=1.2.3");
		yes("1.2.3", "<=1.2.3");
		no("1.2.3", "<1.2.3");
		yes("1.2.2", "<1.2.3");
	});
	check("r06-star", () => {
		yes("0.0.0", "*");
		yes("7.8.9", "x");
		yes("7.8.9", "X");
		yes("7.8.9", "=*");
		yes("7.8.9", "*.*.*");
		yes("7.8.9", "x.x");
	});
	check("r06-major", () => {
		yes("1.0.0", "1");
		yes("1.99.99", "1.x");
		no("2.0.0", "1.x.x");
		no("0.9.9", "=1");
		yes("1.4.0", "1.*");
	});
	check("r06-minor", () => {
		yes("1.2.0", "1.2");
		yes("1.2.99", "1.2.x");
		no("1.3.0", "=1.2");
		no("1.1.9", "1.2.*");
	});
	check("r06-gt-partial", () => {
		no("1.9.9", ">1");
		yes("2.0.0", ">1");
		no("1.2.9", ">1.2");
		yes("1.3.0", ">1.2.x");
	});
	check("r06-gte-partial", () => {
		yes("1.0.0", ">=1");
		no("0.9.9", ">=1.x");
		yes("1.2.0", ">=1.2");
		no("1.1.9", ">=1.2");
	});
	check("r06-lt-partial", () => {
		yes("0.9.9", "<1");
		no("1.0.0", "<1");
		yes("1.1.9", "<1.2");
		no("1.2.0", "<1.2.x");
	});
	check("r06-lte-partial", () => {
		yes("1.9.9", "<=1");
		no("2.0.0", "<=1");
		yes("1.2.9", "<=1.2");
		no("1.3.0", "<=1.2");
	});
	check("r06-operator-needs-major", () => {
		invalidRange(">*");
		invalidRange("<=x");
		invalidRange("^x");
		invalidRange("~*");
	});
	check("r07-tilde-full", () => {
		yes("1.2.3", "~1.2.3");
		yes("1.2.99", "~1.2.3");
		no("1.3.0", "~1.2.3");
		no("1.2.2", "~1.2.3");
	});
	check("r07-tilde-partial", () => {
		yes("1.2.0", "~1.2");
		no("1.3.0", "~1.2");
		yes("1.9.0", "~1");
		no("2.0.0", "~1.x");
	});
	check("r07-tilde-prerelease", () => {
		yes("1.2.3-beta.2", "~1.2.3-beta.2");
		yes("1.2.3-beta.4", "~1.2.3-beta.2");
		no("1.2.3-beta.1", "~1.2.3-beta.2");
		yes("1.2.4", "~1.2.3-beta.2");
		no("1.2.4-beta.2", "~1.2.3-beta.2");
	});
	check("r08-caret-major", () => {
		yes("1.2.3", "^1.2.3");
		yes("1.99.0", "^1.2.3");
		no("2.0.0", "^1.2.3");
		no("1.2.2", "^1.2.3");
	});
	check("r08-caret-zero-minor", () => {
		yes("0.2.3", "^0.2.3");
		yes("0.2.99", "^0.2.3");
		no("0.3.0", "^0.2.3");
		no("0.2.2", "^0.2.3");
	});
	check("r08-caret-zero-zero", () => {
		yes("0.0.3", "^0.0.3");
		no("0.0.4", "^0.0.3");
		no("0.0.2", "^0.0.3");
		yes("0.0.0", "^0.0.0");
		no("0.0.1", "^0.0.0");
	});
	check("r08-caret-partial", () => {
		yes("1.9.0", "^1.2");
		no("1.1.9", "^1.2.x");
		no("2.0.0", "^1");
		yes("0.0.9", "^0.0");
		no("0.1.0", "^0.0.x");
		yes("0.9.9", "^0");
		no("1.0.0", "^0.x");
		yes("0.1.5", "^0.1");
		no("0.2.0", "^0.1");
	});
	check("r08-caret-prerelease", () => {
		yes("1.2.3-beta.5", "^1.2.3-beta.2");
		no("1.2.3-alpha", "^1.2.3-beta.2");
		yes("1.9.0", "^1.2.3-beta.2");
		no("1.9.0-beta", "^1.2.3-beta.2");
		no("2.0.0-alpha", "^1.2.3-beta.2");
	});
	check("r09-hyphen-full", () => {
		yes("1.2.3", "1.2.3 - 2.3.4");
		yes("2.3.4", "1.2.3 - 2.3.4");
		no("2.3.5", "1.2.3 - 2.3.4");
		no("1.2.2", "1.2.3 - 2.3.4");
	});
	check("r09-hyphen-partial-lower", () => {
		yes("1.2.0", "1.2 - 2.3.4");
		no("1.1.9", "1.2 - 2.3.4");
		yes("1.0.0", "1 - 2.3.4");
	});
	check("r09-hyphen-partial-upper", () => {
		yes("2.3.99", "1.2.3 - 2.3");
		no("2.4.0", "1.2.3 - 2.3");
		yes("2.99.99", "1.2.3 - 2");
		no("3.0.0", "1.2.3 - 2.x");
	});
	check("r09-hyphen-wildcard-bounds", () => {
		yes("0.0.1", "* - 2.0.0");
		no("2.0.1", "* - 2.0.0");
		yes("99.0.0", "1.0.0 - *");
		no("0.9.0", "1.0.0 - x");
	});
	check("r09-hyphen-in-or", () => {
		yes("5.0.0", "1.0.0 - 2.0.0 || 5.x");
		yes("1.5.0", "1.0.0 - 2.0.0 || 5.x");
	});
	check("r09-hyphen-misplaced", () => {
		invalidRange("1.0.0 -");
		invalidRange("- 2.0.0");
		invalidRange("1.0.0 - 2.0.0 - 3.0.0");
		invalidRange("1.0.0 - 2.0.0 >1.5.0");
	});
	check("r09-hyphen-with-operator", () => invalidRange(">=1.0.0 - 2.0.0"));
	check("r09-hyphen-needs-spaces", () => {
		yes("1.0.0-2.0.0", "1.0.0-2.0.0");
		no("1.5.0", "1.0.0-2.0.0");
	});
	check("r10-prerelease-same-tuple", () => {
		yes("1.2.3-beta", ">=1.2.3-alpha <2.0.0");
		no("1.3.0-beta", ">=1.2.3-alpha <2.0.0");
		yes("1.3.0", ">=1.2.3-alpha <2.0.0");
	});
	check("r10-prerelease-different-patch", () => no("1.2.4-beta", ">=1.2.3-alpha"));
	check("r10-star", () => {
		no("1.0.0-alpha", "*");
		no("1.0.0-alpha", "");
		no("1.0.0-alpha", "1.x");
	});
	check("r10-no-prerelease-comparator", () => no("1.2.3-beta", ">=1.0.0"));
	check("r10-exact-prerelease", () => {
		yes("1.2.3-beta", "1.2.3-beta");
		no("1.2.3-beta", "1.2.3");
	});
	check("r10-upper-bound-prerelease", () => {
		yes("2.0.0-alpha", ">=1.0.0 <2.0.0-beta");
		no("2.0.0-rc", ">=1.0.0 <2.0.0-beta");
	});
	check("r10-hyphen-prerelease", () => {
		yes("2.0.0-alpha", "1.0.0 - 2.0.0-beta");
		no("1.5.0-alpha", "1.0.0 - 2.0.0-beta");
	});
	check("r10-per-set", () => {
		yes("1.2.3-beta", "5.x || >=1.2.3-alpha");
		no("1.2.3-beta", ">=1.0.0 || 3.0.0-alpha");
	});
	check("r11-types", () => {
		assert.throws(() => m.satisfies(1, "*"), TypeError);
		assert.throws(() => m.satisfies("1.0.0", 1), TypeError);
	});
	check("r11-invalid-version", () => assert.throws(() => m.satisfies("1.0", "*"), SyntaxError));

	check("m01-highest", () => assert.equal(m.maxSatisfying(["1.2.0", "1.10.0", "1.9.5", "2.0.0"], "^1.2.0"), "1.10.0"));
	check("m01-none", () => assert.equal(m.maxSatisfying(["1.0.0", "3.0.0"], "2.x"), null));
	check("m01-empty", () => assert.equal(m.maxSatisfying([], "*"), null));
	check("m01-prerelease", () => assert.equal(m.maxSatisfying(["1.0.0-rc.1", "0.9.0", "1.0.0-rc.2"], ">=1.0.0-rc.1"), "1.0.0-rc.2"));
	check("m01-original-string", () => assert.equal(m.maxSatisfying(["1.0.0", "1.2.0+build.5"], "1.x"), "1.2.0+build.5"));
	check("m02-skips-invalid", () => assert.equal(m.maxSatisfying(["banana", "v9.0.0", "1.0.0", null, "1.1"], "*"), "1.0.0"));
	check("m03-first-of-equal", () => assert.equal(m.maxSatisfying(["1.0.0+a", "0.5.0", "1.0.0+b"], "*"), "1.0.0+a"));
	check("m04-invalid-range", () => assert.throws(() => m.maxSatisfying([], ">= 1"), SyntaxError));
};
