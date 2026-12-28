import { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { authenticatedUser } from "@/lib/appwrite-server";

export async function getAuthenticatedUser(request: NextRequest) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  return match ? authenticatedUser(match[1]) : null;
}
export async function hasAuthenticatedUser(request: NextRequest): Promise<boolean> {
  return !!(await getAuthenticatedUser(request));
}
export function hasValidCronSecret(request: NextRequest): boolean {
  const configured = process.env.CRON_SECRET;
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!configured || !match) return false;
  const supplied = Buffer.from(match[1]), expected = Buffer.from(configured);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
