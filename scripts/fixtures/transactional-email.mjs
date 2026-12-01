export const site = "https://buy-u.example";
const time = "2026-11-30T05:27:52Z";
export const order = {
  id: "00000000-0000-4000-8000-000000000010", reference: "ORD-DEMO-01", seller: "Campus Bakes",
  collection: "Main campus foyer", pickup_at: null,
  items: [{
    name: "Glazed Doughnuts", quantity: 2, unit: 1000, variation: { Flavour: "Vanilla" },
    preorder: true, service: false, pickup_start: time, pickup_end: "2026-11-30T07:00:00Z",
    pickup_area: "Student Centre", pickup_note: "Collect at the main counter.",
  }],
};
const serviceOrder = {
  ...order, id: "00000000-0000-4000-8000-000000000011", reference: "ORD-DEMO-02", seller: "Campus Studio",
  items: [{ ...order.items[0], name: "Poster Design", quantity: 1, unit: 1500, variation: null, preorder: false, service: true }],
};
export const welcome = { kind: "welcome", payload: { name: "Aina", staff: false } };
export const purchase = {
  kind: "purchase", payload: {
    name: "Aina", reference: "CHK-DEMO-01", orders: [order, serviceOrder],
    provider: "toyyibpay", sandbox: true, paid_at: time, subtotal: 3500, fee: 100, total: 3600,
  },
};
export const seller = {
  kind: "seller_order", payload: {
    name: "Amir", buyer: "Aina", order, ordered_at: time, sandbox: true, gross: 2000, commission: 40, net: 1960,
  },
};
export const withdrawal = {
  kind: "withdrawal", payload: {
    name: "Amir", reference: "WDR-DEMO-01", completed_at: time, total: 1960, fee: 0, simulated: true,
    bank: "Example Bank", last4: "1234", transfer_ref: "SIM-DEMO-001",
  },
};
