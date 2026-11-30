import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseJsonc } from "./settings";

type Section = Record<string, unknown>;
function section(value: unknown): Section {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Section)
    : {};
}

/** Legacy hosts do not publish the session inventory. Only expose names from configuration. */
export async function localMcpConfig(driver: string, cwd?: string) {
  const names = new Map<string, string>();
  const add = (value: unknown, scope: string) => {
    for (const [name, spec] of Object.entries(section(value))) {
      const config = section(spec);
      names.set(
        name,
        scope +
          (config.enabled === false || config.disabled === true
            ? " · disabled"
            : ""),
      );
    }
  };
  async function read(path: string, toml = false) {
    try {
      const text = await readFile(path, "utf8");
      return section(toml ? Bun.TOML.parse(text) : parseJsonc(text).value);
    } catch {
      return {};
    }
  }
  if (driver === "codex") {
    add(
      (
        await read(
          join(
            process.env.CODEX_HOME ?? join(homedir(), ".codex"),
            "config.toml",
          ),
          true,
        )
      ).mcp_servers,
      "Codex config",
    );
    if (cwd)
      add(
        (await read(join(cwd, ".codex/config.toml"), true)).mcp_servers,
        "project config",
      );
  } else if (
    driver === "claudeAgent" ||
    driver === "claudeCode" ||
    driver === "claude"
  ) {
    const config = await read(join(homedir(), ".claude.json"));
    add(config.mcpServers, "Claude user config");
    if (cwd) {
      add((await read(join(cwd, ".mcp.json"))).mcpServers, "project config");
      add(
        section(section(config.projects)[cwd]).mcpServers,
        "Claude local config",
      );
    }
  } else if (/opencode/i.test(driver)) {
    for (const dir of [
      join(
        process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
        "opencode",
      ),
      cwd,
    ]) {
      if (!dir) continue;
      for (const filename of ["opencode.json", "opencode.jsonc"])
        add((await read(join(dir, filename))).mcp, "OpenCode config");
    }
  }
  return [...names]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, scope]) => name + " · " + scope);
}
