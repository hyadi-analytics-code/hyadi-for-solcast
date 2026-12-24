// A minimal MCP server over stdio: newline-delimited JSON-RPC, tools only.
import { createInterface } from "node:readline";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export function validate(schema, value, where = "arguments") {
  const fail = (text) => { throw new Error(`Invalid input: ${where} ${text}.`); };
  if (schema.type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) fail("must be an object");
    const out = {};
    for (const [key, v] of Object.entries(value)) if (!Object.hasOwn(schema.properties ?? {}, key)) {
      if (!schema.additionalProperties) fail(`has no option "${key}"`);
      out[key] = validate(schema.additionalProperties, v, key);
    }
    for (const [key, rule] of Object.entries(schema.properties ?? {})) {
      const given = value[key] ?? rule.default;
      if (given !== undefined) out[key] = validate(rule, given, key);
      else if (schema.required?.includes(key)) fail(`needs "${key}"`);
    }
    return out;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) fail("must be a list");
    if (value.length > (schema.maxItems ?? Infinity)) fail(`can have at most ${schema.maxItems} items`);
    if (value.length < (schema.minItems ?? 0)) fail(`needs at least ${schema.minItems} item`);
    return value.map((item) => validate(schema.items, item, `${where} item`));
  }
  const types = [schema.type].flat();
  if (!types.some((t) => (t === "integer" ? Number.isSafeInteger(value) : typeof value === t))) fail(`must be ${types.map((t) => (t === "integer" ? "a whole number" : `a ${t}`)).join(" or ")}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of: ${schema.enum.join(", ")}`);
  if (value < schema.minimum) fail(`must be at least ${schema.minimum}`);
  if (value > schema.maximum) fail(`must be at most ${schema.maximum}`);
  return value;
}

export function serve({ name, version, platform, instructions, tools }) {
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const methods = {
    initialize: ({ protocolVersion } = {}) => ({
      protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[0],
      capabilities: { tools: {} }, serverInfo: { name, version }, instructions,
    }),
    ping: () => ({}),
    "tools/list": () => ({ tools: tools.map(({ run, ...definition }) => definition) }),
    "tools/call": async ({ name: wanted, arguments: args } = {}) => {
      const tool = tools.find((t) => t.name === wanted);
      if (!tool) throw Object.assign(new Error(`Unknown tool: ${wanted}`), { code: -32602 });
      try {
        return { content: [{ type: "text", text: JSON.stringify(await tool.run(validate(tool.inputSchema, args ?? {}))) }] };
      } catch (err) {
        const text = err.name === "TimeoutError" ? `${platform} did not answer in time. Try again, or ask for a shorter period or fewer devices.`
          : err.message === "fetch failed" ? `Could not reach ${platform} (${err.cause?.code ?? "network error"}).` : err.message;
        return { isError: true, content: [{ type: "text", text }] };
      }
    },
  };
  createInterface({ input: process.stdin }).on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
    const { id, method, params } = message ?? {};
    if (id === undefined || id === null || !method) return; // notifications and stray responses need no answer
    if (!Object.hasOwn(methods, method)) return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    try { send({ id, result: await methods[method](params) }); }
    catch (err) { send({ id, error: { code: err.code ?? -32603, message: err.message } }); }
  });
}
