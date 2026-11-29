#!/usr/bin/env bash
# 顧客ログインのcookie式レート制限(管理者が設定・0で無効)のスモークテスト。
# 前提: ローカルで preview が動いていて DB が空。使い方: bash scripts/smoke-ratelimit.sh
BASE=${BASE:-http://127.0.0.1:4173}
SETUP_TOKEN=${SETUP_TOKEN:-local-setup-token-for-testing}
TMP=$(mktemp -d)
pass=0; fail=0
cd "$(dirname "$0")/.." || exit 1
req() { local jar=$1 method=$2 path=$3 body=${4:-}
  local args=(-s -o "$TMP/body" -w '%{http_code}' -X "$method" -b "$jar" -c "$jar" -H "Origin: $BASE")
  [ -n "$body" ] && args+=(-H 'content-type: application/json' --data "$body")
  curl "${args[@]}" "$BASE$path" > "$TMP/code"; }
code() { cat "$TMP/code"; }
body() { cat "$TMP/body"; }
jget() { python3 -I -c "import sys,json;d=json.load(open('$TMP/body'));print(eval('d'+sys.argv[1]))" "$1"; }
check() { if [ "$(code)" = "$2" ]; then pass=$((pass+1)); echo "  ok   $1 ($2)"; else fail=$((fail+1)); echo "  FAIL $1: expected $2 got $(code): $(body | head -c 300)"; fi; }
expect() { if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "  ok   $1 ($3)"; else fail=$((fail+1)); echo "  FAIL $1: expected '$2' got '$3'"; fi; }
sqlv() { npx wrangler d1 execute DB --local --json --command "$1" 2>/dev/null | python3 -I -c "import json,sys;r=json.load(sys.stdin)[0]['results'];print(list(r[0].values())[0] if r else '')"; }
ADMIN=$TMP/admin.jar; ANON=$TMP/anon.jar; A2=$TMP/a2.jar; A3=$TMP/a3.jar; CUST=$TMP/cust.jar; ST=$TMP/staff.jar
bad() { req $1 POST /api/auth/login '{"loginId":"taro@example.com","password":"wrongpass1"}'; }
good() { req $1 POST /api/auth/login '{"loginId":"taro@example.com","password":"custpass12"}'; }

echo "== 準備 =="
curl -s -o /dev/null -c $ADMIN -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin
req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; check "管理者ログイン" 200
req $CUST POST /api/auth/register '{"email":"taro@example.com","password":"custpass12","nickname":"たろう"}'; check "顧客登録" 201
req $ADMIN POST /api/admin/shops '{"name":"3A","displayName":"3A"}'; S=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$S\",\"loginId\":\"mgr-a\",\"password\":\"mgrpass123\",\"nickname\":\"責任者\"}"; check "責任者を作る" 201

echo "== 設定 =="
req $ADMIN GET /api/admin/settings/login-limit; check "既定の取得" 200; expect "既定は10回" 10 "$(jget "['maxAttempts']")"; expect "既定は10分" 600 "$(jget "['windowSeconds']")"
req $CUST GET /api/admin/settings/login-limit; check "顧客は不可" 403
req $CUST PUT /api/admin/settings/login-limit '{"maxAttempts":3,"windowSeconds":60}'; check "顧客は変更不可" 403
req $ADMIN PUT /api/admin/settings/login-limit '{"maxAttempts":-1,"windowSeconds":60}'; check "負の回数は400" 400
req $ADMIN PUT /api/admin/settings/login-limit '{"maxAttempts":3,"windowSeconds":1}'; check "短すぎる時間は400" 400
req $ADMIN PUT /api/admin/settings/login-limit '{"maxAttempts":3,"windowSeconds":60}'; check "3回/60秒に設定" 200
expect "設定の監査ログ" 1 "$(sqlv "SELECT count(*)>0 FROM audit_logs WHERE action='settings.login_limit'")"

echo "== 制限 =="
bad $ANON; check "1回目の失敗" 401
bad $ANON; check "2回目の失敗" 401
bad $ANON; check "3回目の失敗" 401
bad $ANON; check "上限に達すると429" 429; expect "コード" LOGIN_RATE_LIMITED "$(jget "['error']['code']")"
good $ANON; check "上限中は正しいパスワードでも429" 429
good $A2; check "別のcookie(別の端末)は影響を受けない" 200
bad $A3; check "新しいcookieは別カウント" 401
req $ANON POST /api/auth/login '{"loginId":"nobody@example.com","password":"x"}'; check "存在しないIDの試行も同じcookieなら数える" 429
echo "     cookie jar を消すと数え直し:"; rm -f $ANON; bad $ANON; check "cookieを消した直後" 401

echo "== 成功でリセット =="
A3=$TMP/a4.jar
bad $A3; bad $A3; good $A3; check "2回失敗のあとの成功" 200
bad $A3; check "成功のあとは数え直し(失敗1回目)" 401
bad $A3; bad $A3; bad $A3; check "失敗が3回に達したあとは上限中" 429

echo "== 運営側は制限されない =="
for i in 1 2 3 4 5; do req $ST POST /api/auth/login '{"loginId":"mgr-a","password":"wrongpass1"}'; done; check "責任者の失敗は何回でも401(制限なし)" 401
req $ST POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'; check "責任者は正しければログインできる" 200
for i in 1 2 3 4; do req $ST POST /api/auth/login '{"loginId":"admin","password":"wrongpass1"}'; done; check "運営の失敗も制限されない" 401

echo "== 時間の経過 =="
sqlv "UPDATE login_throttle SET window_start = window_start - 3600000" >/dev/null
good $A3; check "時間が過ぎれば、また試せる" 200

echo "== 制限なし(0) =="
req $ADMIN PUT /api/admin/settings/login-limit '{"maxAttempts":0,"windowSeconds":60}'; check "0で制限なし" 200
for i in $(seq 1 15); do bad $ANON; done; check "15回失敗しても401のまま" 401
good $ANON; check "そのあとも正しければログインできる" 200
expect "制限なしのときは記録しない" 0 "$(sqlv "SELECT count(*) FROM login_throttle WHERE attempts > 3")"
req $ADMIN PUT /api/admin/settings/login-limit '{"maxAttempts":2,"windowSeconds":120}'; check "2回/120秒に変更" 200
rm -f $A2; bad $A2; bad $A2; bad $A2; check "新しい設定が反映される" 429

echo
echo "結果: pass=$pass fail=$fail"
[ $fail -eq 0 ]
