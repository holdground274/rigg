import { scryptSync, timingSafeEqual } from "crypto";

function getRequiredEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function verifyCredentials(username: string, password: string) {
  const expectedUsername = getRequiredEnv("AUTH_USERNAME");
  const passwordHash = getRequiredEnv("AUTH_PASSWORD_HASH");

  if (username !== expectedUsername) {
    return false;
  }

  const [saltHex, hashHex] = passwordHash.split(":");
  if (!saltHex || !hashHex) {
    throw new Error("AUTH_PASSWORD_HASH must be in 'salt:hash' format");
  }

  const salt = Buffer.from(saltHex, "hex");
  const storedHash = Buffer.from(hashHex, "hex");
  const attemptedHash = scryptSync(password, salt, storedHash.length);

  if (storedHash.length !== attemptedHash.length) {
    return false;
  }

  return timingSafeEqual(storedHash, attemptedHash);
}
