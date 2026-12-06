#!/usr/bin/env bash
# CSV一括登録(事前チェック・できるものだけ登録)のスモークテスト
BASE=${BASE:-http://127.0.0.1:4173}
SETUP_TOKEN=${SETUP_TOKEN:-local-setup-token-for-testing}
TMP=$(mktemp -d); pass=0; fail=0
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
ADMIN=$TMP/admin.jar; ALICE=$TMP/alice.jar
curl -s -o /dev/null -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin
req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; check "管理者ログイン" 200
req $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}'; check "顧客登録" 201
req $ADMIN POST /api/admin/shops '{"name":"1A","displayName":"1A 焼きそば"}'; S1=$(jget "['shop']['id']")

echo "== 事前チェック(店員) =="
R='[{"line":2,"loginId":"clerk1","password":"password1","nickname":"店員A"},{"line":3,"loginId":"CLERK1","password":"password1","nickname":"重複"},{"line":4,"loginId":"c2","password":"password1","nickname":"短いID"},{"line":5,"loginId":"clerk3","password":"short","nickname":"短いPW"},{"line":6,"loginId":"clerk4","password":"password1","nickname":"店員D"},{"line":7,"loginId":"admin","password":"password1","nickname":"登録済み"}]'
req $ADMIN POST /api/admin/users/bulk/validate "{\"kind\":\"CLERK\",\"shopId\":\"$S1\",\"rows\":$R}"; check "validate" 200
expect "結果" "TFFFTF" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"
expect "validateでは登録されない" 0 "$(npx wrangler d1 execute DB --local --json --command "SELECT COUNT(*) c FROM users WHERE login_id IN ('clerk1','clerk4')" 2>/dev/null | python3 -I -c "import json,sys;print(json.load(sys.stdin)[0]['results'][0]['c'])")"
req $ADMIN POST /api/admin/users/bulk/validate "{\"kind\":\"CLERK\",\"rows\":$R}"; check "店員は店舗が必要" 400

echo "== できるものだけ登録 =="
OK='[{"line":2,"loginId":"clerk1","password":"password1","nickname":"店員A"},{"line":6,"loginId":"clerk4","password":"password1","nickname":"店員D"}]'
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CLERK\",\"shopId\":\"$S1\",\"rows\":$OK}"; check "登録" 200
expect "2件成功" "TT" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"
C=$TMP/clerk.jar; req $C POST /api/auth/login '{"loginId":"clerk1","password":"password1"}'; check "登録した店員でログインできる" 200
expect "役割" CLERK "$(jget "['user']['role']")"
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CLERK\",\"shopId\":\"$S1\",\"rows\":$OK}"; check "再登録(重複)も200" 200
expect "重複は失敗" "FF" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"

echo "== 他の種別 =="
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"SHOP_MANAGER\",\"shopId\":\"$S1\",\"rows\":[{\"line\":1,\"loginId\":\"mgr1\",\"password\":\"password1\",\"nickname\":\"責任者\"}]}"; check "店舗責任者" 200
req $ADMIN POST /api/admin/users/bulk '{"kind":"RECEPTION","rows":[{"line":1,"loginId":"rec1","password":"password1","nickname":"受付"}]}'; check "受付" 200
req $ADMIN POST /api/admin/users/bulk '{"kind":"CUSTOMER","rows":[{"line":1,"loginId":"Bulk@Example.com","password":"password1","nickname":"顧客"},{"line":2,"loginId":"alice@example.com","password":"password1","nickname":"重複"},{"line":3,"loginId":"not-mail","password":"password1","nickname":"形式"}]}'; check "顧客" 200
expect "顧客の結果" "TFF" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"
B=$TMP/bulk.jar; req $B POST /api/auth/login '{"loginId":"bulk@example.com","password":"password1"}'; check "顧客でログイン(メールは小文字化)" 200
expect "ウォレットがある" 1 "$(npx wrangler d1 execute DB --local --json --command "SELECT COUNT(*) c FROM wallets w JOIN users u ON u.id=w.owner_user_id WHERE u.login_id='bulk@example.com'" 2>/dev/null | python3 -I -c "import json,sys;print(json.load(sys.stdin)[0]['results'][0]['c'])")"
req $ADMIN POST /api/admin/users/bulk '{"kind":"ADMIN","rows":[{"line":1,"loginId":"x1x","password":"password1","nickname":"x"}]}'; check "管理者は一括登録の対象外" 400
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"RECEPTION\",\"rows\":$(python3 -c "import json;print(json.dumps([{'line':i,'loginId':'z%d'%i,'password':'password1','nickname':'n'} for i in range(21)]))")}"; check "1回21行は多すぎる" 400

echo "== 権限 =="
req $ALICE POST /api/admin/users/bulk/validate '{"kind":"CUSTOMER","rows":[{"line":1,"loginId":"a@b.co","password":"password1","nickname":"n"}]}'; check "顧客は使えない" 403
req $C POST /api/admin/users/bulk '{"kind":"RECEPTION","rows":[{"line":1,"loginId":"rec9","password":"password1","nickname":"n"}]}'; check "店員は使えない" 403
echo "合計: pass=$pass fail=$fail"; [ $fail -eq 0 ]
