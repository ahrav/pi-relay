# interval-set

`src/interval-set.mjs` exports a set of integers stored as intervals.

```js
export class IntervalSet {
	constructor(intervals)        // optional iterable of [start, end] pairs
	add(start, end)               // -> this
	remove(start, end)            // -> this
	has(value)                    // -> boolean
	intersects(start, end)        // -> boolean
	contains(start, end)          // -> boolean
	toArray()                     // -> [[start, end], ...]
	[Symbol.iterator]()           // yields [start, end] pairs
	get size()                    // -> number of integers in the set
	get isEmpty()                 // -> boolean
	union(other)                  // -> new IntervalSet
	intersection(other)           // -> new IntervalSet
	difference(other)             // -> new IntervalSet
	complement(start, end)        // -> new IntervalSet
	equals(other)                 // -> boolean
}
```

## Intervals

- **I1.** An interval `[start, end)` holds the integers `n` with `start <= n < end`. `start` is included and `end` is excluded.
- **I2.** Every `start`, `end`, and `value` argument must be of type `number`, otherwise throw `TypeError`. It must be a safe integer, otherwise throw `RangeError`. `start` greater than `end` throws `RangeError`. These checks apply to every method that takes bounds and to every pair given to the constructor.
- **I3.** An interval with `start === end` is empty. Adding or removing an empty interval changes nothing. `intersects` with an empty interval is `false`. `contains` with an empty interval is `true`, for every set.

## Normal form

- **N1.** The set always stores its intervals in normal form: sorted by `start`, with no two intervals overlapping or touching. Two intervals touch when one ends where the other starts. Adding `[1, 3)` and `[3, 5)` gives the single interval `[1, 5)`.
- **N2.** No stored interval is empty.

## Methods

- **M1. `constructor(intervals)`** adds each `[start, end]` pair of the iterable in order. With no argument the set is empty.
- **M2. `add(start, end)`** adds every integer of the interval and returns `this`.
- **M3. `remove(start, end)`** removes every integer of the interval and returns `this`. Removing from the middle of a stored interval splits it: removing `[3, 5)` from `[1, 10)` leaves `[1, 3)` and `[5, 10)`.
- **M4. `has(value)`** returns whether the integer is in the set.
- **M5. `intersects(start, end)`** returns whether at least one integer of the interval is in the set.
- **M6. `contains(start, end)`** returns whether every integer of the interval is in the set.
- **M7. `toArray()`** returns the intervals in normal form as a new array of new `[start, end]` arrays. Changing the returned arrays leaves the set unchanged.
- **M8. `[Symbol.iterator]()`** yields the same pairs as `toArray()`, in the same order.
- **M9. `size`** is the number of integers in the set. **`isEmpty`** is `true` when that number is zero.
- **M10. `union(other)`**, **`intersection(other)`**, and **`difference(other)`** return a new set and leave both operands unchanged. `difference` holds the integers of this set that are not in `other`. `other` must be an `IntervalSet`, otherwise throw `TypeError`.
- **M11. `complement(start, end)`** returns a new set of the integers in `[start, end)` that are not in this set.
- **M12. `equals(other)`** returns `true` when `other` is an `IntervalSet` holding the same integers, and `false` for every other argument.
