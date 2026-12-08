#!/usr/bin/env bash
# 呼び出しのプッシュ通知(購読・送信・復号・失効の掃除・店舗のオンオフ)のスモークテスト。疑似プッシュサービスを使う。前提: preview が 4173 で動き、DBが空であること。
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


PORT=${PUSH_PORT:-4599}
node scripts/fake-push-service.mjs $PORT $TMP & FAKE=$!
trap 'kill $FAKE 2>/dev/null' EXIT
for i in $(seq 1 20); do [ -f $TMP/keys.json ] && break; sleep 0.3; done
P256DH=$(python3 -I -c "import json;print(json.load(open('$TMP/keys.json'))['p256dh'])")
AUTHK=$(python3 -I -c "import json;print(json.load(open('$TMP/keys.json'))['auth'])")
EP="http://127.0.0.1:$PORT/ok/1"
out() { cat $TMP/out.jsonl 2>/dev/null | wc -l | tr -d ' '; }
waitout() { for i in $(seq 1 30); do [ "$(out)" -ge "$1" ] && return; sleep 0.3; done; }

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
req $MGR PUT /api/shops/$SA/options '{"orderTracking":true,"callBoard":true,"callMode":"AUTO"}'; check "注文ステータスをオン(pushは既定でオン)" 200
req $MGR GET /api/shops/$SA/options; expect "pushの既定はオン" True "$(jget "['options']['push']")"
req $MGR POST /api/catalog/$SA/products '{"name":"焼きそば","price":300,"saleMode":"BOTH","discountable":true,"sortOrder":1,"tagIds":[],"trackStock":false}'; YAKI=$(jget "['id']")
buy() { local q; q=$(newQr "$ALICE"); scan $CLERK "$q" "[{\"productId\":\"$YAKI\",\"quantity\":1}]"; local s; s=$(jget "['sessionId']"); commit $CLERK $s $(rid) 300; ORDER=$(jget "['orderId']"); }

echo "== 購読API =="
req $ANON GET /api/push/key; check "未ログインは不可" 401
req $CLERK GET /api/push/key; check "店員は不可(お客様のみ)" 403
req $ALICE GET /api/push/key; check "公開鍵の取得" 200; KEY=$(jget "['publicKey']")
expect "公開鍵は65バイト(非圧縮)" 65 "$(python3 -I -c "import base64,sys;k=sys.argv[1];print(len(base64.urlsafe_b64decode(k+'='*(-len(k)%4))))" "$KEY")"
req $ALICE GET /api/push/key; expect "鍵は毎回同じ" "$KEY" "$(jget "['publicKey']")"
sub() { req "$1" POST /api/push/subscribe "{\"endpoint\":\"$2\",\"keys\":{\"p256dh\":\"$P256DH\",\"auth\":\"$AUTHK\"}}"; }
sub $ALICE "https://example.com/push/abc"; check "https以外でなくても、公開ホストのhttpsは登録できる" 200
sub $ALICE "ftp://example.com/x"; check "ftpは不可" 400
req $ALICE POST /api/push/subscribe '{"endpoint":"not a url","keys":{"p256dh":"x","auth":"y"}}'; check "不正な入力は400" 400
req $ALICE POST /api/push/unsubscribe '{"endpoint":"https://example.com/push/abc"}'; check "解除" 200
req $ALICE POST /api/push/status '{"endpoint":"https://example.com/push/abc"}'; expect "解除後は未登録" False "$(jget "['subscribed']")"
sub $ALICE "$EP"; check "疑似サービスの端末を登録" 200
req $ALICE POST /api/push/status "{\"endpoint\":\"$EP\"}"; expect "登録済み" True "$(jget "['subscribed']")"
req $BOB POST /api/push/status "{\"endpoint\":\"$EP\"}"; expect "他人のアカウントでは未登録に見える" False "$(jget "['subscribed']")"
req $BOB POST /api/push/unsubscribe "{\"endpoint\":\"$EP\"}"; check "他人は解除できない(何も起きない)" 200
expect "登録は残っている" 1 "$(sqlv "SELECT COUNT(*) FROM push_subscriptions WHERE endpoint='$EP'")"

echo "== 呼び出しで通知が届く =="
buy; check "Aliceが購入" 200
expect "調理中ではまだ通知なし" 0 "$(out)"
req $CLERK POST /api/orders/$SA/$ORDER/status '{"status":"READY"}'; check "提供可能にする" 200
waitout 1
expect "通知が1件届いた" 1 "$(out)"
expect "復号できた(本文)" "True" "$(python3 -I -c "import json;d=json.loads(open('$TMP/out.jsonl').readline());b=d['body'];print(b['url']=='/my' and '呼び出し番号' in b['body'] and '焼きそば' in b['title'])")"
expect "VAPID署名が正しい" "True" "$(python3 -I -c "import json;print(json.loads(open('$TMP/out.jsonl').readline())['vapid'])")"
expect "VAPIDの鍵がサーバーの公開鍵と一致" "$KEY" "$(python3 -I -c "import json;print(json.loads(open('$TMP/out.jsonl').readline())['k'])")"
expect "aes128gcm" "aes128gcm" "$(python3 -I -c "import json;print(json.loads(open('$TMP/out.jsonl').readline())['enc'])")"
req $CLERK POST /api/orders/$SA/$ORDER/status '{"status":"DONE"}'; check "受け渡し" 200
sleep 1; expect "受け渡しでは通知しない" 1 "$(out)"

echo "== 店舗のオンオフ =="
req $CLERK PUT /api/shops/$SA/options '{"orderTracking":true,"callBoard":true,"push":false}'; check "店員は変えられない" 403
req $MGR PUT /api/shops/$SA/options '{"orderTracking":true,"callBoard":true,"callMode":"AUTO","push":false}'; check "通知をオフ" 200
req $MGR GET /api/shops/$SA/options; expect "オフが保存された" False "$(jget "['options']['push']")"
buy; O2=$ORDER
req $CLERK POST /api/orders/$SA/$O2/status '{"status":"READY"}'; check "提供可能(通知オフ)" 200
sleep 1.5; expect "オフの店舗では通知しない" 1 "$(out)"
req $MGR PUT /api/shops/$SA/options '{"orderTracking":true,"callBoard":true,"callMode":"AUTO","push":true}'; check "通知をオン" 200
buy; O3=$ORDER
req $CLERK POST /api/orders/$SA/$O3/status '{"status":"READY"}'; check "提供可能(通知オン)" 200
waitout 2; expect "オンに戻すと届く" 2 "$(out)"

echo "== 他のお客様には届かない・失効の掃除 =="
sub $BOB "$EP"; check "同じ端末をBobで登録し直す" 200
expect "端末はBobに付け替わった" "1" "$(sqlv "SELECT COUNT(*) FROM push_subscriptions WHERE endpoint='$EP' AND user_id=(SELECT id FROM users WHERE nickname='ボブ')")"
buy; O4=$ORDER
req $CLERK POST /api/orders/$SA/$O4/status '{"status":"READY"}'; check "Aliceの注文を提供可能" 200
sleep 1.5; expect "Aliceの注文はBobの端末には届かない" 2 "$(out)"
sub $ALICE "http://127.0.0.1:$PORT/gone/1"; check "失効する端末を登録" 200
expect "登録された" 1 "$(sqlv "SELECT COUNT(*) FROM push_subscriptions WHERE endpoint LIKE '%/gone/1'")"
buy; O5=$ORDER
req $CLERK POST /api/orders/$SA/$O5/status '{"status":"READY"}'; check "提供可能" 200
waitout 3; sleep 0.5
expect "410の端末は表から消える" 0 "$(sqlv "SELECT COUNT(*) FROM push_subscriptions WHERE endpoint LIKE '%/gone/1'")"
req $CLERK POST /api/orders/$SA/$O5/status '{"status":"READY"}'; check "通知の失敗でも応答は成功" 200

echo "== 登録数の上限・VAPID鍵の保存 =="
for i in $(seq 1 12); do sub $ALICE "http://127.0.0.1:$PORT/ok/x$i" >/dev/null; done
sub $ALICE "http://127.0.0.1:$PORT/ok/last"; check "11台目は登録できない" 400
expect "鍵は暗号化されて保存(平文のJWKは残らない)" "True" "$(sqlv "SELECT instr(value,'\"sealed\":true')>0 AND instr(value,'\"d\"')=0 FROM settings WHERE key='push.vapid'" | sed 's/1/True/;s/0/False/')"
echo
echo "pass=$pass fail=$fail"
[ "$fail" = "0" ]
