import { createHash } from "node:crypto";
import nodemailer from "nodemailer";
import type { EmailTransport } from "./worker";

// API: GMAIL SMTP TRANSPORT — Creates Nodemailer transport for outbound transactional emails
export function createGmailTransport() {
  if (typeof window !== "undefined") throw new Error("SMTP requires a server.");

  const user = process.env.BUYU_SMTP_USER?.trim();
  const pass = process.env.BUYU_SMTP_APP_PASSWORD?.replace(/\s/g, "");
  const from = process.env.BUYU_EMAIL_FROM?.trim();
  if (!user || !pass || !from) return null;

  const smtp = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  const send: EmailTransport = async ({ to, subject, html, text, idempotencyKey }) => {
    const digest = createHash("sha256").update(idempotencyKey).digest("hex");
    const result = await smtp.sendMail({
      from, to, subject, html, text, messageId: `<buyu-${digest}@gmail.com>`,
    });
    if (result.accepted.length !== 1 || result.rejected.length !== 0) {
      throw new Error("SMTP did not accept the recipient.");
    }
  };

  return { verify: () => smtp.verify(), send };
}
