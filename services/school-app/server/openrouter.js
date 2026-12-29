/*
 * Lets Ask run through OpenRouter. The Ask loop speaks the Anthropic message shape, so this turns
 * each request into OpenRouter's chat-completions shape and the reply back again.
 * Providers that keep or train on prompts are refused, because questions carry student and parent names.
 */
const URL_DEFAULT = "https://openrouter.ai/api/v1/chat/completions";
export const MODEL_DEFAULT = "anthropic/claude-opus-5.6";
const STOP = { tool_calls: "tool_use", stop: "end_turn", content_filter: "refusal", length: "max_tokens" };

const text = (content) => (typeof content === "string" ? content : content.filter((b) => b.type === "text").map((b) => b.text).join("\n"));

/* Anthropic-shaped messages to OpenRouter's. A tool result becomes its own "tool" message. */
export function toChat(system, messages) {
  const out = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      const calls = m.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: "assistant", content: text(m.content) || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const b of m.content) {
      if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: b.tool_use_id, content: (b.is_error ? "Error: " : "") + String(b.content) });
    }
  }
  return out;
}

/* OpenRouter's reply to the Anthropic shape. Arguments that are not valid JSON become {}, which the tool then refuses. */
export function fromChat(choice) {
  const message = choice.message || {};
  const content = [];
  if (message.content) content.push({ type: "text", text: String(message.content) });
  for (const call of message.tool_calls || []) {
    let input = {};
    try { const parsed = JSON.parse(call.function?.arguments || "{}"); if (parsed && typeof parsed === "object") input = parsed; } catch { /* left empty */ }
    content.push({ type: "tool_use", id: call.id, name: call.function?.name, input });
  }
  return { stop_reason: STOP[choice.finish_reason] || "error", content };
}

/* The key is usually OPENROUTER_API_KEY; Open_Router_key is also read, because that is the name it was saved under. */
export const routerKey = (env) => (env.OPENROUTER_API_KEY || env.Open_Router_key || "").trim();

export function createOpenRouter(env) {
  const key = routerKey(env);
  const model = env.OPENROUTER_MODEL?.trim() || MODEL_DEFAULT;
  const url = env.OPENROUTER_URL?.trim() || URL_DEFAULT;
  return {
    async create({ system, tools, messages }) {
      const res = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(45_000),
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model, max_tokens: 4000, messages: toChat(system, messages),
          // An empty list is refused by some providers, so a request without tools leaves it out.
          ...(tools?.length ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
          provider: { data_collection: "deny" },
        }),
      });
      const body = await res.json().catch(() => null);
      const choice = body?.choices?.[0];
      // A failure can also arrive inside a 200 reply.
      const failure = !res.ok ? body?.error : choice?.error || (!choice || choice.finish_reason === "error" ? body?.error || { message: "No answer came back." } : null);
      if (failure) throw Object.assign(new Error(`OpenRouter: ${failure.message || "request failed"}`), { status: res.status });
      return fromChat(choice);
    },
  };
}
