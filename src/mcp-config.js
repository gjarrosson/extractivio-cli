export const MCP_URL = "https://www.extractivio.com/api/mcp";
export const PLACEHOLDER_KEY = "ex_your_key";
export const CLIENTS = ["mcp-json", "claude-code", "claude", "cursor", "windsurf", "cline", "vscode"];

const j = (obj) => JSON.stringify(obj, null, 2);

export function mcpConfig(client = "mcp-json", key = PLACEHOLDER_KEY) {
  const bearer = `Bearer ${key}`;
  switch (client) {
    case "claude-code":
      return `claude mcp add --transport http extractivio ${MCP_URL} \\\n  --header "Authorization: ${bearer}"`;
    case "claude":
      return [
        "Claude (custom connector): Settings > Connectors > Add custom connector",
        "",
        "  1. Name: extractivio",
        `  2. Remote MCP server URL: ${MCP_URL}`,
        "  3. Choose the option that lets you set request headers (not a sign-in flow).",
        `  4. Header name: Authorization   Header value: ${bearer}`,
        "",
        "For Claude Code, run:",
        "",
        mcpConfig("claude-code", key),
      ].join("\n");
    case "cursor":
    case "windsurf":
      return j({
        mcpServers: {
          extractivio: { url: MCP_URL, headers: { Authorization: bearer } },
        },
      });
    case "cline":
      return j({
        mcpServers: {
          extractivio: {
            type: "streamableHttp",
            url: MCP_URL,
            headers: { Authorization: bearer },
            disabled: false,
            autoApprove: [],
          },
        },
      });
    case "vscode":
      return j({
        inputs: [
          {
            type: "promptString",
            id: "extractivio-api-key",
            description: "Extractivio API key (starts with ex_)",
            password: true,
          },
        ],
        servers: {
          extractivio: {
            type: "http",
            url: MCP_URL,
            headers: { Authorization: "Bearer ${input:extractivio-api-key}" },
          },
        },
      });
    case "mcp-json":
    default:
      return j({
        mcpServers: {
          extractivio: {
            type: "http",
            url: MCP_URL,
            headers: { Authorization: "Bearer ${EXTRACTIVIO_KEY}" },
          },
        },
      });
  }
}

export function mcpConfigHeader(client = "mcp-json") {
  switch (client) {
    case "cursor":
      return "Cursor: add to ~/.cursor/mcp.json (global) or .cursor/mcp.json (project):";
    case "windsurf":
      return "Windsurf: add to ~/.codeium/windsurf/mcp_config.json:";
    case "cline":
      return "Cline: open the MCP settings JSON from the MCP Servers panel and add:";
    case "vscode":
      return "VS Code: create .vscode/mcp.json (VS Code asks for the key when the server starts):";
    case "claude-code":
      return "Claude Code: run:";
    case "claude":
      return "";
    default:
      return ".mcp.json (reads the key from the EXTRACTIVIO_KEY environment variable):";
  }
}
