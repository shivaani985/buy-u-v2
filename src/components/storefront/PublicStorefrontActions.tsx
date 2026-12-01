"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Ban, CheckCircle2, Flag } from "lucide-react";
import { toggleMemberBlockAction } from "@/app/marketplace-actions";
import { MemberBlockDialog } from "@/components/shared/MemberBlockDialog";
import { ReportDialog } from "@/components/shared/ReportDialog";

export function PublicStorefrontActions({
  sellerId,
  sellerName,
  initialBlocked,
  canInteract,
}: {
  sellerId: string;
  sellerName: string;
  initialBlocked: boolean;
  canInteract: boolean;
}) {
  const router = useRouter();
  const [blocked, setBlocked] = useState(initialBlocked);
  const [showReport, setShowReport] = useState(false);
  const [showBlockDialog, setShowBlockDialog] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  if (!canInteract) return null;

  async function handleConfirmBlockToggle() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setBlockBusy(true);
    setBlockError(null);
    setFeedback(null);
    const nextBlocked = !blocked;
    try {
      const result = await toggleMemberBlockAction({
        targetUserId: sellerId,
        block: nextBlocked,
      });
      if (!result.ok) {
        setBlockError(result.message);
        return;
      }
      setBlocked(nextBlocked);
      setShowBlockDialog(false);
      setFeedback({ ok: true, text: result.message });
      router.refresh();
    } catch {
      setBlockError("Could not complete this action. Please try again.");
    } finally {
      pendingRef.current = false;
      setBlockBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setFeedback(null);
            setShowReport(true);
          }}
          disabled={blockBusy}
          className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E0EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A4656] transition-colors hover:border-[#B42318] hover:text-[#B42318] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50"
        >
          <Flag className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Report Seller</span>
        </button>
        <button
          type="button"
          disabled={blockBusy}
          onClick={() => {
            setBlockError(null);
            setShowBlockDialog(true);
          }}
          className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E2A84] disabled:opacity-50 ${
            blocked
              ? "border-[#B8E3E4] bg-[#DDF5F2] text-[#008386] hover:border-[#008386]"
              : "border-[#F9C6C2] bg-white text-[#B42318] hover:bg-[#FEF2F2]"
          }`}
        >
          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{blocked ? "Unblock Member" : "Block Seller"}</span>
        </button>
      </div>

      {feedback ? (
        <p
          role={feedback.ok ? "status" : "alert"}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
            feedback.ok
              ? "border-[#B8E3E4] bg-[#ECFDF3] text-[#027A48]"
              : "border-[#F9C6C2] bg-[#FEF2F2] text-[#B42318]"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </p>
      ) : null}

      <ReportDialog
        open={showReport}
        targetKind="user"
        targetId={sellerId}
        targetLabel={sellerName}
        onClose={() => setShowReport(false)}
      />

      <MemberBlockDialog
        open={showBlockDialog}
        mode={blocked ? "unblock" : "block"}
        memberName={sellerName}
        busy={blockBusy}
        error={blockError}
        onCancel={() => {
          if (!blockBusy) setShowBlockDialog(false);
        }}
        onConfirm={handleConfirmBlockToggle}
      />
    </div>
  );
}
