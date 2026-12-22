/*
 * Two ways to send:
 *  link  - default. The message is prepared and a person taps it to send from the school's own WhatsApp.
 *  cloud - WhatsApp Business Cloud API. Business-initiated messages must use templates approved by Meta,
 *          each with a single body variable that receives the message text.
 */
export function createSender(env = process.env, fetcher = fetch) {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) return { mode: "link" };
  return {
    mode: "cloud",
    async send({ phone, body, kind }) {
      const template = env[`WHATSAPP_TEMPLATE_${kind.toUpperCase()}`];
      if (!template) throw new Error(`No approved template is set for ${kind} messages.`);
      const res = await fetcher(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION || "v23.0"}/${env.WHATSAPP_PHONE_ID}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp", to: phone, type: "template",
          template: {
            name: template, language: { code: env.WHATSAPP_TEMPLATE_LANG || "en" },
            // Template variables may not contain new lines.
            components: [{ type: "body", parameters: [{ type: "text", text: body.replace(/\s*\n\s*/g, " ") }] }],
          },
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const info = await res.json().catch(() => ({}));
        throw new Error(info.error?.message || `WhatsApp returned ${res.status}.`);
      }
    },
  };
}
