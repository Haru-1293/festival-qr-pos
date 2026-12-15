#!/usr/bin/env bash
# 通知(ベル・設定・全員向け・個別メッセージ・セール通知)のスモークテスト。疑似プッシュサービスを使う。前提: preview が 4173 で動き、DBが空であること。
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
req $MGR PUT /api/shops/$SA/options '{"orderTracking":true,"callBoard":true,"callMode":"AUTO"}'; check "注文ステータスをオン" 200
req $MGR POST /api/catalog/$SA/products '{"name":"焼きそば","price":300,"saleMode":"BOTH","discountable":true,"sortOrder":1,"tagIds":[],"trackStock":false}'; YAKI=$(jget "['id']")
sub() { req "$1" POST /api/push/subscribe "{\"endpoint\":\"$2\",\"keys\":{\"p256dh\":\"$P256DH\",\"auth\":\"$AUTHK\"}}"; }
sub $ALICE "$EP"; check "Aliceの端末を登録" 200
req $ALICE GET /api/auth/me; ALICE_ID=$(jget "['user']['id']")

echo "== ベル・設定 =="
req $ANON GET /api/notifications/unread; check "未ログインは不可" 401
req $CLERK GET /api/notifications/unread; check "店員は不可" 403
req $ALICE GET /api/notifications/unread; expect "最初は未読0" 0 "$(jget "['count']")"
req $ALICE GET /api/notifications/prefs; check "設定の取得" 200
expect "6種類" 6 "$(python3 -I -c "import json;print(len(json.load(open('$TMP/body'))['prefs']))")"
req $ALICE PUT /api/notifications/prefs '{"kind":"CALL","enabled":false}'; check "呼び出しは切れない" 400
req $ALICE PUT /api/notifications/prefs '{"kind":"SHOP_MESSAGE","enabled":false}'; check "店舗メッセージは切れない" 400
req $ALICE PUT /api/notifications/prefs '{"kind":"ADMIN_MESSAGE","enabled":false}'; check "運営メッセージは切れない" 400

echo "== 全員向けのお知らせ(店舗) =="
req $CLERK POST /api/notices/shops/$SA/news '{"title":"t","body":"b"}'; check "店員は送れない" 403
req $MGR POST /api/notices/shops/$SA/news '{"title":"","body":"b"}'; check "空のタイトルは不可" 400
req $MGR POST /api/notices/shops/$SA/news '{"title":"新商品","body":"チーズ焼きそば始めました","push":true}'; check "店舗がお知らせ" 201
expect "プッシュ対象は2人" 1 "$(jget "['pushed']")"
waitout 1
expect "Aliceの端末に届いた" 1 "$(out)"
req $ALICE GET /api/notifications/unread; expect "Aliceは未読1" 1 "$(jget "['count']")"
req $BOB GET /api/notifications/unread; expect "Bobも未読1(全員向け)" 1 "$(jget "['count']")"
req $ALICE GET /api/notifications; expect "一覧に店舗名つき" True "$(python3 -I -c "import json;i=json.load(open('$TMP/body'))['items'];print(len(i)==1 and i[0]['kind']=='SHOP_NEWS' and '2A' in i[0]['title'] and i[0]['unread'])")"
req $ALICE POST /api/notifications/read '{}'; check "既読にする" 200
req $ALICE GET /api/notifications/unread; expect "既読後は0" 0 "$(jget "['count']")"
req $BOB GET /api/notifications/unread; expect "Bobの未読は変わらない" 1 "$(jget "['count']")"
req $BOB PUT /api/notifications/prefs '{"kind":"SHOP_NEWS","enabled":false}'; check "Bobが店舗お知らせをオフ" 200
req $BOB GET /api/notifications/unread; expect "オフにすると未読から消える" 0 "$(jget "['count']")"
req $BOB GET /api/notifications; expect "一覧にも出ない" 0 "$(python3 -I -c "import json;print(len(json.load(open('$TMP/body'))['items']))")"
req $MGR POST /api/notices/shops/$SA/news '{"title":"2通目","body":"b","push":false}'; check "プッシュなしで送る" 201
expect "プッシュなしは0台" 0 "$(jget "['pushed']")"
req $ALICE GET /api/notifications/unread; expect "Aliceは未読1" 1 "$(jget "['count']")"
req $MGR GET /api/notices/shops/$SA/news; check "履歴" 200

echo "== 運営からのお知らせ・メッセージ =="
req $MGR POST /api/notices/admin/news '{"title":"運営","body":"b"}'; check "店舗責任者は運営のお知らせを送れない" 403
req $ADMIN POST /api/notices/admin/news '{"title":"本日の天気","body":"雨天のため体育館に移動します","push":false}'; check "運営が全員向け" 201
req $ALICE GET /api/notifications/unread; expect "Aliceは未読2" 2 "$(jget "['count']")"
req $BOB PUT /api/notifications/prefs '{"kind":"ADMIN_NEWS","enabled":false}'; check "Bobが運営お知らせをオフ" 200
req $BOB GET /api/notifications/unread; expect "Bobは0" 0 "$(jget "['count']")"
req $ADMIN POST /api/notices/admin/message "{\"userId\":\"$ALICE_ID\",\"body\":\"落とし物が届いています\"}"; check "運営から個別メッセージ" 201
waitout 2
req $ALICE GET /api/notifications/unread; expect "Aliceは未読3" 3 "$(jget "['count']")"
req $ADMIN POST /api/notices/admin/message "{\"userId\":\"$(sqlv "SELECT id FROM users WHERE login_id='clerk-a'")\",\"body\":\"x\"}"; check "お客様以外へは送れない" 404

echo "== 店舗からの個別メッセージ =="
req $ALICE POST /api/notifications/read '{}'
req $ALICE PUT /api/notifications/prefs '{"kind":"SHOP_NEWS","enabled":false}'
buy() { local q; q=$(newQr "$ALICE"); req $CLERK POST /api/pos/$SA/pay/scan "{\"token\":\"$q\",\"items\":[{\"productId\":\"$YAKI\",\"quantity\":1}]}"; local s; s=$(jget "['sessionId']"); req $CLERK POST /api/pos/$SA/pay/$s/commit "{\"requestId\":\"$(rid)\",\"expectedTotal\":300}"; ORDER=$(jget "['orderId']"); }
buy; check "Aliceが購入" 200
req $ANON POST /api/notices/shops/$SA/message "{\"orderId\":\"$ORDER\",\"body\":\"x\"}"; check "未ログインは不可" 401
req $ALICE POST /api/notices/shops/$SA/message "{\"orderId\":\"$ORDER\",\"body\":\"x\"}"; check "お客様は送れない" 403
req $CLERK POST /api/notices/shops/$SA/message "{\"orderId\":\"$ORDER\",\"body\":\"\"}"; check "空は不可" 400
req $CLERK POST /api/notices/shops/$SA/message "{\"orderId\":\"$ORDER\",\"body\":\"お声がけください\"}"; check "店員が送れる" 201
req $ALICE GET /api/notifications/unread; expect "個人宛ては未読1(オフにした種類は無関係)" 1 "$(jget "['count']")"
req $ALICE GET /api/notifications; expect "店舗メッセージが一覧に" True "$(python3 -I -c "import json;i=json.load(open('$TMP/body'))['items'];print(i[0]['kind']=='SHOP_MESSAGE' and i[0]['body']=='お声がけください')")"
req $BOB GET /api/notifications/unread; expect "Bobには届かない" 0 "$(jget "['count']")"
req $CLERK POST /api/notices/shops/$SA/message '{"orderId":"AAAAAAAAAAAAAAAAAAAAAAAAAA","body":"x"}'; check "存在しない注文は400/404" 404
echo "-- 他店舗の注文には送れない"
req $ADMIN POST /api/admin/shops '{"name":"2B","displayName":"2B"}'; SB=$(jget "['shop']['id']")
req $CLERK POST /api/notices/shops/$SB/message "{\"orderId\":\"$ORDER\",\"body\":\"x\"}"; check "他店舗は403" 403
req $ADMIN POST /api/notices/shops/$SB/message "{\"orderId\":\"$ORDER\",\"body\":\"x\"}"; check "別の店舗の注文は不可" 404
echo "-- 連投の制限"
for i in $(seq 1 9); do req $CLERK POST /api/notices/shops/$SA/message "{\"orderId\":\"$ORDER\",\"body\":\"m$i\"}"; done
req $CLERK POST /api/notices/shops/$SA/message "{\"orderId\":\"$ORDER\",\"body\":\"over\"}"; check "11通目は制限" 429

echo "== 呼び出し(店舗のpushオン)で通知一覧にも載る =="
req $CLERK POST /api/orders/$SA/$ORDER/status '{"status":"READY"}'; check "提供可能" 200
expect "呼び出しの通知が保存" 1 "$(sqlv "SELECT COUNT(*) FROM notifications WHERE user_id='$ALICE_ID' AND kind='CALL'")"

echo "== セールの表示と通知 =="
req $ALICE PUT /api/notifications/prefs '{"kind":"SALE","enabled":true}'
req $BOB PUT /api/notifications/prefs '{"kind":"SALE","enabled":false}'
req $ANON GET /api/public/shops/$SA/menu; expect "値下げ前は salePrice なし" None "$(jget "['items'][0]['salePrice']")"
expect "sale は null" None "$(jget "['sale']")"
req $MGR POST /api/catalog/$SA/price-cuts '{"name":"タイムセール","method":"PERCENT","value":20,"notify":true}'; check "通知つきで開始" 201
sleep 2
req $ANON GET /api/public/shops/$SA/menu; expect "salePrice は 240" 240 "$(jget "['items'][0]['salePrice']")"
expect "定価は 300" 300 "$(jget "['items'][0]['price']")"
expect "sale の名前" タイムセール "$(jget "['sale']['name']")"
expect "セールのお知らせが1件" 1 "$(sqlv "SELECT COUNT(*) FROM announcements WHERE kind='SALE' AND shop_id='$SA'")"
req $ALICE GET /api/notifications; expect "Aliceの一覧にセール" True "$(python3 -I -c "import json;i=json.load(open('$TMP/body'))['items'];print(any(x['kind']=='SALE' and '20%引き' in x['body'] for x in i))")"
req $BOB GET /api/notifications; expect "Bobはオフなので載らない" False "$(python3 -I -c "import json;i=json.load(open('$TMP/body'))['items'];print(any(x['kind']=='SALE' for x in i))")"
expect "notified_at が付いた" 1 "$(sqlv "SELECT COUNT(*) FROM shop_price_cuts WHERE shop_id='$SA' AND notify=1 AND notified_at IS NOT NULL")"
req $MGR GET /api/catalog/$SA/price-cuts; CUT=$(jget "['cuts'][0]['id']")
req $MGR POST /api/catalog/$SA/price-cuts/$CUT/stop '{}'; check "止める" 200
req $ANON GET /api/public/shops/$SA/menu; expect "止めると定価に戻る" None "$(jget "['items'][0]['salePrice']")"
req $MGR POST /api/catalog/$SA/price-cuts '{"name":"通知なし","method":"FIXED","value":50}'; check "通知なしで開始" 201
sleep 1
expect "通知なしならお知らせは増えない" 1 "$(sqlv "SELECT COUNT(*) FROM announcements WHERE kind='SALE'")"
req $ANON GET /api/public/shops/$SA/menu; expect "固定額: 250" 250 "$(jget "['items'][0]['salePrice']")"

echo "== プッシュは購読者全員へ(1回の上限を超える分はキューが続きを送る) =="
sub $ALICE "http://127.0.0.1:$PORT/ok/2"; check "Aliceの2台目" 200
sub $ALICE "http://127.0.0.1:$PORT/ok/3"; check "Aliceの3台目" 200
sub $BOB "http://127.0.0.1:$PORT/ok/4"; check "Bobの端末(運営お知らせはオフ)" 200
BEFORE=$(out)
req $ADMIN POST /api/notices/admin/news '{"title":"全員へ","body":"分割して送ります","push":true}'; check "運営が全員へ" 201
expect "対象は3台(オフのBobを除く)" 3 "$(jget "['target']")"
expect "最初の1まとまりは2台" 2 "$(jget "['pushed']")"
expect "未送信が残っている" 0 "$(sqlv "SELECT push_done FROM announcements WHERE title='全員へ'")"
for i in $(seq 1 20); do [ "$(sqlv "SELECT push_done FROM announcements WHERE title='全員へ'")" = 1 ] && break; sleep 1; done
expect "キューの合図で残りも送られ、送信済み3台" 3 "$(sqlv "SELECT push_sent FROM announcements WHERE title='全員へ'")"
expect "送り終えた印" 1 "$(sqlv "SELECT push_done FROM announcements WHERE title='全員へ'")"
curl -s -o /dev/null "$BASE/cdn-cgi/handler/scheduled"; sleep 1
expect "保険のcronが動いても増えない" 3 "$(sqlv "SELECT push_sent FROM announcements WHERE title='全員へ'")"
expect "疑似サービスに届いたのは3件" $((BEFORE+3)) "$(out)"

echo "== お知らせはMarkdownで書ける =="
LONG=$(python3 -I -c "print('## 見出し\n\n**重要**: [詳細](https://example.com)\n\n' + '- 項目\n'*60)")
req $ADMIN POST /api/notices/admin/news "$(python3 -I -c "import json,sys;print(json.dumps({'title':'MD','body':sys.argv[1],'push':False}))" "$LONG")"; check "300字を超えるMarkdownも送れる" 201
req $ADMIN POST /api/notices/admin/news "$(python3 -I -c "import json;print(json.dumps({'title':'MD','body':'あ'*2001,'push':False}))")"; check "2000字を超えると400" 400
req $ADMIN POST /api/notices/admin/message "{\"userId\":\"$ALICE_ID\",\"body\":\"$(python3 -I -c "print('あ'*2001)")\"}"; check "個別メッセージも2000字まで" 400
expect "本文はMarkdownのまま保存" 1 "$(sqlv "SELECT COUNT(*) FROM announcements WHERE title='MD' AND body LIKE '## 見出し%**重要**%'")"

echo
echo "pass=$pass fail=$fail"
[ "$fail" = 0 ]
