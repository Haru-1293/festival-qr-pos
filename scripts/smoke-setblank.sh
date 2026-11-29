#!/usr/bin/env bash
# festival-qr-pos セットの空項目(値引き)・メニュー公開・画像キャッシュ設定のスモークテスト。
# 前提: ローカルで preview が動いていて DB が空。使い方: bash scripts/smoke-setblank.sh
#   単品とセット内の在庫共有(同じ注文は合算)、SET_SALE の在庫移動、売り切れ・販売停止、返金時の在庫戻し、権限。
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

ptotal() { jget "['quote']['total']"; }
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

ADMIN=$TMP/admin.jar; ALICE=$TMP/alice.jar; BOB=$TMP/bob.jar; R1=$TMP/r1.jar; MGR=$TMP/mgr.jar; MGRB=$TMP/mgrb.jar
CLERK=$TMP/clerk.jar; CLERKB=$TMP/clerkb.jar; ANON=$TMP/anon.jar

echo "== 準備 =="
# セット用: 単品と内訳つきセットを混ぜたカート。引数は JSON をそのまま渡す
buy() { # buy <customerJar> <itemsJson> <expectedTotal>  → ORDER / 結果は code で確認
  local q; q=$(newQr "$1"); scan $CLERK "$q" "$2"
  if [ "$(code)" != "200" ]; then ORDER=""; return; fi
  local s; s=$(jget "['sessionId']"); commit $CLERK $s $(rid) $3; ORDER=$(jget "['orderId']")
}
stock() { sqlv "SELECT stock_qty FROM products WHERE id='$1'"; }

echo "== 準備 =="
curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN \
  --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin > "$TMP/code"
if [ "$(code)" != "201" ]; then req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; fi
req $ADMIN POST /api/admin/shops '{"name":"2A 焼きそば","displayName":"2A 焼きそば"}'; check "店舗A" 201; SA=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/shops '{"name":"3B たこ焼き","displayName":"3B たこ焼き"}'; check "店舗B" 201; SB=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-a\",\"password\":\"mgrpass123\",\"nickname\":\"A責任者\"}"; check "A責任者" 201
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SB\",\"loginId\":\"mgr-b\",\"password\":\"mgrpass123\",\"nickname\":\"B責任者\"}"; check "B責任者" 201
req $MGR POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'; check "A責任者ログイン" 200
req $MGRB POST /api/auth/login '{"loginId":"mgr-b","password":"mgrpass123"}'; check "B責任者ログイン" 200
req $MGR POST /api/shops/$SA/staff '{"loginId":"clerk-a","password":"clerkpass1","nickname":"A店員"}'; check "A店員登録" 201
req $CLERK POST /api/auth/login '{"loginId":"clerk-a","password":"clerkpass1"}'; check "A店員ログイン" 200
mkp() { req $MGR POST /api/catalog/$SA/products "$1"; jget "['id']"; }
YAKI=$(mkp '{"name":"焼きそば","price":300,"saleMode":"BOTH","discountable":true,"sortOrder":1,"tagIds":[],"trackStock":true,"stockQty":6}')
FRANK=$(mkp '{"name":"フランク","price":250,"saleMode":"BOTH","discountable":true,"sortOrder":2,"tagIds":[],"trackStock":true,"stockQty":2}')
COLA=$(mkp '{"name":"コーラ","price":150,"saleMode":"BOTH","discountable":true,"sortOrder":3,"tagIds":[],"trackStock":true,"stockQty":3}')
WATER=$(mkp '{"name":"水","price":100,"saleMode":"BOTH","discountable":true,"sortOrder":4,"tagIds":[],"trackStock":false}')
JELLY=$(mkp '{"name":"ミニゼリー","price":null,"saleMode":"SET_ONLY","discountable":true,"sortOrder":5,"tagIds":[],"trackStock":true,"stockQty":2}')
SINGLE=$(mkp '{"name":"単品専用","price":500,"saleMode":"SINGLE_ONLY","discountable":true,"sortOrder":6,"tagIds":[],"trackStock":false}')
req $MGRB POST /api/catalog/$SB/products '{"name":"たこ焼き","price":400,"saleMode":"BOTH","discountable":true,"sortOrder":1,"tagIds":[],"trackStock":false}'; OTHER=$(jget "['id']")
req $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}'; check "顧客Alice" 201
req $ADMIN POST /api/admin/users/reception '{"nickname":"受付A"}'; check "受付A" 201; RA_TOK=$(jget "['token']")
req $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}"; check "受付ログイン" 200
charge $R1 $ALICE 10000; check "Alice 10000チャージ" 201

mk() { python3 -I - "$1" "$2" "$3" <<'PY'
import sys
kind,size,out=sys.argv[1],int(sys.argv[2]),sys.argv[3]
head={'png':b'\x89PNG\r\n\x1a\n'}[kind]
open(out,'wb').write(head+b'\0'*(size-len(head)))
PY
}
upload() { curl -s -o "$TMP/body" -w '%{http_code}' -X POST -b "$1" -H "Origin: $BASE" -H "content-type: $2" --data-binary @"$4" $BASE/api/catalog/$3/menu-images > "$TMP/code"; }
stock() { sqlv "SELECT stock_qty FROM products WHERE id='$1'"; }
mk png 3000 $TMP/a.png
upload $MGR image/png $SA $TMP/a.png; check "空項目の画像アップロード" 201; IMG=$(jget "['key']")

echo "== 空項目つきセットの登録 =="
blank() { # blank <name> <discount> [id] [imageKey]
  python3 -I -c "
import json,sys
a=sys.argv[1:]
d={'blank':True,'name':a[0],'discount':int(a[1]) if a[1]!='' else 0}
if len(a)>2 and a[2]: d['id']=a[2]
if len(a)>3 and a[3]: d['imageKey']=a[3]
print(json.dumps(d))" "$@"
}
dsegs() { # ドリンク内訳: コーラ / 水 / (空)ドリンクなし -100  [$1に空項目JSONを差し替え]
  echo "[{\"name\":\"フード\",\"required\":true,\"pickCount\":1,\"allowDuplicate\":false,\"items\":[{\"productId\":\"$YAKI\",\"surcharge\":0}]},{\"name\":\"ドリンク\",\"required\":true,\"pickCount\":1,\"allowDuplicate\":false,\"items\":[{\"productId\":\"$COLA\",\"surcharge\":20},{\"productId\":\"$WATER\",\"surcharge\":0},$1]},{\"name\":\"おまけ\",\"required\":false,\"pickCount\":1,\"allowDuplicate\":false,\"items\":[{\"productId\":\"$JELLY\",\"surcharge\":30}]}]"
}
setbody() { echo "{\"name\":\"$1\",\"price\":$2,\"discountable\":true,\"sortOrder\":1,\"segments\":$3}"; }
req $MGR POST /api/catalog/$SA/sets "$(setbody X 700 "$(dsegs "$(blank '' 100)")")"; check "空項目の名前が空は400" 400
req $MGR POST /api/catalog/$SA/sets "$(setbody X 700 "$(dsegs "$(blank ドリンクなし 800)")")"; check "値引きがセット価格を超えると400" 400
req $MGR POST /api/catalog/$SA/sets "$(setbody X 700 "$(dsegs "$(blank ドリンクなし 100 01ARZ3NDEKTSV4RRFFQ69G5FAV)")")"; check "他所のIDを指定した空項目は400" 400
req $MGR POST /api/catalog/$SA/sets "$(setbody X 700 "$(dsegs "$(blank ドリンクなし 100 '' 00000000000000000000000000.png)")")"; check "未アップロードの画像は400" 400
req $MGR POST /api/catalog/$SA/sets "$(setbody X 700 "$(dsegs "$(blank ドリンクなし 100),$(blank ドリンクなし 50)")")"; check "同じ内訳に同名の空項目は400" 400
req $CLERK POST /api/catalog/$SA/sets "$(setbody X 700 "$(dsegs "$(blank ドリンクなし 100)")")"; check "店員は不可" 403
req $MGR POST /api/catalog/$SA/sets "$(setbody ドリンク選べるセット 700 "$(dsegs "$(blank ドリンクなし 100 '' $IMG)")")"; check "空項目つきセット登録" 201; SET=$(jget "['id']")
req $MGR GET /api/catalog/$SA/sets; check "一覧" 200
SEG_F=$(jget "['sets'][0]['segments'][0]['id']"); SEG_D=$(jget "['sets'][0]['segments'][1]['id']"); SEG_O=$(jget "['sets'][0]['segments'][2]['id']")
BL=$(jget "['sets'][0]['segments'][1]['items'][2]['productId']")
expect "空項目フラグ" True "$(jget "['sets'][0]['segments'][1]['items'][2]['blank']")"
expect "在庫管理の商品は残数が出る(コーラ)" 3 "$(jget "['sets'][0]['segments'][1]['items'][0]['stockQty']")"
expect "空項目の残数はなし" None "$(jget "['sets'][0]['segments'][1]['items'][2]['stockQty']")"
expect "空項目の名前" ドリンクなし "$(jget "['sets'][0]['segments'][1]['items'][2]['name']")"
expect "空項目の追加料金は負" -100 "$(jget "['sets'][0]['segments'][1]['items'][2]['surcharge']")"
expect "空項目の画像" True "$(jget "['sets'][0]['segments'][1]['items'][2]['imageUrl']" | python3 -I -c "import sys;print('menu-images' in sys.stdin.read())")"
expect "空項目はDBに商品なしで保存" "NULL/ドリンクなし/-100" "$(sqlv "SELECT ifnull(product_id,'NULL')||'/'||label||'/'||surcharge FROM set_segment_items WHERE id='$BL'")"

pk() { # pk <qty> <drink> [omake]
  python3 -I -c "
import json,sys
a=sys.argv[1:]
p={'$SEG_F':['$YAKI'],'$SEG_D':[a[1]]}
if len(a)>2 and a[2]: p['$SEG_O']=[a[2]]
print(json.dumps({'setId':'$SET','quantity':int(a[0]),'picks':p}))" "$@"
}
echo "== 見積と決済 =="
S0=$(stock $YAKI)
QA=$(newQr $ALICE); scan $CLERK "$QA" "[$(pk 1 $BL)]"; check "空項目を選べる" 200; SS1=$(jget "['sessionId']")
expect "合計 = 700 - 100" 600 "$(ptotal)"
expect "セット行の単価" 600 "$(jget "['quote']['lines'][0]['unitPrice']")"
expect "内訳の数" 2 "$(jget "['quote']['lines'][0]['components'].__len__()")"
commit $CLERK $SS1 $(rid) 700; check "値引き前の合計では確定しない" 409
O1_RQ=$(rid); commit $CLERK $SS1 $O1_RQ 600; check "空項目つきセットの決済" 200; O1=$(jget "['orderId']")
expect "残高" 9400 "$(myBalance $ALICE)"
expect "焼きそば在庫(1減る)" $((S0-1)) "$(stock $YAKI)"
expect "コーラ在庫は不変" 3 "$(stock $COLA)"
expect "明細(SET/単価/追加料金)" "SET/600/0/600" "$(sqlv "SELECT kind||'/'||unit_price||'/'||surcharge_total||'/'||line_paid FROM order_lines WHERE order_id='$O1'")"
expect "内訳の記録に空項目(商品なし・負の追加料金)" "ドリンクなし/NULL/-100" "$(sqlv "SELECT c.name_snapshot||'/'||ifnull(c.product_id,'NULL')||'/'||c.surcharge FROM order_line_components c JOIN order_lines l ON l.id=c.order_line_id WHERE l.order_id='$O1' AND c.product_id IS NULL")"
expect "在庫移動は焼きそばだけ" "1" "$(sqlv "SELECT count(*) FROM stock_movements WHERE ref_id='$O1'")"
commit $CLERK $SS1 $O1_RQ 600; check "再送は元の結果" 200
req $CLERK GET /api/pos/$SA/pay/$SS1; check "結果照会" 200

QA=$(newQr $ALICE); scan $CLERK "$QA" "[$(pk 2 $COLA $JELLY)]"; check "通常の選択+おまけ" 200; SS2=$(jget "['sessionId']")
expect "合計 = (700+20+30)×2" 1500 "$(ptotal)"
commit $CLERK $SS2 $(rid) 1500; check "通常のセットも決済" 200; O2=$(jget "['orderId']")
expect "コーラ在庫" 1 "$(stock $COLA)"
QA=$(newQr $ALICE); scan $CLERK "$QA" "[{\"setId\":\"$SET\",\"quantity\":1,\"picks\":{\"$SEG_F\":[\"$YAKI\"],\"$SEG_D\":[\"01ARZ3NDEKTSV4RRFFQ69G5FAV\"]}}]"; check "存在しない空項目IDは409" 409

echo "== 返金(空項目の内訳は在庫に戻さない) =="
req $MGR GET /api/refunds/orders/$O1; check "注文詳細(空項目の内訳つき)" 200
Y1=$(stock $YAKI)
req $MGR POST /api/refunds/orders/$O1/refund "{\"requestId\":\"$(rid)\",\"kind\":\"FULL\",\"reason\":\"全額\",\"restoreStock\":true,\"expectedAmount\":600}"; check "空項目つきセットの全額返金(在庫を戻す)" 201
expect "焼きそばの在庫だけ戻る" $((Y1+1)) "$(stock $YAKI)"
expect "返金の累計" "600/600" "$(sqlv "SELECT refunded_total||'/'||total_paid FROM orders WHERE id='$O1'")"
expect "残高が戻る" 10000 "$(myBalance $ALICE | python3 -I -c "print(int(input())+1500)")"

echo "== 編集(空項目のIDを維持・画像を外す) =="
req $MGR PUT /api/catalog/$SA/sets/$SET "$(setbody ドリンク選べるセット 700 "$(dsegs "$(blank ドリンクなし 150 $BL)")" | python3 -I -c "
import json,sys
b=json.load(sys.stdin)
b['segments'][0]['id']='$SEG_F'; b['segments'][1]['id']='$SEG_D'; b['segments'][2]['id']='$SEG_O'
print(json.dumps(b))")"; check "空項目を編集(IDを維持)" 200
expect "IDが維持される" "$BL" "$(sqlv "SELECT id FROM set_segment_items WHERE label='ドリンクなし'")"
expect "値引きが更新される" -150 "$(sqlv "SELECT surcharge FROM set_segment_items WHERE id='$BL'")"
expect "画像を外す(空項目の指定に画像なし)" "NULL" "$(sqlv "SELECT ifnull(image_key,'NULL') FROM set_segment_items WHERE id='$BL'")"
expect "使われなくなった画像は削除" "0" "$(sqlv "SELECT count(*) FROM menu_images WHERE key='$IMG'")"
expect "過去の注文の内訳は変わらない" "-100" "$(sqlv "SELECT c.surcharge FROM order_line_components c JOIN order_lines l ON l.id=c.order_line_id WHERE l.order_id='$O1' AND c.product_id IS NULL")"

echo "== お客さん向けメニュー =="
curl -s $BASE/api/public/shops/$SA/menu > $TMP/body; echo 200 > $TMP/code
expect "公開メニューにセットの内訳" 3 "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([i for i in d['items'] if i['kind']=='SET'][0]['segments'].__len__())")"
expect "内訳の必須/選ぶ数" "True/1" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));g=[i for i in d['items'] if i['kind']=='SET'][0]['segments'][1];print(str(g['required'])+'/'+str(g['pickCount']))")"
expect "空項目は値引きとして出る" "ドリンクなし/-150/True" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));x=[i for i in d['items'] if i['kind']=='SET'][0]['segments'][1]['items'][2];print(x['name']+'/'+str(x['surcharge'])+'/'+str(x['blank']))")"
expect "追加料金つきの商品" "コーラ/20" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));x=[i for i in d['items'] if i['kind']=='SET'][0]['segments'][1]['items'][0];print(x['name']+'/'+str(x['surcharge']))")"

echo "== 画像キャッシュの設定 =="
upload $MGR image/png $SA $TMP/a.png; IMG2=$(jget "['key']"); IURL=$(jget "['url']")
hdr() { curl -s -D - -o /dev/null "$@" | tr -d '\r'; }
hdr $BASE$IURL | grep -qi '^cache-control: public, max-age=3600, immutable' && { pass=$((pass+1)); echo "  ok   既定は1時間"; } || { fail=$((fail+1)); echo "  FAIL 既定は1時間: $(hdr $BASE$IURL | grep -i cache-control)"; }
ET=$(hdr $BASE$IURL | grep -i '^etag:' | cut -d' ' -f2)
curl -s -o /dev/null -w '%{http_code}' -H "If-None-Match: $ET" $BASE$IURL > $TMP/code; check "ETagが一致すると304" 304
req $ADMIN GET /api/admin/settings/image-cache; check "設定の取得" 200; expect "既定値" 3600 "$(jget "['seconds']")"
req $MGR GET /api/admin/settings/image-cache; check "店舗責任者は不可" 403
req $MGR PUT /api/admin/settings/image-cache '{"seconds":0}'; check "店舗責任者は変更不可" 403
req $ADMIN PUT /api/admin/settings/image-cache '{"seconds":-1}'; check "負の値は400" 400
req $ADMIN PUT /api/admin/settings/image-cache '{"seconds":99999999999}'; check "上限超えは400" 400
req $ADMIN PUT /api/admin/settings/image-cache '{"seconds":600}'; check "10分に設定" 200
hdr $BASE$IURL | grep -qi '^cache-control: public, max-age=600' && { pass=$((pass+1)); echo "  ok   10分が反映"; } || { fail=$((fail+1)); echo "  FAIL 10分が反映(30秒のメモ後に反映される場合あり): $(hdr $BASE$IURL | grep -i cache-control)"; }
req $ADMIN PUT /api/admin/settings/image-cache '{"seconds":0}'; check "0(キャッシュしない)に設定" 200
hdr $BASE$IURL | grep -qi '^cache-control: public, no-cache' && { pass=$((pass+1)); echo "  ok   0は no-cache"; } || { fail=$((fail+1)); echo "  FAIL 0は no-cache: $(hdr $BASE$IURL | grep -i cache-control)"; }
expect "設定の監査ログ" 1 "$(sqlv "SELECT count(*)>0 FROM audit_logs WHERE action='settings.image_cache'")"

echo "== 整合 =="
expect "残高と台帳が一致" "$(sqlv "SELECT balance FROM wallets WHERE owner_user_id=(SELECT id FROM users WHERE login_id='alice@example.com')")" "$(sqlv "SELECT SUM(amount) FROM wallet_ledger WHERE wallet_id=(SELECT id FROM wallets WHERE owner_user_id=(SELECT id FROM users WHERE login_id='alice@example.com'))")"
expect "在庫の負値なし" 0 "$(sqlv "SELECT count(*) FROM products WHERE stock_qty < 0")"
echo
echo "結果: pass=$pass fail=$fail"
[ $fail -eq 0 ]
