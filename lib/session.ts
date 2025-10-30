const SESSION_COOKIE_NAME = "rig_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

const encoder = new TextEncoder();
const decoder = new TextDecoder();
type RuntimeGlobal = typeof globalThis & {
  Buffer?: typeof Buffer;
};
const runtime = globalThis as RuntimeGlobal;

let cachedKeySecret: string | null = null;
let cachedKey: Promise<CryptoKey> | null = null;

function getRequiredEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function base64Encode(bytes: Uint8Array) {
  if (typeof globalThis.btoa === "function") {
    let binary = "";
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return globalThis.btoa(binary);
  }

  if (typeof runtime.Buffer !== "undefined") {
    return runtime.Buffer.from(bytes).toString("base64");
  }

  throw new Error("No available base64 encoder in this runtime");
}

function base64Decode(base64: string) {
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  if (typeof runtime.Buffer !== "undefined") {
    return new Uint8Array(runtime.Buffer.from(base64, "base64"));
  }

  throw new Error("No available base64 decoder in this runtime");
}

function base64UrlEncode(data: Uint8Array | string) {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return base64Encode(bytes)
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(data: string) {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(pad);
  return base64Decode(padded);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) {
    return false;
  }

  let result = 0;
  for (let index = 0; index < a.length; index += 1) {
    result |= a[index] ^ b[index];
  }
  return result === 0;
}

async function getSigningKey(secret: string) {
  if (cachedKey && cachedKeySecret === secret) {
    return cachedKey;
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle API is not available in this runtime");
  }

  cachedKeySecret = secret;
  cachedKey = subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  return cachedKey;
}

export async function createSessionToken(username: string) {
  const secret = getRequiredEnv("SESSION_SECRET");
  const key = await getSigningKey(secret);

  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    sub: username,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const data = encoder.encode(`${encodedHeader}.${encodedPayload}`);

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle API is not available in this runtime");
  }

  const signatureBuffer = await subtle.sign("HMAC", key, data);
  const signature = base64UrlEncode(new Uint8Array(signatureBuffer));

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

export async function verifySessionToken(token: string) {
  const secret = getRequiredEnv("SESSION_SECRET");
  const [encodedHeader, encodedPayload, encodedSignature] = token.split(".");

  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    return null;
  }

  let header: unknown;
  let payload: { sub?: unknown; exp?: unknown };

  try {
    header = JSON.parse(decoder.decode(base64UrlDecode(encodedHeader)));
  } catch {
    return null;
  }

  if (
    !header ||
    typeof header !== "object" ||
    (header as { alg?: unknown }).alg !== "HS256"
  ) {
    return null;
  }

  try {
    payload = JSON.parse(decoder.decode(base64UrlDecode(encodedPayload)));
  } catch {
    return null;
  }

  if (
    typeof payload.sub !== "string" ||
    typeof payload.exp !== "number" ||
    payload.exp * 1000 < Date.now()
  ) {
    return null;
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle API is not available in this runtime");
  }

  const key = await getSigningKey(secret);
  const data = encoder.encode(`${encodedHeader}.${encodedPayload}`);
  const signatureBytes = base64UrlDecode(encodedSignature);

  const expectedSignatureBuffer = await subtle.sign("HMAC", key, data);
  const expectedSignature = new Uint8Array(expectedSignatureBuffer);

  if (!constantTimeEqual(expectedSignature, signatureBytes)) {
    return null;
  }

  return { username: payload.sub };
}

export function getSessionCookieName() {
  return SESSION_COOKIE_NAME;
}

export function getSessionCookieMaxAge() {
  return SESSION_TTL_SECONDS;
}
