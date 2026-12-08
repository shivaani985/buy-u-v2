import { NextResponse } from "next/server";
import { acquireAiSlot, generateGeminiText } from "@/lib/ai/gemini";
import {
  buildListingDescriptionPrompt,
  validateListingDescriptionInput,
} from "@/lib/ai/prompts";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import { getSessionSummary } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const session = await getSessionSummary();
  if (!session.isAuthenticated || !session.profile?.id) {
    return NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401 });
  }
  const eligibility = evaluateSellerEligibility(session);
  if (!eligibility.eligible) {
    return NextResponse.json(
      { ok: false, error: "Only active verified UMS student sellers can use the AI Listing Assistant." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = validateListingDescriptionInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.message }, { status: 400 });
  }

  const slot = acquireAiSlot(session.profile.id, "listing_description");
  if (!slot.ok) {
    return NextResponse.json({ ok: false, error: slot.message }, { status: slot.status });
  }

  try {
    const { systemInstruction, userPrompt } = buildListingDescriptionPrompt(parsed.data);
    const result = await generateGeminiText({
      feature: "listing_description",
      systemInstruction,
      contents: [{ role: "user", text: userPrompt }],
      maxOutputTokens: 320,
      temperature: 0.45,
    });

    if (!result.ok) {
      const status = result.code === "rate_limited" ? 429 : result.code === "timeout" ? 504 : 503;
      return NextResponse.json({ ok: false, code: result.code, error: result.message }, { status });
    }

    const description = result.text.replace(/^["'`]+|["'`]+$/g, "").trim().slice(0, 1200);
    return NextResponse.json({ ok: true, description });
  } finally {
    slot.release();
  }
}
