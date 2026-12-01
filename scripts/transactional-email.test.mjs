import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { renderEmail } from "../src/lib/email/templates.ts";
import { processEmailBatch } from "../src/lib/email/worker.ts";

import { order, purchase, seller, site, welcome, withdrawal } from "./fixtures/transactional-email.mjs";

test("welcome uses role-appropriate copy, escapes HTML and strips subject line breaks", () => {
  assert.match(renderEmail(welcome, site).text, /students can buy, sell and share/);
  const staff = renderEmail({ ...welcome, payload: { name: "<Aina>\r\nB", staff: true } }, site);
  assert.match(staff.html, /&lt;Aina&gt;/);
  assert.doesNotMatch(staff.subject, /[\r\n]/);
  assert.match(staff.text, /support student businesses/);
  assert.doesNotMatch(staff.text, /students can buy, sell and share/);
});

test("buyer receipt groups seller items and charges one FPX fee", () => {
  const { html, text } = renderEmail(purchase, site);
  for (const phrase of ["Campus Bakes", "Campus Studio", "Flavour: Vanilla", "Student Centre", "service arrangements", "RM 36.00", "MYT"]) {
    assert.ok(text.includes(phrase), phrase);
  }
  assert.equal(text.match(/FPX fee/g).length, 1);
  assert.match(html, /href="https:\/\/buy-u\.example\/orders"/);
  const single = renderEmail({ ...purchase, payload: { ...purchase.payload, reference: order.reference, orders: [order], subtotal: 2000, fee: 0, total: 2000 } }, site);
  assert.doesNotMatch(single.text, /FPX fee|Campus Studio/);
  assert.match(single.text, /ORD-DEMO-01/);
});

test("seller sees only their order and authoritative earnings", () => {
  const { html, text } = renderEmail(seller, site);
  assert.match(text, /Gross order amount: RM 20.00/);
  assert.match(text, /Platform commission: RM 0.40/);
  assert.match(text, /Net seller earnings: RM 19.60/);
  assert.match(text, /Pending release/);
  assert.doesNotMatch(text, /Campus Studio|Poster Design|@/);
  assert.ok(html.includes(`/seller/orders/${order.id}`));
});

test("simulated withdrawal copy and masked destination are consistent", () => {
  const { subject, html, text } = renderEmail(withdrawal, site);
  assert.match(subject, /^Simulated withdrawal complete/);
  assert.match(text, /No actual bank transfer was made/);
  assert.match(text, /•••• 1234/);
  assert.match(text, /Withdrawal fee: RM 0.00/);
  assert.match(html, /href="https:\/\/buy-u\.example\/seller\/withdrawals"/);
  const invalid = renderEmail({ ...withdrawal, payload: { ...withdrawal.payload, last4: "1234567890" } }, site);
  assert.doesNotMatch(invalid.text, /1234567890/);
});

test("templates have real text, a fluid layout and light/dark styles without scripts", () => {
  for (const event of [welcome, purchase, seller, withdrawal]) {
    const { html, text } = renderEmail(event, site);
    assert.match(html, /max-width:600px/);
    assert.match(html, /prefers-color-scheme:dark/);
    assert.match(html, /<h1\b/);
    assert.doesNotMatch(html, /<script\b/);
    assert.ok(text.includes("UMSKAL campus marketplace"));
    assert.equal(html.includes("welcome-mascot.png"), event.kind === "welcome");
  }
  assert.throws(() => renderEmail(welcome, "http://buy-u.example"), /HTTPS/);
});

test("worker records failure then retries with the same event key using mocked delivery", async () => {
  const sends = [];
  const acks = [];
  let lease = 0;
  const key = "welcome/test-id";
  const service = {
    async rpc(name, args) {
      if (name === "claim_transactional_emails") {
        lease++;
        const job = { ...welcome, event_key: key, recipient: "fixture@example.test", lease: `lease-${lease}` };
        return { data: lease <= 2 ? [job] : [] };
      }
      assert.equal(name, "finish_transactional_email");
      acks.push(args);
      return { data: true };
    },
  };
  async function send(message) {
    sends.push(message);
    if (sends.length === 1) throw new Error("Mock transport unavailable");
  }
  assert.deepEqual(await processEmailBatch(service, site, send), { sent: 0, failed: 1, unacknowledged: 0 });
  assert.deepEqual(await processEmailBatch(service, site, send), { sent: 1, failed: 0, unacknowledged: 0 });
  assert.deepEqual(await processEmailBatch(service, site, send), { sent: 0, failed: 0, unacknowledged: 0 });
  assert.deepEqual(acks, [
    { p_key: key, p_lease: "lease-1", p_sent: false }, { p_key: key, p_lease: "lease-2", p_sent: true },
  ]);
  assert.equal(sends[0].idempotencyKey, sends[1].idempotencyKey);
});

test("overlapping workers deliver separate claims with stable keys", async () => {
  const jobs = ["one", "two"].map((id) => ({
    ...welcome, event_key: `welcome/${id}`, recipient: "fixture@example.test", lease: id,
  }));
  const sent = [];
  const acks = [];
  let release;
  const bothSending = new Promise((resolve) => { release = resolve; });
  const service = {
    async rpc(name, args) {
      if (name === "claim_transactional_emails") return { data: [jobs.shift()] };
      assert.equal(name, "finish_transactional_email");
      acks.push(args);
      return { data: true };
    },
  };
  const run = () => processEmailBatch(service, site, async (mail) => {
    sent.push(mail.idempotencyKey);
    if (sent.length === 2) release();
    await bothSending;
  });
  const outcomes = await Promise.all([run(), run()]);
  assert.deepEqual(outcomes.map(({ sent }) => sent), [1, 1]);
  assert.deepEqual(sent.sort(), ["welcome/one", "welcome/two"]);
  assert.deepEqual(acks.map(({ p_lease }) => p_lease).sort(), ["one", "two"]);
});

const preview = process.env.BUYU_WRITE_EMAIL_PREVIEWS;
if (preview) {
  const folder = new URL("../docs/design/transactional-email-previews/", import.meta.url);
  await mkdir(folder, { recursive: true });
  const names = ["01-welcome", "02-buyer-purchase", "03-seller-order", "04-seller-withdrawal"];
  for (const [index, event] of [welcome, purchase, seller, withdrawal].entries()) {
    if (preview !== "1" && preview !== names[index]) continue;
    const { html } = renderEmail(event, site);
    await writeFile(new URL(`${names[index]}.html`, folder), html.replaceAll(`${site}/images/`, "../../../public/images/"));
  }
}
