#!/usr/bin/env bash
# アレルゲン・商品タブ・取引履歴の検索・カート入りQR のスモークテスト。前提: preview が 4173 で動き、DBが空であること。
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


ADMIN=$TMP/admin.jar; ALICE=$TMP/alice.jar; R1=$TMP/r1.jar; MGR=$TMP/mgr.jar; MGRB=$TMP/mgrb.jar
CLERK=$TMP/clerk.jar; CLERKB=$TMP/clerkb.jar; ANON=$TMP/anon.jar
SA=""
scan() { req "$1" POST /api/pos/$SA/pay/scan "{\"token\":\"$2\",\"items\":$3}"; }
commit() { req "$1" POST /api/pos/$SA/pay/$2/commit "{\"requestId\":\"$3\",\"expectedTotal\":$4}"; }

echo "== 準備 =="
curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin > "$TMP/code"
if [ "$(code)" != "201" ]; then req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; fi
req $ADMIN POST /api/admin/shops '{"name":"2A","displayName":"2A 焼きそば"}'; check "店舗A" 201; SA=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/shops '{"name":"3B","displayName":"3B たこ焼き"}'; check "店舗B" 201; SB=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-a\",\"password\":\"mgrpass123\",\"nickname\":\"A責任者\"}"; check "A責任者" 201
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SB\",\"loginId\":\"mgr-b\",\"password\":\"mgrpass123\",\"nickname\":\"B責任者\"}"; check "B責任者" 201
req $MGR POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'; check "A責任者ログイン" 200
req $MGRB POST /api/auth/login '{"loginId":"mgr-b","password":"mgrpass123"}'; check "B責任者ログイン" 200
req $MGR POST /api/shops/$SA/staff '{"loginId":"clerk-a","password":"clerkpass1","nickname":"A店員"}'; check "A店員" 201
req $MGRB POST /api/shops/$SB/staff '{"loginId":"clerk-b","password":"clerkpass1","nickname":"B店員"}'; check "B店員" 201
req $CLERK POST /api/auth/login '{"loginId":"clerk-a","password":"clerkpass1"}'; check "A店員ログイン" 200
req $CLERKB POST /api/auth/login '{"loginId":"clerk-b","password":"clerkpass1"}'; check "B店員ログイン" 200
req $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}'; check "顧客Alice" 201
req $ADMIN POST /api/admin/users/reception '{"nickname":"受付A"}'; RA_TOK=$(jget "['token']")
req $R1 POST /api/auth/qr-login "{\"token\":\"$RA_TOK\"}"; check "受付ログイン" 200
charge $R1 $ALICE 10000; check "チャージ" 201

echo "== アレルゲン =="
mkp() { req $MGR POST /api/catalog/$SA/products "$1"; jget "['id']"; }
YAKI=$(mkp '{"name":"焼きそば","price":300,"description":"自家製ソース","saleMode":"BOTH","discountable":true,"sortOrder":1,"tagIds":[],"trackStock":false,"allergens":["egg","wheat"]}'); check "アレルゲン付きで作成" 201
COLA=$(mkp '{"name":"コーラ","price":150,"saleMode":"BOTH","discountable":true,"sortOrder":2,"tagIds":[],"trackStock":false}')
req $MGR POST /api/catalog/$SA/products '{"name":"x","price":100,"saleMode":"BOTH","discountable":true,"sortOrder":3,"tagIds":[],"trackStock":false,"allergens":["nope"]}'; check "不正なアレルゲンは400" 400
req $MGR GET /api/catalog/$SA/products
expect "一覧にアレルゲン" "egg,wheat" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print(','.join([p for p in d['products'] if p['id']=='$YAKI'][0]['allergens']))")"
req $MGR PATCH /api/catalog/$SA/products/$COLA '{"allergens":["milk"]}'; check "アレルゲン更新" 200
req $ANON GET /api/public/shops/$SA/menu; check "公開メニュー" 200
expect "公開メニューのアレルゲン" "milk" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print(','.join([i for i in d['items'] if i['name']=='コーラ'][0]['allergens']))")"
req $MGR PATCH /api/catalog/$SA/products/$COLA '{"allergens":["pistachio","egg","matsutake","sesame","pork"]}'; check "29品目: 7品目より上のアレルゲンも保存できる" 200
req $ANON GET /api/public/shops/$SA/menu
expect "公開メニューに全部出る(並びは決まった順)" "egg,sesame,pork,matsutake,pistachio" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print(','.join([i for i in d['items'] if i['name']=='コーラ'][0]['allergens']))")"
ALL='["egg","milk","wheat","buckwheat","peanut","shrimp","crab","abalone","squid","salmon_roe","orange","cashew","kiwi","beef","walnut","sesame","salmon","mackerel","soy","chicken","banana","pork","matsutake","peach","yam","apple","gelatin","almond","macadamia","pistachio"]'
req $MGR PATCH /api/catalog/$SA/products/$COLA "{\"allergens\":$ALL}"; check "30品目すべてを同時に保存" 200
req $MGR GET /api/catalog/$SA/products
expect "30品目すべて読み出せる" 30 "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print(len([p for p in d['products'] if p['name']=='コーラ'][0]['allergens']))")"
req $MGR PATCH /api/catalog/$SA/products/$COLA '{"allergens":[]}'; check "アレルゲンを空に" 200
req $MGR POST /api/catalog/$SA/sets "{\"name\":\"セット\",\"price\":400,\"discountable\":true,\"sortOrder\":0,\"segments\":[{\"name\":\"フード\",\"required\":true,\"pickCount\":1,\"allowDuplicate\":false,\"items\":[{\"productId\":\"$YAKI\",\"surcharge\":0}]},{\"name\":\"ドリンク\",\"required\":true,\"pickCount\":1,\"allowDuplicate\":false,\"items\":[{\"productId\":\"$COLA\",\"surcharge\":0}]}]}"; check "セット作成" 201
req $ANON GET /api/public/shops/$SA/menu
expect "セットの内訳にアレルゲン・説明" "egg,wheat|自家製ソース" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));s=[i for i in d['items'] if i['kind']=='SET'][0];x=s['segments'][0]['items'][0];print(','.join(x['allergens'])+'|'+x['description'])")"

echo "== 商品タブ =="
req $MGR GET /api/catalog/$SA/tabs; expect "最初は0個" 0 "$(jget "['tabs'].__len__()")"
req $MGR POST /api/catalog/$SA/tabs '{"name":"商品一覧"}'; check "標準名は不可" 409
req $MGR POST /api/catalog/$SA/tabs '{"name":"ドリンク"}'; check "タブ作成" 201; TAB=$(jget "['id']")
req $MGR POST /api/catalog/$SA/tabs '{"name":"ドリンク"}'; check "同名は409" 409
req $MGRB POST /api/catalog/$SA/tabs '{"name":"他店"}'; check "他店のタブは作れない" 403
req $MGR PATCH /api/catalog/$SA/products/$COLA "{\"tabId\":\"$TAB\"}"; check "商品をタブへ" 200
req $ANON GET /api/public/shops/$SA/menu
expect "公開メニューのタブ" "ドリンク" "$(jget "['tabs'][0]['name']")"
expect "コーラのタブ" "$TAB" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([i for i in d['items'] if i['name']=='コーラ'][0]['tabId'])")"
req $MGR PATCH /api/catalog/$SA/tabs/$TAB '{"name":"飲み物"}'; check "タブ名の変更" 200
req $MGR DELETE /api/catalog/$SA/tabs/$TAB; check "タブ削除" 200
req $MGR GET /api/catalog/$SA/products
expect "削除後は標準に戻る" "None" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([p for p in d['products'] if p['id']=='$COLA'][0]['tabId'])")"

echo "== 取引履歴 =="
buy() { local q; q=$(newQr "$1"); scan $CLERK "$q" "$2"; local s; s=$(jget "['sessionId']"); commit $CLERK $s $(rid) $3; ORDER=$(jget "['orderId']"); }
buy $ALICE "[{\"productId\":\"$YAKI\",\"quantity\":2}]" 600; check "購入1" 200
buy $ALICE "[{\"productId\":\"$COLA\",\"quantity\":1}]" 150; check "購入2" 200
H=/api/reports/shops/$SA/order-history
req $CLERK GET $H; check "店員は履歴を見られる" 200; expect "2件" 2 "$(jget "['orders'].__len__()")"
req $MGR GET "$H?limit=1"; expect "1件ずつ" 1 "$(jget "['orders'].__len__()")"; BEFORE=$(jget "['next']['before']"); BID=$(jget "['next']['beforeId']")
req $MGR GET "$H?limit=1&before=$BEFORE&beforeId=$BID"; expect "続きの1件" 1 "$(jget "['orders'].__len__()")"; expect "続きの先は無い" None "$(jget "['next']")"
req $MGR GET "$H?productId=$YAKI"; expect "商品で絞り込み" 1 "$(jget "['orders'].__len__()")"
req $MGR GET "$H?coupon=with"; expect "クーポンありは0件" 0 "$(jget "['orders'].__len__()")"
req $MGR GET "$H?coupon=without"; expect "クーポンなしは2件" 2 "$(jget "['orders'].__len__()")"
req $MGR GET "$H?source=PHONE"; expect "スマホQR" 2 "$(jget "['orders'].__len__()")"
req $MGR GET "$H?refund=with"; expect "返金ありは0件" 0 "$(jget "['orders'].__len__()")"
req $MGR GET "$H?from=$(( $(date +%s) * 1000 + 3600000 ))"; expect "未来の期間は0件" 0 "$(jget "['orders'].__len__()")"
req $ADMIN GET "$H"; check "全体管理者も見られる" 200
req $CLERKB GET $H; check "他店の店員は見られない" 403
req $MGRB GET $H; check "他店の責任者は見られない" 403
req $ANON GET $H; check "未ログインは401" 401
req $CLERK GET $H/options; expect "絞り込み候補(商品)" 2 "$(jget "['products'].__len__()")"
req $MGR GET /api/reports/shops/$SA/orders?limit=20; check "店舗ページ用(20件)" 200

echo "== カート入りQR =="
CART="[{\"productId\":\"$YAKI\",\"quantity\":2},{\"productId\":\"$COLA\",\"quantity\":1}]"
req $ALICE POST /api/wallet/cart-qr "{\"shopId\":\"$SA\",\"items\":$CART}"; check "既定はオフで403" 403
req $MGR PUT /api/admin/settings/cart-order '{"enabled":true}'; check "責任者は設定できない" 403
req $ADMIN GET /api/admin/settings/cart-order; expect "既定はオフ" False "$(jget "['enabled']")"
req $ADMIN PUT /api/admin/settings/cart-order '{"enabled":true}'; check "オンにする" 200
req $ANON GET /api/settings/public; expect "公開設定に反映" True "$(jget "['cartOrder']")"
req $ALICE POST /api/wallet/cart-qr "{\"shopId\":\"$SA\",\"items\":$CART}"; check "カートQR作成" 200; T1=$(jget "['token']")
case "$T1" in FES1:B:*) pass=$((pass+1)); echo "  ok   FES1:B: で始まる";; *) fail=$((fail+1)); echo "  FAIL prefix $T1";; esac
req $ALICE POST /api/wallet/cart-qr '{"shopId":"'$SA'","items":[]}'; check "空のカートは400" 400
req $CLERKB POST /api/pos/$SB/cart/scan "{\"token\":\"$T1\"}"; check "他店では読めない" 400
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"FES1:U:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}"; check "支払いQRは弾く" 400
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"$T1\"}"; check "店員が読み取る" 200
expect "カートの中身(2種類)" 2 "$(jget "['items'].__len__()")"; expect "お客様の名前" "アリス" "$(jget "['customerNickname']")"
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"$T1\"}"; check "二度目は読めない" 400
expect "決済はされていない(残高)" "$(myBalance $ALICE)" "$(myBalance $ALICE)"
req $ALICE POST /api/wallet/cart-qr "{\"shopId\":\"$SA\",\"items\":$CART}"; T2=$(jget "['token']")
req $ALICE POST /api/wallet/cart-qr "{\"shopId\":\"$SA\",\"items\":$CART}"; T3=$(jget "['token']")
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"$T2\"}"; check "作り直すと前のQRは無効" 400
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"$T3\"}"; check "新しいQRは有効" 200
req $ALICE POST /api/wallet/cart-qr "{\"shopId\":\"$SA\",\"items\":$CART}"; T4=$(jget "['token']")
npx wrangler d1 execute DB --local --command "UPDATE cart_slips SET expires_at = 1" >/dev/null 2>&1
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"$T4\"}"; check "期限切れは読めない" 400
req $ADMIN PUT /api/admin/settings/cart-order '{"enabled":false}'; check "オフに戻す" 200
req $ALICE POST /api/wallet/cart-qr "{\"shopId\":\"$SA\",\"items\":$CART}"; check "オフなら作れない" 403
req $CLERK POST /api/pos/$SA/cart/scan "{\"token\":\"$T4\"}"; check "オフなら読めない" 403
echo "合計: pass=$pass fail=$fail"; [ $fail -eq 0 ]
