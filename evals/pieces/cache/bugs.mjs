export default [
	{
		id: "expiry-boundary",
		rule: "E3",
		find: "\t\tif (this.#now() >= entry.expires) {\n\t\t\tthis.#remove(key, entry, \"expired\");\n\t\t\treturn undefined;",
		replace: "\t\tif (this.#now() > entry.expires) {\n\t\t\tthis.#remove(key, entry, \"expired\");\n\t\t\treturn undefined;",
	},
	{
		id: "peek-updates-recency",
		rule: "G2",
		find: "return this.#live(key)?.value;",
		replace: "return this.get(key);",
	},
	{
		id: "oversize-keeps-existing",
		rule: "S3",
		find: "\t\t\tif (old) this.#remove(key, old, oldExpired ? \"expired\" : \"deleted\");\n\t\t\treturn false;",
		replace: "\t\t\treturn false;",
	},
	{
		id: "replace-expired-reason",
		rule: "S2",
		find: 'if (old) this.#onEvict?.(key, old.value, oldExpired ? "expired" : "replaced");',
		replace: 'if (old) this.#onEvict?.(key, old.value, "replaced");',
	},
	{
		id: "evict-before-prune",
		rule: "S4",
		find: "\t\t\tthis.#pruneAt(time);\n",
		replace: "",
	},
];
