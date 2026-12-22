import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  SIGNUP_URL,
  resolveApiKey,
  resolveBaseUrl,
  saveKey,
  deleteKey,
  keyFilePath,
} from "./config.js";
import { convert, getUsage, listConversions, ApiError, UsageError } from "./api.js";
import { CLIENTS, PLACEHOLDER_KEY, mcpConfig, mcpConfigHeader } from "./mcp-config.js";

export const VERSION = "0.1.0";
const MAX_BYTES = 15 * 1024 * 1024;
const FORMATS = ["json", "csv", "ofx", "qbo", "qfx", "qif", "xero", "iif"];

export const HELP = `extractivio ${VERSION} - convert PDF bank and credit card statements to JSON or CSV

Usage:
  extractivio convert <file.pdf | https://url> [options]
  extractivio usage [--json]
  extractivio conversions [--limit <n>] [--since <iso>] [--summary] [--json]
  extractivio mcp-config [--client <name>] [--with-key]
  extractivio login [--api-key <key>]
  extractivio logout

Commands:
  convert       Convert a local PDF file or a public https:// PDF URL
  usage         Show pages used and included this month
  conversions   List results stored with --store, newest first
  mcp-config    Print a ready-to-paste MCP server config for an AI client
  login         Save an API key to ~/.extractivio (permissions 0600)
  logout        Delete the saved key (~/.extractivio)

Convert options:
  --format <fmt>       json, csv, ofx, qbo, qfx, qif, xero or iif (default: json)
                       The Free plan includes JSON and CSV; other formats need a paid plan.
  --date-order <o>     mdy or dmy, for ambiguous dates such as 03/04 (default: auto-detect)
  --bank <name>        Bank slug, for example chase, to apply that bank's parsing rules
  --out <path>         Write the result to this file instead of stdout
  --store              Keep the result so it appears in "extractivio conversions"

mcp-config options:
  --client <name>      ${CLIENTS.join(", ")} (default: mcp-json)
  --with-key           Insert your API key instead of the placeholder (do not commit it)

General options:
  --api-key <key>      API key (overrides EXTRACTIVIO_API_KEY and ~/.extractivio)
  --base-url <url>     API base URL (default: https://www.extractivio.com)
  --json               Print raw JSON (usage, conversions)
  -h, --help           Show this help
  -v, --version        Show the version

API key lookup order: --api-key, then EXTRACTIVIO_API_KEY, then ~/.extractivio.
Get a free API key (30 API pages/month, JSON and CSV): ${SIGNUP_URL}

Examples:
  npx extractivio convert statement.pdf --format csv --out statement.csv
  npx extractivio convert https://www.extractivio.com/benchmark/us-debit-credit-balance.pdf --date-order mdy
  npx extractivio usage
  npx extractivio mcp-config --client cursor

Docs: https://www.extractivio.com/docs/mcp   API: https://www.extractivio.com/openapi.json
MCP server: https://www.extractivio.com/api/mcp   Contact: contact@extractivio.com
`;

const OPTIONS = {
  format: { type: "string" },
  "date-order": { type: "string" },
  bank: { type: "string" },
  out: { type: "string" },
  store: { type: "boolean" },
  "api-key": { type: "string" },
  "base-url": { type: "string" },
  json: { type: "boolean" },
  limit: { type: "string" },
  since: { type: "string" },
  summary: { type: "boolean" },
  client: { type: "string" },
  "with-key": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

function parse(argv) {
  try {
    return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    throw new UsageError(`${err.message}\nRun "extractivio --help" for usage.`);
  }
}

function requireKey(values, env) {
  const { key } = resolveApiKey(values["api-key"], env);
  if (!key) {
    const e = new UsageError(
      `No API key. Get a free key (30 API pages/month, JSON and CSV) at ${SIGNUP_URL}, then set EXTRACTIVIO_API_KEY or run "extractivio login".`,
    );
    e.exitCode = 3;
    throw e;
  }
  return key;
}

function loadInput(target) {
  if (/^https?:\/\//i.test(target)) {
    if (!/^https:\/\//i.test(target)) throw new UsageError("Only https:// URLs are supported for remote PDFs.");
    let u;
    try {
      u = new URL(target);
    } catch {
      throw new UsageError(`Invalid URL: ${target}`);
    }
    return { kind: "url", url: u.toString() };
  }
  if (!fs.existsSync(target)) throw new UsageError(`File not found: ${target}`);
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new UsageError(`Not a file: ${target}`);
  if (stat.size > MAX_BYTES) {
    throw new UsageError(`File too large: ${target} is ${(stat.size / 1024 / 1024).toFixed(1)} MB; the maximum is 15 MB.`);
  }
  const bytes = fs.readFileSync(target);
  if (bytes.subarray(0, 1024).indexOf("%PDF-") === -1) {
    throw new UsageError(`Not a PDF file: ${target}. Only PDF bank and credit card statements are supported.`);
  }
  return { kind: "file", bytes, filename: path.basename(target) };
}

async function cmdConvert(positionals, values, io, env) {
  const target = positionals[1];
  if (!target) throw new UsageError("Missing file. Usage: extractivio convert <file.pdf | https://url> [--format json|csv]");
  if (positionals.length > 2) throw new UsageError(`Unexpected argument: ${positionals[2]}`);
  const format = (values.format || "json").toLowerCase();
  if (!FORMATS.includes(format)) {
    throw new UsageError(`Unknown format "${values.format}". Use one of: ${FORMATS.join(", ")}.`);
  }
  let dateOrder;
  if (values["date-order"] != null) {
    dateOrder = String(values["date-order"]).toLowerCase();
    if (dateOrder !== "mdy" && dateOrder !== "dmy") throw new UsageError('--date-order must be "mdy" or "dmy".');
  }
  const apiKey = requireKey(values, env);
  const baseUrl = resolveBaseUrl(values["base-url"], env);
  const input = loadInput(target);

  const result = await convert({ baseUrl, apiKey, input, format, dateOrder, bank: values.bank, store: !!values.store });

  let output = result.text;
  if (format === "json") {
    try {
      const parsed = JSON.parse(result.text);
      output = JSON.stringify(parsed, null, 2) + "\n";
      const bc = parsed.balance_check;
      const parts = [];
      if (parsed.pages != null) parts.push(`${parsed.pages} page(s)`);
      if (Array.isArray(parsed.transactions)) parts.push(`${parsed.transactions.length} transaction(s)`);
      if (parsed.currency) parts.push(`currency ${parsed.currency}`);
      if (bc && bc.checkable != null) parts.push(`balance check ${bc.reconciled}/${bc.checkable}`);
      if (Array.isArray(parsed.warnings) && parsed.warnings.length) parts.push(`warnings: ${parsed.warnings.join(", ")}`);
      if (parsed.id) parts.push(`stored id ${parsed.id}`);
      if (result.pagesUsed != null && result.pagesIncluded != null) parts.push(`quota ${result.pagesUsed}/${result.pagesIncluded}`);
      if (parts.length) io.stderr(`${parts.join(", ")}\n`);
    } catch {
      // Not JSON; print as received.
    }
  } else if (result.pages != null) {
    const quota = result.pagesUsed != null && result.pagesIncluded != null ? `, quota ${result.pagesUsed}/${result.pagesIncluded}` : "";
    io.stderr(`${result.pages} page(s)${quota}\n`);
  }

  if (values.out) {
    fs.writeFileSync(values.out, output);
    io.stderr(`Wrote ${values.out}\n`);
  } else {
    io.stdout(output === "" || output.endsWith("\n") ? output : output + "\n");
  }
  return 0;
}

async function cmdUsage(values, io, env) {
  const apiKey = requireKey(values, env);
  const baseUrl = resolveBaseUrl(values["base-url"], env);
  const data = await getUsage({ baseUrl, apiKey });
  if (values.json) {
    io.stdout(JSON.stringify(data, null, 2) + "\n");
    return 0;
  }
  const lines = [
    `Plan: ${data.plan ?? "unknown"}`,
    `Pages used: ${data.pages_used ?? "?"} / ${data.pages_included ?? "?"} this month`,
  ];
  if (data.catchup_pages_remaining) lines.push(`Catch-up Pack pages remaining: ${data.catchup_pages_remaining}`);
  io.stdout(lines.join("\n") + "\n");
  return 0;
}

async function cmdConversions(values, io, env) {
  let limit;
  if (values.limit != null) {
    limit = Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new UsageError("--limit must be an integer between 1 and 100.");
  }
  const apiKey = requireKey(values, env);
  const baseUrl = resolveBaseUrl(values["base-url"], env);
  const data = await listConversions({ baseUrl, apiKey, limit, since: values.since, summary: !!values.summary });
  const list = Array.isArray(data.conversions) ? data.conversions : [];
  if (values.json) {
    io.stdout(JSON.stringify(data, null, 2) + "\n");
    return 0;
  }
  if (!list.length) {
    io.stdout("No stored conversions. Convert with --store to keep results.\n");
    return 0;
  }
  for (const c of list) {
    const count = c.transaction_count ?? (Array.isArray(c.transactions) ? c.transactions.length : "?");
    const bc = c.balance_check && c.balance_check.checkable != null ? `  balance check ${c.balance_check.reconciled}/${c.balance_check.checkable}` : "";
    io.stdout(`${c.created_at ?? ""}  ${c.id ?? ""}  ${c.filename ?? ""}  ${count} transaction(s)${c.currency ? "  " + c.currency : ""}${bc}\n`);
  }
  return 0;
}

function cmdMcpConfig(values, io, env) {
  const client = (values.client || "mcp-json").toLowerCase();
  if (!CLIENTS.includes(client)) throw new UsageError(`Unknown client "${values.client}". Use one of: ${CLIENTS.join(", ")}.`);
  let key = PLACEHOLDER_KEY;
  if (values["with-key"]) {
    const resolved = resolveApiKey(values["api-key"], env).key;
    if (!resolved) throw new UsageError("--with-key needs an API key (--api-key, EXTRACTIVIO_API_KEY or ~/.extractivio).");
    key = resolved;
  }
  const header = mcpConfigHeader(client);
  if (header) io.stdout(header + "\n\n");
  io.stdout(mcpConfig(client, key) + "\n");
  const hasSecretSlot = client !== "mcp-json" && client !== "vscode";
  if (values["with-key"] && hasSecretSlot) {
    io.stderr("This config contains your API key. Do not commit or share it.\n");
  } else if (hasSecretSlot) {
    io.stdout(`\nReplace ${PLACEHOLDER_KEY} with your API key. Get one at ${SIGNUP_URL}\n`);
  }
  io.stdout(`\nSetup guide: https://www.extractivio.com/docs/mcp\n`);
  return 0;
}

function readStdinAll() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const out = process.stderr;
    out.write(question);
    const wasRaw = stdin.isRaw;
    if (stdin.setRawMode) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n" || c === "\u0004") {
          stdin.removeListener("data", onData);
          if (stdin.setRawMode) stdin.setRawMode(!!wasRaw);
          stdin.pause();
          out.write("\n");
          resolve(value);
          return;
        }
        if (c === "\u0003") {
          out.write("\n");
          process.exit(130);
        }
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on("data", onData);
  });
}

async function cmdLogin(values, io, env) {
  let key = values["api-key"] ? String(values["api-key"]).trim() : "";
  if (!key) {
    if (process.stdin.isTTY) key = (await promptHidden("Paste your Extractivio API key (input hidden): ")).trim();
    else key = (await readStdinAll()).trim().split(/\r?\n/)[0].trim();
  }
  if (!key) throw new UsageError(`No API key given. Get a free key at ${SIGNUP_URL}`);
  if (/\s/.test(key)) throw new UsageError("That does not look like an API key (it contains whitespace).");
  const existed = fs.existsSync(keyFilePath(env));
  const file = saveKey(key, env);
  io.stdout(`${existed ? "Updated" : "Saved"} API key in ${file} (permissions 0600).\n`);
  if (!key.startsWith("ex_")) io.stderr('Note: Extractivio API keys normally start with "ex_".\n');
  try {
    const data = await getUsage({ baseUrl: resolveBaseUrl(values["base-url"], env), apiKey: key });
    io.stdout(`Key works. Plan: ${data.plan ?? "unknown"}, pages used ${data.pages_used ?? "?"} / ${data.pages_included ?? "?"} this month.\n`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      io.stderr('Warning: the API rejected this key (401). The key was still saved; run "extractivio login" again with a valid key.\n');
    }
  }
  return 0;
}

function cmdLogout(io, env) {
  const removed = deleteKey(env);
  io.stdout(removed ? `Removed ${keyFilePath(env)}.\n` : "No saved API key found.\n");
  return 0;
}

export async function main(argv, io = defaultIo(), env = process.env) {
  try {
    const { values, positionals } = parse(argv);
    const cmd = positionals[0];
    if (values.version && (!cmd || cmd !== "help")) {
      if (!cmd) {
        io.stdout(VERSION + "\n");
        return 0;
      }
    }
    if (!cmd || cmd === "help" || values.help) {
      io.stdout(HELP);
      return 0;
    }
    switch (cmd) {
      case "convert":
        return await cmdConvert(positionals, values, io, env);
      case "usage":
        return await cmdUsage(values, io, env);
      case "conversions":
        return await cmdConversions(values, io, env);
      case "mcp-config":
        return cmdMcpConfig(values, io, env);
      case "login":
        return await cmdLogin(values, io, env);
      case "logout":
        return cmdLogout(io, env);
      default:
        throw new UsageError(`Unknown command "${cmd}".\nRun "extractivio --help" for usage.`);
    }
  } catch (err) {
    if (err instanceof UsageError || err instanceof ApiError) {
      io.stderr(`Error: ${err.message}\n`);
      return err.exitCode ?? 1;
    }
    io.stderr(`Error: ${err && err.message ? err.message : String(err)}\n`);
    return 1;
  }
}

function defaultIo() {
  return {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  };
}
