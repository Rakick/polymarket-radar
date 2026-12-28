import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase";
import { getAuthenticatedUser } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return NextResponse.json({ error: "Session expirée. Reconnectez-vous." }, { status: 401 });

  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return NextResponse.json({ error: "Le bot Telegram n'est pas configuré côté serveur." }, { status: 503 });

  const { data: connection, error } = await adminClient()
    .from("telegram_connections")
    .select("chat_id,enabled")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: "Impossible de vérifier la connexion Telegram." }, { status: 500 });
  if (!connection?.enabled || !connection.chat_id) {
    return NextResponse.json({ error: "Telegram n'est pas connecté. Connectez d'abord votre compte." }, { status: 400 });
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: connection.chat_id,
        text: "🧪 Test Polymarket Radar : la connexion Telegram fonctionne. Vous pouvez recevoir les notifications.",
        disable_web_page_preview: true,
      }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true) {
      console.error("[api/telegram/test] Telegram rejected test message", { status: response.status, description: result?.description });
      return NextResponse.json({ error: "Telegram n'a pas accepté le message de test. Vérifiez que le bot est toujours accessible." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, message: "Message de test envoyé. Vérifiez votre conversation Telegram avec le bot." });
  } catch (error) {
    console.error("[api/telegram/test] Failed to send test message", error);
    return NextResponse.json({ error: "Impossible de joindre Telegram pour le moment." }, { status: 502 });
  }
}
