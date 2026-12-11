export function createRecoveryMailer(env, fetchImpl = globalThis.fetch) {
  const { RESEND_API_KEY, PASSKEY_RECOVERY_FROM, PASSKEY_RECOVERY_SECRET } = env;
  if (!RESEND_API_KEY || !PASSKEY_RECOVERY_FROM || !PASSKEY_RECOVERY_SECRET || PASSKEY_RECOVERY_SECRET.length < 32) {
    return {};
  }

  return {
    recoverySecret: PASSKEY_RECOVERY_SECRET,
    async sendRecoveryCode(email, code, purpose) {
      const subject = purpose === "recovery-email" ? "Verify your recovery email" : "Replace your passkey";
      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: PASSKEY_RECOVERY_FROM,
          to: [email],
          subject: `${subject} for the HAXCMS passkey demo`,
          text: `Your HAXCMS passkey demo code is ${code}. It expires in 10 minutes. If you did not request it, ignore this message.`,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Recovery email delivery failed.");
    },
  };
}

