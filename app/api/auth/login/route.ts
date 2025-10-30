import { NextRequest, NextResponse } from "next/server";

import { verifyCredentials } from "@/lib/auth";
import {
  createSessionToken,
  getSessionCookieMaxAge,
  getSessionCookieName,
} from "@/lib/session";

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload" },
      { status: 400 },
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    typeof (body as { username?: unknown }).username !== "string" ||
    typeof (body as { password?: unknown }).password !== "string"
  ) {
    return NextResponse.json(
      { error: "Username and password are required" },
      { status: 400 },
    );
  }

  const { username, password } = body as { username: string; password: string };

  const isValid = verifyCredentials(username, password);

  if (!isValid) {
    return NextResponse.json(
      { error: "Invalid username or password" },
      { status: 401 },
    );
  }

  const sessionToken = await createSessionToken(username);
  const response = NextResponse.json({ success: true });

  response.cookies.set({
    name: getSessionCookieName(),
    value: sessionToken,
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: getSessionCookieMaxAge(),
  });

  return response;
}
