// The address and token of the scheduled Claude task that keeps the money sheet up to date (no imports, so it can be unit-tested directly).
// The database does the sending, see supabase/migrations/20261023_debt_sync.sql.
const URL_PATTERN = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[A-Za-z0-9_-]+\/fire$/;
const TOKEN = /^[A-Za-z0-9_.-]{20,300}$/;

// Returns what to save. An empty address turns the sending off; an empty token keeps the saved one. Errors are safe to show.
export function parseDebtSync(rawUrl: unknown, rawToken: unknown): { fire_url: string | null; fire_token?: string | null } {
  const url = String(rawUrl ?? "").trim();
  const token = String(rawToken ?? "").trim();
  if (!url) return { fire_url: null, fire_token: null };
  if (!URL_PATTERN.test(url)) throw new Error("The address must look like https://api.anthropic.com/v1/claude_code/routines/…/fire");
  if (token && !TOKEN.test(token)) throw new Error("Paste the whole token, without extra characters.");
  return token ? { fire_url: url, fire_token: token } : { fire_url: url };
}
