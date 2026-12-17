# cron

`src/cron.mjs` evaluates five-field cron expressions in UTC.

```js
export function matches(expression, date)   // -> boolean
export function nextRun(expression, after)  // -> Date or null
```

## Expressions

- **X1.** An expression is a string of exactly five fields separated by one or more spaces or tabs. Spaces and tabs at the start and end are ignored. A non-string expression throws `TypeError`. Every other problem with an expression throws `SyntaxError`.
- **X2.** The fields, in order:

| Field | Range | Names |
|---|---|---|
| minute | 0–59 | |
| hour | 0–23 | |
| day of month | 1–31 | |
| month | 1–12 | `JAN` `FEB` `MAR` `APR` `MAY` `JUN` `JUL` `AUG` `SEP` `OCT` `NOV` `DEC` |
| day of week | 0–7 | `SUN` `MON` `TUE` `WED` `THU` `FRI` `SAT` |

- **X3.** A field is a list of one or more items separated by `,`. An empty item is invalid. The field matches a value when any item matches it.
- **X4.** An item has one of these forms, where `A` and `B` are values and `S` is a step:

| Item | Matches |
|---|---|
| `*` | every value in the field's range |
| `A` | `A` |
| `A-B` | `A` through `B` |
| `*/S` | the range minimum, then every `S`th value up to the range maximum |
| `A-B/S` | `A`, `A+S`, `A+2S`, ... up to `B` |
| `A/S` | `A`, `A+S`, `A+2S`, ... up to the range maximum |

- **X5.** A value is decimal digits only, or a name in the fields that have names. A numeric value outside the field's range is invalid. In `A-B`, `A` greater than `B` is invalid.
- **X6.** Names are matched without regard to case. `JAN` is 1 and `DEC` is 12. `SUN` is 0 and `SAT` is 6. A name is valid as a single value and as either end of a range.
- **X7.** A step is decimal digits only and at least 1. A step of 0 is invalid. A name is invalid as a step.
- **X8.** In the day-of-week field, 7 means Sunday, the same as 0. Ranges and steps are expanded over 0–7 first and 7 then becomes Sunday: `5-7` is Friday, Saturday, Sunday.
- **X9.** A day-of-month or day-of-week field is *restricted* when its text is anything other than `*`.
- **X10.** Day rule. When both day fields are restricted, a date matches the day fields when it matches either of them. Otherwise it must match both.

## matches(expression, date)

- **M1.** `date` must be a `Date`, otherwise throw `TypeError`. An invalid `Date` throws `RangeError`. The expression is checked first.
- **M2.** Returns `true` when the UTC minute, hour, and month of `date` match their fields and the UTC date matches the day fields under X10. Seconds and milliseconds are ignored.

## nextRun(expression, after)

- **N1.** Argument errors are the same as for `matches`.
- **N2.** Returns a new `Date` for the earliest time strictly later than `after` that matches the expression and has zero seconds and zero milliseconds. `after` is left unchanged.
- **N3.** Returns `null` when no time in the eight years after `after` matches, as for `0 0 30 2 *`.
