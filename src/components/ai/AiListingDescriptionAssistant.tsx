"use client";

import { useRef, useState } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import type { AiLanguage } from "@/lib/ai/prompts";

export interface AiListingDescriptionAssistantProps {
  listingType: "preloved" | "business" | "food" | "service";
  getContext: () => {
    title: string;
    categoryName?: string;
    condition?: string;
    existingDescription: string;
    foodMode?: string;
    serviceMode?: string;
  };
  onUseDescription: (text: string) => void;
}

// UI: AI LISTING DESCRIPTION ASSISTANT — Gemini-powered listing description generator on /sell & /sell/[id]
export function AiListingDescriptionAssistant({
  listingType,
  getContext,
  onUseDescription,
}: AiListingDescriptionAssistantProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"generate" | "improve">("generate");
  const [language, setLanguage] = useState<AiLanguage>("en");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  function handleModeChange(nextMode: "generate" | "improve") {
    if (nextMode === mode) return;
    requestIdRef.current += 1;
    setMode(nextMode);
    setBusy(false);
    setPreview("");
    setError(null);
  }

  function handleLanguageChange(nextLanguage: AiLanguage) {
    if (nextLanguage === language) return;
    requestIdRef.current += 1;
    setLanguage(nextLanguage);
    setBusy(false);
    setPreview("");
    setError(null);
  }

  async function runGeneration(selectedMode: "generate" | "improve" = mode) {
    if (busy) return;
    setError(null);
    const ctx = getContext();
    if (selectedMode === "generate" && ctx.title.trim().length < 3 && ctx.existingDescription.trim().length < 8) {
      setError("Enter a listing title (3+ characters) or brief notes first so AI has accurate facts to write from.");
      return;
    }
    if (selectedMode === "improve" && ctx.existingDescription.trim().length < 8) {
      setError("Write a short draft in the Description box first (8+ characters) to improve it.");
      return;
    }

    const reqId = ++requestIdRef.current;
    setBusy(true);
    try {
      const res = await fetch("/api/ai/listing-description", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: selectedMode,
          language,
          listingType,
          ...ctx,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        error?: string;
      };
      if (reqId !== requestIdRef.current) return;
      if (!res.ok || !data.ok || !data.description) {
        setError(data.error ?? "Could not generate description right now. You can continue writing manually.");
        return;
      }
      setPreview(data.description);
    } catch {
      if (reqId !== requestIdRef.current) return;
      setError("Network error while contacting AI Assist. Your current description is unchanged.");
    } finally {
      if (reqId === requestIdRef.current) {
        setBusy(false);
      }
    }
  }

  function handleClose() {
    requestIdRef.current += 1;
    setOpen(false);
    setBusy(false);
    setError(null);
    setPreview("");
  }

  function handleUse() {
    if (!preview.trim()) return;
    onUseDescription(preview.trim());
    handleClose();
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => !prev);
          setError(null);
        }}
        aria-expanded={open}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#DDD2EE] bg-[#F3EEF9] px-2.5 py-1 text-xs font-semibold text-[#4E2A84] transition-colors hover:border-[#4E2A84] hover:bg-[#EAE1F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84]"
      >
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Write with AI</span>
      </button>

      {open ? (
        <div
          role="region"
          aria-label="AI Listing Description Assistant"
          className="rounded-2xl border border-[#E5E5EA] bg-[#FAFAFC] p-3.5 shadow-[0_2px_10px_rgba(29,29,31,0.05)] sm:p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1D1D1F]">
                <Sparkles className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
                AI Listing Description Assistant
              </p>
              <p className="mt-0.5 text-[11px] text-[#6E6E73]">
                Uses only the details you entered. Review before applying — never auto-saved.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close AI assistant"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#6E6E73] hover:bg-[#EFEFF4] hover:text-[#1D1D1F]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#E5E5EA] bg-white p-0.5 text-xs" role="group" aria-label="Generation mode">
              <button
                type="button"
                onClick={() => handleModeChange("generate")}
                aria-pressed={mode === "generate"}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  mode === "generate" ? "bg-[#4E2A84] text-white" : "text-[#4A4656] hover:text-[#1D1D1F]"
                }`}
              >
                Generate Description
              </button>
              <button
                type="button"
                onClick={() => handleModeChange("improve")}
                aria-pressed={mode === "improve"}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  mode === "improve" ? "bg-[#4E2A84] text-white" : "text-[#4A4656] hover:text-[#1D1D1F]"
                }`}
              >
                Improve Description
              </button>
            </div>

            <div className="inline-flex rounded-xl border border-[#E5E5EA] bg-white p-0.5 text-xs" role="group" aria-label="Output language">
              <button
                type="button"
                onClick={() => handleLanguageChange("en")}
                aria-pressed={language === "en"}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  language === "en" ? "bg-[#1D70B8] text-white" : "text-[#4A4656] hover:text-[#1D1D1F]"
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => handleLanguageChange("ms")}
                aria-pressed={language === "ms"}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  language === "ms" ? "bg-[#1D70B8] text-white" : "text-[#4A4656] hover:text-[#1D1D1F]"
                }`}
              >
                Bahasa Melayu
              </button>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => void runGeneration(mode)}
              className="ml-auto inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-[#4E2A84] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3A1E66] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{busy ? "Generating…" : mode === "improve" ? "Improve Description" : "Generate Description"}</span>
            </button>
          </div>

          {error ? (
            <div role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-[#F5C2C0] bg-[#FFF8F8] p-2.5 text-xs text-[#B42318]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          {preview ? (
            <div className="mt-3 space-y-2.5">
              <div className="rounded-xl border border-[#E5E5EA] bg-white p-3 text-xs leading-relaxed text-[#1D1D1F] whitespace-pre-wrap">
                {preview}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleUse}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-[#00A3A6] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#008386]"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Use Description</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runGeneration(mode)}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-[#E5E5EA] bg-white px-3 py-1.5 text-xs font-semibold text-[#1D1D1F] hover:border-[#4E2A84] hover:text-[#4E2A84] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Regenerate</span>
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="inline-flex min-h-8 items-center rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#6E6E73] hover:text-[#1D1D1F]"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
