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
