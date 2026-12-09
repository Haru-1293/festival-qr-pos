#!/usr/bin/env bash
# アレルゲン画像の配信(Worker経由)とキャッシュ時間設定のスモークテスト。前提: preview が 4173 で動き、DBが空であること。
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


ADMIN=$TMP/admin.jar;  BOB=$TMP/bob.jar; ALICE=$TMP/alice.jar; R1=$TMP/r1.jar; MGR=$TMP/mgr.jar; MGRB=$TMP/mgrb.jar
CLERK=$TMP/clerk.jar; CLERKB=$TMP/clerkb.jar; ANON=$TMP/anon.jar
SA=""
scan() { req "$1" POST /api/pos/$SA/pay/scan "{\"token\":\"$2\",\"items\":$3}"; }
commit() { req "$1" POST /api/pos/$SA/pay/$2/commit "{\"requestId\":\"$3\",\"expectedTotal\":$4}"; }



hdr() { curl -s -D - -o /dev/null "$@"; }
U=$BASE/api/public/allergen-images
echo "== 準備 =="
curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin > "$TMP/code"
req $ADMIN POST /api/admin/shops '{"name":"2A","displayName":"2A 焼きそば"}'; SA=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-a\",\"password\":\"mgrpass123\",\"nickname\":\"A責任者\"}"
req $MGR POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'; check "店舗責任者ログイン" 200

echo "== 配信 =="
expect "30種すべて画像がある" 30 "$(python3 -I -c "
import re
print(len(re.findall(r'key: \"', open('src/shared/allergens.ts').read())))")"
curl -s -o "$TMP/img" -w '%{http_code} %{content_type}' $U/egg.png > "$TMP/code2"; expect "未ログインでも読める(画像)" "200 image/png" "$(cat $TMP/code2)"
expect "PNGの中身" "89504e470d0a1a0a" "$(python3 -I -c "print(open('$TMP/img','rb').read(8).hex())")"
fail_n=0; for k in $(python3 -I -c "
import re;print(' '.join(re.findall(r'key: \"([a-z_]+)\"', open('src/shared/allergens.ts').read())))"); do
  c=$(curl -s -o /dev/null -w '%{http_code}' $U/$k.png); [ "$c" = "200" ] || { fail_n=$((fail_n+1)); echo "    $k -> $c"; }
done; expect "全キーの画像が200" 0 "$fail_n"
curl -s -o /dev/null -w '%{http_code}' $U/nothing.png > "$TMP/code"; check "存在しないキーは404" 404
curl -s -o /dev/null -w '%{http_code}' "$U/..%2Findex.html" > "$TMP/code"; check "パスをたどる指定は不可" 400
curl -s -o /dev/null -w '%{http_code}' $U/egg.svg > "$TMP/code"; check "png以外は不可" 400

echo "== キャッシュ時間 =="
hdr $U/egg.png | grep -qi '^cache-control: public, max-age=172800' && { pass=$((pass+1)); echo "  ok   既定は48時間(172800秒)"; } || { fail=$((fail+1)); echo "  FAIL 既定は48時間: $(hdr $U/egg.png | grep -i cache-control)"; }
hdr $U/egg.png | grep -qi 'immutable' && { fail=$((fail+1)); echo "  FAIL immutable が付いている"; } || { pass=$((pass+1)); echo "  ok   immutable は付けない(ファイル名が変わらないため)"; }
ET=$(hdr $U/egg.png | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
if [ -n "$ET" ]; then curl -s -o /dev/null -w '%{http_code}' -H "If-None-Match: $ET" $U/egg.png > "$TMP/code"; check "ETagが一致すると304" 304; else fail=$((fail+1)); echo "  FAIL ETagがない"; fi
req $ADMIN GET /api/admin/settings/allergen-image-cache; check "設定の取得" 200; expect "既定値" 172800 "$(jget "['seconds']")"
req $MGR GET /api/admin/settings/allergen-image-cache; check "店舗責任者は不可" 403
req $MGR PUT /api/admin/settings/allergen-image-cache '{"seconds":0}'; check "店舗責任者は変更不可" 403
req $ADMIN PUT /api/admin/settings/allergen-image-cache '{"seconds":-1}'; check "負の値は400" 400
req $ADMIN PUT /api/admin/settings/allergen-image-cache '{"seconds":99999999999}'; check "上限超えは400" 400
req $ADMIN PUT /api/admin/settings/allergen-image-cache '{"seconds":600}'; check "10分に設定" 200
hdr $U/egg.png | grep -qi '^cache-control: public, max-age=600' && { pass=$((pass+1)); echo "  ok   10分が反映"; } || { fail=$((fail+1)); echo "  FAIL 10分が反映: $(hdr $U/egg.png | grep -i cache-control)"; }
req $ADMIN PUT /api/admin/settings/allergen-image-cache '{"seconds":0}'; check "0に設定" 200
hdr $U/egg.png | grep -qi '^cache-control: public, no-cache' && { pass=$((pass+1)); echo "  ok   0は no-cache"; } || { fail=$((fail+1)); echo "  FAIL 0は no-cache: $(hdr $U/egg.png | grep -i cache-control)"; }
req $ADMIN GET /api/admin/settings/image-cache; expect "メニュー画像の設定とは別(既定のまま)" 3600 "$(jget "['seconds']")"
expect "設定の監査ログ" 1 "$(sqlv "SELECT count(*)>0 FROM audit_logs WHERE action='settings.allergen_image_cache'")"
echo
echo "pass=$pass fail=$fail"
[ "$fail" = "0" ]
