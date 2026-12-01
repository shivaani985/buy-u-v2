import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateBankAccountInput } from "../src/lib/financials/bank.ts";
import { resolveSellerBankViewState } from "../src/lib/financials/bank-view.ts";

const baseAccount = {
  bankName: "Maybank",
  accountHolderName: "Test Seller",
  accountNumberMasked: "****1234",
  validationStatus: "validated",
  isActive: true,
  updatedAt: "2026-11-28T03:00:00Z",
};

test("SH08 state classification preserves unavailable, empty, active, deactivated, and re_registration_required", () => {
  assert.equal(resolveSellerBankViewState(null, false), "unavailable");
  assert.equal(resolveSellerBankViewState(baseAccount, false), "unavailable");
  assert.equal(resolveSellerBankViewState(null, true), "none");
  assert.equal(resolveSellerBankViewState(baseAccount, true), "active");
  assert.equal(
    resolveSellerBankViewState(
      { ...baseAccount, isActive: false, validationStatus: "deactivated" },
      true
    ),
    "deactivated"
  );
  assert.equal(
    resolveSellerBankViewState(
      { ...baseAccount, isActive: false, validationStatus: "re_registration_required" },
      true
    ),
    "re_registration_required"
  );
  // Active flag without validated status must NOT be treated as active
  assert.equal(
    resolveSellerBankViewState(
      { ...baseAccount, isActive: true, validationStatus: "re_registration_required" },
      true
    ),
    "re_registration_required"
  );
});

test("SH08 bank input validator enforces Malaysian bank list, holder name, 8-18 digits, and confirmation match", () => {
  const ok = validateBankAccountInput({
    bankName: "CIMB Bank",
    accountHolderName: "Aina Binti Ahmad",
    accountNumber: "162012345678",
    confirmAccountNumber: "162012345678",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.masked, "****5678");
    assert.equal(ok.last4, "5678");
  }

  assert.equal(
    validateBankAccountInput({
      bankName: "Unsupported Bank",
      accountHolderName: "Aina Ahmad",
      accountNumber: "12345678",
      confirmAccountNumber: "12345678",
    }).ok,
    false
  );
  assert.equal(
    validateBankAccountInput({
      bankName: "Maybank",
      accountHolderName: "Aina Ahmad",
      accountNumber: "1234567",
      confirmAccountNumber: "1234567",
    }).ok,
    false
  );
  assert.equal(
    validateBankAccountInput({
      bankName: "Maybank",
      accountHolderName: "Aina Ahmad",
      accountNumber: "12345678",
      confirmAccountNumber: "12345679",
    }).ok,
    false
  );
});

test("SH08 audit safeguards: error handling, Overview revalidation, masked-only query, confirmation & submit lock", () => {
  const pageSrc = readFileSync("src/app/seller/bank/page.tsx", "utf8");
  assert.match(pageSrc, /accountAvailable/);
  assert.match(pageSrc, /deactivated_at/);
  assert.doesNotMatch(pageSrc, /account_number_encrypted/);
  assert.doesNotMatch(pageSrc, /<SellerNav/);

  const actionsSrc = readFileSync("src/app/financials/actions.ts", "utf8");
  const deactivateBlock = actionsSrc.slice(
    actionsSrc.indexOf("export async function deactivateSellerBankAccountAction"),
    actionsSrc.indexOf("export async function requestSellerWithdrawalAction")
  );
  assert.match(deactivateBlock, /revalidatePath\("\/seller\/bank"\)/);
  assert.match(deactivateBlock, /revalidatePath\("\/seller\/withdrawals"\)/);
  assert.match(deactivateBlock, /revalidatePath\("\/seller"\)/);

  const clientSrc = readFileSync("src/components/seller/SellerBankClient.tsx", "utf8");
  assert.match(clientSrc, /inFlightRef\.current/);
  assert.match(clientSrc, /Deactivate Payout Account\?/);
  assert.match(clientSrc, /clearSensitiveFields/);
  assert.match(clientSrc, /validateBankAccountInput/);
  assert.doesNotMatch(clientSrc, /localStorage|sessionStorage/);
});
