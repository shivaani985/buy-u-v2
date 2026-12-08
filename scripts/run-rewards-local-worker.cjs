const fileModules = Promise.all([import("node:path"), import("node:fs")]);

async function log(result) {
  const [path, fs] = await fileModules;
  const logDirectory = path.join(process.env.LOCALAPPDATA, "Buy-U", "logs");
  fs.mkdirSync(logDirectory, { recursive: true });
  fs.appendFileSync(
    path.join(logDirectory, "rewards-worker.jsonl"),
    JSON.stringify({ at: new Date().toISOString(), ...result }) + "\n",
  );
}

async function run() {
  const [[path], { default: { loadEnvConfig } }] = await Promise.all([
    fileModules,
    import("@next/env"),
  ]);
  loadEnvConfig(path.resolve(__dirname, ".."), true, { info() {}, error() {} });

  const secret = process.env.REWARDS_WORKER_SECRET?.trim();
  const project = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  if (project.origin !== "https://duwwlcpdidrxkixvflag.supabase.co" || !secret || secret.length < 24) {
    throw new Error("Unexpected Buy-U project or missing worker credentials.");
  }
  const reconcile = process.env.BUYU_RF05_RESERVATIONS === "1";
  const tasks = ["points", "expiry", "health"];
  if (reconcile) tasks.push("reservations");
  const response = await fetch("http://localhost:3000/api/internal/rewards-worker", {
    method: "POST",
    redirect: "error",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify(reconcile ? { tasks, reservationsLimit: 1 } : { tasks }),
    signal: AbortSignal.timeout(60_000),
  });
  const result = await response.json();
  if (!response.ok || result.ok !== true || result.points?.status !== "ok" ||
      result.points.errors !== 0 || result.points.busy !== 0 ||
      result.expiry?.status !== "ok" || !result.health ||
      (reconcile && (!result.reservations || result.reservations.errors !== 0))) {
    throw new Error(`Rewards worker did not complete cleanly (HTTP ${response.status}).`);
  }
  await log({
    status: "ok",
    checkedAt: result.ranAt,
    pointsProcessed: result.points.processed,
    couponsExpired: result.expiry.expired_count,
    staleReservations: result.health.stale_reservations_over_24h,
    openLatePaymentReviews: result.health.unresolved_late_payment_reviews,
    ...(reconcile && { reservations: result.reservations }),
  });
}

run().catch(async (error) => {
  const message = error.cause?.code ?? error.message;
  try {
    await log({ status: "failed", message });
  } catch (logError) {
    console.error("Rewards worker could not write its log:", logError.code);
  }
  console.error(message);
  process.exitCode = 1;
});
