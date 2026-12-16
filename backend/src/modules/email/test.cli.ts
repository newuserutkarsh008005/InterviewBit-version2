// Sends one test email: npm run email:test -w backend -- you@example.com
import { loadEnvironment } from "../../config/environment.js";
import { createMailer } from "./mailer.js";

const to = process.argv[2];
const send = createMailer(loadEnvironment());
if (!to || !send) {
  console.error(!to ? "Give the address to send to." : "Email is off: set EMAIL_PROVIDER (brevo or resend), EMAIL_API_KEY and EMAIL_FROM.");
  process.exit(1);
}
await send({ to, subject: "InterviewBit test email", text: "Email is working.", html: "<p>Email is working.</p>", idempotencyKey: `test/${Date.now()}` });
console.log("Sent. Check the inbox and the spam folder.");
