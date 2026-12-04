#!/usr/bin/env bash
# 店舗グループ・呼び出しボードの店舗コード指定・管理者による場所/紹介文の編集のスモークテスト。
# 前提: ローカルで preview が 4173 で動き、DBが空であること。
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
ADMIN=$TMP/admin.jar; MGR=$TMP/mgr.jar; ANON=$TMP/anon.jar
curl -s -o /dev/null -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin
req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; check "管理者ログイン" 200
req $ADMIN POST /api/admin/shops '{"name":"1A","displayName":"1A 焼きそば"}'; S1=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/shops '{"name":"2B","displayName":"2B たこ焼き"}'; S2=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/shops '{"name":"OB","displayName":"OB会 喫茶"}'; S3=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$S1\",\"loginId\":\"mgr-1\",\"password\":\"mgrpass123\",\"nickname\":\"1責任者\"}"
req $MGR POST /api/auth/login '{"loginId":"mgr-1","password":"mgrpass123"}'; check "責任者ログイン" 200

echo "== グループ =="
req $ADMIN GET /api/admin/shop-groups; expect "最初は0件" 0 "$(jget "['groups'].__len__()")"
req $MGR GET /api/admin/shop-groups; check "責任者は一覧不可" 403
req $MGR POST /api/admin/shop-groups '{"name":"x"}'; check "責任者は作成不可" 403
req $ADMIN POST /api/admin/shop-groups '{"name":"2年生","sortOrder":1}'; check "グループ作成" 201; G2=$(jget "['id']")
req $ADMIN POST /api/admin/shop-groups '{"name":"1年生","sortOrder":0}'; check "グループ作成2" 201; G1=$(jget "['id']")
req $ADMIN POST /api/admin/shop-groups '{"name":"1年生"}'; check "同名は409" 409
req $ADMIN POST /api/admin/shop-groups '{"name":""}'; check "空名は400" 400
req $ADMIN PATCH /api/admin/shops/$S1 "{\"groupId\":\"$G1\"}"; check "店舗をグループへ" 200
req $ADMIN PATCH /api/admin/shops/$S2 "{\"groupId\":\"$G2\"}"; check "店舗を別グループへ" 200
req $ADMIN PATCH /api/admin/shops/$S3 '{"groupId":"NOPE"}'; check "存在しないグループは400" 400
req $MGR PATCH /api/admin/shops/$S1 "{\"groupId\":\"$G2\"}"; check "責任者は変更不可" 403
req $ADMIN GET /api/admin/shop-groups; expect "1年生の店舗数" 1 "$(jget "['groups'][0]['shopCount']")"; expect "並び順(1年生が先)" "1年生" "$(jget "['groups'][0]['name']")"
req $ADMIN GET /api/admin/shops; expect "店舗一覧の並び(1A→2B→OB)" "1A 焼きそば,2B たこ焼き,OB会 喫茶" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print(','.join(s['displayName'] for s in d['shops']))")"
req $ANON GET /api/public/shops; check "公開の店舗一覧" 200
expect "公開: グループ付き" "1年生,2年生,None" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print(','.join(str(s['group']) for s in d['shops']))")"
req $ADMIN PATCH /api/admin/shop-groups/$G2 '{"name":"二年生"}'; check "名前変更" 200
req $ADMIN PATCH /api/admin/shops/$S1 '{"groupId":null}'; check "グループなしに戻す" 200
req $ADMIN DELETE /api/admin/shop-groups/$G2; check "グループ削除" 200
req $ADMIN GET /api/admin/shops; expect "削除後 2B はグループなし" "None" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([s for s in d['shops'] if s['id']=='$S2'][0]['groupId'])")"
req $ADMIN DELETE /api/admin/shop-groups/$G2; check "二重削除は404" 404

echo "== 呼び出しボードを店舗コードで =="
req $MGR PUT /api/shops/$S1/options '{"orderTracking":true,"callBoard":true}'; check "ボードON" 200
req $MGR GET /api/shops/$S1/description; CODE=$(jget "['code']"); check "説明の取得にコード" 200
req $ANON GET /api/public/shops/$CODE/board; check "コードでボード" 200
req $ANON GET /api/public/shops/$S1/board; check "旧ID URLもボード" 200
req $ANON GET /api/public/shops/zzzzzzzz/board; check "不明なコードは404" 404

echo "== 管理者が場所・紹介文を編集 =="
req $ADMIN PUT /api/shops/$S2/description '{"description":"管理者が書いた紹介","location":"体育館"}'; check "管理者が保存" 200
req $ANON GET /api/public/shops; expect "公開に場所が出る" "体育館" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([s for s in d['shops'] if s['id']=='$S2'][0]['location'])")"
echo "== 店舗画像 =="
png() { python3 -I -c "import os,sys;open(sys.argv[1],'wb').write(b'\x89PNG\r\n\x1a\n'+os.urandom(500))" "$1"; }
png $TMP/a.png; png $TMP/b.png
up() { curl -s -o "$TMP/body" -w '%{http_code}' -X POST -b "$1" -H "Origin: $BASE" -H "content-type: image/png" --data-binary @"$3" $BASE/api/catalog/$2/menu-images > "$TMP/code"; }
up $MGR $S1 $TMP/a.png; check "画像アップロード" 201; K1=$(jget "['key']")
req $MGR PUT /api/shops/$S1/description "{\"description\":\"紹介\",\"imageKey\":\"$K1\"}"; check "店舗画像を設定" 200
req $ANON GET /api/public/shops; U1=$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([s for s in d['shops'] if s['id']=='$S1'][0]['imageUrl'])")
expect "公開に画像URL" "/api/public/menu-images/$K1" "$U1"
curl -s -o /dev/null -w '%{http_code}' $BASE$U1 > $TMP/code; check "画像が取れる" 200
req $MGR PUT /api/shops/$S1/description '{"description":"紹介2"}'; check "画像を指定しない保存" 200
req $MGR GET /api/shops/$S1/description; expect "画像は保持される" "/api/public/menu-images/$K1" "$(jget "['imageUrl']")"
up $MGR $S1 $TMP/b.png; K2=$(jget "['key']")
expect "差し替えの画像は別の名前" 1 "$([ "$K1" != "$K2" ] && echo 1 || echo 0)"
req $MGR PUT /api/shops/$S1/description "{\"description\":\"紹介2\",\"imageKey\":\"$K2\"}"; check "差し替え" 200
sleep 1
curl -s -o /dev/null -w '%{http_code}' $BASE/api/public/menu-images/$K1 > $TMP/code; check "古い画像は消える" 404
curl -s -o /dev/null -w '%{http_code}' $BASE/api/public/menu-images/$K2 > $TMP/code; check "新しい画像は見える" 200
req $MGR PUT /api/shops/$S1/description '{"description":"x","imageKey":"01ARZ3NDEKTSV4RRFFQ69G5FAV.png"}'; check "存在しない画像は400" 400
req $MGR PUT /api/shops/$S2/description "{\"description\":\"x\",\"imageKey\":\"$K2\"}"; check "他店舗は変更不可" 403
req $ADMIN PUT /api/shops/$S1/description '{"description":"x","imageKey":null}'; check "管理者が画像を外す" 200
req $ANON GET /api/public/shops; expect "外すとnull" None "$(python3 -I -c "import json;d=json.load(open('$TMP/body'));print([s for s in d['shops'] if s['id']=='$S1'][0]['imageUrl'])")"
sleep 1
curl -s -o /dev/null -w '%{http_code}' $BASE/api/public/menu-images/$K2 > $TMP/code; check "外した画像も消える" 404
echo "== 店舗画像の表示サイズ =="
req $ADMIN GET /api/admin/settings/shop-image-size; expect "既定は中" MEDIUM "$(jget "['size']")"
req $ANON GET /api/public/shops; expect "公開にも中" MEDIUM "$(jget "['shops'][0]['imageSize']")"
req $MGR PUT /api/admin/settings/shop-image-size '{"size":"LARGE"}'; check "責任者は変更不可" 403
req $ADMIN PUT /api/admin/settings/shop-image-size '{"size":"HUGE"}'; check "不正な値は400" 400
req $ADMIN PUT /api/admin/settings/shop-image-size '{"size":"LARGE"}'; check "大に設定" 200
req $ANON GET /api/public/shops; expect "公開に大が反映" LARGE "$(jget "['shops'][0]['imageSize']")"
req $ADMIN PUT /api/admin/settings/shop-image-size '{"size":"SMALL"}'; check "小に設定" 200
req $ANON GET /api/public/shops; expect "公開に小が反映" SMALL "$(jget "['shops'][0]['imageSize']")"
echo "== 画面の色 =="
req $ANON GET /api/settings/public; expect "公開設定に既定の色" "#06c755" "$(jget "['theme']['color']")"; expect "既定の文字は白" WHITE "$(jget "['theme']['text']")"
req $MGR PUT /api/admin/settings/theme '{"color":"#2563eb","text":"WHITE"}'; check "責任者は変更不可" 403
req $ADMIN PUT /api/admin/settings/theme '{"color":"blue","text":"WHITE"}'; check "不正な色は400" 400
req $ADMIN PUT /api/admin/settings/theme '{"color":"#2563eb","text":"RED"}'; check "不正な文字色は400" 400
req $ADMIN PUT /api/admin/settings/theme '{"color":"#2563EB","text":"BLACK"}'; check "色を変更" 200
req $ANON GET /api/settings/public; expect "公開に反映(小文字化)" "#2563eb" "$(jget "['theme']['color']")"; expect "文字は黒" BLACK "$(jget "['theme']['text']")"
req $ADMIN PUT /api/admin/settings/theme '{"color":"#06c755","text":"WHITE"}'; check "標準に戻す" 200
echo "pass=$pass fail=$fail"; [ $fail = 0 ]
