import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runRewardsWorkersCycle, type RewardsWorkerTask } from "@/lib/rewards-workers";

export const dynamic = "force-dynamic";

const ALLOWED_TASKS = new Set<RewardsWorkerTask>(["points", "expiry", "reservations", "health"]);

function isAuthorizedWorkerRequest(request: Request): { ok: boolean; configured: boolean } {
  const secret = process.env.REWARDS_WORKER_SECRET?.trim() ?? "";
  if (!secret || secret.length < 24) {
    return { ok: false, configured: false };
  }
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return { ok: false, configured: true };
  }
  const provided = auth.slice(7).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  if (a.length !== b.length) {
    return { ok: false, configured: true };
  }
  return { ok: timingSafeEqual(a, b), configured: true };
}

export async function POST(request: Request) {
  const auth = isAuthorizedWorkerRequest(request);
  if (!auth.configured) {
    return NextResponse.json({ ok: false, error: "Rewards worker endpoint is not configured." }, { status: 503 });
  }
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    tasks?: unknown;
    pointsLimit?: unknown;
    expiryLimit?: unknown;
    reservationsLimit?: unknown;
  };
  const requestedTasks = Array.isArray(body.tasks)
    ? body.tasks.filter((t): t is RewardsWorkerTask => typeof t === "string" && ALLOWED_TASKS.has(t as RewardsWorkerTask))
    : undefined;

  const report = await runRewardsWorkersCycle({
    tasks: requestedTasks,
    pointsLimit: typeof body.pointsLimit === "number" ? body.pointsLimit : undefined,
    expiryLimit: typeof body.expiryLimit === "number" ? body.expiryLimit : undefined,
    reservationsLimit: typeof body.reservationsLimit === "number" ? body.reservationsLimit : undefined,
  });

  return NextResponse.json(report, { status: report.ok ? 200 : 207 });
}
