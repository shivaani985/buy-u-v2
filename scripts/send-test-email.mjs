import { readFile } from "node:fs/promises";
import { renderEmail } from "../src/lib/email/templates.ts";
import { site } from "./fixtures/transactional-email.mjs";

export async function sendTestEmail(emailId, event) {
  const recipient = process.argv[2]?.trim();
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key || !recipient || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(recipient) || process.argv.length !== 3) {
    console.error("Set RESEND_API_KEY and pass your Resend account email as the only argument.");
    process.exit(1);
  }

  const message = renderEmail(event, site);
  let { html } = message;
  const attachments = [];
  for (const [src, path] of message.html.matchAll(/src="https:\/\/buy-u\.example(\/images\/[^"]+)"/g)) {
    const filename = path.split("/").at(-1);
    const image = await readFile(new URL(`../public${path}`, import.meta.url));
    html = html.replace(src, `src="cid:${filename}"`);
    attachments.push({ filename, content_id: filename, content: image.toString("base64") });
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "Buy-U Test <onboarding@resend.dev>",
      to: [recipient],
      subject: `[TEST] ${message.subject}`,
      html,
      text: message.text,
      attachments,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json();
  if (!response.ok || !result.id) {
    console.error(`Resend rejected the email (HTTP ${response.status}, ${result.name ?? "unknown error"}).`);
    process.exit(1);
  }

  console.log(`Resend accepted ${emailId}. Message ID: ${result.id}`);
}
