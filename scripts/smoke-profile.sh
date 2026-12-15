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

req $ANON GET /api/settings/public
expect "既定は使う・必須ではない" "True False" "$(python3 -I -c "import json;d=json.load(open('$TMP/body'))['profile'];print(d['enabled'],d['required'])")"
expect "既定の選択肢は4つ(順番どおり)" "生徒,保護者,中学生,小学生未満" "$(python3 -I -c "import json;print(','.join(c['label'] for c in json.load(open('$TMP/body'))['profile']['choices']))")"
expect "公開の選択肢の数(生徒も既定では選べる)" 4 "$(python3 -I -c "import json;print(len(json.load(open('$TMP/body'))['profile']['choices']))")"

req $ADMIN GET /api/admin/settings/profile; check "管理: 設定の取得" 200
JHS=$(python3 -I -c "import json;print([c['id'] for c in json.load(open('$TMP/body'))['choices'] if c['label']=='中学生'][0])")
STU=$(python3 -I -c "import json;print([c['id'] for c in json.load(open('$TMP/body'))['choices'] if c['label']=='生徒'][0])")
PAR=$(python3 -I -c "import json;print([c['id'] for c in json.load(open('$TMP/body'))['choices'] if c['label']=='保護者'][0])")
PRE=$(python3 -I -c "import json;print([c['id'] for c in json.load(open('$TMP/body'))['choices'] if c['label']=='小学生未満'][0])")

echo "== 生徒は一括登録だけにする =="
req $ADMIN PATCH /api/admin/profile-choices/$STU '{"bulkOnly":true}'; check "生徒を一括登録だけに" 200
req $ANON GET /api/settings/public
expect "公開の一覧から生徒が消える" "保護者,中学生,小学生未満" "$(python3 -I -c "import json;print(','.join(c['label'] for c in json.load(open('$TMP/body'))['profile']['choices']))")"

echo "== 新規登録 =="
req $ALICE POST /api/auth/register "{\"email\":\"alice@example.com\",\"password\":\"alicepass1\",\"nickname\":\"アリス\",\"profileChoiceId\":\"$STU\"}"; check "生徒は自分では選べない" 400
req $ALICE POST /api/auth/register "{\"email\":\"alice@example.com\",\"password\":\"alicepass1\",\"nickname\":\"アリス\",\"profileChoiceId\":\"$JHS\"}"; check "中学生は学校名が必要" 400
req $ALICE POST /api/auth/register "{\"email\":\"alice@example.com\",\"password\":\"alicepass1\",\"nickname\":\"アリス\",\"profileChoiceId\":\"nope\"}"; check "存在しない選択肢" 400
req $ALICE POST /api/auth/register "{\"email\":\"alice@example.com\",\"password\":\"alicepass1\",\"nickname\":\"アリス\",\"profileChoiceId\":\"$JHS\",\"schoolName\":\"  ○○中学校  \"}"; check "中学生+学校名で登録" 201
expect "me.profile の選択肢" "中学生" "$(jget "['profile']['label']")"
expect "学校名は整えて保存" "○○中学校" "$(jget "['profile']['schoolName']")"
expect "入力は足りている" "False" "$(jget "['profile']['needsInput']")"
req $BOB POST /api/auth/register '{"email":"bob@example.com","password":"bobpass123","nickname":"ボブ"}'; check "任意なので未選択でも登録できる" 201
expect "未選択" "None" "$(jget "['profile']['choiceId']")"
expect "任意のときは入力を求めない" "False" "$(jget "['profile']['needsInput']")"
req $ANON POST /api/auth/register "{\"email\":\"carol@example.com\",\"password\":\"carolpass1\",\"nickname\":\"キャロル\",\"profileChoiceId\":\"$PAR\",\"schoolName\":\"無視される\"}"; check "保護者で登録" 201
expect "学校名を聞かない選択肢では学校名を保存しない" "" "$(sqlv "SELECT COALESCE(school_name,'') FROM users WHERE login_id='carol@example.com'")"

echo "== マイページで変更 =="
req $ALICE PUT /api/auth/profile "{\"choiceId\":\"$PRE\",\"schoolName\":null}"; check "小学生未満へ変更" 200
expect "変更された" "小学生未満" "$(jget "['profile']['label']")"
expect "学校名は消える" "None" "$(jget "['profile']['schoolName']")"
req $ALICE PUT /api/auth/profile "{\"choiceId\":\"$STU\",\"schoolName\":null}"; check "生徒には変えられない" 400
req $ALICE PUT /api/auth/profile "{\"choiceId\":\"$JHS\",\"schoolName\":\"\"}"; check "中学生は学校名が空だと400" 400
req $ALICE PUT /api/auth/profile "{\"choiceId\":\"$JHS\",\"schoolName\":\"△△中学校\"}"; check "中学生+学校名へ変更" 200
req $ALICE PUT /api/auth/profile '{"choiceId":null,"schoolName":null}'; check "任意なので未選択に戻せる" 200
req $TMP/none.jar PUT /api/auth/profile '{"choiceId":null,"schoolName":null}'; check "未ログインは401" 401
req $ADMIN PUT /api/auth/profile '{"choiceId":null,"schoolName":null}'; check "お客様以外は使えない" 403

echo "== 一括登録で生徒を付ける =="
CSV='[{"line":1,"loginId":"s1@example.com","password":"studentpw1","nickname":"生徒1"},{"line":2,"loginId":"s2@example.com","password":"studentpw2","nickname":"生徒2"}]'
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CUSTOMER\",\"profileChoiceId\":\"$STU\",\"rows\":$CSV}"; check "一括登録" 200
expect "生徒が2人" 2 "$(sqlv "SELECT COUNT(*) FROM users WHERE profile_choice_id='$STU'")"
req $ADMIN POST /api/admin/users/bulk "{\"kind\":\"CUSTOMER\",\"profileChoiceId\":\"nope\",\"rows\":[{\"line\":1,\"loginId\":\"s3@example.com\",\"password\":\"studentpw3\",\"nickname\":\"生徒3\"}]}"; check "存在しない属性は400" 400
SJ=$TMP/s1.jar
req $SJ POST /api/auth/login '{"loginId":"s1@example.com","password":"studentpw1"}'; check "生徒1ログイン"  200
expect "生徒として見える" "生徒" "$(jget "['profile']['label']")"
expect "一括登録だけの選択肢" "True" "$(jget "['profile']['bulkOnly']")"
req $SJ PUT /api/auth/profile "{\"choiceId\":\"$STU\",\"schoolName\":null}"; check "いまの選択肢のままなら保存できる" 200
req $SJ PUT /api/auth/profile "{\"choiceId\":\"$PAR\",\"schoolName\":null}"; check "別の選択肢へは変えられる" 200
req $SJ PUT /api/auth/profile "{\"choiceId\":\"$STU\",\"schoolName\":null}"; check "いったん離れると生徒には戻れない" 400

echo "== 必須にする(既存のお客様にも入力を求める) =="
req $ADMIN PUT /api/admin/settings/profile '{"enabled":true,"required":true}'; check "必須にする" 200
req $BOB GET /api/auth/me
expect "未選択のBobは入力が必要" "True" "$(jget "['profile']['needsInput']")"
req $ALICE GET /api/auth/me
expect "Aliceも(未選択に戻した)入力が必要" "True" "$(jget "['profile']['needsInput']")"
req $ANON POST /api/auth/register '{"email":"dave@example.com","password":"davepass12","nickname":"デイブ"}'; check "必須: 未選択の登録は400" 400
req $BOB PUT /api/auth/profile '{"choiceId":null,"schoolName":null}'; check "必須: 未選択に戻せない" 400
req $BOB PUT /api/auth/profile "{\"choiceId\":\"$PAR\",\"schoolName\":null}"; check "Bobが入力" 200
expect "入力すれば求めない" "False" "$(jget "['profile']['needsInput']")"
req $ALICE PUT /api/auth/profile "{\"choiceId\":\"$JHS\",\"schoolName\":\"△△中学校\"}"; check "Aliceが入力" 200
echo "-- 学校名を聞く設定を足すと、学校名がない既存の人にも求める"
req $ADMIN PATCH /api/admin/profile-choices/$PAR '{"askSchool":true}'; check "保護者にも学校名を聞く" 200
req $BOB GET /api/auth/me
expect "Bobは学校名が必要になる" "True" "$(jget "['profile']['needsInput']")"
req $ADMIN PATCH /api/admin/profile-choices/$PAR '{"askSchool":false}'; check "元に戻す" 200

echo "== 選択肢の管理 =="
req $ADMIN POST /api/admin/profile-choices '{"label":"卒業生","askSchool":false,"bulkOnly":false}'; check "追加" 201
expect "末尾に追加" "卒業生" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['choices'][-1]['label'])")"
GRAD=$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['choices'][-1]['id'])")
req $ADMIN POST /api/admin/profile-choices '{"label":"","askSchool":false,"bulkOnly":false}'; check "空の名前は400" 400
req $ADMIN POST /api/admin/profile-choices "{\"label\":\"$(python3 -I -c "print('あ'*21)")\",\"askSchool\":false,\"bulkOnly\":false}"; check "21文字は400" 400
req $ADMIN PUT /api/admin/profile-choices/order "{\"ids\":[\"$GRAD\",\"$PRE\"]}"; check "並べ替え" 200
expect "指定したものが先頭、残りは元の順" "卒業生,小学生未満,生徒,保護者,中学生" "$(python3 -I -c "import json;print(','.join(c['label'] for c in json.load(open('$TMP/body'))['choices']))")"
req $ADMIN PATCH /api/admin/profile-choices/$GRAD '{"label":"OB・OG"}'; check "名前の変更" 200
req $ALICE PUT /api/auth/profile "{\"choiceId\":\"$GRAD\",\"schoolName\":null}"; check "追加した選択肢を選ぶ" 200
req $ADMIN GET /api/admin/settings/profile
expect "人数が数えられる" 1 "$(python3 -I -c "import json;print([c['users'] for c in json.load(open('$TMP/body'))['choices'] if c['id']=='$GRAD'][0])")"
req $ADMIN DELETE /api/admin/profile-choices/$GRAD; check "削除" 200
expect "選んでいた人は未選択に戻る" "" "$(sqlv "SELECT COALESCE(profile_choice_id,'') FROM users WHERE login_id='alice@example.com'")"
req $ALICE GET /api/auth/me
expect "必須なので、また入力を求める" "True" "$(jget "['profile']['needsInput']")"
req $ADMIN DELETE /api/admin/profile-choices/$GRAD; check "存在しない選択肢の削除は404" 404
req $MGR POST /api/admin/profile-choices '{"label":"x"}'; check "未ログインは使えない" 401

echo "== 機能をオフにする =="
req $ADMIN PUT /api/admin/settings/profile '{"enabled":false,"required":true}'; check "オフ" 200
req $ANON GET /api/settings/public
expect "公開設定でもオフ" "False" "$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['profile']['enabled'])")"
req $ALICE GET /api/auth/me
expect "オフなら必須でも求めない" "False" "$(jget "['profile']['needsInput']")"
req $ANON POST /api/auth/register '{"email":"erin@example.com","password":"erinpass12","nickname":"エリン"}'; check "オフなら選ばずに登録できる" 201

echo
echo "pass=$pass fail=$fail"
[ $fail -eq 0 ]
