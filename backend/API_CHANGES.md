# API changes from the security pass

Routes and success response shapes are unchanged except where listed.

## Removed
- `GET /api/grades/api/cache/stats`, `POST /api/grades/api/cache/clear`, `POST /api/grades/api/test/categorization`:
  debug endpoints any signed-in user could hit (the last one spent OpenAI calls on demand).

## Every request
- Must carry `X-GF-Proxy-Secret` (the Vercel middleware / Vite dev proxy adds it), else `403 {"detail":"Forbidden"}`.
  `X-GF-Client-IP` (visitor IP) is used for rate limits only when the secret checks out.
- POST/PUT/PATCH/DELETE must have an `Origin` (or `Referer`) in ALLOWED_ORIGINS, else
  `403 {"detail":"Cross-site request blocked"}`. Browsers send it on their own.
- Bodies over 1 MiB get `413 {"detail":"Request body is too large"}`.
- Over the per-IP limit (300/min across /api) is `429 {"detail":"Too many requests"}` with Retry-After.
- 500s are `{"detail":"Internal server error"}`; error details no longer include exception text.
- 422 validation errors keep FastAPI's `{"detail":[{"loc","msg","type"}]}` shape but drop `input`/`ctx`
  (they echoed what was sent, passwords included).
- `/docs`, `/redoc`, `/openapi.json` are off unless ENV=development.

## Auth
- Session cookie is `__Host-gf_session` (prod, Secure) or `gf_session` (http dev): HttpOnly, SameSite=Lax,
  host-only, 7 days. Old Redis sessions are gone, so everyone signs in again once.
- Login: 20/min per IP, and after 10 failed attempts an email is locked for 15 min (429
  `"Too many failed attempts, try again in a few minutes"`). Disabled accounts get the same 401 as a bad password.
- Register: 20/hour per IP; new 400s for name >100 chars, password <8 chars or >72 bytes, email >254 chars.
- Unknown timezones are stored as UTC (register/login) or rejected with 400 `"Unknown timezone"` (PUT /api/users/timezone).
- Google sign-in returns 503 when it isn't configured; linking Google to an existing account signs out that
  account's other sessions.

## Grades
- `POST /calculate/raw`: 30/min per IP; text over 200,000 chars is 413; lines over 500 chars are ignored; at most
  1000 assignments are returned; `X-Grade-Categories` that isn't a JSON list of up to 50 short strings is ignored.
  Parse failures are 400 `"Couldn't parse the grades"` instead of the raw exception text.
- `suggested_category` from OpenAI is now the caller's own category name, not a sanitized copy of it.
- Save/update: 400 for names over 200 chars, more than 100 categories or 2000 assignments per category,
  non-numeric or non-finite numbers, wrong types (categories not a list, results not an object).
- `GET /dashboard/recent?limit=` is 1..100 and `/dashboard/trends?days=` is 1..3650 (422 outside).

## Round 2 (second review)

### Proxy / rate limits
- The visitor IP is read from `X-Real-IP` (Vercel sets it on the external rewrite), then `X-GF-Client-IP`
  (Vite dev proxy), then the direct peer, and only when `X-GF-Proxy-Secret` checks out. `X-Forwarded-For`
  is never read.
- Every per-IP limit keys IPv6 by its /64 (IPv4 stays per address, `::ffff:a.b.c.d` counts as IPv4), so
  rotating the low 64 bits no longer gets a fresh bucket. Everyone on one /64 shares limits.

### CSRF
- An explicit `Origin: null` (or empty Origin) on POST/PUT/PATCH/DELETE is 403 even with a good Referer.
  Referer is only used when there's no Origin header at all.

### Grades
- `POST /calculate/raw`: OpenAI fallback only runs for signed-in users (anonymous callers get the rule-based
  categories, same as with no API key). Each call is charged to the caller's IP /64 and their account,
  10 calls/hour each (`OPENAI_CALLS_PER_CLIENT_PER_HOUR`), plus the global 300/hour. At most 3 calls per
  request, 25 assignments each, 8s timeout each, 20s total. Cached per assignment.
- Saved numbers (results, scores, weights, numeric strings) must be finite and within ±1e15, else 400.
- Dashboard stats/trends, lists and single reads turn non-finite numbers in old rows into 0 / null instead
  of 500ing. `grade_history[].grade`, `overall_trend[].grade` and `latest_grade` are 0 when the stored
  value isn't a finite number.

### Google sign-in
- New: `POST /api/auth/google/login` (form-encoded, optional `timezone` field, also accepted as a query
  param) answers 303 to Google. It goes through the CSRF Origin check, so only our own pages can start
  the flow. `GET /api/auth/google/login` still works for now.
- The callback no longer replaces an existing session for a different account: if the browser is already
  signed in as someone else it keeps that session and redirects to the error page.
- The `timezone` from the login link only applies to a new account, or one whose timezone is unset/UTC.
- Linking Google to an existing password account also replaces the name with Google's.

### Frontend change wanted (for whoever owns frontend/)
- Start Google sign-in with a form POST instead of the GET link (frontend/src/lib/api.js builds
  `/api/auth/google/login?timezone=...` today). E.g. on the Continue with Google button:

      const f = document.createElement("form");
      f.method = "POST";
      f.action = `${API_BASE}/api/auth/google/login`;
      const i = document.createElement("input");
      i.type = "hidden"; i.name = "timezone"; i.value = timezone;
      f.append(i); document.body.append(f); f.submit();

  A top-level form POST sends `Origin: https://www.gradeflow.org`, which passes the CSRF check. Once that
  ships, tell the backend and GET `/google/login` can be removed (then a cross-site link can't start
  OAuth at all).
- If a signed-in user ever reaches the Google button, sign them out first (the callback now refuses to
  swap accounts and lands on `/login?error=google_auth_failed`).

## Cleanup pass
- No route, shape or status changes. The OpenAI fallback now calls `gpt-6-luna` (set `OPENAI_MODEL` to change it,
  `OPENAI_REASONING_EFFORT`, default `none`) through the Responses API with a strict JSON schema reply, and
  doesn't ask OpenAI to store requests. Answers still map only to the caller's own category list.
