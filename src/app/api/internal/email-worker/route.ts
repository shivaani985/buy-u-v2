import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createGmailTransport } from "@/lib/email/gmail";
import { processEmailBatch } from "@/lib/email/worker";
import { getServerServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const secret = process.env.BUYU_EMAIL_WORKER_SECRET?.trim() ?? "";
  if (secret.length < 24) {
    return NextResponse.json({ ok: false, stage: "configuration" }, { status: 503 });
  }

  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const provided = Buffer.from(header);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const smtp = createGmailTransport();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!smtp || !siteUrl) {
    return NextResponse.json({ ok: false, stage: "configuration" }, { status: 503 });
  }

  try {
    await smtp.verify();
  } catch {
    return NextResponse.json({ ok: false, stage: "smtp" }, { status: 503 });
  }

  if (new URL(request.url).searchParams.get("probe") === "1") {
    return NextResponse.json({ ok: true, smtpReady: true });
  }

  const service = getServerServiceClient();
  if (!service) {
    return NextResponse.json({ ok: false, stage: "configuration" }, { status: 503 });
  }

  try {
    const { data: enabled, error } = await service.rpc("renew_transactional_email_readiness");
    if (error) throw error;
    if (enabled !== true) return NextResponse.json({ ok: true, captureEnabled: false });

    const result = await processEmailBatch(service, siteUrl, smtp.send);
    const ok = result.failed === 0 && result.unacknowledged === 0;
    return NextResponse.json({ ok, ...result }, { status: ok ? 200 : 207 });
  } catch {
    return NextResponse.json({ ok: false, stage: "queue" }, { status: 503 });
  }
}
