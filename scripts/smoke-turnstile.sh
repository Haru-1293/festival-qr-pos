#!/usr/bin/env bash
# Cloudflare Turnstile(ログイン・QRログイン・登録のbot排除)のスモークテスト。疑似siteverifyを使う。前提: preview が 4173 で動き、DBが空で、.dev.vars に TURNSTILE_VERIFY_URL=http://127.0.0.1:4599/siteverify があること。
BASE=${BASE:-http://127.0.0.1:4173}
SETUP_TOKEN=${SETUP_TOKEN:-local-setup-token-for-testing}
TMP=$(mktemp -d)
pass=0; fail=0
cd "$(dirname "$0")/.." || exit 1

req() { # req <jar> <METHOD> <path> [json]
  local jar=$1 method=$2 path=$3 body=${4:-}
  local args=(-s -o "$TMP/body" -w '%{http_code}' -X "$method" -b "$jar" -c "$jar" -H "Origin: $BASE")
  [ -n "$body" ] && args+=(-H 'content-type: application/json' --data "$body")
  curl "${args[@]}" "$BASE$path" > "$TMP/code"
}
code() { cat "$TMP/code"; }
body() { cat "$TMP/body"; }
jget() { python3 -I -c "import sys,json;d=json.load(open('$TMP/body'));print(eval('d'+sys.argv[1]))" "$1"; }
check() { if [ "$(code)" = "$2" ]; then pass=$((pass+1)); echo "  ok   $1 ($2)"; else fail=$((fail+1)); echo "  FAIL $1: expected $2 got $(code): $(body | head -c 300)"; fi; }
expect() { # expect <name> <expected> <actual>
  if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "  ok   $1 ($3)"; else fail=$((fail+1)); echo "  FAIL $1: expected '$2' got '$3'"; fi
}
sql() { npx wrangler d1 execute DB --local --json --command "$1" 2>/dev/null | python3 -I -c "import json,sys;r=json.load(sys.stdin)[0]['results'];print(json.dumps(r))"; }
sqlv() { sql "$1" | python3 -I -c "import json,sys;r=json.load(sys.stdin);print(list(r[0].values())[0] if r else '')"; }
rid() { python3 -I -c "import uuid;print(uuid.uuid4().hex)"; }
myBalance() { req "$1" GET /api/auth/me; jget "['wallet']['balance']"; }
newQr() { req "$1" POST /api/wallet/qr '{}'; jget "['token']"; }
lookup() { req "$1" POST /api/reception/lookup "{\"token\":\"$2\"}"; }

scan() { # scan <clerkJar> <token> <itemsJson>
  req "$1" POST /api/pos/$SA/pay/scan "{\"token\":\"$2\",\"items\":$3}"
}
commit() { # commit <jar> <session> <requestId> <expectedTotal>
  req "$1" POST /api/pos/$SA/pay/$2/commit "{\"requestId\":\"$3\",\"expectedTotal\":$4}"
}
charge() { # charge <receptionJar> <customerJar> <yen>
  local q; q=$(newQr "$2"); lookup "$1" "$q"; local l; l=$(jget "['lookupId']")
  req "$1" POST /api/reception/charge "{\"lookupId\":\"$l\",\"requestId\":\"$(rid)\",\"cashAmount\":$3}"
}
items() { python3 -I -c "
import json,sys
a=sys.argv[1:]
print(json.dumps([{'productId':a[i],'quantity':int(a[i+1])} for i in range(0,len(a),2)]))" "$@"; }


ADMIN=$TMP/admin.jar; BOB=$TMP/bob.jar; ALICE=$TMP/alice.jar; R1=$TMP/r1.jar; MGR=$TMP/mgr.jar; MGRB=$TMP/mgrb.jar
CLERK=$TMP/clerk.jar; CLERKB=$TMP/clerkb.jar; ANON=$TMP/anon.jar
SA=""
scan() { req "$1" POST /api/pos/$SA/pay/scan "{\"token\":\"$2\",\"items\":$3}"; }
commit() { req "$1" POST /api/pos/$SA/pay/$2/commit "{\"requestId\":\"$3\",\"expectedTotal\":$4}"; }



node scripts/fake-turnstile.mjs 4599 & FAKE=$!
trap 'kill $FAKE 2>/dev/null' EXIT
sleep 1

echo "== 準備 =="
curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin > "$TMP/code"
if [ "$(code)" != "201" ]; then req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; fi

tsreq() { # tsreq <jar> <METHOD> <path> <json> <token>
  local jar=$1 method=$2 path=$3 body=$4 tok=$5
  local args=(-s -o "$TMP/body" -w '%{http_code}' -X "$method" -b "$jar" -c "$jar" -H "Origin: $BASE" -H 'content-type: application/json' --data "$body")
  [ -n "$tok" ] && args+=(-H "x-turnstile-token: $tok")
  curl "${args[@]}" "$BASE$path" > "$TMP/code"
}
errcode() { jget "['error']['code']"; }

req $ADMIN GET /api/admin/settings/turnstile; check "管理: 取得" 200
expect "初期はオフ" "False" "$(jget "['enabled']")"
req $ANON GET /api/settings/public
expect "公開設定でもオフ" "False" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['turnstile']['enabled'])")"

echo "== 設定の検証 =="
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":true,"siteKey":null}'; check "キー無しではオンにできない" 400
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":true,"siteKey":"0x4AAAAAAA-test_site"}'; check "シークレット無しではオンにできない" 400
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":false,"siteKey":"<script>"}'; check "サイトキーの形式が不正" 400
req $ANON PUT /api/admin/settings/turnstile '{"enabled":false,"siteKey":null}'; check "未ログインは401" 401
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":true,"loginMode":"always","siteKey":"0x4AAAAAAA-test_site","secretKey":"sekret-ok"}'; check "オンにする" 200
expect "シークレットは返さず設定済みの印だけ" "True" "$(jget "['hasSecret']")"
if grep -q "sekret-ok" "$TMP/body"; then fail=$((fail+1)); echo "  FAIL シークレットが応答に含まれている"; else pass=$((pass+1)); echo "  ok   シークレットは応答に含まれない"; fi
req $ANON GET /api/settings/public
if grep -q "sekret-ok" "$TMP/body"; then fail=$((fail+1)); echo "  FAIL 公開設定にシークレットが含まれている"; else pass=$((pass+1)); echo "  ok   公開設定にシークレットは含まれない"; fi
expect "公開設定: オン" "True" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['turnstile']['enabled'])")"
expect "公開設定: サイトキー" "0x4AAAAAAA-test_site" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['turnstile']['siteKey'])")"
expect "保存されたシークレットは平文でないか(sealed)、または設定に存在" "1" "$(sqlv "SELECT COUNT(*) FROM settings WHERE key='turnstile.secret'")"

echo "== ログイン =="
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' ""; check "トークン無しは400" 400
expect "コード" "TURNSTILE_REQUIRED" "$(errcode)"
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' "bad"; check "不正なトークンは403" 403
expect "コード" "TURNSTILE_FAILED" "$(errcode)"
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' "good"; check "正しいトークンならログインできる" 200
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"wrong-password"}' "good"; check "トークンが正しくてもパスワードが違えば401" 401

echo "== QRログイン =="
req $ADMIN POST /api/admin/users/reception '{"nickname":"受付A"}'; RA_TOK=$(jget "['token']")
tsreq $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}" ""; check "QRログイン: トークン無しは400" 400
tsreq $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}" "bad"; check "QRログイン: 不正は403" 403
tsreq $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}" "good"; check "QRログイン: 正しければ200" 200
tsreq $ANON POST /api/auth/reception-login "{\"token\":\"$RA_TOK\"}" ""; check "旧名のQRログインも守る" 400

echo "== 登録 =="
tsreq $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}' ""; check "登録: トークン無しは400" 400
tsreq $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}' "bad"; check "登録: 不正は403" 403
expect "登録されていない" 0 "$(sqlv "SELECT COUNT(*) FROM users WHERE login_id='alice@example.com'")"
tsreq $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}' "good"; check "登録: 正しければ201" 201

echo "== 守る対象外 =="
req $ALICE GET /api/auth/me; check "ログイン済みの取得は確認不要" 200
req $ANON GET /api/settings/public; check "公開設定は確認不要" 200

echo "== 接続できないとき =="
tsreq $ADMIN PUT /api/admin/settings/turnstile '{"enabled":true,"siteKey":"0x4AAAAAAA-test_site","secretKey":"down"}' ""; check "(管理者の設定変更は確認不要)" 200
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' "good"; check "確認サービスが落ちているときは503" 503
expect "コード" "BOT_CHECK_UNAVAILABLE" "$(errcode)"

echo "== 失敗が続いたときだけ確認する(既定) =="
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":true,"siteKey":"0x4AAAAAAA-test_site"}'; check "モードは省略なら変えない" 200
expect "毎回のまま" "always" "$(jget "['loginMode']")"
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":true,"loginMode":"onFailure","siteKey":"0x4AAAAAAA-test_site","secretKey":"sekret-ok"}'; check "失敗時のみに変更" 200
req $ANON GET /api/settings/public
expect "公開設定に反映" "onFailure" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['turnstile']['loginMode'])")"
sqlv "DELETE FROM login_failures" >/dev/null
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' ""; check "失敗が無ければ確認なしでログインできる" 200
for i in 1 2 3; do tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"wrong"}' ""; check "失敗$i回目は確認なしで401" 401; done
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' ""; check "3回失敗したら、正しいパスワードでもトークンが要る" 400
expect "コード" "TURNSTILE_REQUIRED" "$(errcode)"
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' "bad"; check "不正なトークンは403" 403
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' "good"; check "正しいトークンならログインできる" 200
tsreq $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}' ""; check "成功するとIDの数えが戻るが、同じIPの数えは残る" 400
sqlv "DELETE FROM login_failures" >/dev/null
echo "-- 別のIDを狙う場合(IPごと・IDごと)"
for i in 1 2 3; do tsreq $ANON POST /api/auth/login '{"loginId":"nobody@example.com","password":"x"}' ""; done
tsreq $ANON POST /api/auth/login '{"loginId":"alice@example.com","password":"alicepass1"}' ""; check "同じIPで3回失敗したら、ほかのIDでも確認が要る" 400
sqlv "DELETE FROM login_failures" >/dev/null
tsreq $ANON POST /api/auth/login '{"loginId":"alice@example.com","password":"alicepass1"}' ""; check "数えを消せば確認なし" 200
echo "-- QRログインと登録は、このモードでも毎回確認"
tsreq $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}" ""; check "QRログインはトークン必須" 400
echo "-- 確認が必要になる前の失敗は、サービス停止の影響を受けない"
sqlv "DELETE FROM login_failures" >/dev/null

echo "== オフに戻す =="
req $ADMIN PUT /api/admin/settings/turnstile '{"enabled":false,"siteKey":"0x4AAAAAAA-test_site"}'; check "オフ" 200
req $ANON POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; check "オフなら確認なしでログインできる" 200

echo
echo "pass=$pass fail=$fail"
[ $fail -eq 0 ]
