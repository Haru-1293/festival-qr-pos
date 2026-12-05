#!/usr/bin/env bash
# 規約・ポリシー更新のお知らせメール(送信予約・夜間は翌朝9時・取りやめ)のスモークテスト。偽のSMTPサーバーを使う。
BASE=${BASE:-http://127.0.0.1:4173}
SETUP_TOKEN=${SETUP_TOKEN:-local-setup-token-for-testing}
TMP=$(mktemp -d); MD=$TMP/mail
pass=0; fail=0
cd "$(dirname "$0")/.." || exit 1
pkill -f "mail-fa[k]e.py" 2>/dev/null; sleep 0.3
python3 scripts/mail-fake.py "$MD" > $TMP/fake.log 2>&1 &
FAKE=$!; trap 'kill $FAKE 2>/dev/null' EXIT
for i in $(seq 1 20); do grep -q ready $TMP/fake.log && break; sleep 0.3; done
req() { local jar=$1 method=$2 path=$3 body=${4:-}
  local args=(-s -o "$TMP/body" -w '%{http_code}' -X "$method" -b "$jar" -c "$jar" -H "Origin: $BASE")
  [ -n "$body" ] && args+=(-H 'content-type: application/json' --data "$body")
  curl "${args[@]}" "$BASE$path" > "$TMP/code"; }
code() { cat "$TMP/code"; }
body() { cat "$TMP/body"; }
jget() { python3 -I -c "import sys,json;d=json.load(open('$TMP/body'));print(eval('d'+sys.argv[1]))" "$1"; }
check() { if [ "$(code)" = "$2" ]; then pass=$((pass+1)); echo "  ok   $1 ($2)"; else fail=$((fail+1)); echo "  FAIL $1: expected $2 got $(code): $(body | head -c 300)"; fi; }
expect() { if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "  ok   $1 ($3)"; else fail=$((fail+1)); echo "  FAIL $1: expected '$2' got '$3'"; fi; }
sqlx() { npx wrangler d1 execute DB --local --command "$1" >/dev/null 2>&1; }
sqlv() { npx wrangler d1 execute DB --local --json --command "$1" 2>/dev/null | python3 -I -c "import json,sys;r=json.load(sys.stdin)[0]['results'];print(list(r[0].values())[0] if r else '')"; }
nmail() { ls $MD/*.json 2>/dev/null | wc -l | tr -d ' '; }
ADMIN=$TMP/admin.jar; ALICE=$TMP/alice.jar; BOB=$TMP/bob.jar

echo "== 準備 =="
curl -s -o /dev/null -X POST -H "Origin: $BASE" -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" -c $ADMIN --data '{"loginId":"admin","password":"adminpass1","nickname":"運営"}' $BASE/api/setup/admin
req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; check "管理者ログイン" 200
req $ALICE POST /api/auth/register '{"email":"alice@example.com","password":"alicepass1","nickname":"アリス"}'; check "顧客登録(1)" 201
req $BOB POST /api/auth/register '{"email":"bob@example.com","password":"bobpass123","nickname":"ボブ"}'; check "顧客登録(2)" 201
P='{"provider":"SMTP","auth":"PASSWORD","fromAddress":"noreply@example.com","fromName":"学園祭","host":"127.0.0.1","port":2525,"security":"NONE","username":"mailuser","password":"mailpass"}'
req $ADMIN PUT /api/admin/mail/accounts/PRIMARY "$P"; check "メール設定" 200
sleep 1; B0=$(nmail)

echo "== 通知なしで公開 =="
req $ADMIN PUT /api/admin/system/legal/TERMS '{"bodyMd":"# 規約 v1"}'; check "公開(notify省略)" 200
expect "お知らせは作られない" 0 "$(sqlv "SELECT COUNT(*) FROM legal_notices")"

echo "== 通知ありで公開(夜間の予約) =="
req $ADMIN PUT /api/admin/system/legal/TERMS '{"bodyMd":"# 規約 v2","notify":true}'; check "公開(notify)" 200
expect "お知らせが1件" 1 "$(sqlv "SELECT COUNT(*) FROM legal_notices")"
NID=$(sqlv "SELECT id FROM legal_notices")
SA=$(sqlv "SELECT send_at FROM legal_notices")
python3 - "$SA" <<'PY' && { pass=$((pass+1)); echo "  ok   送信時刻が、すぐ(日中)か朝9時(夜間)"; } || { fail=$((fail+1)); echo "  FAIL 送信時刻 $SA"; }
import sys,time,datetime
sa=int(sys.argv[1])/1000; now=time.time()
j=datetime.datetime.fromtimestamp(sa,datetime.timezone(datetime.timedelta(hours=9)))
jn=datetime.datetime.fromtimestamp(now,datetime.timezone(datetime.timedelta(hours=9)))
if jn.hour>=21 or jn.hour<9: ok = sa>now and j.hour==9 and j.minute==0 and (j-jn).total_seconds()<=12*3600+60
else: ok = abs(sa-now)<30
sys.exit(0 if ok else 1)
PY
# 夜間なら「まだ送らない」ことを確かめるため、未来にそろえる
sqlx "UPDATE legal_notices SET send_at = $(( $(date +%s) * 1000 + 3600000 ))"
req $ADMIN POST /api/admin/system/legal-notices/run; check "実行(まだ時刻前)" 200
expect "送られない" 0 "$(( $(nmail) - B0 ))"
req $ADMIN GET /api/admin/system/legal/TERMS
expect "状態は送信待ち" PENDING "$(jget "['notices'][0]['status']")"

echo "== 時刻になったら送る =="
sqlx "UPDATE legal_notices SET send_at = $(( $(date +%s) * 1000 - 1000 ))"
req $ADMIN POST /api/admin/system/legal-notices/run; check "実行" 200
expect "2人に送った" 2 "$(jget "['processed']")"
sleep 1; expect "メール2通" 2 "$(( $(nmail) - B0 ))"
expect "状態は送信済み" SENT "$(sqlv "SELECT status FROM legal_notices")"
expect "送信数" 2 "$(sqlv "SELECT sent_count FROM legal_notices")"
req $ADMIN POST /api/admin/system/legal-notices/run; expect "もう送るものはない" 0 "$(jget "['processed']")"
sleep 0.5; expect "二重送信なし" 2 "$(( $(nmail) - B0 ))"
req $ADMIN POST /api/admin/system/legal-notices/$NID/cancel; check "送信済みは取りやめ不可" 409

echo "== 取りやめ =="
req $ADMIN PUT /api/admin/system/legal/PRIVACY '{"bodyMd":"# ポリシー","notify":true}'; check "公開(PRIVACY)" 200
N2=$(sqlv "SELECT id FROM legal_notices WHERE kind='PRIVACY'")
sqlx "UPDATE legal_notices SET send_at = $(( $(date +%s) * 1000 + 3600000 )) WHERE id='$N2'"
req $ADMIN POST /api/admin/system/legal-notices/$N2/cancel; check "取りやめ" 200
sqlx "UPDATE legal_notices SET send_at = $(( $(date +%s) * 1000 - 1000 )) WHERE id='$N2'"
req $ADMIN POST /api/admin/system/legal-notices/$N2/run 2>/dev/null
req $ADMIN POST /api/admin/system/legal-notices/run; expect "取りやめた分は送られない" 0 "$(jget "['processed']")"

echo "== 権限 =="
req $ALICE POST /api/admin/system/legal-notices/run; check "顧客は実行できない" 403
req $ALICE PUT /api/admin/system/legal/TERMS '{"bodyMd":"x","notify":true}'; check "顧客は公開できない" 403
echo "合計: pass=$pass fail=$fail"; [ $fail -eq 0 ]
