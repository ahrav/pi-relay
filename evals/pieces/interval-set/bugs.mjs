export default [
	{
		id: "touching-not-merged",
		rule: "N1",
		find: "\t\t\tif (b < low) {\n",
		replace: "\t\t\tif (b <= low) {\n",
	},
	{
		id: "intersects-touching",
		rule: "M5",
		find: "return this.#items.some(([a, b]) => a < end && start < b);",
		replace: "return this.#items.some(([a, b]) => a <= end && start <= b);",
	},
	{
		id: "contains-empty",
		rule: "I3",
		find: "\t\tif (start === end) return true;\n",
		replace: "",
	},
	{
		id: "to-array-alias",
		rule: "M7",
		find: "return this.#items.map(([a, b]) => [a, b]);",
		replace: "return [...this.#items];",
	},
	{
		id: "intersection-empty-interval",
		rule: "N2",
		find: "if (low < high) out.#items.push([low, high]);",
		replace: "if (low <= high) out.#items.push([low, high]);",
	},
];
