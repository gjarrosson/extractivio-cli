# extractivio

Command-line interface for [Extractivio](https://www.extractivio.com): convert PDF bank and credit card statements into structured transactions (JSON or CSV), check your API usage, and print ready-to-paste MCP server configs for AI clients.

- Zero runtime dependencies, Node.js 18 or newer.
- Works with the [Extractivio REST API](https://www.extractivio.com/openapi.json).
- `mcp-config` prints setup for the hosted [Extractivio MCP server](https://www.extractivio.com/docs/mcp) (`https://www.extractivio.com/api/mcp`).

## Quick start

```bash
# Get a free API key (30 API pages/month, JSON and CSV):
# https://www.extractivio.com/signup?next=/account

export EXTRACTIVIO_API_KEY=ex_your_key

npx extractivio convert statement.pdf --format csv --out statement.csv
```

You can also install it globally with `npm install -g extractivio` and then run `extractivio ...`.

## API key

The CLI looks for your key in this order:

1. `--api-key <key>`
2. the `EXTRACTIVIO_API_KEY` environment variable
3. `~/.extractivio` (written by `extractivio login`, permissions `0600`)

```bash
extractivio login            # prompts for the key (or pipe it on stdin)
extractivio login --api-key ex_your_key
extractivio logout           # deletes ~/.extractivio
```

Treat your API key like a password. Do not commit it to a repository.

## Commands

| Command | Description |
| --- | --- |
| `extractivio convert <file.pdf \| https://url> [options]` | Convert a local PDF file or a public `https://` PDF URL |
| `extractivio usage [--json]` | Show pages used and included this month |
| `extractivio conversions [--limit <n>] [--since <iso>] [--summary] [--json]` | List results stored with `--store`, newest first |
| `extractivio mcp-config [--client <name>] [--with-key]` | Print a ready-to-paste MCP server config |
| `extractivio login [--api-key <key>]` | Save an API key to `~/.extractivio` |
| `extractivio logout` | Delete the saved key |
| `extractivio --help`, `extractivio --version` | Help and version |

### convert

```bash
extractivio convert statement.pdf                       # pretty JSON to stdout
extractivio convert statement.pdf --format csv          # CSV to stdout
extractivio convert statement.pdf --format csv --out statement.csv
extractivio convert https://www.extractivio.com/benchmark/us-debit-credit-balance.pdf --date-order mdy
extractivio convert statement.pdf --store               # keep the result for `extractivio conversions`
```

| Option | Description |
| --- | --- |
| `--format <fmt>` | `json` (default), `csv`, `ofx`, `qbo`, `qfx`, `qif`, `xero`, `iif`. The Free plan includes JSON and CSV; the other formats need a paid plan. |
| `--date-order <o>` | `mdy` or `dmy`, for ambiguous dates such as 03/04. Auto-detected when omitted. |
| `--bank <name>` | Bank slug, for example `chase`, to apply that bank's parsing rules. |
| `--out <path>` | Write the result to a file instead of stdout. |
| `--store` | Keep the result so it appears in `extractivio conversions`. |
| `--api-key <key>` | API key for this call. |
| `--base-url <url>` | API base URL (default `https://www.extractivio.com`). |

Results go to stdout, so you can pipe them (`extractivio convert statement.pdf > statement.json`). Page counts, the balance check and warnings go to stderr. Amounts are negative for money out.

A local file is uploaded as `multipart/form-data`; an `https://` URL is sent as JSON `{ "file_url": "..." }`.

### Errors

The CLI prints a readable message for API errors:

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `missing_file`, `not_pdf`, `bad_format`, `bad_json`, `download_failed` | The request or file is invalid |
| 401 | `unauthorized` | Missing, invalid or revoked key (the message links to the signup page) |
| 403 | `format_unavailable` | The format is not included in your plan; the Free plan includes JSON and CSV |
| 413 | `too_large` | The file is over 15 MB |
| 422 | `scanned_pdf`, `unreadable_pdf` | The PDF is scanned or cannot be read |
| 429 | `rate_limited`, `quota_exceeded` | Too many requests (60 per minute) or the monthly page allowance is used up |

Exit codes: `0` success, `1` usage or configuration error, `2` API or network error, `3` missing or rejected API key.

### usage

```bash
extractivio usage
# Plan: free
# Pages used: 3 / 30 this month
```

### conversions

```bash
extractivio conversions --limit 10
extractivio conversions --json
```

### mcp-config

Print a ready-to-paste config for the hosted MCP server:

```bash
npx extractivio mcp-config --client cursor
```

`--client` accepts `mcp-json` (default, a `.mcp.json` that reads `${EXTRACTIVIO_KEY}`), `claude-code`, `claude`, `cursor`, `windsurf`, `cline` and `vscode`. By default the output uses the placeholder `ex_your_key`; replace it with your key. `--with-key` inserts your stored key instead, so do not commit that output.

Full setup guide: [https://www.extractivio.com/docs/mcp](https://www.extractivio.com/docs/mcp)

## Limits

- Bank and credit card statements in PDF are the supported document type.
- Text-based PDFs only; scanned PDFs without a text layer are not supported.
- Maximum file size 15 MB, one file per request.
- Free plan: 30 API/MCP pages per month, JSON and CSV output.

## Related

- REST API reference: [https://www.extractivio.com/openapi.json](https://www.extractivio.com/openapi.json)
- MCP docs: [https://www.extractivio.com/docs/mcp](https://www.extractivio.com/docs/mcp)
- n8n community node: `n8n-nodes-extractivio`

## Development

```bash
git clone https://github.com/gjarrosson/extractivio-cli.git
cd extractivio-cli
npm test
```

## Support

Questions: [contact@extractivio.com](mailto:contact@extractivio.com). Please do not send real bank statements by email.

## License

[MIT](LICENSE)
