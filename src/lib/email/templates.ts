type Item = {
  name: string;
  variation: Record<string, string> | null;
  unit: number;
  quantity: number;
  service: boolean;
  preorder: boolean;
  pickup_start: string | null;
  pickup_end: string | null;
  pickup_area: string | null;
  pickup_note: string | null;
};

type Order = {
  id: string;
  reference: string;
  seller: string;
  collection: string | null;
  pickup_at: string | null;
  items: Item[];
};

export type EmailPayloads = {
  welcome: { name: string; staff: boolean };
  purchase: {
    name: string; reference: string; paid_at: string; sandbox: boolean; provider: string;
    subtotal: number; fee: number; total: number; orders: Order[];
  };
  seller_order: {
    name: string; buyer: string; ordered_at: string; sandbox: boolean; order: Order;
    gross: number; commission: number; net: number;
  };
  withdrawal: {
    name: string; reference: string; completed_at: string; total: number; fee: number;
    simulated: boolean; bank: string | null; last4: string | null; transfer_ref: string;
  };
};

export type EmailEvent = {
  [K in keyof EmailPayloads]: { kind: K; payload: EmailPayloads[K] };
}[keyof EmailPayloads];

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]!);
const money = (sen: number) => `RM ${(sen / 100).toLocaleString("en-MY", {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})}`;
const myt = new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short",
});
const date = (timestamp: string) => `${myt.format(new Date(timestamp))} MYT`;

type Row = [label: string, value: string];
type Section = { name: string; rows: Row[] };

function itemRows(order: Order): Row[] {
  return order.items.map((item) => {
    const variation = Object.entries(item.variation ?? {}).map(([key, value]) => `${key}: ${value}`).join(", ");
    return [
      variation ? `${item.name} · ${variation}` : item.name,
      `${item.quantity} × ${money(item.unit)} = ${money(item.quantity * item.unit)}`,
    ];
  });
}

function arrangements(orders: Order[]): Row[] {
  return orders.flatMap((order) => {
    const rows: Row[] = [];
    const physical = order.items.some((item) => !item.service);
    if (physical && order.collection) rows.push([order.reference, `Collect on campus at ${order.collection}.`]);
    if (physical && order.pickup_at) rows.push(["Arranged collection", date(order.pickup_at)]);
    for (const item of order.items) {
      if (item.service) rows.push([item.name, "Open the order to confirm service arrangements."]);
      if (item.preorder && item.pickup_start) {
        const window = item.pickup_end ? `${date(item.pickup_start)} to ${date(item.pickup_end)}` : date(item.pickup_start);
        rows.push([item.name, [window, item.pickup_area, item.pickup_note].filter(Boolean).join(" · ")]);
      }
    }
    return rows.length ? rows : [[order.reference, "Open the order to arrange campus collection."] as Row];
  });
}

// UI: EMAIL TEMPLATE — Builds branded Buy-U HTML and plain-text transactional emails
export function renderEmail(event: EmailEvent, siteUrl: string) {
  const origin = new URL(siteUrl);
  if (origin.protocol !== "https:" || origin.username || origin.password) throw new Error("An HTTPS application URL is required.");
  const link = (path: string) => new URL(path, origin).href;
  const name = event.payload.name?.trim() || "Buy-U member";
  const welcome = event.kind === "welcome";
  let subject: string;
  let title: string;
  let status = "";
  let greeting = `Dear ${name},`;
  let body: string;
  let cta: Row;
  let total: Row | undefined;
  let note = "";
  const sections: Section[] = [];

  switch (event.kind) {
    case "welcome": {
      subject = `Welcome to Buy-U, ${name}!`;
      title = "Welcome to Buy-U!";
      greeting = `Hi ${name},`;
      body = event.payload.staff
        ? "Your account is ready! Discover campus finds, explore shared resources and support student businesses within the UMSKAL community."
        : "Your account is ready! You're now part of the UMSKAL campus marketplace where students can buy, sell and share resources.";
      cta = ["Explore Buy-U", link("/")];
      break;
    }
    case "purchase": {
      const p = event.payload;
      subject = `Purchase confirmed — ${p.reference}`;
      title = "Purchase Confirmed";
      status = "Payment successful";
      note = p.sandbox ? "Sandbox transaction. This payment was verified in test mode." : "";
      body = "Thank you for shopping with Buy-U. Your payment has been successfully verified. Please find your purchase details below.";
      cta = ["View My Orders", link("/orders")];
      total = ["Total paid", money(p.total)];
      sections.push({ name: "Transaction Details", rows: [
        ["Checkout reference", p.reference], ["Payment status", status],
        ["Payment method", p.provider?.toLowerCase() === "toyyibpay" || p.sandbox ? "FPX · ToyyibPay" : p.provider || "FPX"],
        ["Payment date and time", date(p.paid_at)], ["Buyer", name], ["Amount paid", money(p.total)],
      ] });
      sections.push(...p.orders.map((order, index) => ({
        name: index === 0 ? "Order Summary" : "",
        rows: [[order.seller, ""], ...itemRows(order)] as Row[],
      })));
      const totals: Row[] = [["Subtotal", money(p.subtotal)]];
      if (p.fee > 0) totals.push(["FPX fee", money(p.fee)]);
      sections.push({ name: "", rows: totals });
      sections.push({ name: "Collection / Service Instructions", rows: arrangements(p.orders) });
      break;
    }
    case "seller_order": {
      const p = event.payload;
      subject = `You have a new order! — ${p.order.reference}`;
      title = "New Order Received";
      status = "Buyer payment confirmed";
      note = p.sandbox ? "Sandbox transaction. This payment was verified in test mode." : "";
      body = "You have received a new paid order on Buy-U. Please review the order details and prepare the items for collection or arrange the purchased service.";
      cta = ["View Order Details", link(`/seller/orders/${encodeURIComponent(p.order.id)}`)];
      sections.push({ name: "Buyer Details", rows: [["Buyer", p.buyer || "Buy-U member"]] });
      sections.push({ name: "Order Details", rows: [
        ["Order reference", p.order.reference], ["Order date and time", date(p.ordered_at)],
        ["Payment status", status], ...itemRows(p.order),
      ] });
      sections.push({ name: "Collection / Service Instructions", rows: arrangements([p.order]) });
      sections.push({ name: "Earnings Summary", rows: [
        ["Gross order amount", money(p.gross)], ["Platform commission", money(p.commission)],
        ["Net seller earnings", money(p.net)], ["Earnings release status at payment", "Pending release"],
      ] });
      break;
    }
    case "withdrawal": {
      const p = event.payload;
      subject = `${p.simulated ? "Simulated withdrawal complete" : "Withdrawal successful"} — ${p.reference}`;
      title = p.simulated ? "Simulated Withdrawal Complete" : "Withdrawal Successful";
      status = p.simulated ? "Completed in simulation" : "Paid";
      note = p.simulated ? "Simulated transaction. This withdrawal was completed for system testing. No actual bank transfer was made." : "";
      body = p.simulated
        ? "Your simulated withdrawal request is complete. Please find your test transaction details below."
        : "Your withdrawal request has been successfully completed. Please find your withdrawal details below.";
      cta = ["View Withdrawal History", link("/seller/withdrawals")];
      total = ["Net Withdrawal Amount", money(p.total - p.fee)];
      sections.push({ name: "Withdrawal Details", rows: [
        ["Withdrawal reference", p.reference], ["Completion date and time", date(p.completed_at)],
        ["Withdrawal amount", money(p.total)], ["Withdrawal fee", money(p.fee)], ["Net amount", total[1]],
        ["Final status", status],
      ] });
      sections.push({ name: "Destination Bank Details", rows: [
        ["Bank name", p.bank || "Unavailable"],
        ["Bank account", p.last4 && /^[0-9]{4}$/.test(p.last4) ? `•••• ${p.last4}` : "••••"],
        ["Transaction reference", p.transfer_ref],
      ] });
      break;
    }
  }

  const footer = welcome
    ? ["Buy. Sell. Share. Grow Together.", "Your UMSKAL campus marketplace"]
    : ["Buy-U Campus Marketplace", "Your UMSKAL campus marketplace.", "This is an automatically generated email. Please do not reply."];
  const summary = total ? `<p class="tint" style="margin:20px 0;padding:15px 18px;background:#EDE5F6;color:#381C63;border-radius:10px"><strong>${escapeHtml(total[0])}</strong><br><strong style="font-size:25px">${escapeHtml(total[1])}</strong></p>` : "";
  const htmlSections = sections.map((section) => `
    ${section.name ? `<h2 style="font-size:19px;margin:26px 0 6px">${escapeHtml(section.name)}</h2>` : ""}
    <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;color:inherit;font:inherit">
      ${section.rows.map(([label, value]) => `<tr><th class="ruled" scope="row" align="left" ${value ? 'width="46%"' : 'colspan="2"'} style="border-bottom:1px solid #E2E0EB;padding:8px 8px 8px 0;overflow-wrap:anywhere;font-size:14px">${escapeHtml(label)}</th>${value ? `<td class="ruled" style="border-bottom:1px solid #E2E0EB;padding:8px 0;overflow-wrap:anywhere;font-size:14px">${escapeHtml(value)}</td>` : ""}</tr>`).join("")}
    </table>`).join("");
  const media = welcome ? `<img class="welcome-mascot" src="${escapeHtml(link("/images/email/welcome-mascot.png"))}" width="280" height="280" alt="" style="display:block;margin:0 auto;max-width:100%;height:auto">` : "";
  const waves = welcome ? `<tr><td><img src="${escapeHtml(link("/images/email/welcome-waves.png"))}" width="600" height="38" alt="" style="display:block;width:100%;height:auto"></td></tr>` : "";
  const welcomeStyles = `:root{color-scheme:only light}.outer{background-image:linear-gradient(#F7F7F9,#F7F7F9)}.card{background-image:linear-gradient(#FFFFFF,#FFFFFF)}@media(prefers-color-scheme:dark){.outer{background-color:#F7F7F9!important}.card{background-color:#FFFFFF!important;color:#14121A!important}}@media(max-width:480px){.welcome-title{font-size:30px!important}.welcome-mascot{width:222px!important}.welcome-intro{font-size:16px!important}.ruled strong{font-size:17px!important}}`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="${welcome ? "light" : "light dark"}">${welcome ? '<meta name="supported-color-schemes" content="light">' : ""}<title>${escapeHtml(subject)}</title>
<style>${welcome ? welcomeStyles : "@media(prefers-color-scheme:dark){.outer{background:#14121A!important}.card{background:#211D2A!important;color:#F7F7F9!important}.muted{color:#DAD4E4!important}.tint{background:#3F2D52!important;color:#F7F7F9!important}.ruled{border-color:#50475D!important}.welcome-accent{color:#EDDBFF!important}}"}@media(max-width:420px){.content{padding-left:17px!important;padding-right:17px!important}}</style></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif${welcome ? ";background-color:#F7F7F9" : ""}">
<table class="outer" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F7F7F9"><tr><td align="center" style="padding:18px 10px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table class="card" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FFFFFF;color:#14121A;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif">
<tr><td align="center" style="background:${welcome ? "#FFFFFF;padding:20px 19px 0" : "#EDE5F6;padding:19px"}">
<img src="${escapeHtml(link("/images/logo/buyu-logo-horizontal.png"))}" width="${welcome ? 198 : 142}" alt="Buy-U" style="display:block;height:auto;max-width:100%"></td></tr>
<tr><td class="content" align="${welcome ? "center" : "left"}" style="padding:${welcome ? "4px 32px 9px" : "18px 32px 27px"};font-size:16px;line-height:1.55">
${media}<h1${welcome ? ' class="welcome-title"' : ""} style="font-size:${welcome ? 44 : 29}px;line-height:1.15;margin:${welcome ? "2px 0 20px;color:#381C63;font-weight:800;letter-spacing:-0.035em" : "12px 0"}">${welcome ? 'Welcome to <span style="white-space:nowrap">Buy<span style="color:#008386">-U</span>!</span>' : escapeHtml(title)}</h1>
${status ? `<p class="tint" style="background:#EDE5F6;color:#381C63;border-radius:6px;display:inline-block;margin:0;padding:4px 10px;font-size:14px;font-weight:bold">${escapeHtml(status)}</p>` : ""}
<p style="margin:${welcome ? "0 0 7px;font-size:26px;font-weight:bold;color:#381C63" : "18px 0 8px"}">${escapeHtml(greeting)}</p><p class="${welcome ? "welcome-intro" : "muted"}" style="${welcome ? "max-width:470px;margin:0 auto;color:#4A4656;font-size:18px;line-height:1.45" : "margin:0 0 14px;color:#4A4656"}">${escapeHtml(body)}</p>
${note ? `<p class="tint" style="padding:9px 12px;background:#EDE5F6;color:#381C63;font-size:14px">${escapeHtml(note)}</p>` : ""}
${event.kind === "withdrawal" ? summary : ""}${htmlSections}${event.kind === "purchase" ? summary : ""}
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:${welcome ? "22px auto;max-width:100%;width:300px" : "24px 0"}"><tr><td${welcome ? ' align="center"' : ""} bgcolor="#4E2A84" style="border-radius:${welcome ? 16 : 8}px;mso-padding-alt:12px 18px"><a href="${escapeHtml(cta[1])}" style="display:${welcome ? "block" : "inline-block"};padding:12px 18px;color:#FFFFFF;font-weight:bold;text-decoration:none;mso-padding-alt:0">${escapeHtml(cta[0])}</a></td></tr></table>
<p class="muted ruled" style="margin:0;padding-top:16px;border-top:1px solid #E2E0EB;font-size:${welcome ? 16 : 14}px;color:#4A4656"><strong${welcome ? ' style="color:#381C63;font-size:20px;font-style:italic"' : ""}>${footer[0]}</strong><br>${footer.slice(1).join("<br>")}</p>
</td></tr>${waves}</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  const text = [
    title, status, greeting, body, note,
    ...sections.map(({ name, rows }) => [name, ...rows.map(([label, value]) => value ? `${label}: ${value}` : label)].filter(Boolean).join("\n")),
    total?.join(": "), cta.join(": "), footer.join("\n"),
  ].filter(Boolean).join("\n\n");
  return { subject: subject.replace(/[\r\n]+/g, " "), html, text };
}
