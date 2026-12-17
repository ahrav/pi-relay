export default [
	{
		id: "escape-order",
		rule: "P3",
		find: 'return token.replace(/~1/g, "/").replace(/~0/g, "~");',
		replace: 'return token.replace(/~0/g, "~").replace(/~1/g, "/");',
	},
	{
		id: "leading-zero-index",
		rule: "P5",
		find: "if (!/^(0|[1-9]\\d*)$/.test(token))",
		replace: "if (!/^\\d+$/.test(token))",
	},
	{
		id: "add-beyond-length",
		rule: "O1",
		find: "if (index > (allowEnd ? length : length - 1)) fail",
		replace: "if (!allowEnd && index > length - 1) fail",
	},
	{
		id: "test-key-order",
		rule: "O6",
		find: "return keysA.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));",
		replace: "return keysA.every((key, index) => key === keysB[index] && equal(a[key], b[key]));",
	},
	{
		id: "copy-alias",
		rule: "O5",
		find: "return add(document, path, clone(get(document, parsePointer(operation.from))));",
		replace: "return add(document, path, get(document, parsePointer(operation.from)));",
	},
];
