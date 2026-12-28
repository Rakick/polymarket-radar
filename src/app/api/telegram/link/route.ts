import { NextRequest, NextResponse } from "next/server";
import { randomBytes, createHash } from "node:crypto";
import { getAuthenticatedUser } from "@/lib/api-auth";
import { DATABASE_ID, tablesDB } from "@/lib/appwrite-server";
export const dynamic = "force-dynamic";
const botUsername = "PLpolyMalertBot";
const digest = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const row = await tablesDB(request.headers.get("x-appwrite-key") || undefined).getRow({ databaseId: DATABASE_ID, tableId: "telegram_connections", rowId: user.$id });
    const data = row?.data ?? row;
    return NextResponse.json({ connected: !!data.enabled, username: data.telegram_username ?? null });
  } catch { return NextResponse.json({ connected: false, username: null }); }
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const code = randomBytes(24).toString("base64url"), codeHash = digest(code);
  try {
    await tablesDB(request.headers.get("x-appwrite-key") || undefined).createRow({
      databaseId: DATABASE_ID, tableId: "telegram_link_codes", rowId: codeHash,
      data: { user_id: user.$id, expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(), consumed_at: null, created_at: new Date().toISOString() }
    });
    return NextResponse.json({ url: "https://t.me/" + botUsername + "?start=" + code, expiresInMinutes: 10 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Impossible de créer le lien Telegram." }, { status: 500 });
  }
}
