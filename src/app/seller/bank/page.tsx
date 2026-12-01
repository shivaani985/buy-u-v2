import type { Metadata } from "next";
import { SellerBankClient } from "@/components/seller/SellerBankClient";
import { SellerGate } from "@/components/seller/SellerGate";
import type { MaskedSellerBankAccount } from "@/lib/financials/bank-view";
import { evaluateSellerEligibility } from "@/lib/seller/validation";
import {
  createSupabaseServerClient,
  getSessionSummary,
} from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Bank Account",
  description: "Manage your registered payout account for seller withdrawals.",
};

export const dynamic = "force-dynamic";

export default async function SellerBankPage() {
  const session = await getSessionSummary();
  const eligibility = evaluateSellerEligibility(session);

  if (!eligibility.eligible) {
    return <SellerGate eligibility={eligibility} nextPath="/seller/bank" />;
  }

  const supabase = await createSupabaseServerClient();
  let accountAvailable = false;
  let account: MaskedSellerBankAccount | null = null;

  if (supabase && session.profile?.id) {
    // Strictly select masked non-sensitive columns ONLY
    const { data, error } = await supabase
      .from("seller_payout_accounts")
      .select(
        "bank_name,account_holder_name,account_number_masked,validation_status,is_active,deactivated_at,updated_at"
      )
      .eq("seller_id", session.profile.id)
      .maybeSingle();

    if (!error) {
      accountAvailable = true;
      const row = data as {
        bank_name: string;
        account_holder_name: string;
        account_number_masked: string | null;
        validation_status: string | null;
        is_active: boolean | null;
        deactivated_at: string | null;
        updated_at: string;
      } | null;

      if (row) {
        const status = row.validation_status || "re_registration_required";
        account = {
          bankName: row.bank_name,
          accountHolderName: row.account_holder_name,
          accountNumberMasked: row.account_number_masked || "****",
          validationStatus: status,
          isActive: row.is_active === true && status === "validated",
          deactivatedAt: row.deactivated_at ?? null,
          updatedAt: row.updated_at,
        };
      }
    }
  }

  return (
    <SellerBankClient account={account} accountAvailable={accountAvailable} />
  );
}
