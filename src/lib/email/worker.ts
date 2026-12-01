import type { SupabaseClient } from "@supabase/supabase-js";
import { renderEmail, type EmailEvent } from "./templates.ts";

export type ClaimedEmail = EmailEvent & { event_key: string; recipient: string; lease: string };
export type EmailTransport = (
  message: ReturnType<typeof renderEmail> & { to: string; idempotencyKey: string },
) => Promise<void>;

/** Run from a trusted server process with an injected transport. */
export async function processEmailBatch(
  service: Pick<SupabaseClient, "rpc">, siteUrl: string, send: EmailTransport,
) {
  if (typeof window !== "undefined") throw new Error("Email delivery requires a server.");
  const { data, error } = await service.rpc("claim_transactional_emails");
  if (error) throw new Error("Unable to claim transactional emails.");

  const results = await Promise.allSettled((data as ClaimedEmail[]).map(async (job) => {
    let sent = false;
    try {
      await send({ ...renderEmail(job, siteUrl), to: job.recipient, idempotencyKey: job.event_key });
      sent = true;
    } catch {
      // Record failure without storing transport errors that could contain recipient data.
    }
    const finished = await service.rpc("finish_transactional_email", {
      p_key: job.event_key, p_lease: job.lease, p_sent: sent,
    });
    if (finished.error || finished.data !== true) throw new Error("Email attempt could not be acknowledged.");
    return sent;
  }));

  return {
    sent: results.filter((result) => result.status === "fulfilled" && result.value).length,
    failed: results.filter((result) => result.status === "fulfilled" && !result.value).length,
    unacknowledged: results.filter((result) => result.status === "rejected").length,
  };
}
