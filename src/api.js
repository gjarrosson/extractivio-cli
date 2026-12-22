import { SIGNUP_URL } from "./config.js";

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, exitCode = 2 } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.exitCode = exitCode;
  }
}

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
    this.exitCode = 1;
  }
}

export const USER_AGENT = "extractivio-cli/0.1.0";

async function request(url, init) {
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    const cause = err && err.cause && err.cause.message ? `: ${err.cause.message}` : "";
    throw new ApiError(`Network error: could not reach ${new URL(url).origin}${cause}`, { exitCode: 2 });
  }
  return res;
}

async function readError(res) {
  let code = null;
  let message = null;
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text);
    if (body && body.error) {
      if (typeof body.error === "object") {
        code = body.error.code ?? null;
        message = body.error.message ?? null;
      } else if (typeof body.error === "string") {
        message = body.error;
      }
    } else if (body && typeof body.message === "string") {
      message = body.message;
    }
  } catch {
    if (text && text.length < 300 && !/^\s*</.test(text)) message = text.trim();
  }
  return { code, message };
}

/** Turn an HTTP error response into a readable message. */
export function describeError(status, code, message, headers) {
  const detail = message ? ` ${message}` : "";
  switch (status) {
    case 400:
      return `Bad request (400${code ? ` ${code}` : ""}).${detail || " Check that the file is a PDF and the options are valid."}`;
    case 401:
      return `Unauthorized (401${code ? ` ${code}` : ""}): the API key is missing, invalid or revoked.${detail}\nGet a free API key (30 API pages/month, JSON and CSV) at ${SIGNUP_URL}`;
    case 403:
      if (code === "format_unavailable") {
        return `Format unavailable (403 format_unavailable): this output format is not included in your plan.${detail}\nThe Free plan includes JSON and CSV. Use --format json or --format csv.`;
      }
      return `Forbidden (403${code ? ` ${code}` : ""}).${detail}`;
    case 413:
      return `File too large (413${code ? ` ${code}` : ""}): the maximum file size is 15 MB.${detail}`;
    case 422:
      if (code === "scanned_pdf") {
        return `Scanned PDF (422 scanned_pdf): scanned PDFs without a text layer aren't supported. Use a text-based PDF downloaded from your bank.${detail ? "\n" + message : ""}`;
      }
      if (code === "unreadable_pdf") {
        return `Unreadable PDF (422 unreadable_pdf): the PDF could not be read.${detail ? "\n" + message : ""}`;
      }
      return `Could not process the PDF (422${code ? ` ${code}` : ""}).${detail}`;
    case 429: {
      const retry = headers && headers.get ? headers.get("retry-after") : null;
      const retryText = retry ? " Retry after " + retry + " second(s)." : "";
      if (code === "quota_exceeded") {
        return `Quota exceeded (429 quota_exceeded): your monthly page allowance is used up.${detail}${retryText}\nCheck usage with: extractivio usage`;
      }
      if (code === "rate_limited") {
        return `Rate limited (429 rate_limited): too many requests (limit 60 per minute).${detail}${retryText}`;
      }
      return `Too many requests (429${code ? ` ${code}` : ""}).${detail}${retryText}`;
    }
    default:
      return `API error (HTTP ${status}${code ? ` ${code}` : ""}).${detail}`;
  }
}

async function ensureOk(res) {
  if (res.ok) return;
  const { code, message } = await readError(res);
  throw new ApiError(describeError(res.status, code, message, res.headers), {
    status: res.status,
    code,
    exitCode: res.status === 401 ? 3 : 2,
  });
}

function authHeaders(apiKey) {
  return { Authorization: `Bearer ${apiKey}`, "User-Agent": USER_AGENT, Accept: "*/*" };
}

/**
 * POST /api/v1/convert.
 * input: { kind: "file", bytes: Buffer|Uint8Array, filename } | { kind: "url", url }
 */
export async function convert({ baseUrl, apiKey, input, format, dateOrder, bank, store }) {
  const params = new URLSearchParams();
  if (format) params.set("format", format);
  if (dateOrder) params.set("date_order", dateOrder);
  if (bank) params.set("bank", bank);
  if (store) params.set("store", "true");
  const qs = params.toString();
  const url = `${baseUrl}/api/v1/convert${qs ? `?${qs}` : ""}`;

  const headers = authHeaders(apiKey);
  let body;
  if (input.kind === "url") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ file_url: input.url });
  } else {
    const form = new FormData();
    form.append("file", new Blob([input.bytes], { type: "application/pdf" }), input.filename);
    body = form; // fetch sets multipart/form-data with the boundary
  }
  const res = await request(url, { method: "POST", headers, body });
  await ensureOk(res);
  const text = await res.text();
  return {
    text,
    contentType: res.headers.get("content-type") || "",
    contentDisposition: res.headers.get("content-disposition") || "",
    pages: res.headers.get("x-pages"),
    pagesUsed: res.headers.get("x-pages-used"),
    pagesIncluded: res.headers.get("x-pages-included"),
  };
}

export async function getUsage({ baseUrl, apiKey }) {
  const res = await request(`${baseUrl}/api/v1/usage`, { method: "GET", headers: authHeaders(apiKey) });
  await ensureOk(res);
  return res.json();
}

export async function listConversions({ baseUrl, apiKey, limit, since, summary }) {
  const params = new URLSearchParams();
  if (limit != null) params.set("limit", String(limit));
  if (since) params.set("since", since);
  if (summary) params.set("summary", "true");
  const qs = params.toString();
  const res = await request(`${baseUrl}/api/v1/conversions${qs ? `?${qs}` : ""}`, { method: "GET", headers: authHeaders(apiKey) });
  await ensureOk(res);
  return res.json();
}
