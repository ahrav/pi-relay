# csv

`src/csv.mjs` parses and writes delimiter-separated text.

```js
export class CsvError extends Error   // has .line
export function parseCsv(text, options)       // -> array of records
export function stringifyCsv(rows, options)   // -> string
```

## Options

- **O1.** `options.delimiter` (default `","`) must be a string of exactly one character that is not `"`, `\r`, or `\n`. Otherwise throw `RangeError`. Both functions take it.
- **O2.** `parseCsv` takes `options.header` (default `false`). `stringifyCsv` takes `options.eol` (default `"\n"`), which must be `"\n"` or `"\r\n"`, otherwise throw `RangeError`.

## parseCsv(text, options)

- **P1.** `text` must be a string, otherwise throw `TypeError`.
- **P2.** A U+FEFF byte order mark at the start of `text` is ignored.
- **P3.** A record ends at `\n`, `\r\n`, or a lone `\r`. The three terminators may be mixed in one text.
- **P4.** Empty text has no records. A terminator at the very end of the text ends the last record and starts no new one: `"a,b\n"` has one record. Every other line is a record, including an empty line, which is a record with one empty field: `"a\n\nb"` has the records `["a"]`, `[""]`, `["b"]`, and `"\n"` has the one record `[""]`.
- **P5.** Fields are separated by the delimiter. A delimiter at the end of a record is followed by an empty field: `"a,"` is `["a", ""]`.
- **P6.** A field whose first character is not `"` is unquoted. Its value is its exact text, including any spaces. A `"` inside an unquoted field is an error.
- **P7.** A field whose first character is `"` is quoted. Its value runs to the closing `"`. Inside it, `""` stands for one `"`. Delimiters and line terminators inside it are part of the value, kept exactly as written. The closing `"` must be followed by a delimiter, a record terminator, or the end of the text; anything else is an error. Quoted text that never closes is an error.
- **P8.** Errors in the text throw `CsvError`, a subclass of `Error` with `name` `"CsvError"` and a numeric `line`. Lines are numbered from 1, and every `\n`, `\r\n`, and lone `\r` ends a line, including those inside quoted fields. `line` is:
  - for a `"` inside an unquoted field, the line of that `"`;
  - for text after a closing quote, the line of the first character after the closing quote;
  - for a quoted field that never closes, the line of its opening `"`.
- **P9.** With `header` unset or `false`, the result is an array of records, each an array of strings. Records may have different lengths.
- **P10.** With `header: true`, the first record holds the field names and the result is an array with one object per later record, mapping each name to that record's field. Text with no records, or with only the header record, gives `[]`.
- **P11.** With `header: true`, a name that appears twice in the header throws `CsvError` with the header's line. A later record whose field count differs from the header's throws `CsvError` with the line on which that record starts.

## stringifyCsv(rows, options)

- **S1.** `rows` must be an array of arrays, otherwise throw `TypeError`.
- **S2.** Each field is converted to text: a string is used as is; a number, boolean, or bigint is converted with `String()`; `null` and `undefined` become the empty string; a `Date` becomes its `toISOString()` value. Any other value throws `TypeError`.
- **S3.** A field's text is quoted when it contains the delimiter, `"`, `\r`, or `\n`, or when it starts or ends with a space. Quoting wraps the text in `"` and doubles each `"` inside it. No other field is quoted.
- **S4.** The fields of a row are joined with the delimiter. Every row, including the last, is followed by `eol`. An empty `rows` array gives the empty string.
- **S5.** For rows of strings in which every row has at least one field, `parseCsv(stringifyCsv(rows))` returns the same rows.
