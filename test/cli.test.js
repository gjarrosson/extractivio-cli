import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "extractivio.js");
const GOOD_KEY = "ex_test_good_key";

let server;
let baseUrl;
let requests = [];
let nextResponse = null; // { status, body, headers }
let tmp;

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

const jsonError = (code, message) => ({ error: { code, message } });

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "extractivio-cli-test-"));
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, "http://localhost");
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
      if (nextResponse) {
        const r = nextResponse;
        nextResponse = null;
        return send(res, r.status, r.body, r.headers || {});
      }
      if (req.headers.authorization !== `Bearer ${GOOD_KEY}`) {
        return send(res, 401, jsonError("unauthorized", "Missing or invalid API key."), { "content-type": "application/json" });
      }
      if (url.pathname === "/api/v1/usage") {
        return send(res, 200, { plan: "free", pages_used: 3, pages_included: 30, catchup_pages_remaining: 0 }, { "content-type": "application/json" });
      }
      if (url.pathname === "/api/v1/conversions") {
        return send(res, 200, {
          conversions: [
            { id: "c1", created_at: "2026-12-01T10:00:00Z", source: "api", filename: "jan.pdf", currency: "USD", transaction_count: 42, balance_check: { checkable: 42, reconciled: 42 } },
          ],
        }, { "content-type": "application/json" });
      }
      if (url.pathname === "/api/v1/convert") {
        const format = url.searchParams.get("format") || "json";
        const hdrs = { "x-pages": "1", "x-pages-used": "4", "x-pages-included": "30" };
        if (format === "csv") {
          return send(res, 200, "date,description,amount,balance\n2026-01-02,Coffee,-4.50,100.00\n", {
            ...hdrs, "content-type": "text/csv", "content-disposition": 'attachment; filename="statement.csv"',
          });
        }
        return send(res, 200, {
          id: url.searchParams.get("store") === "true" ? "c9" : null,
          filename: "statement.pdf", pages: 1, currency: "USD",
          balance_check: { checkable: 1, reconciled: 1 }, warnings: [],
          transactions: [{ date: "2026-01-02", description: "Coffee", amount: -4.5, balance: 100 }],
        }, { ...hdrs, "content-type": "application/json" });
      }
      send(res, 404, jsonError("not_found", "nope"), { "content-type": "application/json" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(tmp, "statement.pdf"), "%PDF-1.4\n%mock pdf content\n%%EOF\n");
  fs.writeFileSync(path.join(tmp, "notes.txt"), "hello, not a pdf");
});

after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  requests = [];
  nextResponse = null;
});

function run(args, { env = {}, input, cwd = tmp } = {}) {
  return new Promise((resolve) => {
    const home = env.HOME || fs.mkdtempSync(path.join(tmp, "home-"));
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd,
      env: { PATH: process.env.PATH, HOME: home, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr, home }));
    if (input != null) child.stdin.end(input);
    else child.stdin.end();
  });
}

const authed = (extra = {}) => ({ EXTRACTIVIO_API_KEY: GOOD_KEY, ...extra });

// ---------- help / version ----------
test("--help prints usage", async () => {
  const r = await run(["--help"]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Usage:/);
  assert.match(r.stdout, /extractivio convert/);
  assert.match(r.stdout, /mcp-config/);
  assert.match(r.stdout, /signup\?next=\/account/);
});

test("-h and no args print usage", async () => {
  assert.match((await run(["-h"])).stdout, /Usage:/);
  assert.match((await run([])).stdout, /Usage:/);
});

test("--version and -v print 0.1.0", async () => {
  for (const flag of ["--version", "-v"]) {
    const r = await run([flag]);
    assert.equal(r.code, 0);
    assert.equal(r.stdout.trim(), "0.1.0");
  }
});

test("unknown command exits 1", async () => {
  const r = await run(["frobnicate"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Unknown command/);
});

// ---------- mcp-config ----------
const MCP = "https://www.extractivio.com/api/mcp";
test("mcp-config default is .mcp.json with EXTRACTIVIO_KEY", async () => {
  const r = await run(["mcp-config"]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /"mcpServers"/);
  assert.match(r.stdout, new RegExp(MCP.replace(/[/.]/g, "\\$&")));
  assert.match(r.stdout, /Bearer \$\{EXTRACTIVIO_KEY\}/);
});

for (const client of ["claude-code", "claude", "cursor", "windsurf", "cline", "vscode", "mcp-json"]) {
  test(`mcp-config --client ${client}`, async () => {
    const r = await run(["mcp-config", "--client", client]);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.stdout.includes(MCP), "contains MCP endpoint");
    assert.ok(r.stdout.includes("Authorization"), "contains Authorization header");
    assert.ok(r.stdout.includes("https://www.extractivio.com/docs/mcp"));
    if (client === "claude-code") assert.match(r.stdout, /claude mcp add --transport http extractivio/);
    if (client === "claude") assert.match(r.stdout, /custom connector/);
    if (client === "cline") assert.match(r.stdout, /"type": "streamableHttp"/);
    if (client === "vscode") assert.match(r.stdout, /\$\{input:extractivio-api-key\}/);
    if (["cursor", "windsurf", "cline", "claude", "claude-code"].includes(client)) assert.match(r.stdout, /Bearer ex_your_key/);
    if (["cursor", "windsurf"].includes(client)) assert.match(r.stdout, /"mcpServers"/);
  });
}

test("mcp-config unknown client exits 1", async () => {
  const r = await run(["mcp-config", "--client", "emacs"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Unknown client/);
});

test("mcp-config --with-key inserts the env key", async () => {
  const r = await run(["mcp-config", "--client", "cursor", "--with-key"], { env: authed() });
  assert.equal(r.code, 0);
  assert.ok(r.stdout.includes(`Bearer ${GOOD_KEY}`));
  assert.match(r.stderr, /Do not commit/);
});

// ---------- convert ----------
test("convert local PDF sends multipart with query params", async () => {
  const r = await run(["convert", "statement.pdf", "--date-order", "mdy", "--bank", "chase", "--store", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.transactions[0].description, "Coffee");
  assert.equal(out.id, "c9");
  assert.match(r.stderr, /1 transaction\(s\)/);
  const req = requests[0];
  assert.equal(req.method, "POST");
  assert.equal(req.path, "/api/v1/convert");
  assert.deepEqual(req.query, { format: "json", date_order: "mdy", bank: "chase", store: "true" });
  assert.match(req.headers["content-type"], /^multipart\/form-data; boundary=/);
  assert.equal(req.headers.authorization, `Bearer ${GOOD_KEY}`);
  const text = req.body.toString("latin1");
  assert.match(text, /name="file"; filename="statement.pdf"/);
  assert.match(text, /%PDF-1.4/);
});

test("convert https URL sends JSON { file_url }", async () => {
  const r = await run(["convert", "https://www.extractivio.com/benchmark/us-debit-credit-balance.pdf", "--date-order", "mdy", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  const req = requests[0];
  assert.equal(req.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(req.body.toString()), { file_url: "https://www.extractivio.com/benchmark/us-debit-credit-balance.pdf" });
  assert.equal(req.query.date_order, "mdy");
  assert.equal(req.query.format, "json");
});

test("convert --format csv prints CSV to stdout", async () => {
  const r = await run(["convert", "statement.pdf", "--format", "csv", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^date,description,amount,balance/);
  assert.equal(requests[0].query.format, "csv");
  assert.match(r.stderr, /1 page\(s\), quota 4\/30/);
});

test("convert --out writes the file and nothing to stdout", async () => {
  const out = path.join(tmp, "result.csv");
  const r = await run(["convert", "statement.pdf", "--format", "csv", "--out", out, "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.match(fs.readFileSync(out, "utf8"), /^date,description/);
  assert.match(r.stderr, /Wrote/);
  fs.rmSync(out);
});

test("convert --out json writes pretty JSON", async () => {
  const out = path.join(tmp, "result.json");
  const r = await run(["convert", "statement.pdf", "--out", out, "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).currency, "USD");
  fs.rmSync(out);
});

test("convert rejects missing, non-PDF and http URL inputs before uploading", async () => {
  let r = await run(["convert", "nope.pdf", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /File not found/);
  r = await run(["convert", "notes.txt", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Not a PDF/);
  r = await run(["convert", "http://example.com/a.pdf", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /https/);
  r = await run(["convert", "statement.pdf", "--format", "excel", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Unknown format/);
  r = await run(["convert", "statement.pdf", "--date-order", "ymd", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
  r = await run(["convert", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
  assert.equal(requests.length, 0);
});

test("no key: exits 3 with signup link", async () => {
  const r = await run(["convert", "statement.pdf", "--base-url", baseUrl]);
  assert.equal(r.code, 3);
  assert.match(r.stderr, /No API key/);
  assert.match(r.stderr, /https:\/\/www\.extractivio\.com\/signup\?next=\/account/);
  assert.equal(requests.length, 0);
});

const errorCases = [
  [400, "not_pdf", "The file is not a PDF.", /Bad request \(400 not_pdf\)/],
  [401, "unauthorized", "Missing or invalid API key.", /Unauthorized \(401/],
  [403, "format_unavailable", "This format needs Pro or Business. Free includes json and csv.", /Format unavailable \(403 format_unavailable\)/],
  [413, "too_large", "File exceeds 15 MB.", /File too large \(413/],
  [422, "scanned_pdf", "No text layer.", /Scanned PDF \(422 scanned_pdf\)/],
  [422, "unreadable_pdf", "Could not parse.", /Unreadable PDF \(422 unreadable_pdf\)/],
  [429, "rate_limited", "Too many requests.", /Rate limited \(429 rate_limited\)/],
  [429, "quota_exceeded", "Monthly quota used.", /Quota exceeded \(429 quota_exceeded\)/],
];
for (const [status, code, message, re] of errorCases) {
  test(`convert maps ${status} ${code} to a readable error`, async () => {
    nextResponse = { status, body: jsonError(code, message), headers: { "content-type": "application/json", "retry-after": "30" } };
    const r = await run(["convert", "statement.pdf", "--base-url", baseUrl], { env: authed() });
    assert.equal(r.code, status === 401 ? 3 : 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, re);
    assert.ok(r.stderr.includes(message), "includes API message");
    if (status === 401) assert.match(r.stderr, /https:\/\/www\.extractivio\.com\/signup\?next=\/account/);
    if (status === 403) assert.match(r.stderr, /Free plan includes JSON and CSV/);
    if (status === 413) assert.match(r.stderr, /15 MB/);
    if (status === 429) assert.match(r.stderr, /Retry after 30/);
    assert.doesNotMatch(r.stderr, /excel/i);
  });
}

// ---------- key lookup order ----------
test("key order: --api-key > env > ~/.extractivio", async () => {
  const home = fs.mkdtempSync(path.join(tmp, "home-"));
  fs.writeFileSync(path.join(home, ".extractivio"), "ex_file_key\n", { mode: 0o600 });
  await run(["usage", "--base-url", baseUrl], { env: { HOME: home } });
  assert.equal(requests.at(-1).headers.authorization, "Bearer ex_file_key");
  await run(["usage", "--base-url", baseUrl], { env: { HOME: home, EXTRACTIVIO_API_KEY: "ex_env_key" } });
  assert.equal(requests.at(-1).headers.authorization, "Bearer ex_env_key");
  await run(["usage", "--api-key", "ex_flag_key", "--base-url", baseUrl], { env: { HOME: home, EXTRACTIVIO_API_KEY: "ex_env_key" } });
  assert.equal(requests.at(-1).headers.authorization, "Bearer ex_flag_key");
  fs.writeFileSync(path.join(home, ".extractivio"), JSON.stringify({ apiKey: "ex_json_key" }));
  await run(["usage", "--base-url", baseUrl], { env: { HOME: home } });
  assert.equal(requests.at(-1).headers.authorization, "Bearer ex_json_key");
});

// ---------- usage ----------
test("usage prints plan and pages", async () => {
  const r = await run(["usage", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Plan: free/);
  assert.match(r.stdout, /Pages used: 3 \/ 30/);
  assert.equal(requests[0].path, "/api/v1/usage");
});

test("usage --json prints raw JSON", async () => {
  const r = await run(["usage", "--json", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), { plan: "free", pages_used: 3, pages_included: 30, catchup_pages_remaining: 0 });
});

test("usage with bad key prints 401 message", async () => {
  const r = await run(["usage", "--base-url", baseUrl], { env: { EXTRACTIVIO_API_KEY: "ex_bad" } });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /Unauthorized \(401/);
});

// ---------- conversions ----------
test("conversions lists stored results and passes --limit", async () => {
  const r = await run(["conversions", "--limit", "5", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /jan\.pdf/);
  assert.match(r.stdout, /42 transaction\(s\)/);
  assert.equal(requests[0].path, "/api/v1/conversions");
  assert.equal(requests[0].query.limit, "5");
});

test("conversions --json", async () => {
  const r = await run(["conversions", "--json", "--base-url", baseUrl], { env: authed() });
  assert.equal(JSON.parse(r.stdout).conversions[0].id, "c1");
});

test("conversions invalid --limit exits 1", async () => {
  const r = await run(["conversions", "--limit", "0", "--base-url", baseUrl], { env: authed() });
  assert.equal(r.code, 1);
});

// ---------- login / logout ----------
test("login --api-key saves ~/.extractivio with 0600, overwrite, logout", async () => {
  const home = fs.mkdtempSync(path.join(tmp, "home-"));
  let r = await run(["login", "--api-key", GOOD_KEY, "--base-url", baseUrl], { env: { HOME: home } });
  assert.equal(r.code, 0, r.stderr);
  const file = path.join(home, ".extractivio");
  assert.equal(fs.readFileSync(file, "utf8").trim(), GOOD_KEY);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.match(r.stdout, /Saved API key/);
  assert.match(r.stdout, /Key works/);
  assert.ok(!r.stdout.includes(GOOD_KEY) && !r.stderr.includes(GOOD_KEY), "never prints the key");

  r = await run(["login", "--api-key", "ex_second_key", "--base-url", baseUrl], { env: { HOME: home } });
  assert.match(r.stdout, /Updated API key/);
  assert.equal(fs.readFileSync(file, "utf8").trim(), "ex_second_key");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  r = await run(["logout"], { env: { HOME: home } });
  assert.equal(r.code, 0);
  assert.ok(!fs.existsSync(file));
  r = await run(["logout"], { env: { HOME: home } });
  assert.match(r.stdout, /No saved API key/);
});

test("login reads key from stdin when not a TTY", async () => {
  const home = fs.mkdtempSync(path.join(tmp, "home-"));
  const r = await run(["login", "--base-url", baseUrl], { env: { HOME: home }, input: GOOD_KEY + "\n" });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(home, ".extractivio"), "utf8").trim(), GOOD_KEY);
});

test("login warns when the API rejects the key", async () => {
  const home = fs.mkdtempSync(path.join(tmp, "home-"));
  const r = await run(["login", "--api-key", "ex_bad", "--base-url", baseUrl], { env: { HOME: home } });
  assert.equal(r.code, 0);
  assert.match(r.stderr, /rejected this key \(401\)/);
});

test("login with no key exits 1", async () => {
  const home = fs.mkdtempSync(path.join(tmp, "home-"));
  const r = await run(["login", "--base-url", baseUrl], { env: { HOME: home }, input: "" });
  assert.equal(r.code, 1);
  assert.ok(!fs.existsSync(path.join(home, ".extractivio")));
});
