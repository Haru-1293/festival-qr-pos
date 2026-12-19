#!/usr/bin/env bash
# お客様の属性(生徒・保護者・中学生・小学生未満)のスモークテスト。前提: preview が 4173 で動き、DBが空であること。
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
if [ "$(code)" != "201" ]; then req $ADMIN POST /api/auth/login '{"loginId":"admin","password":"adminpass1"}'; fi


req $ADMIN POST /api/admin/shops '{"name":"3A 焼きそば","displayName":"3A 焼きそば"}'; SA=$(jget "['shop']['id']")
req $ADMIN GET /api/admin/settings/profile
STU=$(python3 -I -c "import json;print([c['id'] for c in json.load(open('$TMP/body'))['choices'] if c['label']=='生徒'][0])")
PAR=$(python3 -I -c "import json;print([c['id'] for c in json.load(open('$TMP/body'))['choices'] if c['label']=='保護者'][0])")
walletbal() { sqlv "SELECT COALESCE((SELECT w.balance FROM wallets w JOIN users u ON u.id=w.owner_user_id WHERE u.login_id='$1'),-1)"; }

echo "== 一括登録: 属性+固定 =="
CSV='[{"line":1,"loginId":"s1@example.com","password":"studentpw1","nickname":"生徒1"},{"line":2,"loginId":"s2@example.com","password":"studentpw2","nickname":"生徒2"}]'
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CUSTOMER\",\"profileChoiceId\":\"$STU\",\"profileLocked\":true,\"rows\":$CSV}"; check "属性+固定で一括登録" 200
expect "2人が固定" 2 "$(sqlv "SELECT COUNT(*) FROM users WHERE profile_choice_id='$STU' AND profile_locked=1")"
SJ=$TMP/s1.jar
req $SJ POST /api/auth/login '{"loginId":"s1@example.com","password":"studentpw1"}'; check "生徒1ログイン" 200
expect "固定の印が見える" "True" "$(jget "['profile']['locked']")"
req $SJ PUT /api/auth/profile "{\"choiceId\":\"$PAR\",\"schoolName\":null}"; check "固定されていると本人は変えられない" 403
expect "コード" "PROFILE_LOCKED" "$(jget "['error']['code']")"
req $ADMIN PUT /api/admin/settings/profile '{"enabled":true,"required":true}'; check "必須にする" 200
req $SJ GET /api/auth/me
expect "固定の人には入力を求めない" "False" "$(jget "['profile']['needsInput']")"
req $ADMIN PUT /api/admin/settings/profile '{"enabled":true,"required":false}'; check "任意に戻す" 200
S1=$(sqlv "SELECT id FROM users WHERE login_id='s1@example.com'")
req $ADMIN PUT /api/admin/users/$S1/profile "{\"choiceId\":\"$PAR\",\"locked\":true}"; check "全体管理者は変更できる" 200
req $SJ GET /api/auth/me
expect "変わった" "保護者" "$(jget "['profile']['label']")"
req $ADMIN PUT /api/admin/users/$S1/profile '{"choiceId":null,"locked":true}'; check "属性なしでは固定できない" 400
req $ADMIN PUT /api/admin/users/$S1/profile "{\"choiceId\":\"$PAR\",\"locked\":false}"; check "固定を外す" 200
req $SJ PUT /api/auth/profile "{\"choiceId\":\"$PAR\",\"schoolName\":null}"; check "外せば本人も変えられる" 200
req $MGR PUT /api/admin/users/$S1/profile '{"choiceId":null,"locked":false}'; check "管理者以外は不可(未ログイン)" 401

echo "== 店員をお客様としても使う =="
req $ADMIN POST /api/shops/$SA/staff '{"loginId":"clerk-plain","password":"clerkpass1","nickname":"ふつうの店員"}'; check "ふつうの店員" 201
CP=$(jget "['id']")
req $ADMIN POST /api/shops/$SA/staff '{"loginId":"clerk-both","password":"clerkpass1","nickname":"兼用の店員","alsoCustomer":true}'; check "兼用の店員を作成" 201
CB=$(jget "['id']")
expect "ウォレットができる" 1 "$(sqlv "SELECT COUNT(*) FROM wallets WHERE owner_user_id='$CB'")"
expect "ふつうの店員にはウォレットなし" 0 "$(sqlv "SELECT COUNT(*) FROM wallets WHERE owner_user_id='$CP'")"
CJ=$TMP/cb.jar; PJ=$TMP/cp.jar
req $CJ POST /api/auth/login '{"loginId":"clerk-both","password":"clerkpass1"}'; check "兼用の店員がログイン" 200
expect "お客様としても使う印" "True" "$(jget "['user']['customerMode']")"
expect "ウォレットが見える" "0" "$(jget "['wallet']['balance']")"
req $CJ GET /api/wallet/history; check "利用履歴が使える" 200
req $CJ POST /api/wallet/qr '{}'; check "支払いQRを作れる" 200
req $CJ GET /api/notifications; check "通知が使える" 200
req $CJ GET /api/orders/$SA/active; check "店員としての機能も使える(注文一覧)" 200
req $PJ POST /api/auth/login '{"loginId":"clerk-plain","password":"clerkpass1"}'; check "ふつうの店員がログイン" 200
req $PJ GET /api/wallet/history; check "ふつうの店員はウォレットを使えない" 403
req $PJ GET /api/notifications; check "通知も使えない" 403
req $CJ PUT /api/auth/profile "{\"choiceId\":\"$PAR\",\"schoolName\":null}"; check "兼用の店員は属性を選べる" 200
req $CJ POST /api/auth/delete-account '{"password":"clerkpass1"}'; check "退会はお客様のアカウントだけ" 403

echo "== 後から切り替える =="
req $ADMIN PATCH /api/admin/users/$CP/customer-mode '{"enabled":true}'; check "ふつうの店員を兼用にする" 200
expect "ウォレットができた" 1 "$(sqlv "SELECT COUNT(*) FROM wallets WHERE owner_user_id='$CP'")"
req $PJ GET /api/wallet/history; check "すぐ使える" 200
req $ADMIN PATCH /api/admin/users/$CP/customer-mode '{"enabled":false}'; check "残高0ならやめられる" 200
req $PJ GET /api/wallet/history; check "またウォレットは使えない" 403
req $ADMIN PATCH /api/admin/users/$S1/customer-mode '{"enabled":true}'; check "お客様には切り替え不要(404)" 404
req $ADMIN GET "/api/admin/users?role=CUSTOMER&limit=100"
expect "お客様の一覧に兼用の店員も出る" 1 "$(python3 -I -c "import json;print(sum(1 for u in json.load(open('$TMP/body'))['users'] if u['loginId']=='clerk-both'))")"

echo "== 店員の一括登録(兼用+属性+固定) =="
ROWS='[{"line":1,"loginId":"stu-clerk1","password":"studentpw1","nickname":"生徒店員1"},{"line":2,"loginId":"stu-clerk2","password":"studentpw2","nickname":"生徒店員2"}]'
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CLERK\",\"shopId\":\"$SA\",\"alsoCustomer\":true,\"profileChoiceId\":\"$STU\",\"profileLocked\":true,\"rows\":$ROWS}"; check "兼用の店員を一括登録" 200
expect "2人ともお客様としても使う" 2 "$(sqlv "SELECT COUNT(*) FROM users WHERE login_id LIKE 'stu-clerk%' AND customer_mode=1")"
expect "2人ともウォレットあり" 2 "$(sqlv "SELECT COUNT(*) FROM wallets w JOIN users u ON u.id=w.owner_user_id WHERE u.login_id LIKE 'stu-clerk%'")"
expect "属性が付き固定" 2 "$(sqlv "SELECT COUNT(*) FROM users WHERE login_id LIKE 'stu-clerk%' AND profile_choice_id='$STU' AND profile_locked=1")"
ROWS2='[{"line":1,"loginId":"plain-clerk","password":"studentpw1","nickname":"ふつう"}]'
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CLERK\",\"shopId\":\"$SA\",\"rows\":$ROWS2}"; check "兼用でない一括登録" 200
expect "ウォレットなし" 0 "$(sqlv "SELECT COUNT(*) FROM wallets w JOIN users u ON u.id=w.owner_user_id WHERE u.login_id='plain-clerk'")"
req $ADMIN POST /api/shops/$SA/staff/bulk "{\"kind\":\"CLERK\",\"alsoCustomer\":true,\"rows\":[{\"line\":1,\"loginId\":\"shop-bulk\",\"password\":\"studentpw1\",\"nickname\":\"店の一括\"}]}"; check "店舗側の一括登録でも兼用にできる" 200
expect "兼用" 1 "$(sqlv "SELECT customer_mode FROM users WHERE login_id='shop-bulk'")"
SK=$TMP/sk.jar
req $SK POST /api/auth/login '{"loginId":"stu-clerk1","password":"studentpw1"}'; check "兼用の店員(一括登録)ログイン" 200
expect "固定されている" "True" "$(jget "['profile']['locked']")"

echo "== 一括チャージ =="
req $ADMIN GET "/api/admin/wallets/bulk-charge/targets?attributeId=$STU"; check "対象の一覧(属性で絞る)" 200
expect "生徒の対象は3人(お客様2人のうち1人を保護者に変更済み→1人+兼用2人)" 3 "$(python3 -I -c "import json;print(len(json.load(open('$TMP/body'))['users']))")"
RW='[{"line":1,"loginId":"s2@example.com","amount":1000},{"line":2,"loginId":"stu-clerk1","amount":500},{"line":3,"loginId":"nobody@example.com","amount":100},{"line":4,"loginId":"s2@example.com","amount":100}]'
req $ADMIN POST /api/admin/wallets/bulk-charge/validate "{\"rows\":$RW}"; check "事前チェック" 200
expect "結果: 良い・良い・ない・重複" "True,True,False,False" "$(python3 -I -c "import json;print(','.join(str(r['ok']) for r in json.load(open('$TMP/body'))['results']))")"
expect "チェックでは残高は変わらない" 0 "$(walletbal s2@example.com)"
BATCH=batch-test-0001
RW2='[{"line":1,"loginId":"s2@example.com","amount":1000},{"line":2,"loginId":"stu-clerk1","amount":500},{"line":3,"loginId":"nobody@example.com","amount":100}]'
req $ADMIN POST /api/admin/wallets/bulk-charge "{\"batchId\":\"$BATCH\",\"label\":\"学校集金\",\"rows\":$RW2}"; check "実行" 200
expect "結果: 入る・入る・失敗" "True,True,False" "$(python3 -I -c "import json;print(','.join(str(r['ok']) for r in json.load(open('$TMP/body'))['results']))")"
expect "s2の残高" 1000 "$(walletbal s2@example.com)"
expect "兼用の店員の残高" 500 "$(walletbal stu-clerk1)"
req $ADMIN POST /api/admin/wallets/bulk-charge "{\"batchId\":\"$BATCH\",\"label\":\"学校集金\",\"rows\":$RW2}"; check "同じまとまりの再送" 200
expect "二重に入らない(s2)" 1000 "$(walletbal s2@example.com)"
expect "二重に入らない(店員)" 500 "$(walletbal stu-clerk1)"
expect "再送と分かる" "True" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['results'][0].get('replayed'))")"
req $ADMIN POST /api/admin/wallets/bulk-charge '{"batchId":"batch-test-0002","label":"追加","rows":[{"line":1,"loginId":"s2@example.com","amount":300}]}'; check "別のまとまりなら入る" 200
expect "s2の残高" 1300 "$(walletbal s2@example.com)"
expect "台帳(種類CHARGE・BULK_CHARGE)" 3 "$(sqlv "SELECT COUNT(*) FROM wallet_ledger WHERE kind='CHARGE' AND ref_type='BULK_CHARGE'")"
expect "現金の記録(受付の締め)には入らない" 0 "$(sqlv "SELECT COUNT(*) FROM cash_events")"
expect "台帳の残高が一致" 0 "$(sqlv "SELECT COUNT(*) FROM wallets w WHERE w.balance <> COALESCE((SELECT SUM(amount) FROM wallet_ledger l WHERE l.wallet_id=w.id),0)")"
req $ADMIN POST /api/admin/wallets/bulk-charge '{"batchId":"batch-test-0003","label":"x","rows":[{"line":1,"loginId":"s2@example.com","amount":0}]}'; check "0円は400" 400
req $ADMIN POST /api/admin/wallets/bulk-charge '{"batchId":"batch-test-0003","label":"x","rows":[{"line":1,"loginId":"s2@example.com","amount":1000001}]}'; check "上限超えは400" 400
req $ADMIN POST /api/admin/wallets/bulk-charge '{"batchId":"short","label":"x","rows":[{"line":1,"loginId":"s2@example.com","amount":1}]}'; check "短いまとまりIDは400" 400
S2=$(sqlv "SELECT id FROM users WHERE login_id='s2@example.com'")
req $ADMIN PATCH /api/admin/users/$S2/status '{"status":"SUSPENDED"}'; check "停止" 200
req $ADMIN POST /api/admin/wallets/bulk-charge '{"batchId":"batch-test-0004","label":"停止中","rows":[{"line":1,"loginId":"s2@example.com","amount":100}]}'; check "停止中は失敗として返る(200)" 200
expect "入らない" "False" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['results'][0]['ok'])")"
expect "残高は変わらない" 1300 "$(walletbal s2@example.com)"
req $ADMIN GET /api/admin/wallets/bulk-charge/batches; check "履歴" 200
expect "まとまりは2つ以上" "True" "$(python3 -I -c "import json;print(len(json.load(open('$TMP/body'))['batches'])>=2)")"
expect "合計(ポイント)" 1800 "$(python3 -I -c "import json;print([b['units'] for b in json.load(open('$TMP/body'))['batches'] if b['label']=='学校集金'][0]+[b['units'] for b in json.load(open('$TMP/body'))['batches'] if b['label']=='追加'][0])")"
req $PJ POST /api/admin/wallets/bulk-charge '{"batchId":"batch-test-0005","label":"x","rows":[{"line":1,"loginId":"s2@example.com","amount":100}]}'; check "管理者以外は使えない" 403
req $CJ GET /api/auth/me
expect "兼用の店員の残高が見える" 0 "$(jget "['wallet']['balance']")"

echo "== 既存のスタッフをあとから兼用にする =="
req $ADMIN POST /api/shops/$SA/staff '{"loginId":"late-1","password":"clerkpass1","nickname":"後から1"}'; check "後から1" 201; L1=$(jget "['id']")
req $ADMIN POST /api/shops/$SA/staff '{"loginId":"late-2","password":"clerkpass1","nickname":"後から2"}'; check "後から2" 201
req $ADMIN POST /api/shops/$SA/staff '{"loginId":"late-3","password":"clerkpass1","nickname":"後から3"}'; check "後から3" 201; L3=$(jget "['id']")
req $ADMIN POST /api/admin/users/customer-mode/bulk '{"roles":["CLERK"]}'; check "絞り込み無しは400" 400
req $ADMIN POST /api/admin/users/customer-mode/bulk "{\"loginIds\":[\"late-1\",\"late-2\",\"nobody\",\"clerk-both\"],\"dryRun\":true}"; check "ログインIDで確認" 200
expect "対象は2人(兼用済み・不明を除く)" 2 "$(jget "['remaining']")"
expect "確認では変わらない" 0 "$(sqlv "SELECT COUNT(*) FROM users WHERE login_id IN ('late-1','late-2') AND customer_mode=1")"
req $ADMIN POST /api/admin/users/customer-mode/bulk "{\"loginIds\":[\"late-1\",\"late-2\"],\"profileChoiceId\":\"$STU\",\"profileLocked\":true}"; check "ログインIDで兼用にする(属性+固定)" 200
expect "2人が変わった" 2 "$(jget "['changed']")"
expect "ウォレットができた" 2 "$(sqlv "SELECT COUNT(*) FROM wallets w JOIN users u ON u.id=w.owner_user_id WHERE u.login_id IN ('late-1','late-2')")"
expect "属性+固定が付いた" 2 "$(sqlv "SELECT COUNT(*) FROM users WHERE login_id IN ('late-1','late-2') AND profile_choice_id='$STU' AND profile_locked=1")"
req $ADMIN POST /api/admin/users/customer-mode/bulk "{\"loginIds\":[\"late-1\",\"late-2\"]}"; check "もう一度やっても" 200
expect "変わらない" 0 "$(jget "['changed']")"
LJ=$TMP/late1.jar
req $LJ POST /api/auth/login '{"loginId":"late-1","password":"clerkpass1"}'; check "後から兼用にした人がログイン" 200
expect "お客様としても使える" "True" "$(jget "['user']['customerMode']")"
req $ADMIN POST /api/admin/users/customer-mode/bulk "{\"shopId\":\"$SA\",\"roles\":[\"CLERK\"],\"dryRun\":true}"; check "店舗で確認" 200
expect "対象は店舗の未兼用の店員" "$(sqlv "SELECT COUNT(*) FROM users WHERE shop_id='$SA' AND role='CLERK' AND customer_mode=0 AND status<>'DELETED'")" "$(jget "['remaining']")"
req $ADMIN POST /api/admin/users/customer-mode/bulk "{\"shopId\":\"$SA\",\"roles\":[\"CLERK\"]}"; check "店舗の全員を兼用に" 200
expect "未兼用の店員がいなくなった" 0 "$(sqlv "SELECT COUNT(*) FROM users WHERE shop_id='$SA' AND role='CLERK' AND customer_mode=0 AND status<>'DELETED'")"
expect "店舗責任者は対象外のまま" 0 "$(sqlv "SELECT COUNT(*) FROM users WHERE shop_id='$SA' AND role='SHOP_MANAGER' AND customer_mode=1")"
req $ADMIN PATCH /api/admin/users/$L3/customer-mode '{"enabled":false}'; check "個別にやめる" 200
req $MGR POST /api/auth/login '{"loginId":"mgr-a","password":"mgrpass123"}'
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-late\",\"password\":\"mgrpass123\",\"nickname\":\"後の責任者\"}"; ML=$(jget "['id']")
MJ=$TMP/mgr-late.jar; MG=$TMP/mgr2.jar
req $MG POST /api/auth/login '{"loginId":"mgr-late","password":"mgrpass123"}'; check "店舗責任者ログイン" 200
req $MG PATCH /api/shops/$SA/staff/$L3/customer-mode '{"enabled":true}'; check "店舗責任者が自店舗の店員を兼用に" 200
expect "兼用になった" 1 "$(sqlv "SELECT customer_mode FROM users WHERE id='$L3'")"
req $MG PATCH /api/shops/$SA/staff/$L3/customer-mode '{"enabled":false}'; check "店舗責任者が兼用をやめる" 200
req $MG PATCH /api/shops/$SA/staff/$S1/customer-mode '{"enabled":true}'; check "お客様は対象外(404)" 404
req $MG POST /api/admin/users/customer-mode/bulk '{"shopId":"'$SA'"}'; check "一括の操作は全体管理者だけ" 403

echo "== 受付・店舗責任者・全体管理者も兼用 / 上位の人が設定 / 選択して一括 =="
req $ADMIN GET /api/auth/me; AID=$(jget "['user']['id']")
req $ADMIN PATCH /api/admin/users/$AID/customer-mode '{"enabled":true}'; check "全体管理者が自分を兼用に" 200
expect "全体管理者のウォレットができた" 1 "$(sqlv "SELECT COUNT(*) FROM wallets WHERE owner_user_id='$AID'")"
req $ADMIN GET /api/auth/me; expect "全体管理者の兼用が見える" "True" "$(jget "['user']['customerMode']")"
req $ADMIN GET /api/wallet/history; check "全体管理者がウォレットを使える" 200
req $ADMIN POST /api/admin/users/bulk-action "{\"ids\":[\"$AID\"],\"action\":\"delete\"}"; check "自分の削除は飛ばされる" 200
expect "削除されない" 0 "$(jget "['done']")"; expect "飛ばされた理由つき" 1 "$(jget "['skipped'].__len__()")"
req $ADMIN POST /api/admin/users/reception '{"nickname":"受付兼用","loginId":"recep-both","password":"recepass12"}'; check "受付を作る" 201; RID=$(jget "['userId']")
[ -z "$RID" ] && RID=$(sqlv "SELECT id FROM users WHERE login_id='recep-both'")
RJ=$TMP/recep-both.jar
req $ADMIN PATCH /api/admin/users/$RID/customer-mode '{"enabled":true}'; check "全体管理者が受付を兼用に" 200
req $RJ POST /api/auth/login '{"loginId":"recep-both","password":"recepass12"}'; check "受付ログイン" 200
req $RJ GET /api/auth/me; expect "受付の兼用が見える" "True" "$(jget "['user']['customerMode']")"
req $RJ GET /api/wallet/history; check "受付がウォレットを使える" 200
req $RJ PATCH /api/admin/users/$RID/customer-mode '{"enabled":false}'; check "受付は自分で変えられない(403)" 403
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-b2\",\"password\":\"mgrpass123\",\"nickname\":\"責任者2\"}"; M2=$(jget "['id']")
req $MG PATCH /api/shops/$SA/staff/$M2/customer-mode '{"enabled":true}'; check "店舗責任者は別の責任者を設定できない(403)" 403
req $MG PATCH /api/shops/$SA/staff/$ML/customer-mode '{"enabled":true}'; check "自分自身も設定できない(403)" 403
req $ADMIN PATCH /api/shops/$SA/staff/$M2/customer-mode '{"enabled":true}'; check "全体管理者は責任者を設定できる" 200
req $ADMIN POST /api/admin/users/bulk-action "{\"ids\":[\"$M2\"],\"action\":\"customerOff\"}"; check "一括でやめる" 200; expect "責任者の兼用がオフ" 0 "$(sqlv "SELECT customer_mode FROM users WHERE id='$M2'")"
for n in 1 2 3; do req $MG POST /api/shops/$SA/staff "{\"loginId\":\"sel-$n\",\"password\":\"clerkpass1\",\"nickname\":\"選択$n\"}"; check "店員 sel-$n" 201; eval "SEL$n=$(jget "['id']")"; done
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$SEL1\",\"$SEL2\",\"$M2\"],\"action\":\"customerOn\"}"; check "店舗責任者が選択して一括兼用" 200
expect "店員2人は兼用になった" 2 "$(sqlv "SELECT COUNT(*) FROM users WHERE id IN ('$SEL1','$SEL2') AND customer_mode=1")"
expect "責任者は飛ばされた" 1 "$(jget "['skipped'].__len__()")"
expect "責任者は兼用でない" 0 "$(sqlv "SELECT customer_mode FROM users WHERE id='$M2'")"
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$S1\"],\"action\":\"delete\"}"; check "お客様は店舗側から消せない(飛ばされる)" 200; expect "飛ばされた" 1 "$(jget "['skipped'].__len__()")"
expect "お客様は残る" 1 "$(sqlv "SELECT COUNT(*) FROM users WHERE id='$S1' AND status<>'DELETED'")"
# 残高があると削除されない
sql "UPDATE wallets SET balance=500 WHERE owner_user_id='$SEL1'" >/dev/null
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$SEL1\",\"$SEL2\",\"$SEL3\"],\"action\":\"delete\"}"; check "店舗責任者が一括削除" 200
expect "2人削除、残高ありは残る" 2 "$(jget "['done']")"; expect "残高ありは理由つきで飛ばされる" 1 "$(jget "['skipped'].__len__()")"
expect "sel-1 は残る" "ACTIVE" "$(sqlv "SELECT status FROM users WHERE id='$SEL1'")"
expect "sel-2 は削除済み" "DELETED" "$(sqlv "SELECT status FROM users WHERE id='$SEL2'")"
req $TMP/none.jar POST /api/auth/login '{"loginId":"sel-2","password":"clerkpass1"}'; check "削除したアカウントはログインできない" 401
req $ADMIN POST /api/admin/users/bulk-action "{\"ids\":[\"$S1\",\"$AID\"],\"action\":\"delete\"}"; check "全体管理者がお客様を削除" 200
expect "お客様は削除、管理者は飛ばされる" 1 "$(jget "['done']")"
expect "削除の監査ログ" 3 "$(sqlv "SELECT COUNT(*) FROM audit_logs WHERE action='user.delete'")"
req $MG POST /api/admin/users/bulk-action "{\"ids\":[\"$SEL3\"],\"action\":\"delete\"}"; check "管理者用の一括はお店の人は使えない(403)" 403

echo "== 1つのアカウントに複数の役割・複数の店舗 =="
CJ=$TMP/sel1.jar
req $CJ POST /api/auth/login '{"loginId":"sel-1","password":"clerkpass1"}'; check "店員 sel-1 ログイン" 200
req $CJ GET /api/shops/$SA/staff; check "店員のままでは責任者の画面を使えない(403)" 403
req $MG POST /api/shops/$SA/staff/$SEL1/roles '{"role":"ADMIN","enabled":true}'; check "店舗責任者は全体管理者を付けられない(403)" 403
req $MG POST /api/shops/$SA/staff/$SEL1/roles '{"role":"SHOP_MANAGER","enabled":true}'; check "店舗責任者は、下位の人に自分と同じレベルの役割まで付けられる" 200
expect "追加の役割が保存された" "SHOP_MANAGER" "$(sqlv "SELECT extra_roles FROM users WHERE id='$SEL1'")"
expect "店舗も保存された" 1 "$(sqlv "SELECT extra_shops LIKE '%$SA%' FROM users WHERE id='$SEL1'")"
req $CJ GET /api/shops/$SA/staff; check "追加した役割で責任者の画面を使える" 200
req $CJ GET /api/auth/me; expect "me に役割の一覧" "['CLERK', 'SHOP_MANAGER']" "$(jget "['user']['roles']")"
expect "me に所属店舗" 1 "$(jget "['user']['shops'].__len__()")"
req $CJ GET /api/admin/shops; check "持っていない役割(全体管理者)は使えない(403)" 403
req $MG POST /api/shops/$SA/staff/$SEL1/roles '{"role":"CUSTOMER","enabled":true}'; check "自分と同じレベルになった人は編集できない(403)" 403
req $MG POST /api/shops/$SA/staff/$SEL1/roles '{"role":"SHOP_MANAGER","enabled":false}'; check "同じレベルの人の役割は外せない(403)" 403
req $MG POST /api/shops/$SA/staff/$M2/roles '{"role":"CLERK","enabled":true}'; check "同じレベルの責任者は編集できない(403)" 403
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$SEL1\",\"$M2\"],\"action\":\"roleAdd\",\"role\":\"RECEPTION\"}"; check "一括で役割を付ける(同じレベルは飛ばされる)" 200
expect "2人とも同じレベルなので0人" 0 "$(jget "['done']")"; expect "理由つきで飛ばされた" 2 "$(jget "['skipped'].__len__()")"
req $ADMIN POST /api/admin/users/$SEL1/roles '{"role":"ADMIN","enabled":true}'; check "全体管理者は全体管理者の役割も付けられる" 200
req $CJ GET /api/admin/shops; check "追加した全体管理者の役割を使える" 200
req $ADMIN POST /api/admin/users/$SEL1/roles '{"role":"ADMIN","enabled":false}'; check "外す" 200
req $CJ GET /api/admin/shops; check "外したら使えない(403)" 403
req $ADMIN POST /api/admin/users/$SEL1/roles "{\"role\":\"SHOP_MANAGER\",\"enabled\":false}"; check "責任者の役割を外す" 200
expect "追加の役割がなくなった" "" "$(sqlv "SELECT extra_roles FROM users WHERE id='$SEL1'")"
req $MG POST /api/shops/$SA/staff/$SEL1/roles '{"role":"CLERK","enabled":false}'; check "役割が1つだけのとき、本来の役割は外せない(400)" 400
expect "店員のまま" "CLERK" "$(sqlv "SELECT role FROM users WHERE id='$SEL1'")"
req $MG POST /api/shops/$SA/staff/$SEL1/roles '{"role":"RECEPTION","enabled":true}'; check "受付の役割を付ける" 200
req $ADMIN POST /api/admin/users/$SEL1/roles '{"role":"CLERK","enabled":false}'; check "別の役割があれば、本来の役割(店員)を外せる" 200
expect "本来の役割が受付に替わり、店舗はなくなる" "RECEPTION/None/" "$(sqlv "SELECT role||'/'||COALESCE(shop_id,'None')||'/'||extra_roles FROM users WHERE id='$SEL1'")"
req $ADMIN POST /api/admin/users/$SEL1/roles "{\"role\":\"CLERK\",\"enabled\":true,\"shopIds\":[\"$SA\"]}"; check "店員を付け直す" 200
req $ADMIN POST /api/admin/users/$SEL1/roles '{"role":"RECEPTION","enabled":false}'; check "本来の役割(受付)を外す" 200
expect "残った店員が本来の役割になり、店舗が入る" "CLERK/$SA/" "$(sqlv "SELECT role||'/'||COALESCE(shop_id,'None')||'/'||extra_roles FROM users WHERE id='$SEL1'")"
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$SEL1\",\"$M2\"],\"action\":\"roleAdd\",\"role\":\"RECEPTION\"}"; check "一括で受付の役割を付ける" 200
expect "店員には付く" 1 "$(jget "['done']")"; expect "責任者は飛ばされる" 1 "$(jget "['skipped'].__len__()")"
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$SEL1\"],\"action\":\"roleRemove\",\"role\":\"RECEPTION\"}"; check "一括で役割を外す" 200; expect "外れた" 1 "$(jget "['done']")"
expect "受付の役割が外れた" "" "$(sqlv "SELECT extra_roles FROM users WHERE id='$SEL1'")"
echo "== ログインQR: お客様以外のすべてのアカウント =="
req $ADMIN POST /api/admin/users/shop-manager "{\"shopId\":\"$SA\",\"loginId\":\"mgr-qr\",\"password\":\"mgrpass123\",\"nickname\":\"QR責任者\"}"; MQ=$(jget "['id']")
req $MG POST /api/shops/$SA/staff '{"loginId":"clerk-qr","password":"clerkpass1","nickname":"QR店員"}'; CQ=$(jget "['id']"); [ -n "$CQ" ] || CQ=$(jget "['user']['id']")
req $ADMIN POST /api/admin/users/$MQ/reception-qr '{}'; check "全体管理者が店舗責任者のログインQRを発行" 200; QM=$(jget "['token']")
QJ=$TMP/qrm.jar; req $QJ POST /api/auth/qr-login "{\"token\":\"$QM\"}"; check "店舗責任者がQRでログインできる" 200; expect "店舗責任者" SHOP_MANAGER "$(jget "['user']['role']")"
req $ADMIN GET /api/admin/users/$MQ/login-qr; check "店舗責任者のQRを再表示" 200
req $MG POST /api/shops/$SA/staff/$CQ/qr '{}'; check "店舗責任者が店員のQRを発行" 200; QC=$(jget "['token']")
req $QJ POST /api/auth/logout '{}'
req $QJ POST /api/auth/qr-login "{\"token\":\"$QC\"}"; check "店員がQRでログインできる" 200
req $MG POST /api/shops/$SA/staff/$MQ/qr '{}'; check "同じレベルの店舗責任者のQRは扱えない(404)" 404
req $ADMIN POST /api/shops/$SA/staff/$MQ/qr '{}'; check "全体管理者は店舗責任者のQRも発行できる" 200
req $ADMIN POST /api/admin/users/$CQ/reception-qr/revoke '{"reason":"テスト"}'; check "店員のQRを失効" 200
req $QJ POST /api/auth/qr-login "{\"token\":\"$QC\"}"; check "失効したQRではログインできない" 401
req $ADMIN POST /api/admin/shops '{"name":"3B 唐揚げ","displayName":"3B 唐揚げ","code":"karaage-3b"}'; check "店舗コード(呼び出しボードのID)を指定して追加" 201; SB=$(jget "['shop']['id']")
expect "指定したコードになった" "karaage-3b" "$(jget "['shop']['code']")"
req $ADMIN POST /api/admin/shops '{"name":"重複","displayName":"重複","code":"karaage-3b"}'; check "同じコードは使えない(409)" 409
req $ADMIN POST /api/admin/shops '{"name":"不正","displayName":"不正","code":"A B"}'; check "不正なコードは400" 400
req $ADMIN POST /api/admin/shops '{"name":"3C たこ焼き","displayName":"3C たこ焼き"}'; check "コード省略は自動" 201; SC=$(jget "['shop']['id']")
expect "自動のコードが入る" 6 "$(sqlv "SELECT LENGTH(code) FROM shops WHERE id='$SC'")"
req $ADMIN POST /api/admin/users/$RID/roles '{"role":"CLERK","enabled":true}'; check "店員を付けるには店舗が要る(400)" 400
req $ADMIN POST /api/admin/users/$RID/roles "{\"role\":\"CLERK\",\"enabled\":true,\"shopIds\":[\"$SA\",\"$SB\"]}"; check "複数の店舗を選んで付けられる" 200
req $RJ GET /api/auth/me; expect "me に2店舗" 2 "$(jget "['user']['shops'].__len__()")"
req $RJ GET /api/pos/$SA/catalog; [ "$(code)" != "403" ] && { pass=$((pass+1)); echo "  ok   受付が店員として店舗Aを使える ($(code))"; } || { fail=$((fail+1)); echo "  FAIL 店舗Aを使えない"; }
req $RJ GET /api/pos/$SB/catalog; [ "$(code)" != "403" ] && { pass=$((pass+1)); echo "  ok   店舗Bも使える ($(code))"; } || { fail=$((fail+1)); echo "  FAIL 店舗Bを使えない"; }
req $RJ GET /api/pos/$SC/catalog; check "選んでいない店舗は使えない(403)" 403
req $ADMIN POST /api/admin/users/$RID/roles "{\"role\":\"CLERK\",\"enabled\":false,\"shopIds\":[\"$SB\"]}"; check "店舗Bだけ外す" 200
req $RJ GET /api/pos/$SB/catalog; check "外した店舗は使えない(403)" 403
req $RJ GET /api/pos/$SA/catalog; [ "$(code)" != "403" ] && { pass=$((pass+1)); echo "  ok   残した店舗は使える ($(code))"; } || { fail=$((fail+1)); echo "  FAIL 残した店舗を使えない"; }
req $ADMIN GET "/api/admin/users?role=CLERK&limit=100"; expect "役割で絞ると追加の役割の人も出る" "True" "$(python3 -I -c "import json;print(any(u['id']=='$RID' for u in json.load(open('$TMP/body'))['users']))")"
req $ADMIN POST /api/admin/users/bulk-action "{\"ids\":[\"$SEL1\"],\"action\":\"roleAdd\",\"role\":\"SHOP_MANAGER\",\"shopIds\":[\"$SB\"]}"; check "全体管理者が一括で責任者の役割を別の店舗に付ける" 200; expect "付いた" 1 "$(jget "['done']")"
req $CJ GET /api/shops/$SB/staff; check "追加した店舗の責任者画面を使える" 200
req $CJ GET /api/shops/$SA/staff; check "責任者の店舗は店舗Bだけ(店舗Aの責任者画面は403)" 403
req $MG POST /api/shops/$SA/staff/bulk-action "{\"ids\":[\"$SEL1\"],\"action\":\"roleRemove\",\"role\":\"CLERK\"}"; check "店舗責任者でもある人は同じレベルなので編集できない(飛ばされる)" 200; expect "飛ばされた" 1 "$(jget "['skipped'].__len__()")"
req $ADMIN POST /api/admin/users/bulk-action "{\"ids\":[\"$SEL1\"],\"action\":\"roleRemove\",\"role\":\"SHOP_MANAGER\"}"; check "一括で外す(店舗を選ばなければ全店舗から)" 200
expect "追加の役割がなくなった" "" "$(sqlv "SELECT extra_roles FROM users WHERE id='$SEL1'")"
req $ADMIN POST /api/admin/users/$AID/roles '{"role":"RECEPTION","enabled":true}'; check "全体管理者が自分に役割を付ける(設定タブ)" 200
req $ADMIN POST /api/admin/users/$AID/roles "{\"role\":\"CLERK\",\"enabled\":true,\"shopIds\":[\"$SA\",\"$SB\"]}"; check "自分に店員を複数の店舗で付ける" 200
req $ADMIN GET /api/auth/me; expect "自分の所属店舗" 2 "$(jget "['user']['shops'].__len__()")"
req $ADMIN GET /api/admin/shops; check "全体管理者のまま管理画面を使える" 200
req $ADMIN POST /api/admin/users/$AID/roles '{"role":"CLERK","enabled":false}'; check "自分の店員の役割を外す" 200
expect "役割の監査ログ" "True" "$([ "$(sqlv "SELECT COUNT(*) FROM audit_logs WHERE action='user.role_add'")" -ge 6 ] && echo True || echo False)"
req $ADMIN POST /api/admin/users/$S1/roles '{"role":"CLERK","enabled":true,"shopIds":["'$SA'"]}'; check "削除済みのお客様は見つからない(404)" 404

echo
echo "pass=$pass fail=$fail"
[ $fail -eq 0 ]
