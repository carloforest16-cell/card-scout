import { getVercelOidcToken } from "@vercel/oidc";
import { getDeepseekApiKey } from "@/lib/deepseekKey";

const PASS_URL = "https://ai-gateway.vercel.sh/v1/chat/completions";
const PASS_MODEL = "deepseek/deepseek-v4.1-flash";
const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = "deepseek-chat";

/** Vrai si au moins une des deux voies (Token Pass sur Vercel, clé DeepSeek) existe. */
export function isAiConfigured() {
  return Boolean(process.env.VERCEL || process.env.VERCEL_OIDC_TOKEN || getDeepseekApiKey());
}

/**
 * Appel au Token Pass de Vercel, identifié par le jeton du déploiement (aucune clé).
 * `only` interdit de continuer sur des crédits payants quand le pass est vide.
 */
async function callPass({ thinking, ...body }, init) {
  const token = await getVercelOidcToken();
  return fetch(PASS_URL, {
    ...init,
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      ...body,
      model: PASS_MODEL,
      // Sans raisonnement par défaut : il mangerait les petits max_tokens et la réponse serait vide.
      reasoning: { effort: thinking?.type === "enabled" ? "low" : "none" },
      // Avec raisonnement, de la place en plus pour que la réponse tienne après.
      ...(thinking?.type === "enabled" && { max_tokens: (body.max_tokens ?? 1000) + 2000 }),
      providerOptions: { gateway: { only: ["token-pass"] } },
    }),
  });
}

/**
 * Pose une question à DeepSeek : Token Pass d'abord, clé DeepSeek en secours.
 * Renvoie la Response au format Chat Completions, comme fetch.
 * @param {Record<string, unknown>} body - messages, max_tokens, temperature, thinking (sans model)
 * @param {{ cache?: RequestCache, signal?: AbortSignal }} [init]
 * @returns {Promise<Response>}
 */
export async function aiChat(body, init = {}) {
  const key = getDeepseekApiKey();
  let passResponse = null;
  try {
    passResponse = await callPass(body, init);
    if (passResponse.ok) return passResponse;
    console.warn(`[aiChat] Token Pass ${passResponse.status}`);
  } catch (e) {
    // Délai de l'appelant dépassé : la clé de secours échouerait aussi.
    if (init.signal?.aborted || !key) throw e;
    console.warn("[aiChat] Token Pass injoignable:", e?.message ?? e);
  }
  if (!key) return passResponse;
  return fetch(DEEPSEEK_URL, {
    ...init,
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: DEEPSEEK_MODEL, ...body }),
  });
}
