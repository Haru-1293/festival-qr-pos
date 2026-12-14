#!/usr/bin/env bash
# アクセス解析(GA4 / GTM)のID設定のスモークテスト。前提: preview が 4173 で動き、DBが空であること。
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



echo "== 準備 =="
curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin > "$TMP/code"
req $ADMIN POST /api/admin/shops '{"name":"2A","displayName":"2A 焼きそば"}'; SA=$(jget "['shop']['id']")
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-a\",\"password\":\"mgrpass123\",\"nickname\":\"A責任者\"}"
req $MGR POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'; check "店舗責任者ログイン" 200

echo "== ID設定 =="
req $ADMIN GET /api/admin/settings/analytics; check "取得" 200
expect "初期は未設定" "{'ga4Id': None, 'gtmId': None, 'currency': 'JPY', 'hasApiSecret': False}" "$(body | python3 -I -c "import sys,json;print(json.load(sys.stdin))")"
req $ANON GET /api/settings/public; expect "公開設定にも未設定で出る" "None" "$(jget "['analytics']['ga4Id']")"
req $MGR GET /api/admin/settings/analytics; check "店舗責任者は読めない" 403
req $MGR PUT /api/admin/settings/analytics '{"ga4Id":"G-ABC123DEF4","gtmId":null}'; check "店舗責任者は変えられない" 403
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-ABC123DEF4","gtmId":"GTM-ABC1234"}'; check "両方を保存" 200
req $ANON GET /api/settings/public; expect "未ログインでも公開設定で読める(GA4)" "G-ABC123DEF4" "$(jget "['analytics']['ga4Id']")"
expect "(GTM)" "GTM-ABC1234" "$(jget "['analytics']['gtmId']")"
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":" g-abc123def4 ","gtmId":"gtm-abc1234"}'; check "前後の空白と小文字は直して保存" 200
expect "大文字になる" "G-ABC123DEF4" "$(jget "['ga4Id']")"
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"UA-12345-1","gtmId":null}'; check "古いUA形式は不可" 400
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-ABC\"><script>","gtmId":null}'; check "スクリプトを混ぜた値は不可" 400
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":null,"gtmId":"GTM-"}'; check "形式違いのGTMは不可" 400
req $ANON GET /api/settings/public; expect "不可の更新は反映されない" "G-ABC123DEF4" "$(jget "['analytics']['ga4Id']")"
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"","gtmId":""}'; check "空欄で無効にできる" 200
req $ANON GET /api/settings/public; expect "無効になった" "None" "$(jget "['analytics']['gtmId']")"
expect "操作は監査ログに残る" "True" "$(sqlv "SELECT COUNT(*)>=3 FROM audit_logs WHERE action='settings.analytics'" | sed 's/1/True/;s/0/False/')"
expect "DBに壊れた値が入っても公開しない" "None" "$(sql "INSERT INTO settings (key,value,updated_at) VALUES ('analytics.ids','{\"ga4Id\":\"x\\\"><script>\",\"gtmId\":\"bad\"}',1) ON CONFLICT(key) DO UPDATE SET value=excluded.value" >/dev/null; req $ANON GET /api/settings/public; jget "['analytics']['ga4Id']")"
req $ADMIN PUT /api/admin/settings/analytics '{"ga4Id":"G-TEST123456","gtmId":"GTM-TEST123"}'; check "画面確認用に設定" 200
echo
echo "pass=$pass fail=$fail"
[ "$fail" = "0" ]
