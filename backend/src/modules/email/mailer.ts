import type { Environment } from "../../config/environment.js";

export type Email = { to: string; subject: string; text: string; html: string; idempotencyKey: string; unsubscribeUrl?: string };
export type Mailer = (email: Email) => Promise<void>;

/** null unless Resend or Brevo, its key and a sender are all configured, so nothing is ever sent by accident. */
export function createMailer(env: Environment, fetcher: typeof fetch = fetch): Mailer | null {
  const { EMAIL_PROVIDER: provider, EMAIL_API_KEY: key, EMAIL_FROM: address, EMAIL_FROM_NAME: name } = env;
  if ((provider !== "resend" && provider !== "brevo") || !key || !address) return null;
  return async (email) => {
    const headers = email.unsubscribeUrl && { "List-Unsubscribe": `<${email.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
    // Brevo accepts a single verified address as sender; Resend needs a verified domain.
    const request: { url: string; auth: Record<string, string>; body: object } = provider === "brevo"
      ? {
          url: "https://api.brevo.com/v3/smtp/email",
          auth: { "api-key": key },
          body: { sender: { email: address, ...(name && { name }) }, to: [{ email: email.to }], subject: email.subject, textContent: email.text, htmlContent: email.html, ...(headers && { headers }) }
        }
      : {
          url: "https://api.resend.com/emails",
          auth: { authorization: `Bearer ${key}`, "idempotency-key": email.idempotencyKey },
          body: { from: name ? `${name} <${address}>` : address, to: [email.to], subject: email.subject, text: email.text, html: email.html, ...(headers && { headers }) }
        };
    const response = await fetcher(request.url, {
      method: "POST",
      headers: { ...request.auth, "content-type": "application/json" },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(15_000)
    });
    // The status only: the provider's message can repeat the recipient's address.
    if (!response.ok) throw new Error(`Email provider answered ${response.status}`);
  };
}
