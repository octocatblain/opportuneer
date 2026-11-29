import nodemailer from "nodemailer";

/**
 * Outgoing email (waitlist confirmation).
 * Preferred: Resend. Set RESEND_API_KEY and MAIL_FROM (an address on a domain verified in Resend).
 * Fallback: any SMTP server via SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465).
 * With neither set nothing is sent: the message is printed to the server log instead, which is enough for local development.
 */
export const mailConfigured = () => Boolean(process.env.RESEND_API_KEY || process.env.SMTP_URL);

const DEFAULT_FROM = "Opportuneer <opportuneer@redstarstandard.co.ke>";

export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  const from = process.env.MAIL_FROM || DEFAULT_FROM;
  const replyTo = process.env.MAIL_REPLY_TO || "opportuneer@redstarstandard.co.ke";
  const resendKey = process.env.RESEND_API_KEY;
  const smtpUrl = process.env.SMTP_URL;

  if (!resendKey && !smtpUrl) {
    console.warn(`[mail] neither RESEND_API_KEY nor SMTP_URL is set; not sending to ${to}.\n${subject}\n${text}`);
    return false;
  }

  try {
    if (resendKey) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, text, reply_to: replyTo }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        console.error(`[mail] Resend rejected the message (${res.status}):`, (await res.text()).slice(0, 500));
        return false;
      }
      return true;
    }
    await nodemailer.createTransport(smtpUrl!).sendMail({ from, to, subject, text, replyTo });
    return true;
  } catch (e) {
    console.error("[mail] send failed:", e instanceof Error ? e.message : e);
    return false;
  }
}
