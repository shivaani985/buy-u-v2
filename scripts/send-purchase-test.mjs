import { purchase } from "./fixtures/transactional-email.mjs";
import { sendTestEmail } from "./send-test-email.mjs";

await sendTestEmail("EMAIL02", purchase);
