# json-patch

`src/json-patch.mjs` applies a JSON Patch (RFC 6902) to a JSON document, using JSON Pointer (RFC 6901) paths.

```js
export class PatchError extends Error   // has .index and .operation
export function applyPatch(document, patch)   // -> the patched document
```

A JSON value is `null`, a boolean, a number, a string, an array of JSON values, or a plain object whose members are JSON values.

## applyPatch(document, patch)

- **J1.** `applyPatch` never changes `document`, `patch`, or any value inside them. It returns the patched document.
- **J2.** The returned document shares no array or object with `document` or with `patch`. Changing the returned document later leaves both inputs unchanged, and changing the inputs later leaves the returned document unchanged.
- **J3.** `patch` must be an array. Otherwise throw `TypeError`. An empty patch returns a copy of `document`.
- **J4.** Operations apply in array order. Each operation works on the result of the one before it.
- **J5.** When an operation fails, throw `PatchError`. Its `index` is the zero-based position of the failing operation in `patch`. Its `operation` is that operation's `op` value when `op` is a string, otherwise `undefined`. `PatchError` is a subclass of `Error`, and its `name` is `"PatchError"`.
- **J6.** Each operation must be a non-null object that is not an array, with a string `op` and a string `path`. The `op` must be one of `add`, `remove`, `replace`, `move`, `copy`, `test`. Anything else fails.
- **J7.** `add`, `replace`, and `test` require an own `value` member. The value may be `null`. `move` and `copy` require a string `from` member. A missing or mistyped member fails.

## Pointers

- **P1.** The empty string `""` refers to the whole document. Every other pointer must start with `/`. A pointer that does not fails.
- **P2.** The text after the first `/` is split on `/` into reference tokens. `"/a//b"` has the tokens `a`, the empty string, and `b`. `"/"` has one token, the empty string.
- **P3.** In each token, `~1` stands for `/` and `~0` stands for `~`. Decode `~1` first, then `~0`, so `~01` decodes to `~1`. A `~` that is not followed by `0` or `1` fails.
- **P4.** A token applied to an object names a member. Only own members exist. The empty string is a valid member name.
- **P5.** A token applied to an array must be an array index: `0`, or digits with no leading zero. `01`, `-1`, `1.0`, and `1e0` fail. An index must refer to an existing element, except as P6 allows.
- **P6.** The token `-` refers to the position after the last element of an array. It is valid only as the last token of the target path of `add`, and of the `path` of `move` and `copy`. In the same positions, an index equal to the array length is also valid.
- **P7.** A token applied to a value that is not an array or an object fails.
- **P8.** Member names are ordinary keys. Adding the member `__proto__` creates an own enumerable property named `__proto__` and leaves the object's prototype unchanged.

## Operations

- **O1. add.** With path `""`, the result is the value. Otherwise the parent of the target must exist. When the parent is an object, the member is set, replacing an existing member. When the parent is an array, the value is inserted before the element at the index, and later elements shift right. An index greater than the array length fails.
- **O2. remove.** The target must exist. A member is deleted. An array element is removed, and later elements shift left. Path `""` fails.
- **O3. replace.** The target must exist. Its value is replaced. With path `""`, the result is the value.
- **O4. move.** The `from` location must exist. When `from` equals `path`, the document is unchanged. When `from` is a proper prefix of `path` (moving a value into one of its own children), the operation fails. Otherwise the value is removed from `from` and then added at `path` under the rules of `add`.
- **O5. copy.** The `from` location must exist. A deep copy of its value is added at `path` under the rules of `add`. The copy and the original are independent in the result.
- **O6. test.** The target must exist and be equal to `value`. Otherwise the operation fails. Two values are equal when they have the same JSON type and: for arrays, the same length and equal elements in order; for objects, the same set of member names and equal values for each name, in any member order; for strings, numbers, booleans, and `null`, the same value. `1` and `"1"` are not equal.
- **O7.** The value inserted by `add` and `replace` is a deep copy of the operation's `value`.
