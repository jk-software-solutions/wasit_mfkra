# AI Extraction Fixes — 2026-10-18

Status: implemented, verified locally, and **deployed to production on 2026-10-18 ~16:36 UTC** as release `20261018-ai-observability` (see section 6). Source changes are **not yet committed** to git.
Scope: the outstanding items in `AI_ISSUES_AND_ACCEPTANCE_2026-10-18.md` that can be solved with small, general changes. No hardcoded fixes for individual ads. AI stays the semantic interpreter; local code validates and normalizes.

## 1. What the production evidence showed (read-only, 2026-10-18 16:13 UTC)

- PM2 `wasit-mfkra` online, 0 restarts, cwd = `/opt/wasit_mfkra/releases/20261017-ai-provider-reliability`.
- Events since 2026-08-19: 223 `ai_extract_success`, 60 `ai_extract_failed`. Last failure 2026-10-17 05:32 UTC (before the active release, `OpenRouter 400`). One success since the audit (2026-10-18 10:27 UTC).
- PM2 error log: one undated `The operation was aborted due to timeout` from a primary attempt (fallback then succeeded).
- Nginx site `/etc/nginx/sites-enabled/wasit-mfkra` has **no** `proxy_read_timeout`, so the 60s default applies. The old route budget was also 60s: a slow primary + fallback could reach the proxy limit, the broker would get a proxy error with a generic message and the client would **immediately fire a second request** while the server was still working on the first (and might still log a success nobody received). This is the most plausible mechanism behind "the client saw errors but the log shows only successes".

## 2. Changes

| Area | File | Change |
| --- | --- | --- |
| Observability (A) | `app/api/extract-property/route.ts`, `lib/ai-telemetry.ts`, `lib/openrouter.ts`, `lib/events.ts` | Request id from the UI (`x-request-id`) or generated; returned in the header and body. Success/failure events now record `requestId`, `release`, `promptVersion`, `warningsVersion`, keyed `inputFingerprint` (no ad text), `inputLength`, `budgetMs`, `elapsedMs`, per-attempt records (stage, model, outcome, category, status, provider request id, finish reason, token usage), `category`, `clientConnected`. Failure metadata names the model that actually failed. `logAppEvent` now warns on write failure instead of swallowing it. Client abort → `ai_extract_abandoned`. |
| Latency budget (G) | `app/api/extract-property/route.ts`, `ui/lib/server-ai.ts` | Route total 52s (env 20–55s), per model 25s, prose repair 6s: always under Nginx's 60s default. Client deadline 65s. The client no longer auto-retries after a slow failure (only fast transient failures within 10s); provider work is aborted when the broker disconnects. |
| Arabic stable warnings (B) | `lib/review-warnings.ts`, `ui/lib/server-ai.ts`, `QuickAddModal.tsx` | Versioned allowlist: model `missingFields` map to fixed Arabic labels in a canonical order, deduplicated, reconciled against the final data (a field that is present never warns), unknown free text dropped. Warnings are recomputed against the draft, so a map pin or manual edit removes resolved location warnings. Max 6. |
| Ambiguous units (C) | `lib/price-evidence.ts`, route, prompt | Deterministic evidence check: a total amount that was scaled from a bare number (`السوم 500` → 500,000) or copied as a small bare sale total is kept visible for confirmation but forced to `priceType=unknown` and flagged with its source token. Explicit units, grouped digits, `2.8 مليون`, `مليون و150 ألف` pass. Areas in metres are never treated as a price origin. The prompt now asks the model to copy shorthand as written and request `priceUnit` confirmation instead of guessing a unit. |
| Unknown transaction (E) | `lib/review-warnings.ts`, prompt | A null transaction still defaults the form to sale (the UI needs a value) but is visibly flagged: «لم يُحدَّد نوع الصفقة في النص؛ اختير «للبيع» مبدئياً فراجعه». Prompt tells the model not to assume sale. |
| Failure messages | `lib/ai-telemetry.ts` | Arabic message per failure class (timeout, busy, provider account/credits, cancelled, generic), always "النص محفوظ", always with a short reference `(مرجع: xxxxxxxx)` the broker can quote; the reference is the event's `requestId` prefix. |
| Docs | `.env.example` | OpenRouter variables, correct timeout range, optional `AI_TELEMETRY_HMAC_KEY` / `APP_RELEASE`. |

Business policy chosen for shorthand amounts (owner can flip it): **suggest for confirmation**, never silently scale, never silently discard. To make shorthand remain unknown instead, null the amount in the route where `hasAmbiguousPriceScale` is true.

Not changed: schema fields, Anthropic adapter, search route, Groq voice, room-count semantics (D) beyond prompt/warnings, DraftEditor meter-price recalculation (F, editor part), temperature/seed (H).

## 3. Verification

```text
vitest: 21 files, 112 tests passed (baseline before: 89/90; the 1 failure was a stale Gemini-era source snapshot test, now updated)
tsc --noEmit: clean
eslint on changed files: clean
secretlint on changed files: clean
next build --webpack: passed (all routes compiled, /api/extract-property dynamic)
```

New tests: `lib/review-warnings.test.ts`, `lib/ai-telemetry.test.ts`; extended `lib/property-extraction-route.test.ts` (correlation, actual failing model, 402 credits, shorthand price, aborted client), `ui/lib/server-ai-request.test.ts` (header, reference, no retry after slow 504), `lib/openrouter.test.ts` (telemetry meta).

Not verified here: a live call to both providers with the updated prompt (needs the production key; run `scripts/eval-property-details.mjs` on an isolated preview on the server), mobile/desktop browser review, Nginx change.

## 4. Deployment plan (after owner approval)

1. Commit the reviewed files (see `git status`; leave unrelated owner files alone).
2. On the server create `/opt/wasit_mfkra/releases/20261018-ai-observability` from the active release, copy the changed source files, `npm ci`, `npm run build` on Linux, keep `.env.production` private.
3. Preview on a separate port **without** running migrations casually (`npm start` runs `scripts/migrate.mjs`; none were added here). Run `node scripts/eval-property-details.mjs --observe` with `EVAL_BASE_URL` set to the preview to exercise primary and (forced) fallback.
4. Add to the Nginx `location /` block, then `nginx -t && systemctl reload nginx`:
   ```nginx
   proxy_read_timeout 75s;
   proxy_send_timeout 75s;
   ```
   This keeps the proxy above the 52s route budget and the 65s client deadline.
5. Switch `current`, relaunch PM2 so `exec cwd` is the new release, `pm2 save`.
6. Verify: HTTPS 200, `pm2 describe`, an authenticated paste in the UI, and that a success event now carries `requestId`, `attempts` and `elapsedMs`.
7. Rollback: point `current` back to `20261017-ai-provider-reliability` and relaunch PM2 (no DB changes in this release).

## 6. Deployment record (2026-10-18)

- Pre-flight: the nine production files touched by this change hashed byte-for-byte equal to the audited export; all 8 migrations already applied, none added; demo account active; 18 GB free.
- Release `/opt/wasit_mfkra/releases/20261018-ai-observability` = rsync of the active release without `.next`, plus the changed files (hashes verified after copy). Built on the server (`next build --webpack`, BUILD_ID `BEttEBCboQzCmdDcKDwra`); targeted vitest on Linux: 6 files, 42 tests passed.
- Isolated previews on :3100 (normal) and :3101 (`OPENROUTER_MODEL` set to a non-existent model to force the fallback), started with `next start` directly, no migrations. Real-API evaluator results, all with zero mismatches:

| Case | Preview | Model that answered | Elapsed |
| --- | --- | --- | --- |
| villa | normal | openai/gpt-5.6-sol | 11.8 s |
| unpriced-land | normal | openai/gpt-5.6-sol | 6.1 s |
| separate-areas | forced fallback | anthropic/claude-sonnet-5.5 (after a 400 on the invalid primary in 157 ms) | 5.6 s |
| building | **live production after switch** | openai/gpt-5.6-sol | 7.4 s |

  Events for all four carry `requestId`, `release`, `elapsedMs`, `attempts` (with provider request id, finish reason, token usage), `reviewCodes`, fingerprint; no ad text.
- Nginx: `proxy_read_timeout 75s; proxy_send_timeout 75s;` added to `location /` in `/etc/nginx/sites-available/wasit-mfkra` (backup `wasit-mfkra.bak-20261018-ai-observability`), `nginx -t` ok, reloaded, HTTPS 200.
- Switch: `current` → new release; PM2 `wasit-mfkra` deleted and started with `npm start` in the new directory (`exec cwd` verified), `pm2 save` done (dump references the new release). Migrations reported "already applied". Previews stopped, temporary evaluator sessions removed (0 remaining).
- Rollback: `ln -sfn /opt/wasit_mfkra/releases/20261017-ai-provider-reliability /opt/wasit_mfkra/current`, then `pm2 delete wasit-mfkra && cd /opt/wasit_mfkra/current && pm2 start npm --name wasit-mfkra -- start && pm2 save`. The Nginx timeout can stay.

Not covered by this deployment: browser review on mobile/desktop of the new warning chips, the email/WhatsApp flows, and the owner's original 19-ad dataset (still not supplied).

## 5. How to read the new telemetry

```sql
select created_at, event_type, metadata->>'requestId' as request_id, metadata->>'model' as model,
       metadata->>'category' as category, (metadata->>'elapsedMs')::int as elapsed_ms,
       jsonb_array_length(coalesce(metadata->'attempts','[]')) as attempts
from app_event_logs where event_type like 'ai_extract%' order by created_at desc limit 50;
```

A broker's error reference `(مرجع: 3f6c1d2e)` matches `metadata->>'requestId' like '3f6c1d2e%'`. P50/P95 come from `elapsedMs` once enough rows exist.
