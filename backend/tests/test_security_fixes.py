"""
In-process checks for the security fixes that the endpoint suite can't reach from outside
(Google linking needs a real Google token, the limiter's eviction needs 50k keys).

Run inside the api container, against its database:
    docker compose ... exec -T api python - < backend/tests/test_security_fixes.py
It creates throwaway users (gf-unit-*@example.com) and deletes them at the end.
"""
import secrets
import sys
import time

sys.path.insert(0, "/app")

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import config
from app.auth.session_manager import RateLimiter, session_manager
from app.database.database import SessionLocal
from app.database.models import User, UserSession
from app.main import app
from app.routes.auth import link_google_user
from app.services import saved_shapes

results = {"pass": 0, "fail": 0}


def check(name, cond):
    results["pass" if cond else "fail"] += 1
    print(("ok   " if cond else "FAIL ") + name)


RUN = secrets.token_hex(4)
PW = f"Corr3ct-horse-{RUN}"
HEAD = {"X-GF-Proxy-Secret": config.PROXY_SECRET or "", "Origin": "http://localhost:5173"}
client = TestClient(app)


def login(email, password, ip):
    return client.post("/api/auth/login", json={"email": email, "password": password},
                       headers={**HEAD, "X-GF-Client-IP": ip})


def make_user(db, email, password=None, google_id=None):
    u = User(email=email, name="unit", timezone="UTC", google_id=google_id,
             hashed_password=session_manager.hash_password(password) if password else None)
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def sessions_of(db, user_id):
    return db.query(UserSession).filter(UserSession.user_id == user_id).count()


db = SessionLocal()
emails = []
try:
    print("== fix 1: google linking")
    victim = f"gf-unit-victim-{RUN}@example.com"
    emails.append(victim)
    # the attacker registered the victim's address with their own password and is signed in
    r = client.post("/api/auth/register", json={"email": victim, "password": PW, "name": "attacker"},
                    headers={**HEAD, "X-GF-Client-IP": "10.9.0.1"})
    check("attacker registers victim's email", r.status_code == 200)
    attacker_cookie = dict(r.cookies)
    check("attacker's login works before the link", login(victim, PW, "10.9.0.2").status_code == 200)
    u = db.query(User).filter(User.email == victim).one()
    check("attacker has 2 sessions", sessions_of(db, u.id) == 2)

    # the real owner signs in with Google (same verified email)
    linked = link_google_user(db, f"sub-real-{RUN}", victim.upper(), "Real", None, "America/New_York")
    db.expire_all()
    u = db.query(User).filter(User.email == victim).one()
    check("google linked to the account", linked is not None and linked.id == u.id and u.google_id == f"sub-real-{RUN}")
    check("old password cleared", u.hashed_password is None)
    check("all old sessions killed", sessions_of(db, u.id) == 0)
    r = client.get("/api/auth/me", cookies=attacker_cookie, headers=HEAD)
    check("attacker's cookie is dead", r.status_code == 401)
    r = login(victim, PW, "10.9.0.3")
    check("attacker's password login fails", r.status_code == 401)
    check("password login says use Google", r.json().get("code") == "google_only")

    # same Google account again: same user, no relink
    again = link_google_user(db, f"sub-real-{RUN}", victim, "Real", None, "UTC")
    check("same sub signs in to the same user", again is not None and again.id == u.id)

    # a different Google account claiming the same email must not take it over
    other = link_google_user(db, f"sub-other-{RUN}", victim, "Other", None, "UTC")
    db.expire_all()
    u = db.query(User).filter(User.email == victim).one()
    check("different sub on a linked email is refused", other is None)
    check("google_id not overwritten", u.google_id == f"sub-real-{RUN}")
    check("refusal didn't create a second user", db.query(User).filter(User.email == victim).count() == 1)

    fresh = f"gf-unit-fresh-{RUN}@example.com"
    emails.append(fresh)
    created = link_google_user(db, f"sub-fresh-{RUN}", fresh, "Fresh", None, "UTC")
    check("new google user created without a password", created is not None and created.hashed_password is None)

    print("== fix 5: limiter evicts, doesn't wipe")
    rl = RateLimiter(max_keys=100)
    for _ in range(10):
        rl.record("loginfail:victim|1.2.3.4", 900, cap=10)
    for i in range(1000):
        rl.record(f"junk-{i}", 900, cap=10)
        if i % 50 == 0:
            rl.count("loginfail:victim|1.2.3.4", 900)  # an active lockout keeps getting checked
    check("key count stays at the cap", len(rl) == 100)
    check("active lockout survived the flood", rl.count("loginfail:victim|1.2.3.4", 900) == 10)
    check("newest keys kept", rl.count("junk-999", 900) == 1)
    check("oldest keys evicted", rl.count("junk-0", 900) == 0)
    rl2 = RateLimiter(max_keys=100)
    for i in range(5):
        rl2.record(f"old-{i}", 900, cap=5)
    for i in range(150):
        rl2.record(f"new-{i}", 900, cap=5)
    check("untouched old keys go first", rl2.count("old-0", 900) == 0 and rl2.count("new-149", 900) == 1)
    for _ in range(1000):
        rl.record("one-key", 900, cap=5)
    check("per-key memory capped", len(rl._hits["one-key"]) == 5)
    blocked = [rl.hit("w", 3, 60) for _ in range(5)]
    check("hit() limits", blocked == [False, False, False, True, True])

    for i in range(15):
        login(f"ghost-{i}-{RUN}@example.com", "wrong-wrong", "10.9.1.1")
    keys = list(session_manager.rate_limiter._hits)
    check("made-up emails create no failure keys", not any("ghost-" in k for k in keys))
    pw_user = f"gf-unit-pw-{RUN}@example.com"
    emails.append(pw_user)
    make_user(db, pw_user, password=PW)
    login(pw_user, "wrong-wrong", "10.9.1.2")
    keys = list(session_manager.rate_limiter._hits)
    check("real account's failure keys exist",
          f"loginfail:{pw_user}|10.9.1.2" in keys and f"loginfail-any:{pw_user}" in keys)

    print("== fix 2: saved calc shapes")
    cats = saved_shapes.clean_categories([{"name": "HW", "weight": "50", "evil": 1, "assignments": [
        {"name": "a", "score": 9, "total_points": 10, "x": {"deep": 1}, "isHypothetical": False},
        {"name": "b", "score": 5, "total_points": 10, "isHypothetical": True},
    ]}])
    check("unknown keys dropped", "evil" not in cats[0] and "x" not in cats[0]["assignments"][0])
    s = saved_shapes.build_summary({"overall_grade": 90}, cats)
    check("summary skips what-ifs in the count", s["assignment_count"] == 1)
    check("summary has category grade", s["categories"][0]["grade"] == 70.0)

    def raises(fn, status):
        try:
            fn()
        except HTTPException as e:
            return e.status_code == status
        return False

    check("too many categories", raises(lambda: saved_shapes.clean_categories([{"name": "c"}] * 51), 400))
    check("too many assignments", raises(lambda: saved_shapes.clean_categories(
        [{"name": "c", "assignments": [{"name": "x"}] * 501}]), 400))
    check("bool score rejected", raises(lambda: saved_shapes.clean_assignment({"score": True}), 400))
    check("over 256KB rejected", raises(lambda: saved_shapes.check_total_size({"x": "a" * 270_000}), 413))
    check("raw_data over the paste cap", raises(
        lambda: saved_shapes.clean_raw_data("a" * (config.MAX_RAW_TEXT_CHARS + 1), ""), 400))
    check("paste cap is 50k", config.MAX_RAW_TEXT_CHARS == 50_000)
finally:
    for e in emails:
        db.query(User).filter(User.email == e).delete(synchronize_session=False)
    db.commit()
    db.close()

print(f"== {results['pass']} passed, {results['fail']} failed")
sys.exit(1 if results["fail"] else 0)
