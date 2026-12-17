# cache

`src/cache.mjs` exports a bounded in-memory cache with least-recently-used eviction, entry weights, and time-to-live expiry.

```js
export class Cache {
	constructor(options)
	get(key)                 // -> value or undefined
	peek(key)                // -> value or undefined
	has(key)                 // -> boolean
	set(key, value, options) // -> boolean
	delete(key)              // -> boolean
	clear()
	prune()                  // -> number of entries removed
	keys()                   // -> array of keys
	get size()
	get totalWeight()
}
```

## Options

| Option | Default | Meaning |
|---|---|---|
| `maxEntries` | `Infinity` | Largest number of entries |
| `maxWeight` | `Infinity` | Largest total weight |
| `ttl` | `Infinity` | Default lifetime of an entry in milliseconds |
| `now` | `Date.now` | Function that returns the current time in milliseconds |
| `weigh` | `() => 1` | Function `(value, key)` that returns the weight of an entry |
| `onEvict` | none | Function `(key, value, reason)` called when an entry leaves the cache |

- **C1.** `maxEntries` must be a positive integer or `Infinity`. `maxWeight` and `ttl` must be numbers greater than zero; `Infinity` is allowed. An invalid option throws `RangeError`.
- **C2.** The cache reads the time only by calling `now`.

## Entries

- **E1.** Keys are compared the way `Map` compares keys: `NaN` equals `NaN`, and objects are compared by identity.
- **E2.** A value may be any value, including `undefined`. `has` reports whether a key is present.
- **E3.** An entry set at time `t` with lifetime `ttl` expires at `t + ttl`. The entry is expired when `now() >= t + ttl`. An entry with a lifetime of `Infinity` never expires.
- **E4.** The cache keeps entries in recency order. `set` and `get` make an entry the most recently used. No other method changes recency order.
- **E5.** An expired entry stays in the cache until a method removes it. A method removes expired entries only where its rule below says so.

## Eviction reasons

`onEvict(key, value, reason)` receives one of these reasons:

| Reason | When |
|---|---|
| `"expired"` | The entry was expired when the cache removed it, in any method |
| `"evicted"` | The entry was removed to bring the cache back within `maxEntries` or `maxWeight` |
| `"replaced"` | `set` stored a new value over an entry that was not expired |
| `"deleted"` | `delete` removed an entry that was not expired, or `set` removed it under S3 |
| `"cleared"` | `clear` removed an entry that was not expired |

- **V1.** `onEvict` runs after the cache has been updated. Inside the callback, `has(key)` is `false` for every reason except `"replaced"`, where `peek(key)` returns the new value.
- **V2.** When one call removes several entries, `onEvict` runs for them from least recently used to most recently used.

## Methods

- **G1. `get(key)`** returns `undefined` when the key is absent. When the entry is expired, `get` removes it with reason `"expired"` and returns `undefined`. Otherwise it makes the entry the most recently used and returns its value. `get` leaves the expiry time unchanged.
- **G2. `peek(key)`** behaves as `get` but leaves recency order unchanged.
- **G3. `has(key)`** returns `true` when the entry is present and not expired. An expired entry is removed with reason `"expired"`.
- **S1. `set(key, value, options)`** takes its weight from `options.weight` when given, otherwise from `weigh(value, key)`. The weight must be a finite number greater than or equal to zero. It takes its lifetime from `options.ttl` when given, otherwise from the cache's `ttl`. The lifetime must be greater than zero; `Infinity` is allowed. An invalid weight or lifetime throws `RangeError` and leaves the cache unchanged.
- **S2.** `set` stores the value, weight, and a new expiry time, makes the entry the most recently used, and returns `true`. When the key already has an entry, that entry is replaced: `onEvict` receives the old value with reason `"replaced"`, or `"expired"` when the old entry was expired.
- **S3.** When the weight is greater than `maxWeight`, `set` stores nothing and returns `false`. An existing entry for the key is removed with reason `"deleted"`, or `"expired"` when it was expired.
- **S4.** After storing, when the number of entries is greater than `maxEntries` or the total weight is greater than `maxWeight`, the cache first removes every expired entry with reason `"expired"`. While a limit is still exceeded, it then removes the least recently used entry with reason `"evicted"`.
- **D1. `delete(key)`** removes the entry when present. It returns `true` when it removed an entry that was not expired, and `false` otherwise. The reason is `"deleted"`, or `"expired"` for an expired entry.
- **L1. `clear()`** removes every entry. The reason is `"cleared"`, or `"expired"` for an expired entry.
- **N1. `prune()`** removes every expired entry with reason `"expired"` and returns how many it removed.
- **K1. `keys()`** first prunes as `prune()` does, then returns a new array of the keys from most recently used to least recently used.
- **Z1. `size`** first prunes, then returns the number of entries. **`totalWeight`** first prunes, then returns the sum of the entries' weights.
