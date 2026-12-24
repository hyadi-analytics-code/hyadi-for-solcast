// Builds the desktop extension: the same server, with a manifest derived from plugin.json.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { adapter } from "../server/adapter.mjs";
import { createTools } from "../server/core/weather.mjs";

const root = path.resolve(import.meta.dirname, "..");
const plugin = JSON.parse(readFileSync(path.join(root, ".claude-plugin/plugin.json"), "utf8"));
const { args, ...server } = plugin.mcpServers.solcast;
const stage = mkdtempSync(path.join(tmpdir(), "mcpb-"));
cpSync(path.join(root, "server"), path.join(stage, "server"), { recursive: true });
cpSync(path.join(root, "LICENSE"), path.join(stage, "LICENSE"));
writeFileSync(path.join(stage, "manifest.json"), JSON.stringify({
  manifest_version: "0.3", name: plugin.name, display_name: plugin.displayName, version: plugin.version, description: plugin.description,
  author: plugin.author, homepage: plugin.homepage, license: plugin.license, keywords: plugin.keywords,
  server: { type: "node", entry_point: "server/index.mjs", mcp_config: { ...server, args: args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", "${__dirname}")) } },
  tools: createTools(adapter({}), "").map(({ name, title }) => ({ name, description: title })),
  user_config: plugin.userConfig,
  compatibility: { platforms: ["darwin", "win32"], runtimes: { node: ">=18.0.0" } },
}, null, 2));
mkdirSync(path.join(root, "dist"), { recursive: true });
execFileSync("npx", ["mcpb", "pack", stage, path.join(root, "dist", `${plugin.name}.mcpb`)], { cwd: root, stdio: "inherit" });
