export class PatchError extends Error {
	constructor(message, index, operation) {
		super(message);
		this.name = "PatchError";
		this.index = index;
		this.operation = operation;
	}
}

class Failure extends Error {}

function fail(message) {
	throw new Failure(message);
}

function isObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function setMember(object, key, value) {
	Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
}

function clone(value) {
	if (Array.isArray(value)) return value.map(clone);
	if (isObject(value)) {
		const out = {};
		for (const key of Object.keys(value)) setMember(out, key, clone(value[key]));
		return out;
	}
	return value;
}

function parsePointer(pointer) {
	if (pointer === "") return [];
	if (pointer[0] !== "/") fail("a pointer must be empty or start with /");
	return pointer
		.slice(1)
		.split("/")
		.map((token) => {
			if (/~(?![01])/.test(token)) fail("invalid ~ escape in pointer");
			return token.replace(/~1/g, "/").replace(/~0/g, "~");
		});
}

function arrayIndex(token, length, allowEnd) {
	if (token === "-") {
		if (!allowEnd) fail("- is not valid here");
		return length;
	}
	if (!/^(0|[1-9]\d*)$/.test(token)) fail("invalid array index");
	const index = Number(token);
	if (index > (allowEnd ? length : length - 1)) fail("array index out of bounds");
	return index;
}

function child(node, token) {
	if (Array.isArray(node)) return node[arrayIndex(token, node.length, false)];
	if (isObject(node)) {
		if (!Object.hasOwn(node, token)) fail("member does not exist");
		return node[token];
	}
	return fail("cannot descend into a primitive");
}

function get(document, tokens) {
	let node = document;
	for (const token of tokens) node = child(node, token);
	return node;
}

function add(document, tokens, value) {
	if (tokens.length === 0) return value;
	const parent = get(document, tokens.slice(0, -1));
	const last = tokens[tokens.length - 1];
	if (Array.isArray(parent)) parent.splice(arrayIndex(last, parent.length, true), 0, value);
	else if (isObject(parent)) setMember(parent, last, value);
	else fail("parent is not a container");
	return document;
}

function remove(document, tokens) {
	if (tokens.length === 0) fail("cannot remove the whole document");
	const parent = get(document, tokens.slice(0, -1));
	const last = tokens[tokens.length - 1];
	if (Array.isArray(parent)) parent.splice(arrayIndex(last, parent.length, false), 1);
	else if (isObject(parent)) {
		if (!Object.hasOwn(parent, last)) fail("member does not exist");
		delete parent[last];
	} else fail("parent is not a container");
	return document;
}

function equal(a, b) {
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		return a.every((item, index) => equal(item, b[index]));
	}
	if (isObject(a) || isObject(b)) {
		if (!isObject(a) || !isObject(b)) return false;
		const keysA = Object.keys(a);
		const keysB = Object.keys(b);
		if (keysA.length !== keysB.length) return false;
		return keysA.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
	}
	return a === b;
}

function isPrefix(prefix, tokens) {
	return prefix.length < tokens.length && prefix.every((token, index) => token === tokens[index]);
}

function applyOperation(document, operation) {
	if (!isObject(operation)) fail("an operation must be an object");
	if (typeof operation.op !== "string") fail("op must be a string");
	if (typeof operation.path !== "string") fail("path must be a string");
	const needsValue = operation.op === "add" || operation.op === "replace" || operation.op === "test";
	const needsFrom = operation.op === "move" || operation.op === "copy";
	if (needsValue && !Object.hasOwn(operation, "value")) fail("value is required");
	if (needsFrom && typeof operation.from !== "string") fail("from must be a string");
	const path = parsePointer(operation.path);
	switch (operation.op) {
		case "add":
			return add(document, path, clone(operation.value));
		case "remove":
			return remove(document, path);
		case "replace":
			get(document, path);
			if (path.length === 0) return clone(operation.value);
			return add(remove(document, path), path, clone(operation.value));
		case "move": {
			const from = parsePointer(operation.from);
			const value = get(document, from);
			if (isPrefix(from, path)) fail("cannot move a value into its own child");
			if (from.length === path.length && from.every((token, index) => token === path[index])) return document;
			return add(remove(document, from), path, value);
		}
		case "copy":
			return add(document, path, clone(get(document, parsePointer(operation.from))));
		case "test":
			if (!equal(get(document, path), operation.value)) fail("test failed");
			return document;
		default:
			return fail(`unknown op ${operation.op}`);
	}
}

export function applyPatch(document, patch) {
	if (!Array.isArray(patch)) throw new TypeError("patch must be an array");
	let current = clone(document);
	patch.forEach((operation, index) => {
		try {
			current = applyOperation(current, operation);
		} catch (error) {
			if (!(error instanceof Failure)) throw error;
			const name = isObject(operation) && typeof operation.op === "string" ? operation.op : undefined;
			throw new PatchError(error.message, index, name);
		}
	});
	return current;
}
