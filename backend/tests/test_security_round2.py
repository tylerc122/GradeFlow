"""
In-process checks for the second round of security fixes (the Gemini review).

Run inside the api container, against its database:
    docker compose ... exec -T api python - < backend/tests/test_security_round2.py
Creates throwaway users (gf-unit2-*@example.com) and deletes them at the end. OpenAI is never
called: the categorizer gets a fake async client that answers from the prompt.
"""
import asyncio
import json
import re
import secrets
import sys
import time
from types import SimpleNamespace

sys.path.insert(0, "/app")

from fastapi import HTTPException
from fastapi.testclient import TestClient
from openai import AsyncOpenAI
from sqlalchemy import text
from starlette.requests import Request

from app import config
from app.auth.session_manager import client_ip, ip_key, session_manager
from app.database.database import SessionLocal
from app.database.models import SavedCalculation, User, UserSession
from app.main import app
from app.routes import auth as auth_routes
from app.routes.auth import link_google_user
from app.services import grade_parser, openai_integration, saved_shapes
from app.services.openai_integration import OpenAICategorizer
from app.services.openai_integration import openai_categorizer

results = {"pass": 0, "fail": 0}


def check(name, cond):
    results["pass" if cond else "fail"] += 1
    print(("ok   " if cond else "FAIL ") + name)


RUN = secrets.token_hex(4)
PW = f"Corr3ct-horse-{RUN}"
SECRET = config.PROXY_SECRET or ""
HEAD = {"X-GF-Proxy-Secret": SECRET, "Origin": "http://localhost:5173"}
client = TestClient(app)


def run(coro):
    return asyncio.run(coro)


def fake_request(headers: dict, peer: str = "203.0.113.250") -> Request:
    return Request({
        "type": "http", "method": "GET", "path": "/api/x", "query_string": b"",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": (peer, 1234),
    })


class FakeOpenAI:
    """Stands in for AsyncOpenAI's Responses API: category 1 for names with 'quiz', else 2. Counts its calls."""

    def __init__(self, delay: float = 0.0):
        self.calls = 0
        self.delay = delay
        self.requests = []
        self.responses = SimpleNamespace(create=self.create)

    async def create(self, **kw):
        self.calls += 1
        self.requests.append(kw)
        if self.delay:
            await asyncio.sleep(self.delay)
        names = re.findall(r"^(\d+)\. Name: (.*)$", kw["input"], re.MULTILINE)
        answers = [
            {"assignment": int(n), "category": 1 if "quiz" in name.lower() else 2, "confidence": 0.9, "reasons": ["fake"]}
            for n, name in names
        ]
        return SimpleNamespace(output_text=json.dumps({"answers": answers}))


def categorizer(fake=None, per_key=10, global_cap=300):
    c = OpenAICategorizer(api_key=None)
    c.client = fake
    c.calls_per_key_per_hour = per_key
    c.max_calls_per_hour = global_cap
    return c


def register(email, ip, name="unit"):
    # its own client, so the shared one's cookie jar never holds a session
    return TestClient(app).post("/api/auth/register", json={"email": email, "password": PW, "name": name},
                       headers={**HEAD, "X-Real-IP": ip})


db = SessionLocal()
emails = []
try:
    print("== proxy: x-real-ip, /64 keys")
    check("ipv4 stays /32", ip_key("198.51.100.7") == "198.51.100.7")
    check("ipv6 collapses to /64", ip_key("2001:db8:1:2:aaaa:bbbb:cccc:dddd") == "2001:db8:1:2::/64")
    check("same /64, different interface id, same key",
          ip_key("2001:db8:1:2::1") == ip_key("2001:db8:1:2:ffff:ffff:ffff:ffff"))
    check("different /64, different key", ip_key("2001:db8:1:2::1") != ip_key("2001:db8:1:3::1"))
    check("ipv4-mapped ipv6 counts as ipv4", ip_key("::ffff:198.51.100.7") == "198.51.100.7")
    check("peer v6 is /64 too", client_ip(fake_request({}, peer="2001:db8:9::5")) == "2001:db8:9::/64")

    ok = {"x-gf-proxy-secret": SECRET}
    check("secret ok: x-real-ip used", client_ip(fake_request({**ok, "x-real-ip": "198.51.100.1"})) == "198.51.100.1")
    check("x-real-ip wins over x-gf-client-ip",
          client_ip(fake_request({**ok, "x-real-ip": "198.51.100.1", "x-gf-client-ip": "198.51.100.2"})) == "198.51.100.1")
    check("x-gf-client-ip is the fallback", client_ip(fake_request({**ok, "x-gf-client-ip": "198.51.100.2"})) == "198.51.100.2")
    check("bad x-real-ip falls through to x-gf-client-ip",
          client_ip(fake_request({**ok, "x-real-ip": "nope", "x-gf-client-ip": "198.51.100.2"})) == "198.51.100.2")
    check("x-forwarded-for never read",
          client_ip(fake_request({**ok, "x-forwarded-for": "198.51.100.3"})) == "203.0.113.250")
    check("x-real-ip v6 collapses", client_ip(fake_request({**ok, "x-real-ip": "2001:db8:5::77"})) == "2001:db8:5::/64")
    check("spoofed x-real-ip without the secret ignored",
          client_ip(fake_request({"x-real-ip": "198.51.100.1", "x-gf-client-ip": "198.51.100.2"})) == "203.0.113.250")
    check("spoofed x-real-ip with a wrong secret ignored",
          client_ip(fake_request({"x-gf-proxy-secret": SECRET + "x", "x-real-ip": "198.51.100.1"})) == "203.0.113.250")
    r = client.get("/api/auth/me", headers={"X-Real-IP": "198.51.100.1", "X-GF-Client-IP": "198.51.100.2"})
    check("no secret -> 403 whatever the ip headers", r.status_code == 403)
    r = client.get("/api/auth/me", headers={"X-GF-Proxy-Secret": SECRET, "X-Real-IP": "198.51.100.1"})
    check("secret + x-real-ip -> through (401, not 403)", r.status_code == 401)

    # per-IP login limit (20/min) across one /64 with a fresh interface id each time
    codes = []
    for i in range(config.RATE_LIMIT_LOGIN + 1):
        codes.append(client.post("/api/auth/login", json={"email": f"nobody-{RUN}@example.com", "password": "wrong-wrong"},
                                 headers={**HEAD, "X-Real-IP": f"2001:db8:{RUN[:4]}:1::{i + 1:x}"}).status_code)
    check("rotating ipv6 interface ids hits the per-IP limit", codes[-1] == 429 and codes[0] == 401)
    r = client.post("/api/auth/login", json={"email": f"nobody-{RUN}@example.com", "password": "wrong-wrong"},
                    headers={**HEAD, "X-Real-IP": f"2001:db8:{RUN[:4]}:2::1"})
    check("next /64 over isn't limited", r.status_code == 401)

    print("== #8 csrf: Origin null")
    ref = {"X-GF-Proxy-Secret": SECRET, "Referer": "http://localhost:5173/calculator"}
    check("Origin: null + good Referer -> 403",
          client.post("/api/auth/logout", headers={**ref, "Origin": "null"}).status_code == 403)
    check("empty Origin + good Referer -> 403",
          client.post("/api/auth/logout", headers={**ref, "Origin": ""}).status_code == 403)
    check("no Origin, good Referer -> passes csrf (401)", client.post("/api/auth/logout", headers=ref).status_code == 401)
    check("no Origin, evil Referer -> 403",
          client.post("/api/auth/logout", headers={**ref, "Referer": "https://evil.example/"}).status_code == 403)
    check("good Origin -> passes csrf (401)", client.post("/api/auth/logout", headers=HEAD).status_code == 401)

    print("== #1 openai: async client, quotas, batches")
    check("real client is AsyncOpenAI", isinstance(OpenAICategorizer(api_key="sk-test-not-real").client, AsyncOpenAI))
    check("batch size >= 20", openai_integration.BATCH_SIZE >= 20)
    check("at most 3-4 batches", openai_integration.MAX_OPENAI_BATCHES <= 4)
    check("per-call timeout is short", openai_integration.OPENAI_TIMEOUT_SECONDS <= 10)
    cats = ["Quizzes", "Homework"]

    no_key = categorizer(None)
    out = run(no_key.suggest_categories([("Quiz 1", None)], cats, quota_keys=["ip:a"]))
    check("no key: answers 'no suggestion'", out == [(None, 0.0, ["not_asked"])])

    fake = FakeOpenAI()
    c = categorizer(fake, per_key=10)
    for i in range(12):
        run(c.suggest_categories([(f"thing {RUN} {i}", None)], cats, quota_keys=["ip:1.1.1.1", "user:1"]))
    check("per-key quota: 10 calls then stop", fake.calls == 10)
    out = run(c.suggest_categories([(f"other {RUN}", None)], cats, quota_keys=["ip:1.1.1.1", "user:2"]))
    check("same IP, other account: still blocked by the IP quota", fake.calls == 10 and out[0][0] is None)
    run(c.suggest_categories([(f"other2 {RUN}", None)], cats, quota_keys=["ip:2.2.2.2", "user:1"]))
    check("other IP, same account: blocked by the account quota", fake.calls == 10)
    run(c.suggest_categories([(f"fresh {RUN}", None)], cats, quota_keys=["ip:3.3.3.3", "user:3"]))
    check("fresh IP + account: allowed", fake.calls == 11)
    run(c.suggest_categories([(f"nokeys {RUN}", None)], cats, quota_keys=[]))
    check("no quota keys: never calls", fake.calls == 11)

    fake = FakeOpenAI()
    c = categorizer(fake, per_key=100)
    many = [(f"item {RUN} {i}", None) for i in range(100)]
    out = run(c.suggest_categories(many, cats, quota_keys=["ip:x"]))
    answered = sum(1 for o in out if o[0] is not None)
    check("100 unknown assignments: at most MAX_OPENAI_BATCHES calls",
          fake.calls == openai_integration.MAX_OPENAI_BATCHES)
    check("answered = batches x batch size",
          answered == openai_integration.MAX_OPENAI_BATCHES * openai_integration.BATCH_SIZE)
    check("rest marked not asked", all(o == (None, 0.0, ["not_asked"]) for o in out[answered:]))

    fake = FakeOpenAI()
    c = categorizer(fake, per_key=100, global_cap=2)
    for i in range(4):
        run(c.suggest_categories([(f"g {RUN} {i}", None)], cats, quota_keys=[f"ip:{i}"]))
    check("global hourly budget still caps everyone", fake.calls == 2)

    slow = FakeOpenAI(delay=30)
    c = categorizer(slow)
    t0 = time.monotonic()
    out = run(c.suggest_categories([("Quiz 9", None)], cats, quota_keys=["ip:s"], deadline=time.monotonic() + 1))
    check("slow OpenAI is cut off by the deadline", time.monotonic() - t0 < 5 and out[0] == (None, 0.0, ["api_error"]))
    out = run(c.suggest_categories([("Quiz 9", None)], cats, quota_keys=["ip:s"], deadline=time.monotonic() + 1))
    check("errors aren't cached (asks again)", slow.calls == 2)

    # route level: anonymous callers never reach OpenAI, signed-in ones are charged by IP and account
    raw = f"Mystery {RUN}\nGraded\n5\n/10\nQuiz thing {RUN}\nGraded\n9\n/10"
    hdr = {**HEAD, "Content-Type": "text/plain", "X-Grade-Categories": '["Quizzes","Homework"]'}
    real_client = openai_categorizer.client
    fake = FakeOpenAI()
    openai_categorizer.client = fake
    openai_categorizer.clear_cache()
    try:
        r = client.post("/api/grades/calculate/raw", content=raw, headers={**hdr, "X-Real-IP": "198.51.100.40"})
        check("anonymous calculate works", r.status_code == 200)
        check("anonymous calculate never calls OpenAI", fake.calls == 0)
        u_email = f"gf-unit2-calc-{RUN}@example.com"
        emails.append(u_email)
        r = register(u_email, "198.51.100.41")
        signed = dict(r.cookies)
        before = dict(openai_categorizer._quota._hits)
        r = TestClient(app, cookies=signed).post("/api/grades/calculate/raw", content=raw, 
                        headers={**hdr, "X-Real-IP": "2001:db8:77:1::9"})
        check("signed-in calculate works", r.status_code == 200)
        check("signed-in calculate asks OpenAI once", fake.calls == 1)
        uid = db.query(User).filter(User.email == u_email).one().id
        keys = set(openai_categorizer._quota._hits) - set(before)
        check("charged to the /64 and the account",
              keys == {"openai-ip:2001:db8:77:1::/64", f"openai-user:{uid}"})
        cats_out = {a["name"]: a["suggested_category"] for a in r.json()["assignments"]}
        check("openai answers land on the right assignments",
              cats_out.get(f"Mystery {RUN}") == "Homework" and cats_out.get(f"Quiz thing {RUN}") == "Quizzes")
    finally:
        openai_categorizer.client = real_client
        openai_categorizer.clear_cache()

    print("== #5 openai cache: one entry per assignment, canonical keys")
    fake = FakeOpenAI()
    c = categorizer(fake, per_key=100)
    a = run(c.suggest_categories([("Quiz 1", None), ("Essay 1", "Assignment")], ["Quizzes", "Homework"], ["ip:a"]))
    b = run(c.suggest_categories([("Essay 1", "Assignment"), ("Quiz 1", None)], ["Homework", "Quizzes"], ["ip:b"]))
    check("second caller, other order: served from cache", fake.calls == 1)
    check("results follow each assignment, not its position", b[0] == a[1] and b[1] == a[0])
    check("quiz still maps to Quizzes for the reordered caller", b[1][0] == "Quizzes" and b[0][0] == "Homework")
    mixed = run(c.suggest_categories([("Quiz 1", None), (f"new {RUN}", None)], ["Quizzes", "Homework"], ["ip:c"]))
    check("partial hit: only the miss is sent", fake.calls == 2 and mixed[0] == a[0])
    dup = run(c.suggest_categories([(f"dup {RUN}", None)] * 3, ["Quizzes", "Homework"], ["ip:d"]))
    check("duplicates in one request: one entry, same answer", fake.calls == 3 and dup[0] == dup[1] == dup[2])

    K = OpenAICategorizer._cache_key
    check("['Exams,Homework'] != ['Exams','Homework']", K("x", None, ["Exams,Homework"]) != K("x", None, ["Exams", "Homework"]))
    check("names with ; and | don't collide", K("a|b", None, ["c"]) != K("a", "b", ["c"]) and K("a;b", None, ["c"]) != K("a", None, ["b;c"]))
    check("None type != empty type", K("a", None, ["c"]) != K("a", "", ["c"]))
    check("category order doesn't matter", K("a", None, ["x", "y"]) == K("a", None, ["y", "x"]))
    check("different category sets differ", K("a", None, ["x", "y"]) != K("a", None, ["x", "z"]))

    print("== openai: model setting, structured reply")
    fake = FakeOpenAI()
    c = categorizer(fake, per_key=100)
    run(c.suggest_categories([(f"shape {RUN}", None)], ["Quizzes", "Homework"], ["ip:shape"]))
    req = fake.requests[-1]
    check("model comes from config", req["model"] == config.OPENAI_MODEL == "gpt-6-luna")
    fmt = req["text"]["format"]
    check("reply is a strict json schema", fmt["type"] == "json_schema" and fmt["strict"] is True)
    item = fmt["schema"]["properties"]["answers"]["items"]["properties"]
    check("schema only allows the caller's category numbers", item["category"]["enum"] == [1, 2])
    check("reasoning off, nothing stored", req.get("reasoning") == {"effort": "none"} and req["store"] is False)
    P = openai_integration.parse_reply
    cats2 = ["Quizzes", "Homework"]
    check("garbage reply: no suggestions", P("not json", 2, cats2) == [(None, 0.0, ["parsing_error"])] * 2)
    check("huge reply refused", P('{"answers":[]}' + " " * 30000, 1, cats2) == [(None, 0.0, ["parsing_error"])])
    out = P('{"answers":[{"assignment":1,"category":3,"confidence":0.9,"reasons":[]},'
            '{"assignment":2,"category":true,"confidence":0.9,"reasons":[]}]}', 2, cats2)
    check("out-of-range or bool category numbers refused",
          out == [(None, 0.0, ["invalid_category_number"]), (None, 0.0, ["parsing_error"])])
    out = P('{"answers":[{"assignment":2,"category":1,"confidence":7,"reasons":["  r  ",5]},'
            '{"assignment":2,"category":2,"confidence":0.1,"reasons":[]}]}', 2, cats2)
    check("first answer per number, clamped, caller's own name",
          out == [(None, 0.0, ["missing_categorization"]), ("Quizzes", 1.0, ["r"])])
    check("nan confidence refused", P('{"answers":[{"assignment":1,"category":1,"confidence":NaN,"reasons":[]}]}', 1, cats2)
          == [(None, 0.0, ["parsing_error"])])

    print("== #3/#9 google linking: name, timezone, no session swap")
    victim = f"gf-unit2-victim-{RUN}@example.com"
    emails.append(victim)
    r = register(victim, "198.51.100.50", name="attacker-chosen")
    linked = link_google_user(db, f"sub-v-{RUN}", victim, "Real Owner", None, "UTC")
    db.expire_all()
    check("linking overwrites the attacker-set name", linked is not None and
          db.query(User).filter(User.email == victim).one().name == "Real Owner")
    gl = f"gf-unit2-g-{RUN}@example.com"
    emails.append(gl)
    g = link_google_user(db, f"sub-g-{RUN}", gl, "G", None, "America/Chicago")
    check("new google account takes the timezone", g.timezone == "America/Chicago")
    link_google_user(db, f"sub-g-{RUN}", gl, "G", None, "Europe/Paris")
    db.expire_all()
    check("existing account's timezone not changed by the login link",
          db.query(User).filter(User.email == gl).one().timezone == "America/Chicago")
    gu = f"gf-unit2-gu-{RUN}@example.com"
    emails.append(gu)
    link_google_user(db, f"sub-gu-{RUN}", gu, "GU", None, "UTC")
    link_google_user(db, f"sub-gu-{RUN}", gu, "GU", None, "Asia/Tokyo")
    db.expire_all()
    check("unset (UTC) timezone gets filled once", db.query(User).filter(User.email == gu).one().timezone == "Asia/Tokyo")

    if auth_routes.GOOGLE_ENABLED:
        real_exchange = auth_routes.oauth.google.authorize_access_token
        info = {}

        async def fake_exchange(request, **kw):
            return {"userinfo": dict(info)}

        auth_routes.oauth.google.authorize_access_token = fake_exchange
        try:
            pw_email = f"gf-unit2-pw-{RUN}@example.com"
            emails.append(pw_email)
            r = register(pw_email, "198.51.100.60")
            pw_cookie = dict(r.cookies)
            ge = f"gf-unit2-cb-{RUN}@example.com"
            emails.append(ge)
            info.update(sub=f"sub-cb-{RUN}", email=ge, email_verified=True, name="CB")
            r = TestClient(app, cookies=pw_cookie).get("/api/auth/google/callback?state=x&code=y", 
                           headers={"X-GF-Proxy-Secret": SECRET, "X-Real-IP": "198.51.100.61"}, follow_redirects=False)
            check("signed in as someone else: callback refuses", r.status_code == 302 and "error=" in r.headers["location"])
            check("no new session cookie set", config.SESSION_COOKIE_NAME not in r.cookies)
            check("no account created for the other google user", db.query(User).filter(User.email == ge).count() == 0)
            r = TestClient(app, cookies=pw_cookie).get("/api/auth/me", headers=HEAD)
            check("existing session untouched", r.status_code == 200 and r.json()["email"] == pw_email)

            r = TestClient(app).get("/api/auth/google/callback?state=x&code=y",
                           headers={"X-GF-Proxy-Secret": SECRET, "X-Real-IP": "198.51.100.62"}, follow_redirects=False)
            check("signed out: callback signs in", r.status_code == 302 and "timezone_updated" in r.headers["location"]
                  and config.SESSION_COOKIE_NAME in r.cookies)
            g_cookie = {config.SESSION_COOKIE_NAME: r.cookies[config.SESSION_COOKIE_NAME]}
            r = TestClient(app, cookies=g_cookie).get("/api/auth/google/callback?state=x&code=y", 
                           headers={"X-GF-Proxy-Secret": SECRET, "X-Real-IP": "198.51.100.62"}, follow_redirects=False)
            check("signed in as the same google user: fine", r.status_code == 302 and "timezone_updated" in r.headers["location"])
        finally:
            auth_routes.oauth.google.authorize_access_token = real_exchange

        r = client.post("/api/auth/google/login", content="timezone=America%2FDenver",
                        headers={**HEAD, "Content-Type": "application/x-www-form-urlencoded", "X-Real-IP": "198.51.100.63"},
                        follow_redirects=False)
        check("POST /google/login -> 303 to google",
              r.status_code == 303 and r.headers["location"].startswith("https://accounts.google.com/"))
        r = client.post("/api/auth/google/login", content="timezone=UTC",
                        headers={"X-GF-Proxy-Secret": SECRET, "Origin": "https://evil.example",
                                 "Content-Type": "application/x-www-form-urlencoded"}, follow_redirects=False)
        check("POST /google/login from another site -> 403", r.status_code == 403)
        r = client.get("/api/auth/google/login?timezone=UTC", headers={**HEAD, "X-Real-IP": "198.51.100.64"},
                       follow_redirects=False)
        check("GET /google/login still works", r.status_code == 302)
    else:
        print("skip google callback checks (google not configured here)")

    print("== #7 numbers and calc types")

    def raises(fn, status=400):
        try:
            fn()
        except HTTPException as e:
            return e.status_code == status
        return False

    check("float over 1e15 rejected", raises(lambda: saved_shapes.clean_number(1e300)))
    check("numeric string over 1e15 rejected", raises(lambda: saved_shapes.clean_number("1e20")))
    check("'nan' rejected", raises(lambda: saved_shapes.clean_number("nan")))
    check("'1e309' rejected", raises(lambda: saved_shapes.clean_number("1e309")))
    check("ordinary numbers fine", saved_shapes.clean_number(93.5) == 93.5 and saved_shapes.clean_number("88") == "88")
    check("huge weight rejected", raises(lambda: saved_shapes.clean_categories([{"name": "c", "weight": 1e300}])))
    check("category grade stays finite",
          saved_shapes.category_grade([{"score": 1e15, "total_points": 1e-300}]) is None)

    owner = f"gf-unit2-owner-{RUN}@example.com"
    emails.append(owner)
    r = register(owner, "198.51.100.70")
    oc = dict(r.cookies)
    h = {**HEAD, "X-Real-IP": "198.51.100.70"}
    r = TestClient(app, cookies=oc).post("/api/grades/save", headers=h, json={"name": "c", "overall_grade": 90, "categories": [
        {"name": "HW", "weight": 100, "assignments": [{"name": "a", "score": 9, "total_points": 10}]}]})
    cid = r.json()["id"]
    r = TestClient(app, cookies=oc).post("/api/grades/gpa/save", headers=h, json={"name": "g", "overallGPA": "3.5", "courses": []})
    gid = r.json()["id"]
    for bad in ({"overall_grade": "nan"}, {"overall_grade": "1e309"}, {"overall_grade": 1e16},
                {"total_points_possible": "Infinity"}, {"what_if_grade": 1e300}):
        r = TestClient(app, cookies=oc).put(f"/api/grades/{cid}", headers=h, json={"results": bad})
        check(f"PUT results {bad} -> 400", r.status_code == 400)
    r = TestClient(app, cookies=oc).put(f"/api/grades/{cid}", headers=h, json={"results": {"overall_grade": 91, "calculation_type": "gpa"}})
    check("PUT results can't set calculation_type", r.status_code == 200 and "calculation_type" not in r.json()["results"])
    check("PUT /{gpa id} -> 404", TestClient(app, cookies=oc).put(f"/api/grades/{gid}", headers=h, json={"name": "x"}).status_code == 404)
    check("GET /{gpa id} -> 404", TestClient(app, cookies=oc).get(f"/api/grades/{gid}", headers=h).status_code == 404)
    check("DELETE /{gpa id} -> 404", TestClient(app, cookies=oc).delete(f"/api/grades/{gid}", headers=h).status_code == 404)
    check("PUT /gpa/{grade id} -> 404", TestClient(app, cookies=oc).put(f"/api/grades/gpa/{cid}", headers=h, json={"name": "x"}).status_code == 404)
    check("DELETE /gpa/{grade id} -> 404", TestClient(app, cookies=oc).delete(f"/api/grades/gpa/{cid}", headers=h).status_code == 404)

    # bad old rows written before validation: numbers Postgres keeps but Python loads as inf
    bad_json = ('{"results":{"overall_grade":1e309,"total_points_earned":"nan"},"assignment_count":"lots",'
                '"categories":[{"name":"HW","grade":1e309},{"name":"Q","grade":"nan"},"junk"]}')
    db.execute(text("update saved_calculations set summary = cast(:s as json), results = cast(:r as json) where id = :id"),
               {"s": bad_json, "r": '{"overall_grade":1e309,"x":[1e309]}', "id": cid})
    db.execute(text("update categories set weight = 'Infinity', assignments = cast(:a as json) where calculation_id = :id"),
               {"a": '[{"name":"a","score":1e309,"total_points":10}]', "id": cid})
    db.execute(text("insert into saved_calculations (user_id, name, raw_data, results, calc_type, summary, created_at) "
                    "select user_id, 'nanrow', '', cast('{}' as json), 'grade', "
                    "cast('{\"results\":{\"overall_grade\":\"nan\"},\"categories\":[{\"name\":\"HW\",\"grade\":\"nan\"}]}' as json), now() "
                    "from saved_calculations where id = :id"), {"id": cid})
    db.commit()
    for path in ("/api/grades/dashboard/stats", "/api/grades/dashboard/trends?days=30", "/api/grades/saved",
                 "/api/grades/dashboard/recent?limit=5", f"/api/grades/{cid}"):
        r = TestClient(app, cookies=oc).get(path, headers=h)
        check(f"bad old rows don't 500 {path.split('?')[0]}", r.status_code == 200)
    stats = TestClient(app, cookies=oc).get("/api/grades/dashboard/stats", headers=h).json()
    check("stats come back finite", stats["average_grade"] == 0 and stats["category_averages"].get("HW") == 0)
finally:
    for e in emails:
        u = db.query(User).filter(User.email == e).first()
        if u:
            db.execute(text("delete from categories where calculation_id in "
                            "(select id from saved_calculations where user_id = :u)"), {"u": u.id})
            db.query(SavedCalculation).filter(SavedCalculation.user_id == u.id).delete(synchronize_session=False)
            db.query(UserSession).filter(UserSession.user_id == u.id).delete(synchronize_session=False)
            db.delete(u)
    db.commit()
    db.close()

print(f"== {results['pass']} passed, {results['fail']} failed")
sys.exit(1 if results["fail"] else 0)
