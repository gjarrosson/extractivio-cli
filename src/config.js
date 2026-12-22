import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_BASE_URL = "https://www.extractivio.com";
export const SIGNUP_URL = "https://www.extractivio.com/signup?next=/account";

export function homeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

export function keyFilePath(env = process.env) {
  return path.join(homeDir(env), ".extractivio");
}

/** Parse ~/.extractivio: either a plain key or JSON {"apiKey": "..."}. */
export function parseKeyFile(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed);
      const k = obj.apiKey ?? obj.api_key ?? obj.key;
      return typeof k === "string" && k.trim() ? k.trim() : null;
    } catch {
      return null;
    }
  }
  return trimmed.split(/\r?\n/)[0].trim() || null;
}

export function readStoredKey(env = process.env) {
  try {
    return parseKeyFile(fs.readFileSync(keyFilePath(env), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Key lookup order: --api-key > EXTRACTIVIO_API_KEY env > ~/.extractivio.
 * Returns { key, source } where source is "flag" | "env" | "file" | null.
 */
export function resolveApiKey(flagKey, env = process.env) {
  if (typeof flagKey === "string" && flagKey.trim()) return { key: flagKey.trim(), source: "flag" };
  if (env.EXTRACTIVIO_API_KEY && env.EXTRACTIVIO_API_KEY.trim()) return { key: env.EXTRACTIVIO_API_KEY.trim(), source: "env" };
  const stored = readStoredKey(env);
  if (stored) return { key: stored, source: "file" };
  return { key: null, source: null };
}

export function saveKey(key, env = process.env) {
  const file = keyFilePath(env);
  fs.writeFileSync(file, key.trim() + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

export function deleteKey(env = process.env) {
  const file = keyFilePath(env);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    return true;
  }
  return false;
}

export function resolveBaseUrl(flagUrl, env = process.env) {
  const raw = (flagUrl || env.EXTRACTIVIO_BASE_URL || DEFAULT_BASE_URL).trim();
  return raw.replace(/\/+$/, "");
}
