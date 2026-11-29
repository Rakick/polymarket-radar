import { NextRequest, NextResponse } from "next/server";
import { hasValidCronSecret } from "@/lib/api-auth";

export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  if (!hasValidCronSecret(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ error: "Le scanner est planifié directement dans Appwrite Functions." }, { status: 410 });
}
