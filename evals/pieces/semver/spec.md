# semver

`src/semver.mjs` parses and compares Semantic Versioning 2.0.0 versions and matches them against version ranges.

```js
export function parse(version)                  // -> { major, minor, patch, prerelease, build }
export function compare(a, b)                   // -> -1, 0, or 1
export function satisfies(version, range)       // -> boolean
export function maxSatisfying(versions, range)  // -> string or null
```

## Versions

- **V1.** A version is `MAJOR.MINOR.PATCH`, optionally followed by `-PRERELEASE`, optionally followed by `+BUILD`. Nothing else is accepted: no leading `v`, no whitespace, no missing part.
- **V2.** `MAJOR`, `MINOR`, and `PATCH` are `0` or decimal digits with no leading zero. A value greater than `Number.MAX_SAFE_INTEGER` is invalid.
- **V3.** `PRERELEASE` is one or more identifiers separated by `.`. Each identifier is one or more characters from `0-9`, `A-Z`, `a-z`, and `-`. An identifier made only of digits is numeric: it must have no leading zero and must not exceed `Number.MAX_SAFE_INTEGER`.
- **V4.** `BUILD` is one or more identifiers separated by `.`, each one or more characters from `0-9`, `A-Z`, `a-z`, and `-`. Leading zeros are allowed.
- **V5.** `parse(version)` returns `{ major, minor, patch, prerelease, build }`. `major`, `minor`, and `patch` are numbers. `prerelease` is an array in which numeric identifiers are numbers and other identifiers are strings. `build` is an array of strings. Both arrays are empty when the part is absent.
- **V6.** `parse` throws `TypeError` when `version` is not a string and `SyntaxError` when it is not a valid version.

## Precedence

- **O1.** `compare(a, b)` takes two version strings and returns `-1` when `a` has lower precedence than `b`, `1` when higher, and `0` when equal. It throws as `parse` does.
- **O2.** Compare `major`, then `minor`, then `patch`, as numbers.
- **O3.** When those are equal, a version with a prerelease has lower precedence than one without.
- **O4.** Two prereleases are compared identifier by identifier from the left. Two numeric identifiers compare as numbers. A numeric identifier has lower precedence than a non-numeric one. Two non-numeric identifiers compare by ASCII order. When every compared identifier is equal, the prerelease with fewer identifiers has lower precedence.
- **O5.** Build metadata has no effect on precedence.

## Ranges

- **R1.** A range is one or more comparator sets separated by `||`. A version satisfies the range when it satisfies at least one comparator set. Spaces and tabs around each comparator set are ignored.
- **R2.** A comparator set is either a hyphen range (R9) or zero or more comparators separated by one or more spaces or tabs. A version satisfies the set when it satisfies every comparator. A set with no comparator is satisfied as `*` is.
- **R3.** A comparator is an optional operator directly followed by a version or a partial version, with nothing between them. The operators are `=`, `<`, `<=`, `>`, `>=`, `~`, and `^`. No operator means `=`.
- **R4.** A partial version has one to three parts separated by `.`. Each part is a number as in V2, or a wildcard: `x`, `X`, or `*`. A missing part is a wildcard. Every part after a wildcard must be a wildcard or missing. A partial version has no prerelease and no build. A full version in a comparator may have both; its build is ignored.
- **R5.** Comparators with a full version `V`: `=V` matches versions with precedence equal to `V`. `<V`, `<=V`, `>V`, and `>=V` compare by precedence.
- **R6.** Comparators with a partial version. `M` and `m` are numbers:

| Comparator | Same as |
|---|---|
| `*`, `x`, `X`, `=*` | every version |
| `M`, `M.x`, `=M` | `>=M.0.0 <(M+1).0.0` |
| `M.m`, `M.m.x`, `=M.m` | `>=M.m.0 <M.(m+1).0` |
| `>M` | `>=(M+1).0.0` |
| `>M.m` | `>=M.(m+1).0` |
| `>=M` | `>=M.0.0` |
| `>=M.m` | `>=M.m.0` |
| `<M` | `<M.0.0` |
| `<M.m` | `<M.m.0` |
| `<=M` | `<(M+1).0.0` |
| `<=M.m` | `<M.(m+1).0` |

  The operators `<`, `<=`, `>`, `>=`, `~`, and `^` need at least a major number: `>*` and `^x` are invalid.
- **R7.** Tilde. `~M.m.p` is `>=M.m.p <M.(m+1).0`, and a prerelease on the version stays on the lower bound: `~1.2.3-beta.2` is `>=1.2.3-beta.2 <1.3.0`. `~M.m` is the same as `M.m`. `~M` is the same as `M`.
- **R8.** Caret. The lower bound is the version with wildcards and missing parts read as `0`, keeping a prerelease. The upper bound is exclusive and is chosen by the first rule that applies:
  1. major is not `0`: `<(M+1).0.0`
  2. minor is a wildcard or missing: `<1.0.0`
  3. minor is not `0`: `<0.(m+1).0`
  4. patch is a wildcard or missing: `<0.1.0`
  5. otherwise: `<0.0.(p+1)`

  So `^1.2.3` is `>=1.2.3 <2.0.0`, `^0.2.3` is `>=0.2.3 <0.3.0`, `^0.0.3` is `>=0.0.3 <0.0.4`, `^0.0` is `>=0.0.0 <0.1.0`, and `^0` is `>=0.0.0 <1.0.0`.
- **R9.** Hyphen range. A comparator set of exactly three tokens `A - B`, where the middle token is `-`, is a hyphen range. `A` and `B` are versions or partial versions with no operator. The lower bound is `>=A` with wildcards and missing parts read as `0`; when `A` is only a wildcard there is no lower bound. The upper bound is `<=B` when `B` is a full version, `<(M+1).0.0` when `B` is `M`, `<M.(m+1).0` when `B` is `M.m`, and absent when `B` is only a wildcard. A `-` token in any other position is invalid.
- **R10.** Prerelease rule. A version that has a prerelease satisfies a comparator set only when it satisfies every comparator and, in addition, the set contains a comparator or hyphen bound written with a full version that has a prerelease and the same `major`, `minor`, and `patch` as the version. `>=1.2.3-alpha <2.0.0` is satisfied by `1.2.3-beta` and not by `1.3.0-beta`. `*` is not satisfied by `1.0.0-alpha`.
- **R11.** `satisfies(version, range)` throws `TypeError` when either argument is not a string, and `SyntaxError` when the version or the range is invalid.

## maxSatisfying(versions, range)

- **M1.** Returns the element of `versions` with the highest precedence among those that satisfy `range`, as the original string. Returns `null` when none does.
- **M2.** Elements that are not valid version strings are skipped.
- **M3.** When several satisfying elements have equal precedence, the first of them in `versions` is returned.
- **M4.** An invalid `range` throws `SyntaxError`, also when `versions` is empty.
