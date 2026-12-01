import { markNotificationsReadAction } from "@/app/marketplace-actions";
import { NOTIFICATIONS_READ_EVENT } from "@/lib/notifications";

export async function readNotifications(id: string | null, view = false) {
  try {
    const result = await markNotificationsReadAction(id, view);
    if (!result.ok) return result;
    window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
    try {
      localStorage.setItem(NOTIFICATIONS_READ_EVENT, crypto.randomUUID());
    } catch {
      // Realtime and focus refresh still work if storage is unavailable.
    }
    return result;
  } catch {
    return { ok: false, message: "Could not update notifications. Try again." };
  }
}
