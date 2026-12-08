import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { evaluateAuthoritativeNonpayment } from "../src/lib/payments/toyyibpay.ts";

const provider = {
  billCode: "sandbox-test", expectedOrderCode: "QA-checkout",
  billFinalityConfirmed: true, unfilteredTransactionsChecked: true, transactions: [],
};
const transaction = (status, fields = {}) => ({
  billCode: provider.billCode, billExternalReferenceNo: provider.expectedOrderCode,
  billpaymentInvoiceNo: "sandbox-invoice", billpaymentAmount: "9.00",
  billpaymentStatus: String(status), ...fields,
});
for (const [name, details, conclusive] of [
  ["inactive bill and empty authoritative response", {}, true],
  ["failed attempt after provider finality", { transactions: [transaction(3)] }, true],
  ["failed attempt while still payable", { billFinalityConfirmed: false, transactions: [transaction(3)] }, false],
  ["local expiry while still payable", { billFinalityConfirmed: false }, false],
  ["pending status 2", { transactions: [transaction(2)] }, false],
  ["pending status 4", { transactions: [transaction(4)] }, false],
  ["paid status", { transactions: [transaction(1)] }, false],
  ["unavailable unfiltered response", { unfilteredTransactionsChecked: false }, false],
  ["contradictory references", { transactions: [transaction(3, { billExternalReferenceNo: "wrong" })] }, false],
  ["contradictory invoice amounts", { transactions: [transaction(3), transaction(3, { billpaymentAmount: "8.00" })] }, false],
  ["malformed response", { transactions: {} }, false],
]) {
  test(name, () => assert.equal(evaluateAuthoritativeNonpayment({ ...provider, ...details }).conclusive, conclusive));
}

const sellerFile = new URL("../src/app/seller/actions.ts", import.meta.url);
const sellerSource = ts.createSourceFile("actions.ts",readFileSync(sellerFile,"utf8"),ts.ScriptTarget.Latest,true);
let payload;
function findPayload(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(sellerSource) === "pPayload") payload = node.initializer.getText(sellerSource);
  ts.forEachChild(node, findPayload);
}
findPayload(sellerSource);
const serialize = new Function("validated","existing","finalPhotoPaths","foodForm","now","return ("+payload+");");
for (const mode of ["in_person","remote","both"]) {
  test("service publish payload preserves "+mode+" and a paused service", () => {
    const saved = serialize(
      { data: { dbKind: "service", isFood: false, status: "published" } },
      { service_mode: mode, accepting_requests: false, published_at: null },
      [], { payload: {} }, "2026-12-07T02:00:00.000Z");
    assert.deepEqual([saved.service_mode,saved.accepting_requests,saved.status],[mode,false,"published"]);
  });
}
test("nonservice save excludes service terms", () => {
  const saved=serialize({ data: { dbKind: "pre_loved", isFood:false, status:"draft" } },{},[],{},"");
  assert.equal(Object.hasOwn(saved,"service_mode"),false);
});


test("provider no-data and malformed responses remain unresolved and cannot resume an existing bill", async () => {
  const file = new URL("../src/lib/payments/toyyibpay-server.ts", import.meta.url);
  const ast = ts.createSourceFile("payment.ts", readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const names = ["ToyyibPayTransactionEvidenceError", "parseToyyibPayTransactionResponse", "unavailablePaymentMessage", "getBillResumeError"];
  const source = ast.statements
    .filter((node) => names.includes(node.name?.getText(ast)))
    .map((node) => node.getText(ast))
    .join("\n");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let result;
  const load = new Function("verifyAndReconcileBillPayment", "console",
    compiled + "\nreturn { parseToyyibPayTransactionResponse, unavailablePaymentMessage, getBillResumeError };");
  const { parseToyyibPayTransactionResponse: parse, unavailablePaymentMessage, getBillResumeError } =
    load(() => result, { warn() {} });

  assert.throws(() => parse("  No data found!\r\n "), { reason: "no-data" });
  for (const malformed of ["{}", "<html>", "[null]", JSON.stringify(Array.from({ length: 5000 }, () => ({})))]) {
    assert.throws(() => parse(malformed), { reason: "invalid-response" });
  }
  assert.deepEqual(parse("[]"), []);
  assert.equal(parse("[{}]").length, 1);
  try {
    parse("No data found!");
  } catch (error) {
    assert.match(unavailablePaymentMessage(error, "2000-01-01"), /expired.*still held/);
    assert.match(unavailablePaymentMessage(error, null), /no verifiable/);
  }
  result = { ok: false, outcome: "unavailable", message: "hold", canResumeBill: true };
  assert.equal(await getBillResumeError("bill", "order", null), "hold");
  result = { ok: true, outcome: "pending", canResumeBill: true };
  assert.equal(await getBillResumeError("bill", "order", null), undefined);
  assert.match(await getBillResumeError("bill", "order", "2000-01-01"), /expired/);
});
