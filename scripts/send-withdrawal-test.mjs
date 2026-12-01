import { withdrawal } from "./fixtures/transactional-email.mjs";
import { sendTestEmail } from "./send-test-email.mjs";

await sendTestEmail("EMAIL04", withdrawal);
