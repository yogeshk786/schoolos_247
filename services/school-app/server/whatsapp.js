/*
 * Two ways to send:
 *  link  - default. The message is prepared and a person taps it to send from the school's own WhatsApp.
 *  cloud - WhatsApp Business Cloud API. Business-initiated messages must use templates approved by Meta,
 *          each with a single body variable that receives the message text.
 */
/* Error codes Meta documents as temporary: rate limits and outages. Anything else is not tried again. */
const TEMPORARY = new Set([2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);

export function createSender(env = process.env, fetcher = fetch) {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) return { mode: "link" };
  return {
    mode: "cloud",
    /* Resolves with WhatsApp's id for the message. On failure the error has retry: true when trying again can help. */
    async send({ phone, body, kind }) {
      // One approved template can serve every kind of message; a kind may also have its own.
      const template = env[`WHATSAPP_TEMPLATE_${kind.toUpperCase()}`] || env.WHATSAPP_TEMPLATE;
      if (!template) throw new Error(`No approved template is set for ${kind} messages.`);
      let res;
      try {
        res = await fetcher(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION || "v27.0"}/${env.WHATSAPP_PHONE_ID}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp", to: phone, type: "template",
            template: {
              name: template, language: { code: env.WHATSAPP_TEMPLATE_LANG || "en" },
              // Template variables may not contain new lines. The whole message is limited to 1024 characters, so room is left for the template's own words.
              components: [{ type: "body", parameters: [{ type: "text", text: body.replace(/\s*\n\s*/g, " ").slice(0, 900) }] }],
            },
          }),
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        throw Object.assign(new Error("WhatsApp could not be reached."), { retry: true });
      }
      const info = await res.json().catch(() => ({}));
      if (!res.ok) {
        const e = info.error || {};
        throw Object.assign(new Error(e.error_data?.details || e.message || `WhatsApp returned ${res.status}.`), { retry: TEMPORARY.has(e.code) || res.status === 429 || res.status >= 500 });
      }
      return { id: info.messages?.[0]?.id || "" };
    },
  };
}
