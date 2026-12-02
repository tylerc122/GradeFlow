#!/bin/bash
# endpoint tests against the dev stack; prints statuses only
# usage: GF_PROXY_SECRET_FILE=... GF_SSH=<ssh-to-cygnus command> bash backend/tests/endpoints.sh  (from the Mac, over Tailscale)
B=${GF_API:-http://100.111.3.75:8149}
S=$(cat "${GF_PROXY_SECRET_FILE:?file with the dev proxy secret}")
O=http://localhost:5173
T=$(mktemp -d); trap 'rm -rf $T' EXIT
pass=0; fail=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "ok   $1 ($3)"; else fail=$((fail+1)); echo "FAIL $1 expected $2 got $3"; fi; }
# c JAR IP METHOD PATH [curl args...]  -> prints status, body in $T/body, headers in $T/h
c() { local jar=$1 ip=$2 m=$3 p=$4; shift 4
  curl -s -o $T/body -D $T/h -w '%{http_code}' -X $m -b $T/$jar -c $T/$jar \
    -H "X-GF-Proxy-Secret: $S" -H "X-GF-Client-IP: $ip" -H "Origin: $O" "$@" "$B$p"; }
J='-H Content-Type:application/json'
RUN=$(date +%s)
EA="gf-test-a-$RUN@example.com"; EB="gf-test-b-$RUN@example.com"; PW="Corr3ct-horse-$RUN"

echo "== proxy secret"
check "no secret /api/auth/me" 403 $(curl -s -o /dev/null -w '%{http_code}' $B/api/auth/me)
check "no secret /" 403 $(curl -s -o /dev/null -w '%{http_code}' $B/)
check "wrong secret" 403 $(curl -s -o /dev/null -w '%{http_code}' -H "X-GF-Proxy-Secret: ${S}x" $B/api/auth/me)
check "secret ok /" 200 $(c j0 10.0.0.1 GET /)
check "docs off" 404 $(c j0 10.0.0.1 GET /docs)
check "openapi off" 404 $(c j0 10.0.0.1 GET /openapi.json)
check "dotfile blocked" 403 $(c j0 10.0.0.1 GET /.env)
grep -qi '^x-content-type-options: nosniff' $T/h && grep -qi '^content-security-policy' $T/h && grep -qi '^x-frame-options: DENY' $T/h; check "security headers" 0 $?
grep -qi '^server:' $T/h; check "no server header" 1 $?

echo "== register/login"
check "register no origin" 403 $(curl -s -o /dev/null -w '%{http_code}' -H "X-GF-Proxy-Secret: $S" $J -d "{\"email\":\"$EA\",\"password\":\"$PW\",\"name\":\"A\"}" $B/api/auth/register)
check "register evil origin" 403 $(curl -s -o /dev/null -w '%{http_code}' -H "X-GF-Proxy-Secret: $S" -H "Origin: https://evil.example" $J -d "{\"email\":\"$EA\",\"password\":\"$PW\",\"name\":\"A\"}" $B/api/auth/register)
check "register evil referer only" 403 $(curl -s -o /dev/null -w '%{http_code}' -H "X-GF-Proxy-Secret: $S" -H "Referer: https://evil.example/x" $J -d "{}" $B/api/auth/register)
check "register short pw" 400 $(c ja 10.0.1.1 POST /api/auth/register $J -d "{\"email\":\"$EA\",\"password\":\"short\",\"name\":\"A\"}")
check "register bad tz ok(cleaned)" 200 $(c ja 10.0.1.1 POST /api/auth/register $J -d "{\"email\":\"$EA\",\"password\":\"$PW\",\"name\":\"A\",\"timezone\":\"Not/AZone\"}")
grep -q '"timezone":"UTC"' $T/body; check "bad tz stored as UTC" 0 $?
grep -i '^set-cookie: gf_session' $T/h | grep -qi 'httponly' && grep -i '^set-cookie: gf_session' $T/h | grep -qi 'samesite=lax' && ! grep -i '^set-cookie: gf_session' $T/h | grep -qi 'domain='; check "cookie httponly lax host-only" 0 $?
check "register dup" 400 $(c jx 10.0.1.1 POST /api/auth/register $J -d "{\"email\":\"$EA\",\"password\":\"$PW\",\"name\":\"A\"}")
check "me A" 200 $(c ja 10.0.1.1 GET /api/auth/me)
check "users/me A" 200 $(c ja 10.0.1.1 GET /api/users/me)
check "register B" 200 $(c jb 10.0.1.2 POST /api/auth/register $J -d "{\"email\":\"$EB\",\"password\":\"$PW\",\"name\":\"B\",\"timezone\":\"America/New_York\"}")
check "login wrong pw" 401 $(c jx 10.0.1.3 POST /api/auth/login $J -d "{\"email\":\"$EA\",\"password\":\"nope-nope-nope\"}")
check "login unknown email" 401 $(c jx 10.0.1.3 POST /api/auth/login $J -d "{\"email\":\"nobody-$RUN@example.com\",\"password\":\"nope-nope-nope\"}")
check "register A again, other case" 400 $(c jx 10.0.1.3 POST /api/auth/register $J -d "{\"email\":\"GF-TEST-A-$RUN@Example.com\",\"password\":\"$PW\",\"name\":\"A\"}")
check "login A, other case" 200 $(c jx 10.0.1.3 POST /api/auth/login $J -d "{\"email\":\"Gf-Test-A-$RUN@EXAMPLE.com\",\"password\":\"$PW\"}")
check "login A" 200 $(c ja2 10.0.1.3 POST /api/auth/login $J -d "{\"email\":\"$EA\",\"password\":\"$PW\",\"timezone\":\"Europe/Paris\"}")
check "validation 422" 422 $(c jx 10.0.1.3 POST /api/auth/login $J -d "{\"email\":\"not-an-email\",\"password\":\"secretvalue123\"}")
grep -q secretvalue123 $T/body; check "422 doesn't echo password" 1 $?
check "timezone put bad" 400 $(c ja 10.0.1.1 PUT /api/users/timezone $J -d '{"timezone":"../../etc"}')
check "timezone put ok" 200 $(c ja 10.0.1.1 PUT /api/users/timezone $J -d '{"timezone":"America/Chicago"}')

echo "== grades, A's data"
RAW=$'Homework 1\nDue: Jan 5, 2026\nAssignment\nGraded\n9\n/10\nQuiz 1\nGraded\n8\n/10\nMidterm Exam\nTest\nUpcoming\n-\n/100'
check "calculate raw" 200 $(c j0 10.0.2.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' -H 'X-Grade-Categories: ["Homework","Quizzes","Exams"]' --data-binary "$RAW")
grep -q '"overall_grade":85' $T/body; check "calculate result 85%" 0 $?
check "calculate garbage" 400 $(c j0 10.0.2.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary 'nothing here')
check "calculate bad header ignored" 200 $(c j0 10.0.2.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' -H 'X-Grade-Categories: {{{' --data-binary "$RAW")
check "calculate inf" 400 $(c j0 10.0.2.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary "$(printf 'X\nGraded\n%s\n/%s' $(printf '9%.0s' $(seq 400)) $(printf '9%.0s' $(seq 400)))")
SAVE='{"name":"CS 1111","raw_data":"x","overall_grade":85,"total_points_earned":17,"total_points_possible":20,"categories":[{"name":"Homework","weight":50,"assignments":[{"name":"HW1","score":9,"total_points":10}]}]}'
check "save A" 200 $(c ja 10.0.2.2 POST /api/grades/save $J -d "$SAVE")
CA=$(sed -E 's/.*"id":([0-9]+).*/\1/' $T/body)
check "save NaN" 400 $(c ja 10.0.2.2 POST /api/grades/save $J -d '{"name":"x","overall_grade":NaN}')
check "save huge int" 400 $(c ja 10.0.2.2 POST /api/grades/save $J -d '{"name":"x","overall_grade":1'$(printf '0%.0s' $(seq 30))'}')
check "save long name" 400 $(c ja 10.0.2.2 POST /api/grades/save $J -d "{\"name\":\"$(printf 'a%.0s' $(seq 300))\"}")
check "save categories not list" 400 $(c ja 10.0.2.2 POST /api/grades/save $J -d '{"categories":"x"}')
check "get own" 200 $(c ja 10.0.2.2 GET /api/grades/$CA)
check "put own" 200 $(c ja 10.0.2.2 PUT /api/grades/$CA $J -d '{"name":"renamed","categories":[]}')
check "saved list" 200 $(c ja 10.0.2.2 GET /api/grades/saved)
check "dash stats" 200 $(c ja 10.0.2.2 GET /api/grades/dashboard/stats)
check "dash recent" 200 $(c ja 10.0.2.2 GET "/api/grades/dashboard/recent?limit=5")
check "dash recent bad limit" 422 $(c ja 10.0.2.2 GET "/api/grades/dashboard/recent?limit=100000")
check "dash trends" 200 $(c ja 10.0.2.2 GET "/api/grades/dashboard/trends?days=90")
GPA='{"name":"Fall","overallGPA":"3.50","majorGPA":"3.70","courses":[{"name":"x","grade":"A","credits":3}],"majorCourses":[]}'
check "gpa save" 200 $(c ja 10.0.2.2 POST /api/grades/gpa/save $J -d "$GPA")
GA=$(sed -E 's/.*"id":([0-9]+).*/\1/' $T/body)
check "gpa list" 200 $(c ja 10.0.2.2 GET /api/grades/gpa/saved)
check "gpa get" 200 $(c ja 10.0.2.2 GET /api/grades/gpa/$GA)
check "gpa put" 200 $(c ja 10.0.2.2 PUT /api/grades/gpa/$GA $J -d "$GPA")
check "gpa get on regular calc" 404 $(c ja 10.0.2.2 GET /api/grades/gpa/$CA)

echo "== cross-user (B on A's ids)"
check "B get A calc" 404 $(c jb 10.0.3.1 GET /api/grades/$CA)
check "B put A calc" 404 $(c jb 10.0.3.1 PUT /api/grades/$CA $J -d '{"name":"pwned"}')
check "B delete A calc" 404 $(c jb 10.0.3.1 DELETE /api/grades/$CA)
check "B get A gpa" 404 $(c jb 10.0.3.1 GET /api/grades/gpa/$GA)
check "B put A gpa" 404 $(c jb 10.0.3.1 PUT /api/grades/gpa/$GA $J -d "$GPA")
check "B delete A gpa" 404 $(c jb 10.0.3.1 DELETE /api/grades/gpa/$GA)
check "B saved list" 200 $(c jb 10.0.3.1 GET /api/grades/saved)
check "B list is empty" "[]" "$(cat $T/body)"
check "B get restored user's calc 1" 404 $(c jb 10.0.3.1 GET /api/grades/1)
check "anon get calc" 401 $(c jn 10.0.3.2 GET /api/grades/$CA)
check "anon save" 401 $(c jn 10.0.3.2 POST /api/grades/save $J -d "$SAVE")
check "A calc still named renamed" 200 $(c ja 10.0.2.2 GET /api/grades/$CA)
grep -q '"name":"renamed"' $T/body; check "A calc untouched" 0 $?
check "gpa delete own" 200 $(c ja 10.0.2.2 DELETE /api/grades/gpa/$GA)
check "delete own" 200 $(c ja 10.0.2.2 DELETE /api/grades/$CA)

echo "== input limits"
head -c 1100000 /dev/zero | tr '\0' 'a' > $T/big
check "1.1MB body" 413 $(c j0 10.0.4.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary @$T/big)
check "1.1MB chunked" 413 $(c j0 10.0.4.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' -H 'Transfer-Encoding: chunked' --data-binary @$T/big)
head -c 60000 /dev/zero | tr '\0' 'a' > $T/line60
check "60k paste -> 413" 413 $(c j0 10.0.4.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary @$T/line60)
head -c 49000 /dev/zero | tr '\0' 'a' > $T/line
s=$(perl -MTime::HiRes=time -e "printf q{%d}, time*1e9"); r=$(c j0 10.0.4.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary @$T/line); e=$(( ($(perl -MTime::HiRes=time -e "printf q{%d}, time*1e9")-s)/1000000 ))
check "49k single line (redos) -> 400" 400 $r; echo "     took ${e}ms"
for i in $(seq 4400); do printf 'a b\nGraded\n'; done > $T/lines
s=$(perl -MTime::HiRes=time -e "printf q{%d}, time*1e9"); r=$(c j0 10.0.4.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary @$T/lines); e=$(( ($(perl -MTime::HiRes=time -e "printf q{%d}, time*1e9")-s)/1000000 ))
check "many near-miss lines -> 400" 400 $r; echo "     took ${e}ms"
for i in $(seq 2400); do printf 'HW %d\nGraded\n5\n/10\n' $i; done > $T/many
s=$(perl -MTime::HiRes=time -e "printf q{%d}, time*1e9"); r=$(c j0 10.0.4.1 POST /api/grades/calculate/raw -H 'Content-Type: text/plain' --data-binary @$T/many); e=$(( ($(perl -MTime::HiRes=time -e "printf q{%d}, time*1e9")-s)/1000000 ))
check "2400 assignments capped" 200 $r; echo "     took ${e}ms, returned $(grep -o '"name"' $T/body | wc -l) assignments"
check "malformed json" 422 $(c ja 10.0.4.1 POST /api/grades/save $J -d '{"name":')

echo "== sessions"
check "logout A" 200 $(c ja 10.0.5.1 POST /api/auth/logout)
check "me after logout" 401 $(c ja 10.0.5.1 GET /api/auth/me)
check "logout without origin" 403 $(curl -s -o /dev/null -w '%{http_code}' -X POST -H "X-GF-Proxy-Secret: $S" -b $T/ja2 $B/api/auth/logout)
check "A second session still ok" 200 $(c ja2 10.0.5.1 GET /api/auth/me)
:
echo "update user_sessions set expires_at = now() at time zone 'utc' - interval '1 minute' where user_id = (select id from users where email='$EA')" | ${GF_SSH:?ssh wrapper for cygnus} 'cd ~/apps/gradeflow-dev/deploy && docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U postgres -d gradeflow -qtA' >/dev/null
check "expired session" 401 $(c ja2 10.0.5.1 GET /api/auth/me)
grep -q 'Internal' $T/body; check "no internals in 401" 1 $?

echo "== rate limits"
codes=""; for i in $(seq 12); do codes="$codes $(c jx 10.0.6.1 POST /api/auth/login $J -d "{\"email\":\"$EB\",\"password\":\"wrong-pass-$i\"}")"; done
echo "     B failed logins from one IP: $codes"
check "attacker IP locked on B" 429 $(c jx 10.0.6.1 POST /api/auth/login $J -d "{\"email\":\"$EB\",\"password\":\"$PW\"}")
check "B's owner from another IP not locked" 200 $(c jb2 10.0.6.99 POST /api/auth/login $J -d "{\"email\":\"$EB\",\"password\":\"$PW\"}")
for ip in 2 3 4; do for i in $(seq 10); do c jx 10.0.6.$ip POST /api/auth/login $J -d "{\"email\":\"$EB\",\"password\":\"wrong-$i\"}" >/dev/null; done; done
s=$(perl -MTime::HiRes=time -e "printf q{%d}, time*1e3"); r=$(c jb3 10.0.6.98 POST /api/auth/login $J -d "{\"email\":\"$EB\",\"password\":\"$PW\"}"); e=$(( $(perl -MTime::HiRes=time -e "printf q{%d}, time*1e3")-s ))
check "B after 40 failures everywhere: still logs in" 200 $r; echo "     took ${e}ms (slowed)"
[ $e -ge 1900 ]; check "slowdown applied" 0 $?
codes=""; for i in $(seq 15); do codes="$codes $(c jx 10.0.6.200 POST /api/auth/login $J -d "{\"email\":\"ghost$i-$RUN@example.com\",\"password\":\"x\"}")"; done
echo "     15 different nonexistent emails, one IP: $codes"
codes=""; for i in $(seq 22); do codes="$codes $(c jx 10.0.7.1 POST /api/auth/login $J -d "{\"email\":\"r$i-$RUN@example.com\",\"password\":\"wrong-pass\"}")"; done
echo "     22 logins from one IP: $codes"
check "per-IP login limit" 429 $(c jx 10.0.7.1 POST /api/auth/login $J -d "{\"email\":\"z-$RUN@example.com\",\"password\":\"wrong-pass\"}")
check "other IP unaffected" 401 $(c jx 10.0.7.2 POST /api/auth/login $J -d "{\"email\":\"z-$RUN@example.com\",\"password\":\"wrong-pass\"}")
check "client-ip ignored without secret" 403 $(curl -s -o /dev/null -w '%{http_code}' -H "X-GF-Client-IP: 1.2.3.4" $B/api/auth/me)

echo "== google oauth"
check "google login redirect" 302 $(c jg 10.0.8.1 GET "/api/auth/google/login?timezone=America/New_York")
grep -i '^location:' $T/h | grep -q 'https://accounts.google.com/' && grep -i '^location:' $T/h | grep -q 'state=' && grep -i '^location:' $T/h | grep -q 'redirect_uri=https%3A%2F%2Fwww.gradeflow.org%2Fapi%2Fauth%2Fgoogle%2Fcallback'; check "google redirect has state + www redirect_uri" 0 $?
check "callback forged state" 302 $(c jg 10.0.8.1 GET "/api/auth/google/callback?state=forged&code=x")
grep -i '^location:' $T/h | grep -q 'https://www.gradeflow.org/login?error=google_auth_failed'; check "callback -> error page" 0 $?
check "callback no cookie" 302 $(c jn2 10.0.8.2 GET "/api/auth/google/callback?state=x&code=y")

echo "== saved calcs: shapes, caps, light lists"
check "login A for saves" 200 $(c js 10.0.10.1 POST /api/auth/login $J -d "{\"email\":\"$EA\",\"password\":\"$PW\"}")
EXTRA='{"name":"Extra keys","raw_data":"","overall_grade":90,"categories":[{"name":"HW","weight":100,"assignments":[{"name":"HW1","score":9,"total_points":10,"evil":"y","__proto__":{"x":1},"isHypothetical":false}]}],"manualGrades":[{"value":"90","grade":"A","isLetter":false,"junk":1}]}'
check "save with unknown keys" 200 $(c js 10.0.10.1 POST /api/grades/save $J -d "$EXTRA")
CX=$(sed -E 's/.*"id":([0-9]+).*/\1/' $T/body)
check "get it back" 200 $(c js 10.0.10.1 GET /api/grades/$CX)
! grep -q 'evil\|junk\|__proto__' $T/body; check "unknown keys dropped" 0 $?
check "assignment name too long" 400 $(c js 10.0.10.1 POST /api/grades/save $J -d "{\"categories\":[{\"name\":\"h\",\"weight\":1,\"assignments\":[{\"name\":\"$(printf 'a%.0s' $(seq 400))\"}]}]}")
check "assignment score wrong type" 400 $(c js 10.0.10.1 POST /api/grades/save $J -d '{"categories":[{"name":"h","weight":1,"assignments":[{"name":"x","score":{"a":1}}]}]}')
check "assignment not an object" 400 $(c js 10.0.10.1 POST /api/grades/save $J -d '{"categories":[{"name":"h","weight":1,"assignments":["x"]}]}')
check "raw_data over 50k" 400 $(c js 10.0.10.1 POST /api/grades/save $J --data-binary @<(printf '{"name":"r","raw_data":"%s"}' "$(head -c 51000 /dev/zero | tr '\0' a)"))
node -e 'const a=[];for(let i=0;i<450;i++)a.push({name:"x".repeat(280),score:1,total_points:2});const c=[0,1,2].map(k=>({name:"c"+k,weight:1,assignments:a}));process.stdout.write(JSON.stringify({name:"big",categories:c}))' > $T/big256
echo "     big save body: $(wc -c < $T/big256) bytes"
check "save over 256KB" 413 $(c js 10.0.10.1 POST /api/grades/save $J --data-binary @$T/big256)
check "saved list" 200 $(c js 10.0.10.1 GET /api/grades/saved)
! grep -q '"raw_data"\|"assignments"' $T/body && grep -q '"assignment_count":1' $T/body && grep -q '"category_count":1' $T/body; check "list rows are light" 0 $?
check "saved list limit=1" 200 $(c js 10.0.10.1 GET "/api/grades/saved?limit=1")
check "limit=1 gives 1 row" 1 $(grep -o '"id":' $T/body | wc -l | tr -d ' ')
check "saved list limit=500" 422 $(c js 10.0.10.1 GET "/api/grades/saved?limit=500")
check "dash stats from summaries" 200 $(c js 10.0.10.1 GET /api/grades/dashboard/stats)
grep -q '"total_assignments":1' $T/body && grep -q '"HW":90' $T/body; check "stats numbers" 0 $?
check "dash trends" 200 $(c js 10.0.10.1 GET "/api/grades/dashboard/trends?days=1")
grep -q '"HW":\[{' $T/body; check "trend has category" 0 $?
check "dash recent light" 200 $(c js 10.0.10.1 GET "/api/grades/dashboard/recent?limit=2")
! grep -q '"assignments"' $T/body; check "recent rows are light" 0 $?
PUTX='{"name":"Extra keys 2","categories":[{"name":"HW","weight":100,"assignments":[{"name":"HW1","score":5,"total_points":10},{"name":"HW2","score":5,"total_points":10,"isHypothetical":true}]}],"results":{"overall_grade":50,"total_points_earned":5,"total_points_possible":10,"calculation_mode":"blackboard","calculation_type":"gpa","manual_grades":[]}}'
check "put updates summary" 200 $(c js 10.0.10.1 PUT /api/grades/$CX $J -d "$PUTX")
! grep -q '"calculation_type"' $T/body; check "can't turn a calc into a gpa" 0 $?
c js 10.0.10.1 GET /api/grades/saved >/dev/null; grep -q '"overall_grade":50' $T/body && grep -q '"assignment_count":1' $T/body; check "list reflects update (hypothetical not counted)" 0 $?
GPA2='{"name":"G","overallGPA":"3.00","majorGPA":"3.00","courses":[{"id":"c-1","title":"Algo","grade":"A","credits":"3","isForMajor":true,"isHidden":false,"bogus":"z"}]}'
check "gpa save" 200 $(c js 10.0.10.1 POST /api/grades/gpa/save $J -d "$GPA2")
GX=$(sed -E 's/.*"id":([0-9]+).*/\1/' $T/body)
check "gpa list limit=1" 200 $(c js 10.0.10.1 GET "/api/grades/gpa/saved?limit=1")
grep -q '"title":"Algo"' $T/body && ! grep -q bogus $T/body; check "gpa course cleaned" 0 $?
check "gpa via regular route is 404" 404 $(c js 10.0.10.1 GET /api/grades/$GX)
check "too many courses" 400 $(c js 10.0.10.1 POST /api/grades/gpa/save $J -d "{\"courses\":[$(for i in $(seq 101); do printf '{"title":"t"},'; done | sed 's/,$//')]}")
# per-user cap: fill A up to 199 rows directly in the db, then one more save works and the next is refused
echo "insert into saved_calculations (user_id, name, raw_data, results, created_at, calc_type, summary) select u.id, 'filler', '', '{}', now(), 'grade', '{}' from users u, generate_series(1, 199 - (select count(*) from saved_calculations s where s.user_id=u.id and s.calc_type='grade')) where u.email='$EA'" | ${GF_SSH:?ssh wrapper for cygnus} 'cd ~/apps/gradeflow-dev/deploy && docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U postgres -d gradeflow -qtA' >/dev/null
check "save #200" 200 $(c js 10.0.10.1 POST /api/grades/save $J -d '{"name":"200th"}')
check "save #201 refused" 409 $(c js 10.0.10.1 POST /api/grades/save $J -d '{"name":"201st"}')
check "list caps at 200 rows" 200 $(c js 10.0.10.1 GET /api/grades/saved)
check "200 rows" 200 $(grep -o '"id":' $T/body | wc -l | tr -d ' ')
check "page 2 empty" 200 $(c js 10.0.10.1 GET "/api/grades/saved?offset=200")
check "page 2 is []" "[]" "$(cat $T/body)"
# per-user write limit: 120 writes per 10 min (deletes of a missing id still count)
codes=""; for i in $(seq 120); do c js 10.0.11.$i DELETE /api/grades/999999999 >/dev/null; done
check "write #121 rate limited" 429 $(c js 10.0.11.250 DELETE /api/grades/999999999)
grep -qi '^retry-after' $T/h; check "429 has Retry-After" 0 $?

echo "== parser concurrency"
for i in $(seq 4400); do printf 'a b\nGraded\n'; done > $T/heavy
for i in $(seq 8); do curl -s -o /dev/null -w '%{http_code}\n' -X POST -H "X-GF-Proxy-Secret: $S" -H "X-GF-Client-IP: 10.0.12.$i" -H "Origin: $O" -H 'Content-Type: text/plain' --data-binary @$T/heavy $B/api/grades/calculate/raw > $T/par$i & done
s=$(perl -MTime::HiRes=time -e "printf q{%d}, time*1e3"); r=$(c j0 10.0.12.100 GET /api/test-cors); e=$(( $(perl -MTime::HiRes=time -e "printf q{%d}, time*1e3")-s ))
wait
echo "     8 parallel heavy parses: $(cat $T/par* | sort | uniq -c | tr '\n' ' ')"
echo "     a plain GET during them took ${e}ms ($r)"
check "other requests stay fast during parses" 0 $([ $e -lt 1000 ] && echo 0 || echo 1)

echo "== disabled + google-only accounts"
echo "update users set hashed_password = null where email='$EB'" | ${GF_SSH:?ssh wrapper for cygnus} 'cd ~/apps/gradeflow-dev/deploy && docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U postgres -d gradeflow -qtA' >/dev/null
check "google-only account, password login" 401 $(c jx 10.0.13.1 POST /api/auth/login $J -d "{\"email\":\"$EB\",\"password\":\"$PW\"}")
grep -q '"code":"google_only"' $T/body; check "says use Google" 0 $?
check "B still signed in before disable" 200 $(c jb 10.0.13.2 GET /api/auth/me)
echo "update users set is_active = false where email='$EB'" | ${GF_SSH:?ssh wrapper for cygnus} 'cd ~/apps/gradeflow-dev/deploy && docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U postgres -d gradeflow -qtA' >/dev/null
check "disabled user's session dead" 401 $(c jb 10.0.13.2 GET /api/auth/me)
echo "update users set is_active = true where email='$EB'" | ${GF_SSH:?ssh wrapper for cygnus} 'cd ~/apps/gradeflow-dev/deploy && docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U postgres -d gradeflow -qtA' >/dev/null
check "re-enabled, session back" 200 $(c jb 10.0.13.2 GET /api/auth/me)

echo "== round 2: ipv6 /64, x-real-ip, origin null, google POST, numbers"
# r JAR XREALIP METHOD PATH [curl args...]: like c but names the visitor in X-Real-IP (as Vercel does)
r() { local jar=$1 ip=$2 m=$3 p=$4; shift 4
  curl -s -o $T/body -D $T/h -w '%{http_code}' -X $m -b $T/$jar -c $T/$jar \
    -H "X-GF-Proxy-Secret: $S" -H "X-Real-IP: $ip" -H "Origin: $O" "$@" "$B$p"; }
P6="2001:db8:$(printf %x $((RUN % 65536))):"
codes=""; for i in $(seq 21); do codes="$codes $(r jx "${P6}1::$(printf %x $i)" POST /api/auth/login $J -d "{\"email\":\"v6-$i-$RUN@example.com\",\"password\":\"wrong-pass\"}")"; done
echo "     21 logins, one /64, new interface id each:$codes"
check "rotating ipv6 in one /64 is limited" 429 $(r jx "${P6}1::ffff" POST /api/auth/login $J -d "{\"email\":\"v6-$RUN@example.com\",\"password\":\"wrong-pass\"}")
check "next /64 isn't" 401 $(r jx "${P6}2::1" POST /api/auth/login $J -d "{\"email\":\"v6-$RUN@example.com\",\"password\":\"wrong-pass\"}")
check "x-real-ip without secret -> 403" 403 $(curl -s -o /dev/null -w '%{http_code}' -H "X-Real-IP: 1.2.3.4" $B/api/auth/me)
check "Origin null + good referer -> 403" 403 $(curl -s -o /dev/null -w '%{http_code}' -X POST -H "X-GF-Proxy-Secret: $S" -H 'Origin: null' -H "Referer: $O/calculator" $B/api/auth/logout)
check "no Origin + good referer passes csrf" 401 $(curl -s -o /dev/null -w '%{http_code}' -X POST -H "X-GF-Proxy-Secret: $S" -H "Referer: $O/calculator" $B/api/auth/logout)
check "google login POST" 303 $(r jg2 10.0.14.1 POST /api/auth/google/login -H 'Content-Type: application/x-www-form-urlencoded' --data 'timezone=America%2FDenver')
grep -i '^location:' $T/h | grep -q 'https://accounts.google.com/'; check "google POST -> google" 0 $?
check "google login POST from evil origin" 403 $(curl -s -o /dev/null -w '%{http_code}' -X POST -H "X-GF-Proxy-Secret: $S" -H 'Origin: https://evil.example' $B/api/auth/google/login)
EC="gf-test-c-$RUN@example.com"   # A already spent its write budget above
check "register C for round 2" 200 $(r jr 10.0.14.2 POST /api/auth/register $J -d "{\"email\":\"$EC\",\"password\":\"$PW\",\"name\":\"C\"}")
check "save for round 2" 200 $(r jr 10.0.14.2 POST /api/grades/save $J -d "$SAVE")
CR=$(sed -E 's/.*"id":([0-9]+).*/\1/' $T/body)
check "gpa for round 2" 200 $(r jr 10.0.14.2 POST /api/grades/gpa/save $J -d "$GPA")
GR=$(sed -E 's/.*"id":([0-9]+).*/\1/' $T/body)
check "put results nan" 400 $(r jr 10.0.14.2 PUT /api/grades/$CR $J -d '{"results":{"overall_grade":"nan"}}')
check "put results 1e309" 400 $(r jr 10.0.14.2 PUT /api/grades/$CR $J -d '{"results":{"overall_grade":"1e309"}}')
check "put results 1e300" 400 $(r jr 10.0.14.2 PUT /api/grades/$CR $J -d '{"results":{"overall_grade":1e300}}')
check "put results ok" 200 $(r jr 10.0.14.2 PUT /api/grades/$CR $J -d '{"results":{"overall_grade":88}}')
check "put gpa id on grade route" 404 $(r jr 10.0.14.2 PUT /api/grades/$GR $J -d '{"name":"x"}')
check "put grade id on gpa route" 404 $(r jr 10.0.14.2 PUT /api/grades/gpa/$CR $J -d "$GPA")
check "dash stats still 200" 200 $(r jr 10.0.14.2 GET /api/grades/dashboard/stats)
check "delete C" 200 $(r jr 10.0.14.2 DELETE /api/users/me)

echo "== delete account"
check "delete B" 200 $(c jb 10.0.9.1 DELETE /api/users/me $J -d '{"feedback":"test"}')
check "B gone" 401 $(c jb 10.0.9.1 GET /api/auth/me)
# cleanup A
c ja3 10.0.9.2 POST /api/auth/login $J -d "{\"email\":\"$EA\",\"password\":\"$PW\"}" >/dev/null
check "delete A" 200 $(c ja3 10.0.9.2 DELETE /api/users/me)
echo "== $pass passed, $fail failed"
