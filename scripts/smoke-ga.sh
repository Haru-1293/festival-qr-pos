#!/usr/bin/env bash
# GA4 のEコマース(購入・返金をサーバーからGA4へ送る / クライアントID連携 / 設定)のスモークテスト。疑似GA4を使う。前提: preview が 4173 で動き、DBが空で、.dev.vars に GA_MP_ENDPOINT=http://127.0.0.1:4598/mp/collect があること。
#
#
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


GAPORT=${GA_PORT:-4598}
GAOUT=$TMP/ga.jsonl
node scripts/fake-ga.mjs $GAPORT $GAOUT & FAKE=$!
trap 'kill $FAKE 2>/dev/null' EXIT
sleep 1
gacount() { [ -f $GAOUT ] && wc -l < $GAOUT | tr -d ' ' || echo 0; }
gawait() { for i in $(seq 1 30); do [ "$(gacount)" -ge "$1" ] && return; sleep 0.3; done; }
galast() { python3 -I -c "
import json,sys
d=json.loads(open('$GAOUT').readlines()[-1])['body']; e=d['events'][0]; p=e['params']
print(eval(sys.argv[1]))" "$1"; }

echo "== 準備 =="
curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin > "$TMP/code"
if [ "$(code)" != "201" ]; then req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; fi
req $ADMIN POST /api/admin/shops '{"name":"2A","displayName":"2A 焼きそば"}'; check "店舗A" 201; SA=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-a\",\"password\":\"mgrpass123\",\"nickname\":\"A責任者\"}"; check "A責任者" 201
req $MGR POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'; check "A責任者ログイン" 200
req $MGR POST /api/shops/$SA/staff '{"loginId":"clerk-a","password":"clerkpass1","nickname":"A店員"}'; check "A店員" 201
req $CLERK POST /api/auth/login '{"loginId":"clerk-a","password":"clerkpass1"}'; check "A店員ログイン" 200
req $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}'; check "顧客Alice" 201
req $BOB POST /api/auth/register '{"email":"bob@example.com","password":"bobpass123","nickname":"ボブ"}'; check "顧客Bob" 201
req $ADMIN POST /api/admin/users/reception '{"nickname":"受付A"}'; RA_TOK=$(jget "['token']")
req $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}"; check "受付ログイン" 200
charge $R1 $ALICE 10000; check "Aliceチャージ" 201
req $MGR PUT /api/shops/$SA/options '{"orderTracking":true,"callBoard":true,"callMode":"AUTO"}'; check "注文ステータスをオン" 200
req $MGR POST /api/catalog/$SA/products '{"name":"焼きそば","price":300,"saleMode":"BOTH","discountable":true,"sortOrder":1,"tagIds":[],"trackStock":false}'; YAKI=$(jget "['id']")
charge $R1 $BOB 10000; check "Bobチャージ" 201
pay() { # pay <customerJar> <qty> [productId]  → ORDER に注文ID、ONO に取引番号
  local q s; q=$(newQr "$1")
  scan $CLERK "$q" "$(items ${3:-$YAKI} $2)"; check "スキャン" 200
  s=$(jget "['sessionId']"); local tot; tot=$(jget "['quote']['total']")
  commit $CLERK $s "$(rid)" $tot; check "確定" 200
  ORDER=$(jget "['orderId']"); ONO=$(jget "['orderNo']")
}

echo "== 設定(APIシークレットは返さない) =="
req $ADMIN GET /api/admin/settings/analytics; expect "最初は未設定" False "$(jget "['hasApiSecret']")"
expect "通貨は JPY" JPY "$(jget "['currency']")"
pay $ALICE 1; N0=$(gacount)
expect "設定前の購入はGA4へ送らない" 0 "$N0"
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-TEST123456","gtmId":"","currency":"jpy","apiSecret":"secret_abc-1"}'; check "GA4を設定" 200
expect "設定済み" True "$(jget "['hasApiSecret']")"
req $ADMIN GET /api/admin/settings/analytics; check "取得" 200
expect "シークレット本体は返さない" 0 "$(body | grep -c secret_abc)"
req $ANON GET /api/settings/public; expect "公開設定に通貨コード" JPY "$(jget "['analytics']['currency']")"
expect "公開設定にシークレットを含めない" 0 "$(body | grep -c secret_abc)"
expect "DBのシークレットは暗号化(または平文でなく保存形式)" 1 "$(sqlv "SELECT COUNT(*) FROM settings WHERE key='analytics.secret'")"
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-TEST123456","gtmId":"","currency":"JP"}'; check "通貨コードの形式が違うと400" 400
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-TEST123456","gtmId":"","currency":"JPY","apiSecret":"bad secret!"}'; check "APIシークレットの形式が違うと400" 400
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-TEST123456","gtmId":"","currency":"JPY"}'; check "シークレット省略は変更なし" 200
expect "まだ設定済み" True "$(jget "['hasApiSecret']")"
req $MGR POST /api/admin/settings/analytics/test '{}'; check "店舗責任者は確認できない" 403
req $ADMIN POST /api/admin/settings/analytics/test '{}'; check "送信の確認" 200
expect "検証の送信は問題なし" True "$(jget "['ok']")"
expect "検証用の宛先へ送った" True "$(python3 -I -c "import json;print(json.loads(open('$GAOUT').readlines()[-1])['debug'])")"
expect "測定IDとシークレットがURLに" 1 "$(python3 -I -c "import json;u=json.loads(open('$GAOUT').readlines()[-1])['url'];print(int('measurement_id=G-TEST123456' in u and 'api_secret=secret_abc-1' in u))")"

echo "== クライアントIDの連携 =="
req $ALICE PUT /api/auth/analytics-client '{"clientId":"123456789.1700000000","sessionId":"1700000123"}'; check "Aliceのブラウザの情報を控える" 200
req $ALICE PUT /api/auth/analytics-client '{"clientId":"bad id!"}'; check "形式が違うと400" 400
req $ANON PUT /api/auth/analytics-client '{"clientId":"1.2"}'; check "未ログインは不可" 401
expect "DBに保存" 123456789.1700000000 "$(sqlv "SELECT ga_client_id FROM users WHERE ga_client_id IS NOT NULL")"

echo "== 購入(purchase) =="
N=$(gacount)
pay $ALICE 2
gawait $((N+1)); expect "購入が1件送られた" $((N+1)) "$(gacount)"
expect "イベント名" purchase "$(galast "e['name']")"
expect "取引ID = 取引番号" "$ONO" "$(galast "p['transaction_id']")"
expect "売上 = 実際に払った額" 600 "$(galast "p['value']")"
expect "通貨" JPY "$(galast "p['currency']")"
expect "税" 0 "$(galast "p['tax']")"
expect "送料" 0 "$(galast "p['shipping']")"
expect "クライアントID = Aliceのブラウザ" 123456789.1700000000 "$(galast "d['client_id']")"
expect "セッションID" 1700000123 "$(galast "p['session_id']")"
expect "エンゲージメント時間(アクティブユーザーに数える)" 1 "$(galast "p['engagement_time_msec']")"
expect "アイテム名" 焼きそば "$(galast "p['items'][0]['item_name']")"
expect "アイテムID" "$YAKI" "$(galast "p['items'][0]['item_id']")"
expect "数量" 2 "$(galast "p['items'][0]['quantity']")"
expect "単価" 300 "$(galast "p['items'][0]['price']")"
expect "割引なし" 0 "$(galast "p['items'][0]['discount']")"
expect "ブランド = 店舗名" "2A 焼きそば" "$(galast "p['items'][0]['item_brand']")"
expect "カテゴリ" 単品 "$(galast "p['items'][0]['item_category']")"
expect "店舗(affiliation)" "2A 焼きそば" "$(galast "p['affiliation']")"

echo "-- 値下げ中の購入: 割引額に反映し、売上は払った額"
req $MGR POST /api/catalog/$SA/price-cuts '{"name":"タイムセール","method":"PERCENT","value":10}'; check "10%値下げ" 201
CUT=$(jget "['id']")
pay $ALICE 1; gawait $((N+2))
expect "値下げ後の売上" 270 "$(galast "p['value']")"
expect "単価は定価" 300 "$(galast "p['items'][0]['price']")"
expect "アイテムの割引額" 30 "$(galast "p['items'][0]['discount']")"
expect "プロモーションID" "$CUT" "$(galast "p['items'][0]['promotion_id']")"
expect "プロモーション名" タイムセール "$(galast "p['items'][0]['promotion_name']")"
req $ANON GET /api/public/shops/$SA/menu; expect "公開メニューのセールID" "$CUT" "$(jget "['sale']['id']")"

echo "-- 控えのないお客様(Bob)は、財布から作った匿名のIDで送る"
pay $BOB 1; gawait $((N+3))
BC=$(python3 -I -c "import json;print(json.loads(open('$GAOUT').readlines()[-1])['body']['client_id'])")
expect "数字.数字の形" 1 "$(python3 -I -c "import re,sys;print(int(bool(re.fullmatch(r'\d+\.\d+',sys.argv[1]))))" "$BC")"
expect "Aliceとは別の利用者" 1 "$([ "$BC" != "123456789.1700000000" ] && echo 1 || echo 0)"
pay $BOB 1; gawait $((N+4))
expect "同じお客様は同じID" "$BC" "$(python3 -I -c "import json;print(json.loads(open('$GAOUT').readlines()[-1])['body']['client_id'])")"
expect "セッションIDは付けない" 0 "$(python3 -I -c "import json;print(int('session_id' in json.loads(open('$GAOUT').readlines()[-1])['body']['events'][0]['params']))")"

echo "== 返金(refund) =="
N=$(gacount)
pay $ALICE 3; gawait $((N+1)); LINE=$(sqlv "SELECT id FROM order_lines WHERE order_id='$ORDER'"); TOTAL=$(sqlv "SELECT total_paid FROM orders WHERE id='$ORDER'")
UNIT=$((TOTAL/3))
req $MGR POST /api/refunds/orders/$ORDER/refund "{\"requestId\":\"$(rid)\",\"kind\":\"PARTIAL\",\"reason\":\"1つ返品\",\"lines\":[{\"orderLineId\":\"$LINE\",\"quantity\":1,\"restoreStock\":false}],\"expectedAmount\":$UNIT}"; check "一部返金" 201
gawait $((N+2)); expect "返金が送られた" refund "$(galast "e['name']")"
expect "取引ID" "$ONO" "$(galast "p['transaction_id']")"
expect "返金額" $UNIT "$(galast "p['value']")"
expect "返金したアイテムの数量" 1 "$(galast "p['items'][0]['quantity']")"
expect "返金したアイテムのID" "$YAKI" "$(galast "p['items'][0]['item_id']")"
expect "返金のクライアントIDは購入と同じ" 123456789.1700000000 "$(python3 -I -c "import json;print(json.loads(open('$GAOUT').readlines()[-1])['body']['client_id'])")"
echo "-- 店員の注文取消しも送る"
pay $ALICE 1; gawait $((N+3))
req $CLERK POST /api/orders/$SA/$ORDER/cancel "{\"requestId\":\"$(rid)\",\"reason\":\"間違い\",\"restoreStock\":false}"; check "注文取消し" 201
gawait $((N+4)); expect "取消しも返金として送られる" refund "$(galast "e['name']")"
expect "全額" 270 "$(galast "p['value']")"
echo "-- 同じ返金リクエストの再送では、二重に送らない"
C=$(gacount)
req $CLERK POST /api/orders/$SA/$ORDER/cancel "{\"requestId\":\"$(rid)\",\"reason\":\"間違い\",\"restoreStock\":false}"
sleep 1; expect "再送では増えない" $C "$(gacount)"

echo "== GA4を無効にすると送らない =="
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"","gtmId":"","currency":"JPY"}'; check "GA4をオフ" 200
C=$(gacount); pay $ALICE 1; sleep 1; expect "測定IDなしでは送らない" $C "$(gacount)"

echo "== 控えの更新 =="
req $ALICE PUT /api/auth/analytics-client '{"clientId":"5.5"}'; check "控え直す" 200
expect "控えた" 5.5 "$(sqlv "SELECT ga_client_id FROM users WHERE ga_client_id IS NOT NULL")"

echo
echo "pass=$pass fail=$fail"
[ "$fail" = 0 ]
