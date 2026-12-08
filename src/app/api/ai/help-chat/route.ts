import { NextResponse } from "next/server";
import { acquireAiSlot, generateGeminiText } from "@/lib/ai/gemini";
import {
  buildHelpChatbotPrompt,
  type ChatUserRoleContext,
  type RewardsAvailabilitySnapshot,
} from "@/lib/ai/knowledge";
import { validateChatMessages } from "@/lib/ai/prompts";
import { getSessionSummary } from "@/lib/supabase/server";
import { getServerServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function readRewardsAvailability(): Promise<RewardsAvailabilitySnapshot> {
  const service = getServerServiceClient();
  if (!service) {
    return { known: false, pointsCapture: false, couponIssuance: false, discountedCheckout: false };
  }
  try {
    const { data, error } = await service.rpc("get_rewards_ops_health");
    const policy = !error && data && typeof data === "object"
      ? (data as { policy?: { points_capture?: boolean; coupon_issuance?: boolean; discounted_checkout?: boolean } }).policy
      : null;
    if (!policy) {
      return { known: false, pointsCapture: false, couponIssuance: false, discountedCheckout: false };
    }
    return {
      known: true,
      pointsCapture: Boolean(policy.points_capture),
      couponIssuance: Boolean(policy.coupon_issuance),
      discountedCheckout: Boolean(policy.discounted_checkout),
    };
  } catch {
    return { known: false, pointsCapture: false, couponIssuance: false, discountedCheckout: false };
  }
}

export async function POST(request: Request) {
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.isActiveMember || !session.profile?.id) {
    return NextResponse.json({ ok: false, error: "Active UMS member sign-in required." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = validateChatMessages(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.message }, { status: 400 });
  }

  const slot = acquireAiSlot(session.profile.id, "help_chatbot");
  if (!slot.ok) {
    return NextResponse.json({ ok: false, error: slot.message }, { status: slot.status });
  }

  try {
    const rawRole = (session.profile.university_role ?? "").toLowerCase();
    const userRole: ChatUserRoleContext =
      rawRole === "student" ? "student" : rawRole === "staff" ? "staff" : "unknown";
    const rewards = await readRewardsAvailability();
    const systemInstruction = buildHelpChatbotPrompt(rewards, userRole);
    const result = await generateGeminiText({
      feature: "help_chatbot",
      systemInstruction,
      contents: parsed.turns.map((t) => ({
        role: t.role === "assistant" ? "model" : "user",
        text: t.content,
      })),
      maxOutputTokens: 420,
      temperature: 0.4,
    });

    if (!result.ok) {
      const status = result.code === "rate_limited" ? 429 : result.code === "timeout" ? 504 : 503;
      return NextResponse.json({ ok: false, code: result.code, error: result.message }, { status });
    }

    return NextResponse.json({ ok: true, reply: result.text });
  } finally {
    slot.release();
  }
}
