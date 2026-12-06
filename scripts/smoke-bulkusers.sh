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
req $ADMIN POST /api/admin/users/bulk/validate "{\"kind\":\"CLERK\",\"rows\":$R}"; check "店舗なしでも事前チェックは返る" 200
expect "店舗がなければ全部エラー" "FFFFFF" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"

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

echo "== 店舗列(全体管理者) =="
req $ADMIN POST /api/admin/shops '{"name":"2B","displayName":"2B たこ焼き"}'; S2=$(jget "['shop']['id']")
SR="[{\"line\":2,\"loginId\":\"s-a\",\"password\":\"password1\",\"nickname\":\"名前で\",\"shop\":\"1A\"},{\"line\":3,\"loginId\":\"s-b\",\"password\":\"password1\",\"nickname\":\"表示名で\",\"shop\":\"2b たこ焼き\"},{\"line\":4,\"loginId\":\"s-c\",\"password\":\"password1\",\"nickname\":\"IDで\",\"shop\":\"$S2\"},{\"line\":5,\"loginId\":\"s-d\",\"password\":\"password1\",\"nickname\":\"空は既定\",\"shop\":\"\"},{\"line\":6,\"loginId\":\"s-e\",\"password\":\"password1\",\"nickname\":\"不明\",\"shop\":\"3C\"}]"
req $ADMIN POST /api/admin/users/bulk/validate "{\"kind\":\"CLERK\",\"shopId\":\"$S1\",\"rows\":$SR}"; check "店舗列の事前チェック" 200
expect "未知の店舗だけエラー" "TTTTF" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"
expect "空の店舗は選んだ店舗" "1A 焼きそば" "$(jget "['results'][3]['shopName']")"
expect "表示名で2B" "2B たこ焼き" "$(jget "['results'][1]['shopName']")"
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CLERK\",\"shopId\":\"$S1\",\"rows\":$SR}"; check "登録" 200
SQ() { npx wrangler d1 execute DB --local --json --command "$1" 2>/dev/null | python3 -I -c "import json,sys;r=json.load(sys.stdin)[0]['results'];print(list(r[0].values())[0] if r else '')"; }
expect "s-c は2Bの店員" "$S2" "$(SQ "SELECT shop_id FROM users WHERE login_id='s-c'")"
expect "s-d は1Aの店員" "$S1" "$(SQ "SELECT shop_id FROM users WHERE login_id='s-d'")"

echo "== 店舗責任者のCSV登録 =="
M=$TMP/mgr.jar; req $M POST /api/auth/login '{"loginId":"mgr1","password":"password1"}'; check "責任者ログイン" 200
MR='[{"line":1,"loginId":"m-clerk1","password":"password1","nickname":"A","shop":"2B"},{"line":2,"loginId":"m-clerk2","password":"password1","nickname":"B"},{"line":3,"loginId":"m-clerk2","password":"password1","nickname":"重複"}]'
req $M POST /api/shops/$S1/staff/bulk/validate "{\"rows\":$MR}"; check "責任者の事前チェック" 200
expect "結果(重複だけエラー)" "TTF" "$(python3 -I -c "import json;print(''.join('T' if r['ok'] else 'F' for r in json.load(open('$TMP/body'))['results']))")"
req $M POST /api/shops/$S1/staff/bulk "{\"rows\":$MR}"; check "責任者の登録" 200
expect "CSVの店舗列は無視され自店舗" "$S1" "$(SQ "SELECT shop_id FROM users WHERE login_id='m-clerk1'")"
req $M POST /api/shops/$S2/staff/bulk/validate "{\"rows\":$MR}"; check "他店舗は使えない" 403
req $M POST /api/shops/$S1/staff/bulk '{"kind":"RECEPTION","rows":[{"line":1,"loginId":"x1x1","password":"password1","nickname":"n"}]}'; check "責任者は受付を登録できない" 400

echo "== テンプレCSV =="
req $ADMIN GET "/api/admin/bulk-templates?kind=CLERK"; check "標準" 200
expect "出どころ" DEFAULT "$(jget "['template']['source']")"
req $ADMIN PUT /api/admin/bulk-templates '{"kind":"CLERK","body":"ログインID,パスワード,ニックネーム,店舗\r\nglobal01,pass1234,全体"}'; check "全体共通を保存" 200
req $M GET "/api/shops/$S1/staff/bulk-template?kind=CLERK"; check "責任者が取得" 200
expect "全体共通を使う" GLOBAL "$(jget "['template']['source']")"
req $M PUT /api/shops/$S1/staff/bulk-template '{"kind":"CLERK","body":"ログインID,パスワード,ニックネーム\r\nshop01,pass1234,店舗用"}'; check "責任者が店舗用を保存" 200
req $M GET "/api/shops/$S1/staff/bulk-template?kind=CLERK"
expect "店舗用が優先" SHOP "$(jget "['template']['source']")"
req $ADMIN GET "/api/admin/bulk-templates?kind=CLERK&shopId=$S2"
expect "他店舗は全体共通" GLOBAL "$(jget "['template']['source']")"
req $M PUT /api/shops/$S2/staff/bulk-template '{"kind":"CLERK","body":"x"}'; check "他店舗のテンプレは設定できない" 403
req $M DELETE "/api/shops/$S1/staff/bulk-template?kind=CLERK"; check "店舗用を消す" 200
req $M GET "/api/shops/$S1/staff/bulk-template?kind=CLERK"
expect "全体共通に戻る" GLOBAL "$(jget "['template']['source']")"
req $ADMIN DELETE "/api/admin/bulk-templates?kind=CLERK"; check "全体共通を消す" 200
req $ADMIN PUT /api/admin/bulk-templates "{\"kind\":\"CLERK\",\"body\":\"$(python3 -c "print('a'*4001)")\"}"; check "長すぎるテンプレは拒否" 400

echo "== 自分のログインQR =="
req $M POST /api/auth/my-login-qr '{"password":"wrong-pass"}'; check "パスワードが違うと発行できない" 401
req $M POST /api/auth/my-login-qr '{"password":"password1"}'; check "責任者が自分のQRを発行" 200
expect "FES1:M: で始まる" "FES1:M:" "$(jget "['token'][:7]")"
MQ=$(jget "['token']")
req $M GET /api/auth/me; check "発行したあとも、いまの端末はログイン中" 200
req $M POST /api/auth/my-login-qr/view '{"password":"password1"}'; check "もう一度表示できる" 200
expect "同じQR" "$MQ" "$(jget "['token']")"
M2=$TMP/mgr2.jar; req $M2 POST /api/auth/qr-login "{\"token\":\"$MQ\"}"; check "QRでログインできる" 200
expect "役割" SHOP_MANAGER "$(jget "['user']['role']")"
req $ADMIN POST /api/auth/my-login-qr '{"password":"adminpass1"}'; check "管理者も自分のQRを発行" 200
AQ=$(jget "['token']"); expect "FES1:A:" "FES1:A:" "${AQ:0:7}"
A2=$TMP/adm2.jar; req $A2 POST /api/auth/qr-login "{\"token\":\"$AQ\"}"; check "管理者QRでログイン" 200
req $ALICE POST /api/auth/my-login-qr '{"password":"alicepass1"}'; check "顧客は使えない" 403
req $M2 POST /api/auth/my-login-qr '{"password":"password1"}'; check "再発行" 200
req $M POST /api/auth/qr-login "{\"token\":\"$MQ\"}"; check "古いQRは使えない" 401
req $M2 POST /api/auth/my-login-qr/revoke '{"password":"password1"}'; check "失効" 200

echo "== ログインQRのまとめて印刷 =="
UIDS=$(SQ "SELECT group_concat(id) FROM users WHERE login_id IN ('clerk1','clerk4','rec1','mgr1','admin')")
IDS=$(python3 -c "import json;print(json.dumps('$UIDS'.split(',')))")
req $ADMIN POST /api/admin/users/login-qrs "{\"ids\":$IDS}"; check "管理者が一括取得" 200
expect "管理者は対象外(4件)" 4 "$(jget "['items'].__len__()")"
expect "対象外が1件" 1 "$(jget "['skipped']")"
req $ADMIN POST /api/admin/users/login-qrs "{\"ids\":$IDS}"
expect "2回目は新しく発行しない" 0 "$(jget "['issued']")"
CL=$(SQ "SELECT id FROM users WHERE login_id='clerk1'"); OC=$(SQ "SELECT id FROM users WHERE login_id='s-c'")
req $M POST /api/auth/login '{"loginId":"mgr1","password":"password1"}'; check "(一括発行でログアウトされたので)再ログイン" 200
req $M POST /api/shops/$S1/staff/login-qrs "{\"ids\":[\"$CL\",\"$OC\"]}"; check "責任者の一括取得" 200
expect "自店舗の店員だけ" 1 "$(jget "['items'].__len__()")"
req $M POST /api/shops/$S1/staff/login-qrs "{\"ids\":[\"$(SQ "SELECT id FROM users WHERE login_id='mgr1'")\"]}"
expect "責任者自身は対象外" 0 "$(jget "['items'].__len__()")"
req $ALICE POST /api/admin/users/login-qrs "{\"ids\":[\"$CL\"]}"; check "顧客は使えない(印刷)" 403

echo "== 権限 =="
req $ALICE POST /api/admin/users/bulk/validate '{"kind":"CUSTOMER","rows":[{"line":1,"loginId":"a@b.co","password":"password1","nickname":"n"}]}'; check "顧客は使えない" 403
req $C POST /api/auth/login '{"loginId":"clerk1","password":"password1"}'
req $C POST /api/admin/users/bulk '{"kind":"RECEPTION","rows":[{"line":1,"loginId":"rec9","password":"password1","nickname":"n"}]}'; check "店員は使えない" 403
echo "合計: pass=$pass fail=$fail"; [ $fail -eq 0 ]
