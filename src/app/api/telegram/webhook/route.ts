import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { DATABASE_ID, tablesDB } from "@/lib/appwrite-server";
export const dynamic = "force-dynamic";
const digest = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
async function sendTelegram(chatId: number, text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })
  });
  if (!response.ok) throw new Error("Telegram API returned " + response.status);
}
export async function POST(request: NextRequest) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const supplied = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!secret || !safeEqual(secret, supplied)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let update: any;
  try { update = await request.json(); } catch { return NextResponse.json({ ok: true }); }
  const message = update?.message, text = String(message?.text ?? ""), chatId = Number(message?.chat?.id);
  if (!Number.isSafeInteger(chatId) || !text.startsWith("/start ")) return NextResponse.json({ ok: true });
  const code = text.slice(7).trim();
  if (!/^[A-Za-z0-9_-]{24,80}$/.test(code)) return NextResponse.json({ ok: true });
  const db = tablesDB(request.headers.get("x-appwrite-key") || undefined), codeHash = digest(code);
  let link: any;
  try { link = await db.getRow({ databaseId: DATABASE_ID, tableId: "telegram_link_codes", rowId: codeHash }); } catch {}
  const linkData = link?.data ?? link;
  if (!link || linkData.consumed_at || Date.parse(linkData.expires_at) <= Date.now()) {
    await sendTelegram(chatId, "Lien de connexion invalide ou expiré. Retournez dans Polymarket Radar pour en générer un nouveau.");
    return NextResponse.json({ ok: true });
  }
  const username = typeof message.from?.username === "string" ? message.from.username : null;
  try {
    const data = { user_id: linkData.user_id, chat_id: chatId, telegram_username: username, enabled: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    try { await db.updateRow({ databaseId: DATABASE_ID, tableId: "telegram_connections", rowId: linkData.user_id, data }); }
    catch { await db.createRow({ databaseId: DATABASE_ID, tableId: "telegram_connections", rowId: linkData.user_id, data }); }
    await db.updateRow({ databaseId: DATABASE_ID, tableId: "telegram_link_codes", rowId: codeHash, data: { consumed_at: new Date().toISOString() } });
    await sendTelegram(chatId, "Polymarket Radar est connecté. Vous recevrez les notifications lorsque les critères de détection seront validés.");
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Telegram linking failed", error);
    return NextResponse.json({ error: "connection_failed" }, { status: 500 });
  }
}
