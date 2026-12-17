# duration

`src/duration.mjs` converts between duration text and a count of milliseconds.

```js
export function parseDuration(text)   // string -> integer milliseconds
export function formatDuration(ms)    // integer milliseconds -> string
```

## Units

| Unit | Milliseconds |
|---|---|
| `w` | 604800000 |
| `d` | 86400000 |
| `h` | 3600000 |
| `m` | 60000 |
| `s` | 1000 |
| `ms` | 1 |

The table lists the units from largest to smallest.

## parseDuration(text)

- **P1.** `text` must be a string. Any other type throws `TypeError`.
- **P2.** Spaces and tabs at the start and end of `text` are ignored. If nothing is left, throw `SyntaxError`.
- **P3.** The text may start with one sign, `+` or `-`. The sign applies to the whole duration. The first segment starts directly after the sign. A sign in any other position throws `SyntaxError`.
- **P4.** After the optional sign come one or more segments. A segment is a number directly followed by a unit, with nothing between them. Text with no segment throws `SyntaxError`.
- **P5.** A number is one or more decimal digits, optionally followed by `.` and one or more decimal digits. `1`, `007`, and `1.50` are numbers. `.5`, `1.`, `1e3`, and `1_000` are not.
- **P6.** Unit names are lowercase. `1H` throws `SyntaxError`. The unit `ms` is read as milliseconds, never as `m` followed by `s`.
- **P7.** Segments may be separated by any number of spaces and tabs, including none.
- **P8.** Units must appear in strictly descending order of size, so each unit appears at most once. `1m1h` and `1h1h` throw `SyntaxError`.
- **P9.** Only the last segment may have a fractional part. `1.5h30m` throws `SyntaxError`. `1h30.5m` is valid.
- **P10.** The value of a segment is `Number(numberText) * unitMilliseconds`. The magnitude of the duration is the sum of the segment values in order, rounded to the nearest integer, with halves rounded up. `1.5ms` is 2 and `0.4ms` is 0.
- **P11.** The result is the rounded magnitude with the sign applied. A zero result is `0`, never `-0`.
- **P12.** If the rounded magnitude is greater than `Number.MAX_SAFE_INTEGER`, throw `RangeError`.
- **P13.** Any text that these rules do not accept throws `SyntaxError`.

## formatDuration(ms)

- **F1.** If `ms` is not of type `number`, throw `TypeError`.
- **F2.** If `ms` is not a safe integer (`Number.isSafeInteger`), throw `RangeError`.
- **F3.** Zero formats as `0ms`. This includes `-0`.
- **F4.** A negative value formats as `-` followed by the format of its magnitude.
- **F5.** The magnitude is split into units from largest to smallest. Each unit takes the largest whole count that fits in what remains. Units with a count of zero are left out. The parts are joined with nothing between them: `90061001` formats as `1d1h1m1s1ms`.
- **F6.** `parseDuration(formatDuration(n)) === n` for every safe integer `n`.
