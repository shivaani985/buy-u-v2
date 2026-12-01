export interface MaskedSellerBankAccount {
  bankName: string;
  accountHolderName: string;
  accountNumberMasked: string;
  validationStatus: string;
  isActive: boolean;
  updatedAt: string;
  deactivatedAt?: string | null;
}

export type SellerBankViewState =
  | "unavailable"
  | "none"
  | "active"
  | "deactivated"
  | "re_registration_required";

/**
 * Classifies the authoritative seller payout account read result into a
 * distinct presentation state without collapsing errors or inactive statuses
 * into the generic "no account registered" empty state.
 */
export function resolveSellerBankViewState(
  account: MaskedSellerBankAccount | null,
  available: boolean
): SellerBankViewState {
  if (!available) return "unavailable";
  if (!account) return "none";

  const status = (account.validationStatus ?? "").toLowerCase();
  if (account.isActive && status === "validated") {
    return "active";
  }
  if (status === "re_registration_required") {
    return "re_registration_required";
  }
  if (status === "deactivated" || !account.isActive) {
    return "deactivated";
  }
  return "re_registration_required";
}
