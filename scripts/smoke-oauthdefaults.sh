#!/usr/bin/env bash
# ビルド変数(OAUTH_GOOGLE_* / OAUTH_MICROSOFT_*)の既定のクライアントのスモークテスト。
# .dev.vars に一時的に変数を足して preview を再起動し、終わったら元に戻す。前提: DBが空、preview が 4173 で動いている。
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
restart() { npx vite build >/dev/null 2>&1; pkill -f "vite preview"; sleep 1; (npx vite preview --port 4173 >/dev/null 2>&1 &); for i in $(seq 1 30); do curl -s -o /dev/null $BASE/api/health && break; sleep 1; done; }
ADMIN=$TMP/admin.jar
G='{"provider":"GOOGLE","auth":"OAUTH2","fromAddress":"a@gmail.com"}'
login() { curl -s -o /dev/null -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin 2>/dev/null
  req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; }

echo "== ビルド変数なし =="
login; check "管理者ログイン" 200
req $ADMIN GET /api/admin/mail; expect "既定なし(Google)" None "$(jget "['oauthDefaults']['GOOGLE']['clientId']")"; expect "シークレットなし" False "$(jget "['oauthDefaults']['GOOGLE']['hasSecret']")"
req $ADMIN PUT /api/admin/mail/accounts/PRIMARY "$G"; check "IDなしでは登録できない(今まで通り)" 400
req $ADMIN PUT /api/admin/mail/accounts/PRIMARY '{"provider":"GOOGLE","auth":"OAUTH2","fromAddress":"a@gmail.com","clientId":"mine.apps","clientSecret":"mysecret"}'; check "入力すれば登録できる(今まで通り)" 200
expect "認可が必要" True "$(jget "['needsAuthorization']")"
req $ADMIN DELETE /api/admin/mail/accounts/PRIMARY; check "削除" 200

echo "== ビルド変数あり =="
cp .dev.vars $TMP/dev.vars.bak
printf '\nOAUTH_GOOGLE_CLIENT_ID=env-google.apps\nOAUTH_GOOGLE_CLIENT_SECRET=env-google-secret\nOAUTH_MICROSOFT_CLIENT_ID=env-ms-id\nOAUTH_MICROSOFT_TENANT=env-tenant\n' >> .dev.vars
restart
req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; check "再ログイン" 200
req $ADMIN GET /api/admin/mail
expect "既定のクライアントID" env-google.apps "$(jget "['oauthDefaults']['GOOGLE']['clientId']")"
expect "既定のシークレットあり" True "$(jget "['oauthDefaults']['GOOGLE']['hasSecret']")"
grep -q "env-google-secret" $TMP/body && { fail=$((fail+1)); echo "  FAIL シークレットが応答に含まれる"; } || { pass=$((pass+1)); echo "  ok   シークレット本体は返さない"; }
expect "Microsoftはシークレットなし" False "$(jget "['oauthDefaults']['MICROSOFT']['hasSecret']")"
req $ADMIN PUT /api/admin/mail/accounts/PRIMARY "$G"; check "ID・シークレット未入力で登録できる" 200
req $ADMIN GET /api/admin/mail; expect "既定のIDで保存" env-google.apps "$(jget "['accounts'][0]['clientId']")"; expect "シークレット保存済み" True "$(jget "['accounts'][0]['hasClientSecret']")"
req $ADMIN PUT /api/admin/mail/accounts/PRIMARY '{"provider":"GOOGLE","auth":"OAUTH2","fromAddress":"a@gmail.com","clientId":"mine.apps","clientSecret":"mysecret"}'; check "入力した値で変更できる" 200
req $ADMIN GET /api/admin/mail; expect "入力したIDが優先" mine.apps "$(jget "['accounts'][0]['clientId']")"
req $ADMIN PUT /api/admin/mail/accounts/SUB '{"provider":"MICROSOFT","auth":"OAUTH2","fromAddress":"b@outlook.com"}'; check "Microsoft: シークレットがなければ不可" 400
req $ADMIN PUT /api/admin/mail/accounts/SUB '{"provider":"MICROSOFT","auth":"OAUTH2","fromAddress":"b@outlook.com","clientSecret":"mssecret"}'; check "Microsoft: IDは既定、シークレットは入力" 200
req $ADMIN GET /api/admin/mail; expect "MicrosoftのID" env-ms-id "$(jget "['accounts'][1]['clientId']")"; expect "既定のテナント" env-tenant "$(jget "['accounts'][1]['tenant']")"
req $ADMIN POST /api/admin/mail/accounts/PRIMARY/oauth/start '{}'; check "認可URLを作れる" 200

cp $TMP/dev.vars.bak .dev.vars; restart
echo "pass=$pass fail=$fail"; [ $fail = 0 ]
