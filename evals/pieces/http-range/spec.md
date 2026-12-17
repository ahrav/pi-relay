# http-range

`src/http-range.mjs` resolves an HTTP `Range` request header against the size of a representation.

```js
export function parseRange(header, size, options)   // -> result object
export function contentRange(range, size)           // -> "bytes 0-99/1234"
export function unsatisfiedContentRange(size)        // -> "bytes */1234"
```

## parseRange(header, size, options)

The result is one of:

- `{ type: "ranges", ranges: [{ start, end }, ...] }`: serve these byte ranges. `start` and `end` are inclusive byte positions.
- `{ type: "ignore" }`: serve the whole representation as if no `Range` header was sent.
- `{ type: "unsatisfiable" }`: no requested range can be served.

Rules:

- **R1.** `size` must be a non-negative safe integer. Otherwise throw `RangeError`. This check comes first.
- **R2.** A `header` of `undefined` or `null` returns `{ type: "ignore" }`. Any other non-string `header` throws `TypeError`.
- **R3.** Spaces and tabs at the start and end of the header are ignored. The header then has the form `unit=list`. The unit is the text before the first `=`. A header with no `=` returns `ignore`.
- **R4.** The unit is compared without regard to case. A unit other than `bytes` returns `ignore`. The unit has no surrounding whitespace: `bytes =0-1` returns `ignore`.
- **R5.** The list is split on `,`. Spaces and tabs around each element are ignored. Empty elements are skipped. A list with no non-empty element returns `ignore`.
- **R6.** `options.maxRanges` (default `16`) limits the number of non-empty elements. A header with more elements returns `ignore`.
- **R7.** Each element is a range spec in one of three forms, where `first`, `last`, and `suffix` are each one or more decimal digits with nothing else inside the spec:
  - `first-last`: bytes `first` through `last`.
  - `first-`: bytes `first` through the end.
  - `-suffix`: the final `suffix` bytes.
  If any element has another form, the whole header returns `ignore`.
- **R8.** A `first-last` spec with `last` less than `first` makes the whole header return `ignore`.
- **R9.** Digit strings of any length are valid. A value greater than `Number.MAX_SAFE_INTEGER` behaves as a value larger than every size.
- **R10.** Each spec is resolved against `size`:
  - `first-last` and `first-`: when `first >= size` the spec is dropped. Otherwise the range is `start = first`, `end = min(last, size - 1)`, where a missing `last` means the final byte.
  - `-suffix`: when `suffix` is `0` or `size` is `0` the spec is dropped. Otherwise the range is `start = max(0, size - suffix)`, `end = size - 1`.
- **R11.** Rules R7 and R8 apply to every element before the result is chosen: one malformed element returns `ignore` even when other elements are dropped or valid.
- **R12.** When every spec is dropped the result is `{ type: "unsatisfiable" }`. Otherwise the result is `{ type: "ranges", ranges }`.
- **R13.** With `options.combine` unset or `false`, `ranges` holds the resolved ranges in header order, including overlapping and duplicate ranges.
- **R14.** With `options.combine` set to `true`, `ranges` is sorted by `start`, and ranges that overlap or are adjacent are merged into one. Two ranges are adjacent when one starts at the byte after the other ends: `0-4` and `5-9` merge into `0-9`.
- **R15.** Every range is a new plain object with exactly the two integer properties `start` and `end`.

## contentRange(range, size)

- **C1.** Returns `bytes START-END/SIZE`, for example `bytes 0-99/1234`.
- **C2.** Throws `RangeError` unless `size`, `range.start`, and `range.end` are safe integers with `0 <= start <= end < size`.

## unsatisfiedContentRange(size)

- **U1.** Returns `bytes */SIZE`.
- **U2.** Throws `RangeError` unless `size` is a non-negative safe integer.
