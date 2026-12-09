import { useRef, useState, type FormEvent } from "react";
import type { SellerActionState } from "@/app/seller/actions";
import { LISTING_TITLE_ERROR, normalizeListingTitle } from "@/lib/seller/listing-title";

const INITIAL_STATE: SellerActionState = { status: "idle" };

export function useListingSubmission(
  action: (state: SellerActionState, data: FormData) => Promise<SellerActionState>,
  lockAfterSuccess = false,
) {
  const [state, setState] = useState(INITIAL_STATE);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>, prepare: (data: FormData) => void | Promise<void>) {
    // A returned validation error still triggers React's automatic reset with a form action.
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setState(INITIAL_STATE);

    let keepLocked = false;
    try {
      const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
      if (normalizeListingTitle(String(data.get("title") ?? "")) === null) {
        setState({ status: "error", message: LISTING_TITLE_ERROR });
        return;
      }
      await prepare(data);
      const result = await action(state, data);
      keepLocked = lockAfterSuccess && result.status === "success";
      setState(result);
    } catch {
      setState({ status: "error", message: "The listing could not be saved. Check your connection and try again." });
    } finally {
      submitting.current = keepLocked;
      setPending(false);
    }
  }

  function resetSubmission() {
    submitting.current = false;
    setState(INITIAL_STATE);
  }

  return { state, pending, submit, resetSubmission };
}
