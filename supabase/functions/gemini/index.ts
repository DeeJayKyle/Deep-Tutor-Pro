// Optional. Passes the app's AI requests on to Gemini, so that the shared key
// stays here instead of being built into the app (README, "Keeping the Gemini
// key out of the app"). Only people signed in to the cloud copy are answered,
// each a limited number of times a day. Nothing is stored or logged but the
// number of requests.

type Env = (name: string) => string | undefined;

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400' };
const MAX_BYTES = 30_000_000;
/** What may be asked of Gemini: writing an answer, with a Gemini model. */
const ASK = /\/gemini\/(gemini-[a-z0-9.-]{1,60}):(generateContent|streamGenerateContent)$/;

/** In the form of Google's own errors, which the app understands. */
const refuse = (status: number, message: string, reason: string) => Response.json({ error: { code: status, message, status: reason } }, { status, headers: CORS });

const secretKey = (env: Env): string => {
  try {
    const key = JSON.parse(env('SUPABASE_SECRET_KEYS') ?? '{}').default;
    if (key) return key;
  } catch {
    // An older project has the key below.
  }
  return env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
};

export async function handle(req: Request, env: Env, call: typeof fetch = fetch): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  const ask = ASK.exec(url.pathname);
  if (req.method !== 'POST' || !ask) return refuse(404, 'Not found.', 'NOT_FOUND');
  const [project, gemini] = [env('SUPABASE_URL'), env('GEMINI_API_KEY')?.trim()];
  if (!project || !gemini) return refuse(500, 'The function has no GEMINI_API_KEY.', 'NOT_SET_UP');

  // Who asks: checked by the project itself, never taken from the request.
  const token = req.headers.get('authorization') ?? '';
  const person = token.startsWith('Bearer ') ? await call(`${project}/auth/v1/user`, { headers: { apikey: req.headers.get('apikey') ?? '', authorization: token } }) : null;
  const id = person?.ok ? (await person.json()).id : null;
  if (typeof id !== 'string') return refuse(401, 'Sign in to the cloud first.', 'SIGN_IN');

  if (Number(req.headers.get('content-length')) > MAX_BYTES) return refuse(413, 'This request is too large.', 'TOO_LARGE');
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return refuse(413, 'This request is too large.', 'TOO_LARGE');

  const key = secretKey(env);
  const limit = Math.max(1, Number(env('AI_DAILY_LIMIT')) || 100);
  const count = await call(`${project}/rest/v1/rpc/count_ai_request`, {
    method: 'POST',
    // A new secret key goes in "apikey" alone; the older one is a token as well.
    headers: { apikey: key, 'content-type': 'application/json', ...(key.startsWith('sb_') ? {} : { authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ person: id }),
  });
  if (!count.ok) return refuse(500, 'The newest database file was not run.', 'NOT_SET_UP');
  if (Number(await count.json()) > limit) return refuse(429, 'The requests of today are used up.', 'CLOUD_DAILY_LIMIT');

  const res = await call(`https://generativelanguage.googleapis.com/v1beta/models/${ask[1]}:${ask[2]}${ask[2] === 'streamGenerateContent' ? '?alt=sse' : ''}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': gemini },
    body,
    signal: req.signal,
  });
  return new Response(res.body, { status: res.status, headers: { ...CORS, 'content-type': res.headers.get('content-type') ?? 'application/json' } });
}

const deno = (globalThis as { Deno?: { serve(handler: (req: Request) => Promise<Response>): void; env: { get: Env } } }).Deno;
deno?.serve((req) => handle(req, (name) => deno.env.get(name)));
