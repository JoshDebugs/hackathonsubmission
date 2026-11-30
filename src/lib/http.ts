import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSession } from "./bank";

export const COOKIE = "bv_session";

export async function currentSession() {
  const c = await cookies();
  return getSession(c.get(COOKIE)?.value);
}

export const unauthorized = () => NextResponse.json({ error: "Not logged in" }, { status: 401 });
