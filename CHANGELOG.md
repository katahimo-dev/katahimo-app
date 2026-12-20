# 更新履歴 (katahimo-app)

## [未リリース]

### 追加

- 日報・事故報告の AI の下書きと領収書の読み取りに、Gemini の代わりに OpenAI を使えるようにした(GAS版 Ver. 1.1.58 と同じ)。🛠 管理 →「🤖 AI → AI・APIキー」(旧「APIキー」)で使うAIを「Gemini」「OpenAI」から選び、OpenAI のときは API キーと、日報・事故報告に使うモデル・領収書の読み取りに使うモデル(画像を読めるモデルだけ)を「一覧を読む」で読んだ一覧から選ぶ。OpenAI では自動のモデルの切り替えはしない。キーは Gemini と同じく封をして保存し(`tenant_secrets` の `openai_api_key`)、伏せ字だけを返す。保存の前にキーと選んだモデルを OpenAI のモデル一覧(`GET /v1/models`、課金なし)で確かめ、使えなければ保存しない(GAS版は確かめない)。OpenAI 側には入力を保存させない(`store: false`)。新しい API `POST /api/settings/admin/ai`・`POST /api/settings/admin/openai-models`、操作ログ `settings.ai.changed` / `settings.openai_api_key.changed` / `settings.ai.save_rejected` / `settings.openai_key.verify_failed` / `settings.openai_models.list_failed`。公開デモでは使うAIの切り替えを断る(訪問者のメモが別のアカウントへ送られないように)。(`doc/02_機能仕様.md` 10.3、`doc/05_バッチ・外部連携.md` 6章)
- マイグレーション `0005_openai_provider`: `tenant_settings` に `ai_provider`(既定 `gemini`)・`openai_report_model`・`openai_ocr_model` を足し、`tenant_secrets.name` に `openai_api_key` を足す。既存のテナントは Gemini のまま動く。

### セキュリティ

- マイグレーション `0006_care_records_no_delete`: アプリのロール(`katahimo_app`)から `care_records` の DELETE を外した。確定前の記録は消して同じ ID で入れ直せたため、API が乗っ取られると提出済みの日報・事故報告を変更履歴(`care_record_revisions`)を残さずに書き換えられた。アプリのコードは記録を消さないので動作は変わらない。
- パスワード再設定の確認(`POST /api/auth/password-reset/confirm`)で、コードの入力回数を使い切ったときも「無効な認証コードです。何度も失敗するときは、認証コードを発行し直してください」を返すようにした。今までは実在するアカウントだけ「入力回数が上限を超えました」と返し、アカウントの有無と、2つのメールアドレスが同じスタッフであることが外から分かった。理由は操作ログにだけ残す。
- Google Chat の通知先の全テナント共通の既定(`GCHAT_REPORT_WEBHOOK_URL`・`GCHAT_RECEIPT_WEBHOOK_URL`)を廃止した。通知先を保存していないテナントの日報・領収書の通知が、1つのスペースに集まる作りだった。通知先はテナントごとに 🛠 管理 →「🔔 通知先」で保存したものだけを使い、無ければ送らない。**運用**: この2つの環境変数を設定していた環境は、管理画面で保存し直す。
- ID(UUID)を受け取るときに小文字へそろえるようにした。大文字で送ると領収書の重複判定のキーが別の値になり、同じ領収書を二重に登録できた。
- セッションの Cookie のテナントIDは小文字だけを受け付けるようにした。大文字に書き換えても同じセッションとして通り、スタッフごとの回数制限(AI の回数、パスワード変更の誤り回数など)を別の枠で数え直させられた。
- 依存パッケージを更新した: `hono` 4.13.27(ワイルドカードのミドルウェアが飛ばされうる GHSA-h7mg-cq63-vhpq ほか)、`@hono/node-server` 1.19.20、`nodemailer` 10.6.7、`qs` 6.17.2。
- `@hono/node-server` を 2 系(2.1.13)に更新した。静的ファイルの配信がリクエストのパスを二重にデコードする問題(GHSA-rmxm-3fg6-px4f)の修正が 2 系にしか無いため。使い方(`serve`・`serveStatic`・`getConnInfo`)は変わらない。
- API の入力・応答と環境変数の検証に使う `zod` を 4 系(4.6.7)に更新した(メモリを使い果たさせられる GHSA-mrhx-c7xc-m3w5)。見え方の変化: ID は RFC 9562 の版・変種のビットを持つ UUID だけを受け付け、それ以外の16進数の並びは検証の誤り(400)になる(アプリが採番する ID は UUIDv7 のため影響しない)。版(`rowVersion`)等の整数は安全な整数(2^53 未満)までになる。日本語のメッセージは今までどおりで、zod の英語の既定のメッセージ(型の誤り等。起動時の環境変数の誤りを含む)の文言だけが変わる。

### 変更

- AI のキーの確かめの回数制限を `gemini_key_save_staff`(1時間20回)から `ai_key_check_staff`(1時間30回)に変え、Gemini のキーの保存・使うAIの保存・OpenAI のモデルの一覧で共有する。

- 「📖 これまでの記録」の日報・事故報告の表示日時を、固定の日本時間ではなくテナントのタイムゾーンに統一。日本以外の時刻帯では、正しく保存した訪問日時が履歴だけ翌日にずれていた(`America/Los_Angeles` の `2026/11/27 17:00` → `2026/11/28 10:00`)。日本時間の表示・保存値・並び順は変更しない。GAS から取り込んだ既存データの書き換えも行わない。
- 通常の領収書登録に受付・失敗・不要画像の削除失敗の操作ログを追加。受付/登録/重複件数、束・領収書・画像のID、失敗段階と画像番号、DBの巻き戻し・画像の削除結果を同じリクエストIDで追えるようにした。通知の未設定・失敗にもリクエストIDと束IDを付ける(金額・店名・氏名・画像・本文・例外の文は操作ログに残さない)。複数画像の保存途中に一部が失敗した場合も、全保存の完了を待って今回試みた画像を削除するよう補償を修正。重複画像の削除や通知の失敗で、登録済みの領収書を失敗扱いにしない。
- 領収書の読み取り(OCR)で日付が未来、または1か月前の同じ日より前なら、年だけを今年(範囲に入らなければ去年)に直すか今日の日付にして、赤いお知らせと日付欄の下で知らせるようにした(OCR が年を読み違え(2015年など)、過去の日付で登録された事例への対応。GAS版 Ver. 1.1.52 と同じ)。手で直した日付が範囲外なら日付欄の下で知らせ、送る前にも確かめる(確かめればそのまま送れる。サーバーは範囲外でも断らない)。範囲の判定は画面とサーバーで共通(`@katahimo/shared` `classifyReceiptBusinessDate`)。読み取った日付の月・日が1桁でも読む。
- 領収書登録の Google Chat の通知に、送った日時(「送信日時:」)と領収書ごとの日時(「日付: yyyy/MM/dd HH:mm / 名称 / 金額」)を書くようにした。今までは送った日の日付を1つだけ書いていたため、日付の誤りに気づけなかった。未来・1か月より前の日付には「⚠未来の日付」「⚠1か月より前の日付」と件数の注意書きを付け、操作ログに WARN `receipt.upload_date_out_of_range` を残す。
- 日報に領収書の写真を付けて「保存する」を押したとき、日報を保存したあとに続けて領収書も送るようにした(日報は日報の Google Chat、領収書は領収書の Google Chat に知らせる)。今までは日報の保存では領収書を送らず、「この領収書を送る」を押さないと領収書は登録も通知もされなかった。送る前の確かめ(読み取り中・日付の範囲・端末での重複)で止まったら日報も保存せず、日報を保存できなければ領収書は送らない(写真は残る)。領収書だけ送れなかったときは、日報は保存済みと分かる文で「この領収書を送る」での送り直しを案内する。写真があるときは欄の上に「日報を保存すると、ここにある領収書も一緒に送ります」と出す。GAS版 Ver. 1.1.54 と同じ。
- 日報の AI が書いた「保護者に送る文」の最後(スタッフの苗字のあと)に、管理者が設定した定型文を自動で付けるようにした。🛠 管理 →「🤖 AI → ① プロンプト」の「保護者に送る文の最後に付ける定型文」(`daily_report.customer_footer`)で編集し、既定はアンケートと Google クチコミのお願い。空にして保存すると付けない(この key だけは空の本文を保存できる。既定に戻すのは「既定に戻す」)。`GET /api/ui-config` に `customerReportFooter` を足した。公開デモでもこの既定の文が付くので、デモで別の文にするときはデモの管理者で編集する(毎晩の作り直しが引き継ぐ)。

- 公開デモでも「日報AIの調整」の xlsx の取込を使えるようにした(今までは 403)。運用担当者がデモ用の管理者でお客様の日報キーワード表現マスターを一度取り込めば、毎晩の作り直し(`demo:reset`)が引き継ぐ。シードはマスターを入れない(お客様の実物の xlsx はリポジトリに入れない)ため、取り込むまでは空のまま。ログイン直後の注釈の「デモではできない操作」からも外した。
- 暗号化の鍵を整理した。Cloud SQL・領収書バケットのディスク暗号化は Google 管理の鍵(既定)にし、CMEK(`cloudsql-cmek`・`storage-cmek`)を廃止。Cloud KMS は本番の `tenant-secrets`(テナントの秘密値の封)だけにし、デモ専用の環境(`demo_mode`)は KMS を使わず Secret Manager の `secret-box-local-key` で封する(本番でローカル鍵を許すのは `DEMO_PUBLIC_LOGIN=true` だけ)。既存のデモ環境は Cloud SQL の作り直しが要る(doc/07 3.8)。本番のデモ環境は 2026-10-08 に `katahimo-db-2` として作り直した(削除した名前は再利用できないため)。`katahimo-demo-reset` ジョブにも `DEMO_PUBLIC_LOGIN=true` を渡す(無いとローカル鍵が拒否されて起動しない)。
- デモのログインを元に戻した。パスワードは固定の `demo1234`(スタッフと同じくハッシュで保存)で、ログイン画面のアカウントのボタンはメールアドレスだけを入れる(パスワードは自動入力も画面表示もしない。使ってほしい人へ個別に伝える)。Secret Manager の `demo-login-password` と `DEMO_LOGIN_PASSWORD` を廃止。

## [Ver. 1.5.2] - 2026-10-05

### 変更

- デモのアカウント・パスワードの表示と自動入力を廃止し、対象者へ別途案内する運用に変更。未ログインの `GET /api/demo/config` は認証情報を返さない。既定の法人ID・注意書き・デモの制限は維持。
- 本番のデモ再作成は Secret Manager の `katahimo-demo-login-password` を `DEMO_LOGIN_PASSWORD` として受け取り、非公開パスワードでアカウントを作成する。未設定・入力条件違反はテナント変更前に拒否し、公開済みの開発用パスワードへ戻さない。適用時は Secret の値を登録してから再作成ジョブへ設定し、再作成して既存セッションと旧パスワードを無効化する。

## [Ver. 1.5.1] - 2026-10-05

### 修正

- 公開デモ専用環境の保守・outbox 等のワーカーが、SMTP 未設定を理由に起動できなかった不整合を修正。Terraform がワーカーにも `DEMO_PUBLIC_LOGIN=true` と `DEMO_TENANT_SLUG` を渡し、この組合せだけ SMTP 未設定を許可する。通常本番の SMTP 必須と STARTTLS 必須は維持。

## [Ver. 1.5.0] - 2026-10-04

### 変更

- 公開デモの毎晩の作り直し(`demo:reset`)で、管理画面で編集した AI プロンプトの上書きも新しいテナントへ引き継ぐ(Gemini の API キーと同じ)。「日報AIの調整」のマスター(キーワード・年齢帯・表現・見ていた人スタンス・教育思考★・PSI のアーカイブしていない行)も引き継ぐ。
- `pnpm ai:compare` の `AI_COMPARE_TENANTS` に、末尾の `*` で前方一致を書けるようにした(例: `public-demo-*` で毎晩残るデモの過去分を全て比べられる。接頭辞は3文字以上で `-` で終わる)。
- **Cloud SQL をプライベート IP だけにした**(`doc/07_インフラ・運用.md` 2.1・`doc/06_セキュリティ設計.md` 11章)。`infra/gcp/network.tf`(新規)で VPC
  `katahimo-vpc`・サブネット `katahimo-run`(Cloud Run の Direct VPC egress 用)・プライベート サービス アクセスを作り、`sql.tf` はパブリック IP を外す
  (`sql_public_ip` 既定 false。新しいインスタンスの最初のロール作成と障害の調査で一時的に true にする逃げ道。`ssl_mode = ENCRYPTED_ONLY`・
  `connector_enforcement = REQUIRED` は維持)。Cloud Run(API と全ジョブ)は Cloud SQL 接続(Unix ソケット `/cloudsql`)をやめ、Direct VPC egress
  (`PRIVATE_RANGES_ONLY`。Google の API・外部サービスへは直接出る)と、アプリ側の Cloud SQL 言語コネクタ(`@google-cloud/cloud-sql-connector`)で
  つなぐ。環境変数 `CLOUD_SQL_IP_TYPE=PRIVATE`(`PRIVATE` / `PUBLIC` / `PSC`)を設定すると、従来の `?host=/cloudsql/<接続名>` の URL をコネクタの接続名として
  読むため、Secret Manager の `DATABASE_URL` 等の値は変えない。コネクタは IAM(`roles/cloudsql.client`)で認可し、証明書を確かめた TLS でつなぐ
  (未設定ならこれまでどおりソケット・TCP。ローカル開発・CI は変わらない)。手元の `psql` + `cloud-sql-proxy` は使えなくなった。
- **運用スクリプトは Cloud Run Job `katahimo-ops` で流す**(`doc/07_インフラ・運用.md` 3.6)。手元から DB に届かなくなったため、`pnpm tenant:*` / `import:*` /
  `ai:compare` は api のイメージの `dist/ops/<名前>.js`(`tenant-create`・`tenant-calendars`・`tenant-customer-source`・`tenant-api-keys`・`import-reserva`・
  `import-staff-master`・`import-attendance`・`import-legacy-reports`・`import-legacy-receipts`・`ai-compare`)をこのジョブで実行する
  (`gcloud run jobs execute katahimo-ops --region=asia-northeast1 --wait --args=dist/ops/tenant-create.js,<slug>,<名前>,<メール>`。引数なしは一覧を出す)。
  入出力のファイルは新しい ops バケット(`<プロジェクト>-katahimo-ops`。CMEK `storage-cmek`・7日で消える。`terraform output ops_bucket`)を `/ops` に載せて受け渡す
  (`ai:compare` は `--out /ops/<名前>.html` が必須)。専用のサービスアカウント `katahimo-ops` を作った(`cloudsql.client`・API と同じシークレット +
  `migration-database-url`・KMS `tenant-secrets`・領収書バケットと ops バケットの `objectUser`・`katahimo-outbox-drain` の `run.invoker`)。GAS版からの移行の取込
  (`import:legacy-*`)のスプレッドシート・Drive フォルダの共有先は `katahimo-api` ではなく `katahimo-ops` になり、サービスアカウントへの成り代わりは要らない
  (`doc/09_移行計画.md` 2.4)。ジョブを実行できる人は事実上 DB の所有者の操作ができるため、付与は運用担当者に絞る。`cloudbuild.yaml`(`_TRAFFIC=latest`)・
  `cloudbuild.promote.yaml` が `katahimo-ops` のイメージも `api:<tag>` に差し替える。

### 運用

- **Cloud SQL のプライベート IP 化を既存の本番に入れるときの運用担当者の手順(この順に)**。`infra/gcp/run.tf` の `image` は Cloud Build が管理し Terraform は
  差分を無視する(`ignore_changes`)ため、**`terraform apply` の時点で動いているリビジョンのイメージが古い(コネクタを含まない)と、`CLOUD_SQL_IP_TYPE` を知らずに
  `/cloudsql` のソケットを探して DB につなげない**。新しいイメージは `CLOUD_SQL_IP_TYPE` が未設定ならこれまでのソケットで動くので、**先にイメージを出し、
  その後に apply** する(順序を逆にしない)。
  1. この変更を含む版を、通常のリリース(`doc/07_インフラ・運用.md` 4.2。CHANGELOG の `[未リリース]` を `## [Ver. X.Y.Z]` にして各 `package.json` の version を揃える PR → main →
     `release-tag.yml` でタグ → 承認)で出し、**canary までで止める**(`_TRAFFIC=canary`。まだ切り替えない)。ビルドが `katahimo-migrate` を流し、新しいイメージの canary の
     リビジョンができる(設定はこれまでのまま・パブリック IP も残っているのでソケットでつながる)。canary の URL で `/api/health`・`/api/health/db`・ログインを確かめる。
  2. 利用の少ない時間に、**`cloudbuild.promote.yaml` の前に** `terraform -chdir=infra/gcp plan` → `apply` を流す。`plan` に VPC・サブネット・プライベート サービス アクセス・
     `google_service_networking_connection`・ops バケット・ops のサービスアカウント・`katahimo-ops` ジョブの作成と、Cloud SQL の `settings.ip_configuration`
     (プライベート IP の追加とパブリック IP の削除)、API・各ジョブの Direct VPC egress・`CLOUD_SQL_IP_TYPE` の追加と `cloudsql` ボリュームの削除が出ることを確かめる
     (Cloud SQL は数分の再起動がありうる。`katahimo-ops` は Terraform が作る時点では `api:latest`(1 で push した新しいイメージ)を指す)。API の新しいリビジョンは、
     いま最新のリビジョンのイメージ(1 の新しいイメージ)に新しい設定を載せて作られるが、利用者はまだ前のリビジョンに向いている。
     **apply から次の 3 までの間は、前のリビジョン(Cloud SQL 接続のソケット)が DB に届かず API が使えない**ため、利用者に知らせ、続けて 3 に進む。
  3. すぐに `cloudbuild.promote.yaml`(`--substitutions=_TAG=<ビルドのコミットの短いSHA>`)で利用者を最新のリビジョンに切り替える。`katahimo-ops` のイメージもここで `api:<tag>` になる
     (2 で Terraform が作ったジョブも、ここで API と同じ版になる。ジョブが無い環境では飛ばす)。
  4. 確かめる: `/api/health/db`、`katahimo-outbox-drain` の見回りの成功、`gcloud run jobs execute katahimo-ops --region=asia-northeast1 --wait`(スクリプトの一覧が出る)、
     夜間ジョブの次の実行。戻すときは `sql_public_ip = true` にして `terraform apply` し(パブリック IP が戻り、前のリビジョンはソケットでつながる)、`doc/07_インフラ・運用.md` 8.2 に従う。
     プライベート IP だけで動くことを確かめたら `sql_public_ip` は false のまま(既定)。
  - 既存の本番はパブリック IP 付きで作成済みでテナントも無いため、新しいインスタンスの手順(`doc/07_インフラ・運用.md` 3.2。`sql_public_ip = true` で最初のロール作成)は要らない。
    今後テナントを作る・取り込む作業は `katahimo-ops` ジョブで行う(`doc/07_インフラ・運用.md` 3.6)。
  - 費用: VPC・ピアリング・Direct VPC egress は追加料金なしの見込み(要確認。`doc/07_インフラ・運用.md` 10章)。停止中のパブリック IP の課金は無くなる。

## [Ver. 1.4.0] - 2026-10-02

### 追加

- 運用スクリプト `pnpm ai:compare` を追加。審査用のテナントで、過去の保育日報の AI 生成と同じプロンプト(`--rebuild` なら今の
  プロンプト・マスター・家庭の★で組み立て直したもの)をいくつかの Gemini のモデル(思考の量 `--thinking-budget` も指定できる)に
  送り直し、当時の出力・各モデルの答え・スタッフが保存した文と、モデルごとの成功率・JSON の形・所要時間・トークン数・使った語の扱いを
  並べた HTML を1つ書き出す(`--blind` でモデル名を隠す、`--dry-run` で回数だけ確かめる)。読めるのは `AI_COMPARE_TENANTS` に
  書いたテナントだけで、DB は読むだけ(`doc/07_インフラ・運用.md` 8.7)。アプリの日報の生成の動きは変わらない。

### 変更

- お客様向けの説明資料(`doc/partner`)を現状に合わせた: パスワード再設定のコードを6桁から8桁に、ログインのロックを「いつも使う端末は他の人の試行で締め出されない」に、本番の環境を「作成済み・切替前に会社と夜間処理を設定」に直し、スライドと PDF を作り直した。
- CI: ドキュメント(`*.md`・`doc/` の下)だけを変えた PR・push では「lint・型検査・テスト・ビルド」と e2e を省き、資料のリンク・図の検査
  (`docs`、1分以内)だけを流す(`changes` ジョブ。条件で省いたジョブは必須のチェックでは成功の扱いのため、ブランチ保護で止まらない)。
  資料のリンク・図の検査はコードの変更でも毎回流す。changes ジョブが失敗したときは省かずに全部流す。`release-tag.yml` は、CI が
  省かれたコミットを指定されたら CI が成功した直近の祖先までさかのぼり、その間の差分がドキュメントだけのときだけタグを付ける
  (`doc/07_インフラ・運用.md` 4.2・9.1)。

### 運用

- **このリリースの CI・インフラの強化を入れるときの運用担当者の手順(この順に)**:
  1. **PR をマージする前に**、GitHub の Settings → Environments で Environment `legacy-submodule` を作り、Deployment branches を
     `main` だけに絞る(`ci.yml` がこの Environment を使う前に作る。無いと制限の無い Environment が自動で作られる)。
  2. `SUBMODULE_TOKEN` をその Environment の secret に移す。トークンは `katahimo-dev/gas-childcare-visit-app` だけ・Contents の読み取りだけ・
     期限つきの fine-grained PAT に作り直す。移したら**リポジトリの Actions secret の `SUBMODULE_TOKEN` は削除する**(残すと PR の実行にも渡る)。
     期限が切れると `parity` ジョブが失敗して main の CI が赤になり `release-tag` も止まるため、期限の前に作り直して差し替える。
  3. マージの後に `infra/gcp` で `terraform apply` を流し、Cloud SQL の `connector_enforcement = "REQUIRED"` とデータアクセス監査ログ
     (`data_access_audit_logs`)を反映する(`doc/07_インフラ・運用.md` 2.0・9.2)。
- 公開デモを、訪問者の入力を一定期間残す形にし、デモかどうかを web のビルドではなく API の設定で決めるようにした
  (本番とデモで同じイメージ・同じビルドを使う)。
  - 設定は `GET /api/demo/config`(ログイン不要・DB を読まない・操作ログに残さない)が返す。`DEMO_TENANT_SLUG` が無ければ `{ enabled: false }`、
    あれば デモ用テナントの slug・保存の日数・月数・AI の回数と、`DEMO_PUBLIC_LOGIN=true`(デモ専用の環境。本番の環境に暫定でデモ用テナントを
    置くときは false)のときだけデモ用アカウントとパスワードを返す。web の `VITE_DEMO_MODE` は廃止した(`VITE_DEFAULT_TENANT_SLUG` は残る)。
    ログイン中のスタッフ(`POST /api/auth/login`・`GET /api/auth/me`)に `demoTenant` を足した。
  - `demo:reset` は毎晩デモ用テナントを消さず、前日のデモを slug `<slug>-YYYYMMDD`(訪問者が使った日。同じ日が重なれば `-2`…)に変えて停止(`suspended`)
    のまま残し、同じ slug で新しいデモを作る(作っている間は作成中でログインできない)。残した過去のデモは `DEMO_DATA_RETENTION_DAYS`
    (既定30日)を過ぎたら、画像を消してから `platform.purge_tenant()` で消す(消せなければ次の晩にもう一度)。操作ログ・接続情報は
    `DEMO_LOG_RETENTION_MONTHS`(既定12か月。案内の値。実際に消すのは保守ジョブの `APP_LOG_RETENTION_MONTHS` なので、デモの環境では同じ値にする)。
    日数・月数の既定は `DEMO_PUBLIC_LOGIN=true` のときだけで、本番の環境に暫定で置くとき(false)は明示しない限り `GET /api/demo/config` が null を返し、
    画面は期間も「毎晩作り直します」も書かない(作り直しのジョブが無く、操作ログは本番の保存期間に従うため)。`demo:reset` は未設定なら30日で消す。
  - ログイン画面に、入力した内容・接続情報を保存することと実在の人物の情報を入れないことの注意書きを出し(入る法人IDがデモ用テナントのとき。
    「パスワードを忘れたとき」もそのときだけ隠す)、ログインするたびに「デモ環境をお使いになる前に」の注釈と「同意して始める」・「同意しない（ログアウト）」を出す
    (画面上の「デモ環境です…」の帯から開き直せる)。
    メモ欄の下にも「実在の人物の名前・連絡先は入力しないでください」を出す。パスワードの変更・顧客CSVの取込の操作はデモ用テナントでは隠す
    (`doc/02_機能仕様.md` 3章、`doc/04_API仕様.md` 1.6・2.2、`doc/06_セキュリティ設計.md` 4.3、`doc/07_インフラ・運用.md` 3.9)。

### セキュリティ

- CI のセキュリティの強化(`doc/07_インフラ・運用.md` 2.0・9章)。
  - GAS版のサブモジュールを読むトークン `SUBMODULE_TOKEN` を、PR の `check` ジョブに渡さないようにした。書き込みの権限がある人が PR のブランチでワークフローを書き換えて secret を外へ出せたため。GAS版との一致テスト(gasParity)は、トークンを Environment `legacy-submodule`(ブランチは main だけ)に置いてmain への push で流す `parity` ジョブ(「GAS版との一致テスト」)に移した。PR では gasParity がスキップされる(手元で `pnpm test` を流す)。`parity` は main からの手での実行でも流し(ほかのブランチからは流さない)、トークンが無い・期限切れ・取得できないときは何も流さずに成功とはせず失敗にする(設定の誤り。トークンを更新するまで main の CI が赤になり、`release-tag` も止まる)。`release-tag.yml` は `parity` の成功も確かめてからタグを付ける。トークンは対象リポジトリだけ・Contents の読み取りだけ・期限つきの fine-grained PAT にする。
  - GitHub Actions をすべてコミット SHA で固定し(`@<SHA> # vX.Y.Z`)、Dependabot の github-actions と Docker に公開から7日待つ `cooldown` を足した。
  - `infra/docker-compose.yml` の PostgreSQL を `127.0.0.1:5433` だけに公開するようにした(LAN から届かない)。
- インフラ(`infra/gcp`): Cloud SQL に `connector_enforcement = "REQUIRED"` を足し、Auth Proxy・コネクタ以外の直接の接続を断る。Secret Manager・Cloud KMS・Cloud Storage のデータアクセス監査ログ(DATA_READ / DATA_WRITE)を、既定で有効にする変数 `data_access_audit_logs` を足した(いずれも反映は運用担当者の `terraform apply`。`doc/07_インフラ・運用.md` 2.0)。
- リリースの経路を強めた(タグを付けられる人は、DB のオーナーで動くマイグレーションを含めて本番に任意のコードを出せるため)。
  Cloud Build のトリガー `katahimo-release` は承認必須に戻し、承認できる人を Terraform の `release_approvers` で名前で挙げる(承認者は
  タグのコミット・マイグレーション・ビルドの手順の差分を読んでから承認する。マイグレーションは canary の確認より前に本番の DB に当たる)。
  `cloudbuild.yaml` の最初のステップ `verify-source`(`scripts/verifyReleaseSource.sh`)が、このビルドの承認の状態が `APPROVED` であること
  (承認が外れたトリガーのビルドを止める。Terraform で katahimo-deployer に `roles/cloudbuild.builds.viewer` を足した)、読む先
  `_SOURCE_GIT_URL` がトリガーのリポジトリ(`REPO_FULL_NAME`)であること、タグがビルドのコミットを指し(注釈つきタグは `COMMIT_SHA` が
  指す先のコミットとタグのオブジェクトのどちらでも通す)タグの指す先のコミットが main に含まれることを GitHub から確かめ、だめならビルド・
  マイグレーションの前に止まる(読み取りのトークンは GitHub 接続の `accessReadToken`。Terraform の `cloudbuild_github_connection` で
  katahimo-deployer に権限を付ける)。手元からの `gcloud builds submit` は `_ALLOW_UNVERIFIED_SOURCE=true` を明示する。`release-tag.yml` は
  main からだけ動き、タグのルールセット `release-tags`(例外は App と管理者だけ)が有効で `refs/tags/v*` の作成・更新・削除を止めて
  いることを確かめてから、リリース用の GitHub App のトークン(秘密鍵は main だけの Environment `release`)でタグを push する。
  **次のリリースの前に** GitHub(App・Environment・ルールセット。Environment はシークレットを置く前・初回の実行の前に main だけに絞って
  作る)と GCP(承認・`release_approvers`・`cloudbuild_github_connection`・deployer の `roles/cloudbuild.builds.viewer` の `terraform apply`)の
  設定が要る。設定するまで `release-tag.yml` はルールセットの確認かトークンの取得で止まり、トリガーのビルドは `verify-source` で止まる
  (`doc/07_インフラ・運用.md` 4.1・9.2、
  `doc/06_セキュリティ設計.md` 12章)。
- 送信元IPごとの回数制限(`login_failure_ip`・`password_reset_request_ip`・`password_reset_confirm_ip`・`integration_auth_failure_ip`、公開デモの AI の
  IP ごとの上限)で、IPv6 は /64 の範囲を1つの送信元として数える(アドレスを替えながら上限を避けられないように)。IPv4 射影の IPv6 は IPv4 と同じ
  送信元。操作ログ・セッションには元のアドレスを残す(`doc/04_API仕様.md` 1.5)。
- 領収書の登録(`POST /api/receipts`)にスタッフごとの上限を追加(1時間60回。枚数ではなく要求の回数で、本文を読む前に数える(形の正しくない本文も数える)。規則 `receipt_upload_staff`、環境変数
  `RATE_LIMIT_RECEIPT_UPLOAD_PER_STAFF_HOUR`)。超えると 429「領収書の登録の回数が上限に達しました。しばらく待ってから再度お試しください。」
  (`doc/04_API仕様.md` 1.5)。
- 出勤簿を締めた月(`attendance_periods.status='locked'`)の行を、締めたまま別の月・別のスタッフに付け替えて締めを外せた抜け道を
  ふさいだ。マイグレーション `0003_lock_attendance_period_keys` で、締めた行の `tenant_id`・`staff_id`・`year_month`・`locked_at`・
  `locked_by` の変更も所有者以外は `KH001` で断り(締めの守りのトリガー関数・締めの判定 `attendance_period_is_locked` の
  `search_path` も固定)、アプリのロールの UPDATE を締めの列
  (`status`・`locked_at`・`locked_by`)だけに絞った。アプリが書く列は変わらないため、前の版のアプリもマイグレーションの後にそのまま動く
  (`doc/03_データベース設計.md` 5章・6章)。
- 締め済みの月の日付の領収書は登録できないようにした(領収書の日時はクライアントが送るため、締めた月の合計に後から足せた)。
  `POST /api/receipts` は、どれか1枚の領収書日時(テナントのタイムゾーンの月)の名義のスタッフの出勤簿が締め済みなら1枚も登録せず、
  400 `locked`「YYYY年M月の出勤簿は締め済みのため、この月の日付の領収書は登録できません。…」(続きの案内は一般スタッフ・
  コーディネーター・管理者で変える)と WARN `receipt.upload_refused`(月 `yearMonth` つき)を返す。締めは画像を保存する前に確かめ、
  登録のトランザクションの中でも締めと同じアドバイザリロックを共有で取って確かめ直す(領収書の取消も同じ読み方にした)ため、
  確かめてから登録・取消すまでの間に締められない。GAS版はどの日付でも登録した(意図した違い。`doc/02_機能仕様.md` 7章・11章、
  `doc/04_API仕様.md` 2.7、`doc/11_GAS版との機能比較.md`)。
- お客様の活動記録(📖 これまでの記録、`GET /api/reports/history`)は訪問の引き継ぎのため今までどおり一般スタッフにも他のスタッフの
  記録(社内向けの記録・PSI を含む)を見せるが、返すページに他のスタッフの記録が入れば、続きのページも1ページごとに INFO
  `report.history.viewed`(顧客ID・件数・ページの先頭と末尾の記録IDだけ。本文は残さない)を操作ログに残すようにした。意図した例外として資料に書いた
  (`doc/04_API仕様.md` 2.6、`doc/06_セキュリティ設計.md` 4章・10章)。
- `.gitignore`・`.dockerignore` に、日報AIの調整に使うお客様の実物の xlsx の置き場 `.scratch-ai/` が抜けていたのを足した
  (資料では無視する約束だった)。あわせて `.gitignore` に `*.pem`・`*-key.json`・`service-account*.json`・`*.tfvars`
  (`*.tfvars.example` は残す)・`.claude/settings.local.json`、`.dockerignore` に `*.tfvars` を足した。
- パスワード再設定の認証コードを6桁から8桁にした(メールの文面・画面の番号の欄も8けた。欄は全角の数字・空白まじりの貼り付けも
  数字だけにそろえる。日本語入力の変換中はそろえず、変換の確定と送信のときにそろえる)。この版を出す前に発行した6桁のコード(30分で切れる)のため、確認の API は移行のあいだだけ6桁も受け付ける
  (次のリリースで外す)。再設定の要求・確認のアカウント単位の回数は、アカウントが分かればスタッフ単位で数える(主・サブのメールで
  別々に数えて2倍試せた)。分からないときは今までどおり入力のログインIDで同じ回数だけ数える。要求には、1つの送信元からの
  メールの送り続けを止める1日の上限を足した(`password_reset_request_account_ip_day`、スタッフ × 送信元IPごとに1日10回。
  `RATE_LIMIT_PASSWORD_RESET_REQUESTS_PER_ACCOUNT_IP_DAY`。送信元ごとに数えるため、第三者が上限まで送っても別のネットワークの本人は
  止まらない)。確認には1日の上限を設けない(第三者が使い切ると本人の再設定を丸1日止められるため。8桁・1つのコードに5回まで・
  スタッフ単位で1時間20回で、当たる見込みは1年続けても約0.2%)。確認のスタッフ単位の上限を超えた要求は 429 ではなく誤ったコードと
  同じ 400「無効な認証コードです」にした(429 だと2つのメールが同じスタッフのものと分かった)。管理者のパスワード設定の案内は、
  本人の再設定の要求とは別の、送り先のスタッフ単位の枠(`password_guide_staff` 1時間5回・`password_guide_staff_day` 1日20回)で
  数える(第三者が要求を送り続けても案内は止まらない)。確認は、無いアカウント・退職者・停止中のテナント・スタッフ単位の上限でも新しい
  パスワードのハッシュ(argon2)を作ってから結果を返し、応答時間の差でアカウントの有無が分からないようにした。再設定に成功した端末には
  新しいパスワードで「この端末」の印を作り直す(第三者の失敗でアカウントがロック中でも、その端末からはログインできる)
  (`doc/04_API仕様.md` 1.5・2.2、`doc/06_セキュリティ設計.md` 2.3)。
- ログインのアカウント単位のロック(15分に10回)を第三者がわざと起こして本人を締め出せないようにした。ログインに成功した端末に
  「この端末」の印の Cookie(本番 `__Host-katahimo_device`、HttpOnly・SameSite=Lax・180日。値はテナント・スタッフの ID・発行時刻・乱数と
  `SESSION_SECRET` から導出した鍵の HMAC で、個人情報なし)を置き、正しい印のある要求はアカウント単位の代わりに端末単位
  (`login_failure_device` 15分に10回 → 15分ロック)で数える。印はパスワードの変更・再設定・退職日の設定で通らなくなり、ログアウトでは
  消さない。印の無い(形の正しい印の無い)要求はアカウントを探す前にアカウント単位の回数を数え、ロック中なら DB を読まずに断る
  (読み方の差の応答時間からアカウントの有無が分からないように)。公開デモ用テナントは端末単位もロックしない。あわせて、送信元IPで
  ロック中の要求はアカウント単位の回数に数えないようにした(`doc/04_API仕様.md` 1.2・1.5・2.2、`doc/06_セキュリティ設計.md` 2.4)。
- パスワード変更(`POST /api/auth/change-password`)で現在のパスワードを誤った回数をスタッフ単位で数え、15分に5回を超えると15分は
  正しいパスワードでも 429「現在のパスワードの誤りが続いたため、一時的にパスワードを変更できません。…」と WARN
  `auth.password_change.locked` を返すようにした(`password_change_failure_staff`。セッションを奪った人が現在のパスワードを総当たりで
  探れないように)。成功したときは、この端末の「この端末」の印を新しいパスワードで作り直す(`doc/04_API仕様.md` 1.5・2.2)。
- メール(SMTP)の送信で、STARTTLS(465 以外のポート)は TLS への切り替えを必須にし、TLS 1.2 以上だけを使うようにした(途中の経路で
  STARTTLS の案内を消されると、再設定コード・SMTP の認証情報が平文で流れた)。ワーカーの環境変数 `SMTP_REQUIRE_TLS`(既定 true)を
  追加。false にできるのは TLS の無い開発用の SMTP だけで、本番ではワーカーが起動しない(`doc/05_バッチ・外部連携.md` 2章、
  `doc/06_セキュリティ設計.md` 7章)。
- 依存の脆弱性の修正: `nodemailer` を 10 系(^10.0.13。アドレスの解析・SMTP の応答の扱いの修正、`requireTLS` の扱いの修正を含む。
  Node.js 20 以上が必要で、型は本体に同梱されたため `@types/nodemailer` を外した)、`hono` を ^4.13.12 に上げ、
  `exceljs` 経由の `brace-expansion` を `pnpm-workspace.yaml` の overrides で 2.1.7 以上に固定した(`pnpm audit --prod` の指摘 0 件)。
  開発用の依存も、`brace-expansion` の 5 系を 5.0.12 以上、`fast-uri`(`vite-plugin-pwa` 経由)を 3.1.8 以上に固定した(残るのは開発用の
  `esbuild` の2件。`drizzle-kit`・`tsup` の更新を待つ)。
- 管理画面の xlsx の取込(スタッフ・日報AIの調整)で、展開すると何GBにも膨らむ zip(展開爆弾)を exceljs で読む前に断るようにした
  (exceljs が使う JSZip は全てのファイルを展開してから読むため、シート・行の上限では止まらなかった)。zip の目次を先に読み、
  ファイル200個・1つ5MB・合計8MB(展開後)・圧縮率200倍(1MB を超えるファイル)まで、暗号化・ZIP64 は断る。目次の展開後の大きさは
  偽れるため、目次の大きさを上限に実際に展開して確かめる。超えたら 400 `xlsx_too_large`。exceljs は展開した XML の数十倍のメモリを使う
  (展開して30MB で 230〜570MB)ため、上限は本当のファイル(書き出したスタッフ2000行で展開して1.6MB、全ての列を上限の長さにして4.5MB)に
  合わせ、exceljs で読むのも API の1インスタンスで1つずつにした(重なった取込は 429「ほかの Excel の取込を読んでいます。…」)。
  あわせて取込の回数を、確かめる(`dryRun`)・反映の両方で管理者ごとに1時間30回までにした(規則 `staff_xlsx_import_staff`・
  `report_ai_xlsx_import_staff`。スタッフの反映は今までの `staff_import_apply_staff` でも数える)。公開デモでは日報AIの調整の xlsx の取込も
  スタッフの取込と同じく断る(403。画面のボタンは残し、ログイン直後の注釈の「デモではできない操作」に足した)
  (`doc/04_API仕様.md` 1.4〜1.6、`doc/06_セキュリティ設計.md` 4.3・6章)。
- DB の守りを足した(マイグレーション `0004_defense_in_depth`。今のアプリ・前の版のアプリがしない操作だけを断るため、適用の順は問わない):
  - 操作ログ(`app_logs`)を12か月より短い保存期間で消せないようにした(`platform.drop_app_log_partitions` が12未満を断り、
    `ensure_app_log_partitions` は24か月より先を作らない。ワーカーの `APP_LOG_RETENTION_MONTHS` も12以上でないと起動しない)。
    公開デモの操作ログの保存期間の案内(`DEMO_LOG_RETENTION_MONTHS`)も12〜120にし、`DEMO_PUBLIC_LOGIN=true` の既定を3か月から12か月にした
    (デモの環境のワーカーは同じ値にする。`doc/07_インフラ・運用.md` 3.9)。
  - 取消した領収書の取消の列(`cancelled_at`・`cancelled_by`・`cancel_reason`)をトリガーで変えられないようにした(取消を戻せない。`KH003`)。
  - ワーカーのテナント横断の outbox のポリシーを取り出し・状態の更新(SELECT・UPDATE)だけにした(テナントの外では積めず・消せない)。
  - 日報の本文の変更履歴(`care_record_revisions`)を書くのはトリガー(所有者の権限で動く SECURITY DEFINER に変えた)だけにし、アプリの
    INSERT の権限を外した(アプリの DB ユーザーで偽の履歴を書けない)。提出した記録を下書きに戻す更新も断る(`KH004`)
    (`doc/03_データベース設計.md` 4・5・6章、`doc/06_セキュリティ設計.md` 3・10章)。
- 操作ログ(`app_logs`)を溢れさせられないようにし、例外の文を入れないようにした:
  - ログインしていない要求の拒否の WARN(`<action>.access_denied` の `invalid_session`・`auth.session.auto_login_failed`)を、送信元IP
    (IPv6 は /64)ごとに10分に5件までにした(API のインスタンスごと。応答の 401 は変わらない。間引いた件数は次の1件の `details.suppressed`)。
  - ジョブ・外部サービスの失敗の操作ログ(夜間のカレンダー反映・保守・翌日の予定のお知らせ・free/busy の同期・outbox・予定の読み込み・
    カレンダーから反映・AI の生成と読み取り)に例外の文を入れず、例外の種類と理由コード(`errorClass`・`errorCode`・`httpStatus`、AI は
    `reason`)だけにした。文はジョブの出力・API の要求のログ(Cloud Logging)にだけ出す(`doc/06_セキュリティ設計.md` 10章)。
- 入力の検証を強めた:
  - 領収書の金額を1,000万円までにした(超えると DB の integer を超えて 500 になっていた。400「金額は10,000,000円以下で入力してください。」。
    DB の 22003 も 400 にする)。金額の文字は20文字・店名は200文字・事務局へのひとことは2000文字まで(画面の欄も同じ上限)。
  - 「訪問終わりました」(`POST /api/reports/visit-complete`)の時刻を `HH:mm` か空だけにし(自由な文字を Google Chat の文に差し込めた)、
    スタッフごとに1時間60回まで(`visit_complete_staff`)・送ったら INFO `report.visit_complete.notified` を残すようにした。
    端末にキャッシュされた前の版の画面は時刻を選んでいないとき `":"` を送るため、このリリースの間だけ `":"` を空として受け付ける(次のリリースで外す)。
  - Google Chat の通知(日報・事故報告・訪問完了・領収書の登録と取消・PSI の知らせ)で、名前・本文・店名などの `&` `<` `>` を文字参照にした
    (`<users/all>` の全員へのメンションや偽のリンクを差し込めた)。
  - 通知の購読(`POST /api/push/subscriptions`)で、別のスタッフの購読(同じ endpoint)を付け替えるのは鍵(`p256dh`・`auth`)が同じときだけにした
    (endpoint を知った人が自分の鍵で上書きして、その人の通知を受け取れた)。鍵が違えば 409 と WARN `push.subscription.takeover_refused`、
    付け替えは WARN `push.subscription.moved`。画面は 409 のとき端末の購読を作り直して登録し直す(`doc/04_API仕様.md` 2.6・2.7・2.10、
    `doc/06_セキュリティ設計.md` 6・7章)。
- 画面のリンクを強めた: お客様の詳細のメールのボタンは1つのアドレスの形(`?`・`&`・`#`・`,`・空白などを含まない)のときだけ出し、
  電話のボタンは数字と `+ - # * , ;` だけを使う(取込の値から宛先・件名の追加や別の操作を差し込めた)。予定の「🗺️ 道順を見る」は
  `https://www.google.com/maps/` で始まる URL だけにした(契約で他は空にする。GAS Bridge の値もそのまま届くため)。
  `pnpm ai:compare` の書き出しは、既にあるファイルに上書きするときも中身を書く前に権限を 600 にする(`doc/06_セキュリティ設計.md` 5章)。

## [Ver. 1.3.0] - 2026-10-01

### 追加

- 👪 お客様タブに「🔄 お客様の情報を今すぐ取り込む」を追加(コーディネーター・管理者)。RESERVA に登録したばかりのお客様を、初回の訪問の
  直前でもすぐ使えるようにする(お客様が DB に無いと日報を書けない)。実行中は「取り込んでいます…」、結果は「取り込みました(新しいお客様 N件・
  変更 M件)」「最新のお客様の情報は取り込み済みです」など。取り込めたら一覧を読み直し、他のスタッフは既存の60秒ごとの確認で1分以内に見える
  (`doc/02_機能仕様.md` 5章)。

- GitHub Actions に手で実行する「リリースのタグを付ける」(`release-tag.yml`、入力 `version`・`ref`)を追加。CHANGELOG に
  `## [Ver. X.Y.Z]` があること、ルートと全ワークスペースの package.json の version、main に含まれること、CI の「lint・型検査・テスト・ビルド」の成功を
  確かめてからタグ `vX.Y.Z` を push する。手元に git の書き込みの権限が無い環境からも `gh workflow run` でリリースできる
  (`doc/07_インフラ・運用.md` 4.2)。

### 変更

- 顧客CSVの取込(`csv-import` ジョブ)を毎日 03:00 から**10分ごと**にした(Terraform の変数 `customer_csv_import_schedule`、既定
  `5-59/10 * * * *`。outbox の見回りと5分ずらす)。新しい CSV が無いときは Drive のフォルダの一覧と DB の読み取り1回だけで終わる。
  Cloud Run Jobs の費用は無料枠の中の見込みで、超えても月 $1 前後(約100〜200円)。夜間ジョブと重なりうるため、csv-import の DB の接続は
  1本にした(`DB_POOL_MAX=1`。`doc/07_インフラ・運用.md` 2.1・10章)。
- `POST /api/admin/customers/import` の権限を、管理者だけからコーディネーター・管理者にした。`force: true`(省くと true)は引き続き管理者だけ
  (コーディネーターは 403・理由 `force_not_admin`)。回数の上限 `customer_csv_import_staff`(1人1時間30回、429)を追加。失敗の応答
  (`review_required` / `busy` は 409 `conflict`、`failed` は 502 `upstream_unavailable`)の本文に `code` を追加(`doc/04_API仕様.md` 2.9)。
- `csv-import` ジョブの失敗の扱いを変えた。`busy`(同じテナントの別の取込が実行中)は失敗にしない(10分後の実行が取り込む)。前回の実行が既に
  止めた版への `review_required`(消える顧客が20%超)も失敗にしない(`force` なしでは CSV を読まず、`import_runs`・操作ログも残さない。
  新しい CSV か管理者の `force` で再試行)。`failed` と、最初の `review_required` は従来どおり終了コード1(アラート)。`csv-import` はジョブの再試行をやめた(10分後の実行が代わり)。
  取込の失敗(`failed`)の文言は一般的なものにし、原因は操作ログだけに残す。`pnpm import:reserva` は RESERVA のファイル名なら版も残す
  (`doc/05_バッチ・外部連携.md` 3章)。

- 本番のリリースのトリガー `katahimo-release` の実行前の承認を外した(タグの push と canary の確認が歯止め)。`doc/07_インフラ・運用.md` 4章を
  今の運用(接続・トリガーの作り方、承認を戻す手順)に合わせた。

## [Ver. 1.2.0] - 2026-09-30

### 変更

- 🕒 出勤簿の「移動と距離」の天候を、晴れ・曇り・雨・雪の4つのボタンから「❄️ 雪（移動時間を1.3倍にする）」のチェック1つにした。
  天候で計算が変わるのは雪(その区間の移動時間 × 1.3)だけのため。チェックは1.3倍になる区間「1件目 → 2件目」「2件目 → 3件目」に出す
  (これまで、GAS 版と同じくボタンが1つ手前の区間に出ていて、「家 → 1件目」で雪を押すと「1件目 → 2件目」の移動時間が1.3倍になり、
  「2件目 → 3件目」を雪にするには「1件目 → 2件目」のボタンを押す必要があった)。計算・Excel・シートへの反映は変わらない。
  以前に入れた晴れ・曇り・雨はそのまま残り、チェックなしとして出る(`doc/02_機能仕様.md` 8.1)。

## [Ver. 1.1.0] - 2026-09-30

### 追加

- 🛠 管理 → 📋 報告一覧に並びの切り替えを追加: 「訪問日時の新しい順」(既定)と「保存した順」(最初に保存した日時の新しい順。
  GAS 版の「日報」シートのように書いたばかりの報告が一番上に来る。上書き保存では順は変わらない)。「保存した順」では各行に保存日時を出す。
  API `GET /api/reports`・`/api/reports/export.csv` の `sort=occurred|saved`、一覧の各件に `createdAt`
  (`doc/02_機能仕様.md` 10.2、`doc/04_API仕様.md` 2.6)。
- 🛠 管理 → 🤖 AI → APIキー・モデルで Gemini API キーを保存するとき、保存の前に Gemini のモデル一覧(ListModels、課金なし)で
  キーが使えるか確かめる。キーを断られた・日報に使う Flash / Flash-Lite 系が一覧に無いときは 400、Gemini につながらないときは 502 で、
  どちらも保存せず、入力欄の下にキーの確認・入力し直しを促す文言を出す(確認中の保存ボタンは「確認中...」)。失敗は WARN
  `settings.gemini_key.verify_failed`(理由コードのみ)。保存は管理者ごとに1時間20回まで(`gemini_key_save_staff`)。(`doc/02_機能仕様.md` 10.3、`doc/05_バッチ・外部連携.md` 6章)
- 予定の取得元 `SCHEDULE_PROVIDER=database`: DB の予約(`reservations` と、スタッフの確定した割当 `reservation_assignments`)を
  「今日/明日の予定」として返す(予定タブ・出勤簿への反映・翌日の予定のお知らせ)。Google カレンダー・地図 API を使わず、区間の距離・時間は
  緯度経度から見積もった目安(直線距離 × 1.3、移動手段ごとの平均の速さ)。公開デモの `demo:reset` が3人全員の今日・明日の予定を
  出勤簿と同じ訪問で予約として入れるので、デモのためにカレンダーを用意しなくてよい(デモの API に `SCHEDULE_PROVIDER=database` を設定する。
  `doc/05_バッチ・外部連携.md` 4.1、`doc/07_インフラ・運用.md` 3.9)。ワーカーは予約・割当を読むだけの権限を得る
  (マイグレーション `0002_worker_reads_reservations.sql`)。
- 日報・事故報告の AI が API エラーのとき、自動でモデルを変えて試し直す(Gemini Flash 系 → Flash-Lite 系、系統ごとに4つまで。
  系統の中は `-latest` が先頭、次に新しい版から)。待っているあいだはボタンにいま試しているモデル(「gemini-2.0-flash で書いています（2/6）」)
  と書けなかったモデルを出し、「⏹ 止めて手で書く」で止められる。どのモデルで失敗・成功したかは操作ログ(`ai.daily_report.generate_failed` /
  `ai.daily_report.model_fallback_succeeded`、事故報告は `ai.accident_report.*`)と生成の記録に残る。API `GET /api/reports/generate/models`、
  `POST /api/reports/daily/generate`・`/accident/generate` の `model`(事故報告の応答に `model`・`retryable` を足した。
  `doc/05_バッチ・外部連携.md` 6章)。
- 領収書の読み取り(OCR)が混み合い・時間切れ(1回30秒)などで失敗したとき、サーバーの中で Flash-Lite 系の次のモデルで読み直す
  (最大3つ。画面は変わらない)。失敗ごとにモデル名つきで `ai.receipt_ocr.failed`、切り替え先で読めたら WARN
  `ai.receipt_ocr.model_fallback_succeeded` を残す。

- 宣伝用の公開デモ: 本番と別の環境に1つのデモ用テナント(`DEMO_TENANT_SLUG`、例 `public-demo`)を置き、ログイン画面の
  デモ用アカウント(管理者・コーディネーター・スタッフ、`VITE_DEMO_MODE=1` のビルド)で使ってもらう。データは架空のもの(歴史上の人物の
  名前を借りた20世帯)で、毎晩 `demo-reset`(`pnpm demo:reset -- <slug>`、api のイメージの `dist/demo-reset.js`)がテナントごと消して
  「今日」を基準に作り直す(日報・事故報告・出勤簿・領収書。カレンダーの設定は引き継ぐ)。デモ用テナントでは、パスワードの変更・再設定、
  デモ用アカウントの変更・削除、スタッフ・顧客の取込、Google Chat の設定の保存、操作ログの閲覧を 403 で断り、アカウント単位の
  ログインのロックをせず、AI を1回のログインにつき10回まで(送信元IPごとに1日30回、テナント全体で1日300回)にする
  (`doc/04_API仕様.md` 1.6、`doc/07_インフラ・運用.md` 3.9)。
- スタッフの変更・削除の API が、パスの ID を大文字で書くと自分自身の降格・退職・削除の判定をすり抜けていたのを直した(小文字にそろえる)。
- 🛠 管理 →「スタッフ」の Excel(.xlsx)の書き出し・取込: 「⬇ Excel」で全員(退職者も)を「スタッフ一覧.xlsx」に保存し、直したファイルを
  「⬆ Excel取込」で選ぶと、まず確かめて(追加・変更の人と列、誤り・知らせ)から「反映する」で取り込む。ID(空欄ならメールアドレス)で
  同じスタッフを探し、ファイルに無いスタッフは変えない。パスワードは扱わない(CSV は Excel で開くと文字化けしやすいため xlsx)。
  確かめた後に他の管理者がスタッフを変えていたら反映しない(`planDigest`、409)。反映はスタッフごとの操作ログも残し、
  管理者ごとに10分5回まで。読めないセル(式・エラーの値)は空欄として値を消さずに誤りにする。
  API `GET /api/admin/staff/export.xlsx`・`POST /api/admin/staff/import`(`doc/02_機能仕様.md` 10.1)。
- 管理者だけの「🛠 管理」タブ: スタッフ(一覧・登録・編集・退職日・削除・パスワード設定の案内メール)、AIプロンプト(編集・既定に戻す・
  他の管理者の保存との競合の検出)、操作ログ(期間・レベル・スタッフ・操作の種類で絞り込み、CSV で保存)。GAS版で管理者が
  スプレッドシートを直接編集していた作業と Drive の CSV ログの置き換え(`doc/02_機能仕様.md` 10章)。
- API: `DELETE /api/admin/staff/:id`、`POST /api/admin/staff/:id/password-guide`、`GET /api/admin/audit-logs`(`.csv`)。
  スタッフの登録・変更にカナ・自宅住所(ジオコーディングして保存)・移動手段・性別・予定のカレンダー・`rowVersion`、
  AIプロンプトに `revision` を追加(`doc/04_API仕様.md` 2.8・2.9)。
- スタッフ台帳の取込でカナ・電話・住所も読む(空欄は既存の値を消さない。住所が変わったら緯度経度を置き換える)。
- パスワード再設定の画面の「番号が届いている方はこちら」。
- 翌日の予定のお知らせ(PWA の Web Push。GAS版 gas-root-serach の夜間の LINE WORKS の DM の置き換え): 設定の「通知」で端末ごとに
  オンにすると、毎日 19:00 に明日の予定の時刻とお名前が届き、押すと予定タブで明日の予定を開く。テスト通知も送れる。
  API `GET /api/push/config`・`POST`/`DELETE /api/push/subscriptions`・`POST /api/push/test`、outbox の `push.route_notice`・`push.test`、
  ジョブ `pnpm job:route-notice`(Cloud Scheduler 19:00)。VAPID の鍵(`VAPID_PUBLIC_KEY`・`VAPID_PRIVATE_KEY`・`VAPID_SUBJECT`)が
  無い環境では使わない。
- 運用のコマンド `pnpm push:vapid-keys`(Web Push の VAPID の鍵の組を作る)。
- テナントごとのカレンダーの設定(共有カレンダー・スタッフに設定できるカレンダーの許可)を `platform.tenants.calendar_settings` に置き、
  運用担当者のコマンド `pnpm tenant:calendars` で変える。管理者は許可に無いカレンダーをスタッフに設定できず、予定を読むときにも
  確かめ直す(`doc/05_バッチ・外部連携.md` 4.2)。
- 全員分の日報・事故報告・ヒヤリハットの「📋 報告一覧」(🛠 管理タブ。管理者とコーディネーター): 期間・種類・書いたスタッフ・お客様で
  絞り込んだ一覧、1件の中身(読むだけ。直した回数つき)、GAS版の「日報」「事故報告」シートと同じ列の CSV(BOM つき UTF-8)。
  スプレッドシートのミラーを止めても全員分を見られる。一覧・中身・CSV の書き出しは操作ログに残る(`doc/02_機能仕様.md` 10.2)。
  API `GET /api/reports`・`GET /api/reports/:id`・`GET /api/reports/export.csv`(`doc/04_API仕様.md` 2.6)。
- 領収書の一覧と画像(出勤簿タブの「🧾 領収書」、今月のまとめの「🧾 領収書の一覧・画像を見る」): 月ごとの一覧(日時・スタッフ・
  お客様・金額・店名・申し送り)と月の合計、小さい画像と押して拡大。本人の分を見られ、管理者・コーディネーターは他のスタッフ・全員分と
  CSV で保存。GAS版で「領収書一覧」シートと Drive で見ていたものの置き換え(ミラーを止める前に要るものの1つ。`doc/02_機能仕様.md` 7.1)。
  API `GET /api/receipts`・`GET /api/receipts/csv`・`GET /api/receipts/:id/image`(画像は API が権限を確かめて返す。署名付きURLは使わない。
  `doc/04_API仕様.md` 2.7)。他の人の分の閲覧・CSV は操作ログに残る。
- outbox(スプレッドシートへのミラー・パスワード再設定メール・Web Push)は Cloud Run Jobs の `katahimo-outbox-drain`
  (`dist/outbox-once.js`、空になるまで処理して終わる)が送る。outbox に積んだ操作のコミットの後に API が Cloud Run Admin API の
  jobs.run で1回の実行を頼み(`OUTBOX_DRAIN_JOB`。API のインスタンスごとに5秒に1回までにまとめる。頼めなくても操作は成功のままで
  WARN `outbox.drain_trigger_failed`)、Cloud Scheduler が10分ごとに見回りとして起動する(terraform の `outbox_sweep_schedule`。
  再試行の待ちと頼めなかった分を拾う。`scheduler_paused` の対象外)。通常は操作の10〜30秒後に届き、再試行は次の見回りで送る。
  翌日の予定のお知らせ・夜間のカレンダー反映は、積んだ outbox をそのジョブの中で送る。API の実行SAは outbox-drain のジョブだけを
  起動できる(`roles/run.invoker`)。アラート「成功した実行が30分無い」「起動の依頼の失敗」。常時動くインスタンスは無く、費用の目安は
  月 約 $14〜31(約 2,100〜4,700円、Gemini を含む。`doc/07_インフラ・運用.md` 10章)。予算のアラートの既定は月 10,000円(terraform の `budget_amount`)。`pnpm worker` はローカル開発専用の見回り
  (`doc/05_バッチ・外部連携.md` 2.3)。
- ワーカーの環境変数 `APP_PUBLIC_URL`: パスワード設定の案内のメールに法人IDつきのログイン画面の URL を書く(terraform の `app_public_url`)。
- 外部システムからの顧客の受け取り `POST /api/integrations/customers`(RESERVA 等との連携の受け口): テナントごとの API キー
  (`Authorization: Bearer kth_…`。Cookie のセッションは使わない)で、1回500件までの顧客を作成・更新する(削除・アーカイブはしない)。
  1回を1トランザクションで適用し `import_runs`(`external_api`)に残す。キーごとに書ける取込元(`reserva` / `external_api`)を固定し、
  1時間120回・本体 2MB まで(`doc/04_API仕様.md` 2.11・`doc/05_バッチ・外部連携.md` 11章)。省いた項目は今の値のまま・null は空にする
  (部分的な送信で住所・緊急連絡先・子どもを消さない。子どもは配列を渡せば全員を置き換える)。同じテナントの取込(この API の再送が
  重なった場合・顧客CSVの取込)はテナントごとのロックで1つずつ適用し、同じ顧客を2人作らない。ロックを5秒待っても空かなければ
  409「別の顧客の取込が実行中です。しばらくしてから送り直してください。」(WARN `integration.customers.ingest_failed`)。
  表示名を省いて姓・名を変えると、表示名が「姓 名」の形なら新しい姓名で作り直す(取込元が付けた表示名は今のまま)。
  その他の適用の失敗は ERROR `integration.customers.ingest_failed`。同じ送信元IPからの認証の失敗が15分に30回続くと15分間 429(`integration_auth_failure_ip`。
  その間は確かめず操作ログも残さない。ロックの始まりに WARN `integration.auth_locked`)。
- 運用のコマンド `pnpm tenant:api-keys -- <slug> [--create <名前> [--source …]] [--revoke <ID>]`(API キーの発行・一覧・失効。
  トークンは1回だけ表示し、DB にはハッシュだけを残す)と `pnpm tenant:customer-source -- <slug> [--drive-folder <ID> | --clear]`
  (顧客CSVの取込元の Drive のフォルダ)。
- 報告・領収書のテナント全体の一覧のための索引 `care_records (tenant_id, occurred_at DESC, id DESC)`・
  `receipts (tenant_id, receipted_at DESC, id DESC)`。
- 出勤簿の Excel の書き出し(GAS版の個別出勤簿 `<スタッフ名>_出勤簿_<年度>年度` のファイルの置き換え): 今月のまとめの「⬇ Excelで保存」
  (選んだ月)・「⬇ <年度>年度分」(4月〜3月の12シート)、管理者は「⬇ 全員分をExcelで保存」(その月に在籍している全員を1つのファイルに
  1人1シート)。列・見出し・計算式は出勤簿テンプレートと同じ(式は Excel が計算し、今月のまとめと同じ値になる)で、働いた時間・
  日ごとの領収書の金額・月の集計・領収書の明細(日付・時刻・お客様・店名・金額・申し送り)と領収書月集計を加える。
  API `GET /api/attendance/export`(`month` か `fiscalYear`)・`GET /api/attendance/export/all`、回数の上限 `attendance_export_staff`
  (1人1時間30回)、操作ログ `attendance.export.downloaded`・`attendance.export_all.downloaded`(`doc/02_機能仕様.md` 8.6)。
  API の依存に `exceljs` を追加。
- 日報AIの高度化(お子様の年齢帯 × ご家庭の教育思考★ × PSI の3軸): 日報の下書きで AI が使う教育の言葉を、テナントの
  日報キーワード表現マスターから年齢・★・PSI で絞り込んで(最大10語の候補、1通2語まで)プロンプトに入れる。PSI は★より優先し、
  PSI 3 は★を1つ下げて用語名を出さず、PSI 2 以下は教育の言葉を使わず温かみ表現で寄り添い、PSI 1 は警告に「管理者へ連絡」を
  必ず入れる(サーバーが確かめる)。既定の日報のプロンプトはお客様の変更案の文面(社是はテナントの AI プロンプト
  `daily_report.company_policy`、マスターが空なら言葉の表の段落を出さない)。生成の前に PSI を選べ(未選択は PSI 4 として扱う)、
  対象のお子様を選ぶ(お一人なら自動。API で省略したときもサーバーが同じく決める)。日報の記録にお子様(`care_records.care_recipient_id`)を残す(`doc/02_機能仕様.md` 6.1)。
- ご家庭の教育思考★(お客様の詳細、★1〜5、未設定は★2。ログインしていれば誰でも変えられ、操作ログに残る)。
  API `GET`/`PUT /api/customers/:id/report-profile`(`doc/04_API仕様.md` 2.3)。
- 管理の「🧩 日報AIの調整」(管理者だけ): 日報キーワード表現マスターの6つの表(キーワード・年齢帯・教育思考★・PSI・温かみ表現・
  見ていた人スタンス)を1行ずつ直す・外す(他の管理者の保存との競合を 409 で止める)、xlsx の取込(まず確かめて件数・誤り・知らせを
  出し、誤りが無ければ1つのトランザクションで反映。キーで突き合わせて足す・書き換え、ファイルに無い行は消さない。`import_runs` の
  `report_ai_xlsx`)と同じ形の書き出し、教育キーワードの利用状況の CSV。API `/api/admin/report-ai/*`(`doc/02_機能仕様.md` 10.4・
  `doc/04_API仕様.md` 2.9)。
- 日報の AI の生成の記録 `report_ai_generations`(使ったプロンプト・入力・返答・候補と使った言葉・★・PSI。AI が使ったと答えた語は
  候補に見せた語だけを使った語にし、候補外・表に無い答えは別に残して利用状況の CSV でも別に数える。追記だけで、保存した日報に
  1つだけ結び付く。結び付かなかったものは365日、結び付いたものは記録の保存期限で保守のジョブが消す)。
- PSI 2 以下の日報を保存したら管理者に知らせる: 管理者の端末へ Web Push(outbox の `push.psi_alert`、知らせる保存ごとに1回)と日報の
  Google Chat、WARN `report.psi_alert`。知らせるのは新しい日報か PSI が変わった保存だけ(同じ PSI のまま保存し直しても知らせない)。
  PSI を付けていない訪問は言葉の絞り込みで PSI 4(通常運用)として扱い、知らせない。報告一覧に PSI の印を出す(`doc/05_バッチ・外部連携.md` 10.3)。
- 移動の記録(`travel_legs.transport_mode`)に、移動を作ったときのスタッフの移動手段を残す(`doc/02_機能仕様.md` 8.4)。
- 領収書の「会社負担(お客様に請求しない)」: 研修等の同行・会社の都合で出た駐車場代などを、登録のときに写真ごとにチェックする
  (日報の中・お客様の指定なしの両方。既定は外れている。後から変えない)。スタッフへの支払いは同じなので月の合計には入れ、お客様への請求と
  分けて見られる: 領収書の一覧の「会社負担」の印と合計の内訳(うち会社負担・お客様請求)、CSV の「区分」の列、今月のまとめの内訳、
  出勤簿の Excel の明細の「区分」と月の集計の「うち会社負担(円)」「お客様請求分(円)」(`SUMIFS`)、Google Chat の通知の印
  (`doc/02_機能仕様.md` 7・7.1・8.5・8.6)。API `POST /api/receipts` の `images[].companyPaid`、列 `receipts.company_paid`。
- 領収書の取消(論理削除): 「🧾 領収書」の一覧の「取消」から、理由(任意・1行)を入れて取消す。行は消さずに灰色で「取消」・取消した日時と
  人・理由を出して残し、合計・CSV・今月のまとめ・Excel・重複の判定からは外す(取消して同じ内容を登録し直せる。直すときは取消→登録し直し。
  編集の機能は無い)。取消せるのは本人の分(コーディネーター・管理者は他のスタッフの分も)で、スタッフ・コーディネーターは領収書の日付の
  2日後まで・同じ月・月の最終日を除く、管理者は同じ月ならいつでも(月の最終日も。月末の集計のため)で、前の月以前の日付の領収書も
  その月の出勤簿を締めるまでは取消せる。来月以降の日付の領収書はその月になるまで取消せない。領収書の月の出勤簿が締め済みなら取消せない。
  取消は Google Chat(領収書の通知先)に知らせ、操作ログ INFO `receipt.cancelled`(断ったら WARN `receipt.cancel_denied` /
  `receipt.cancel_refused`)。API `POST /api/receipts/:id/cancel`、一覧の行に `companyPaid`・`rowVersion`・`cancellation`・`cancellable`、
  合計に `companyPaidYen`・`customerBillableYen`・`cancelledCount`、今月のまとめの領収書に `companyPaidByDay`・`companyPaid`・
  `customerBillable`(`doc/02_機能仕様.md` 7.1・`doc/04_API仕様.md` 2.7)。列 `receipts.cancelled_at`・`cancelled_by`・`cancel_reason`・
  `row_version`・`dedupe_primary`、重複の部分 UNIQUE は取消していない代表の行だけ(同じ回の同じ内容の写真は全て同じキーを持ち、代表を
  取消すと残りの1枚が引き継ぐ。全て取消せば同じ内容を登録し直せる。`doc/03_データベース設計.md` 8.4)。スプレッドシートのミラーには
  会社負担・取消を写さず、ミラーが送る前に取消された領収書は送らない(`doc/05_バッチ・外部連携.md` 9章)。画面は、取消を断られた(409・400)
  ときも一覧と今月のまとめを読み直し、端末の「送った領収書の印」は本人の領収書の取消でだけ消す。
- GAS版のスプレッドシートからの移行の取込(運用担当者のコマンド): `pnpm import:legacy-reports`(「日報」「事故報告」シートの全ての行 →
  日報・事故報告・ヒヤリハット)と `pnpm import:legacy-receipts`(「領収書一覧」の指定の月の行 → 領収書と画像)。Google Sheets API・Drive API
  で直接読み(読むだけ。運用担当者本人の ADC か、GAS版 Ver. 1.1.39 の `MigrationShare.js` で共有した `katahimo-api` のサービスアカウント)、
  スプレッドシートの ID は引数で渡す(GAS版の `Config.js`)。何度流してもよく(取り込んだ行と記録の対応の表 `legacy_imported_rows`。
  報告の行はシートの行番号で、領収書は画像のファイル ID で覚えるため、最後の取込までシートの行を並べ替え・消さない。行が動いた・
  置き換わった行は `row_moved` / `row_conflict` として取り込まない)、2回目以降はシートで直された報告だけを直す(日時が変わった上書き保存も
  同じ記録を直す。確定済み・取込の後に新版で直された記録は直さない。領収書は直さない)。本アプリからのミラーの行(`KatahimoReportId` /
  `KatahimoReceiptId`)と、本アプリで登録済みの同じ内容の領収書(日時は画面の登録と同じ分までの形で突き合わせる)は取り込まない。
  ミラー・通知は積まない。`--dry-run` で件数と行ごとの結果(行番号と理由のコードだけ)を確かめられる(何も書かない。操作ログも)。
  領収書の画像は `STORAGE_PROVIDER=gcs` でなければ取り込まない(開発は `--allow-local-storage`)。Drive API の一時的な失敗は読み直す。`import_runs` の `legacy_reports_sheet` /
  `legacy_receipts_sheet`、操作ログ `legacy_import.*`。Terraform で Sheets API(`sheets.googleapis.com`)を有効にする
  (`doc/05_バッチ・外部連携.md` 12章・`doc/09_移行計画.md` 2.4)。

### 修正

- 管理タブの「📋 報告一覧」を一度開いた後に日報・事故報告を保存すると、一覧を開き直しても保存した報告が出なかった(CSV には出ていた)。
  一度開いたタブは隠れたまま残るため一覧を読み直していなかった。保存できたら一覧・中身を読み直すようにした。
- 「今日の予定」の「HH:MM 時点」を、今日の分でも日付つきの「9月29日（火） 10:05 時点」にした。自動の読み直し
  (予定タブに戻った・画面に戻った・通信が戻った)は前に調べてから10分以上たっているときだけにし、予定タブを開いたまま
  画面を見ているあいだも10分ごとに読み直す。すぐ確かめたいときは「🔄 最新にする」(GAS版 Ver. 1.1.49 と同じ)。
- 日報の AI のモデルを切り替えるときの知らせをトーストで出していたため、画面の下の「⏹ 止めて手で書く」に重なって押しにくかった。
  知らせは「⏹ 止めて手で書く」の下に文字で出し(`#aiModelNotice`)、生成を始めるときに出ているお知らせは消す(「更新する」つきは残す)。
- 日報の AI が失敗すると結果欄と「保存する」が出ず、手で書いて送れなくなっていたのを直した(統合前の GAS版と同じく、失敗・止めた・
  通信や回数制限の失敗のときも結果欄を開いて手で書いて保存できる。事故報告・ヒヤリハットも同じ)。

### 変更

- 本番へのデプロイを main への push からリリースのタグ `vX.Y.Z` の push に変えた(Cloud Build のトリガーは承認必須)。`cloudbuild.yaml` に
  `_TRAFFIC`(`latest` / `canary`)を足し、`canary` では API の新しいリビジョンを利用者に向けずタグ canary の URL だけで出し、ジョブは変えない。
  確かめたら新しい `cloudbuild.promote.yaml` で利用者を切り替えてジョブを同じイメージにする。Terraform は API の `traffic` の差分を無視する
  (`doc/07_インフラ・運用.md` 4章。トリガーの付け替えはコンソールで 4.1)。
- 🛠 管理タブをパソコンでも見やすくした: 管理タブを開いている間だけ画面の幅を最大 1280px に広げ(ほかのタブはスマホの幅のまま)、
  幅 1024px 以上では報告一覧・操作ログを「左に条件・右に一覧」の2列に、一覧の各件とスタッフの行を横1行にする。APIキー・通知先の
  カードは読みやすい幅にとどめ、報告の中身・日報の言葉の表の編集ダイアログは広めに開く。スマホでの表示は変わらない(`doc/02_機能仕様.md` 10章)。

- 公開デモのスタッフ3人の自宅を関西圏の大阪市・京都市・神戸市に分け、それぞれ自宅の近くの担当の世帯(役割の間で重ならない)だけを
  訪問するようにした(予定・出勤簿・日報の履歴。教育思考★の5世帯も日報を書くスタッフの担当から選ぶ)。関西の各地の世帯から選んでいたため、
  1日の移動が100km を超え、訪問の間に移動が収まらない日があった。神戸の担当を作るため、デモの2世帯(黒田・大石)の住所を姫路市・赤穂市から
  神戸市須磨区・垂水区に移した。
- 保存していない日報の書きかけを戻したお知らせ(赤)に「破棄する」を付けた。確かめてから書きかけを消し、空の入力に戻す
  (間違えたお客様で書き始めたとき、いつまでもお知らせが出て消せなかったため)。
- ご家庭の教育思考★の「☆0 未設定」を無くした。未設定のご家庭は★2(標準)を選んだ状態で見せる(日報も★2 で書くため、分ける意味が無かった)。
- 公開デモ用テナントでも Gemini の API キーを保存できるようにし(デモでも実際に AI で書ける。回数の上限はそのまま)、`demo:reset` が
  作り直しのときにキーを引き継ぐ。Google Chat の通知先の保存は引き続き断る。
- 🛠 管理 →「🤖 AI」→「APIキー」で「Gemini APIキー」と2度出ていた欄の名前を見出しだけにした。
- Gemini のモデルを自動で選ぶようにし、管理者がモデルを選ぶ設定を無くした(🛠 管理 → 🤖 AI の「APIキー・モデル」は「APIキー」だけに。
  API `POST /api/settings/admin/gemini-models`・`/gemini-models/available`、`GET /api/settings/admin` の `geminiReportModel`・
  `geminiOcrModel`、環境変数 `GEMINI_MODEL_REPORT`・`GEMINI_MODEL_OCR`(Terraform の `gemini_models`)を削除)。日報・事故報告は
  Flash 系 → Flash-Lite 系、領収書の読み取りは Flash-Lite 系を使える新しいものから試す。`tenant_settings.gemini_report_model` /
  `gemini_ocr_model` の列は読み書きしなくなった(移行の互換のため残す。次の版で消せる)。管理者が Flash / Flash-Lite 以外の
  モデル(例 `gemini-2.5-pro`)を選んでいたテナントも、知らせなしに自動の選び方に変わる。反映の直後に開いたままの管理画面は
  読み込みに失敗することがあるので、読み込み直す。

- 予定タブ(`/api/schedule`・`/api/schedule/route`、🔄 最新にする を含む)で読むカレンダーを、見ているスタッフ自身の予定のカレンダーと
  共有カレンダー全部(持ち主名にかかわらない)にした(これまでは1人分を見るのにテナントの全カレンダーを読んでいた。他のスタッフの予定の
  カレンダーは読まない。`SCHEDULE_PROVIDER=google` のときだけで、`gas_bridge` は GAS版が全カレンダーを読む)。担当者の判定の規則は変えない。
  翌日の予定のお知らせ(strict)と出勤簿への反映(fresh・夜間の同期)はこれまでどおり全カレンダーを読む。他のスタッフのカレンダーに手作業で作った
  「施設：<名前>」の予定、自分のカレンダーに無いゲストの会議、同姓同名の他のスタッフのカレンダーの予定は予定タブには出なくなる(出勤簿には
  夜間の同期で入る)。同じ予定(iCalUID)が複数のスタッフのカレンダーにあると、持ち主で担当が決まる [新規]・[事務]・ゲストのいない [イベント] が
  予定タブにだけ出て出勤簿には入らないことがある。閲覧の WARN `schedule.calendar_read_failed` は読んだカレンダーの分だけになる
  (`doc/05_バッチ・外部連携.md` 4.2・4.5、`doc/02_機能仕様.md` 4章)。
- 「📅 今日の予定」で担当変更がすぐ出るようにした。サーバーはスタッフ × 日ごとの「予定 + ルート」の2時間キャッシュをやめ、閲覧でも
  カレンダーから予定を読む(テナントの全カレンダーを開くたびに読むため、閲覧だけテナント × カレンダー × 日付のイベント一覧を60秒使い回す。
  担当変更の反映は最大60秒遅れる)。地図 API の呼び出しは、区間(出発・到着の緯度経度 + 移動手段)・住所ごとの結果のキャッシュ(API の
  プロセスの中、6時間。公共交通機関は1時間、見つからなかった結果は30分。キーはテナント ID と入力の SHA-256)で抑える(例外は覚えない。
  「🔄 最新にする」はどちらのキャッシュも読まずに調べ直す。出勤簿に書く計算(fresh)・翌日のお知らせ(strict)は使わない)。
  `schedule.route.succeeded` のログに実際の地図 API の呼び出し回数とキャッシュで済ませた回数(`geocodeCalls`・`routeCalls`・`cacheHits`)を載せる。
  閲覧で読めないカレンダーがあれば応答に `partial: true` を付ける。
  画面は端末に残した前回の結果を「HH:MM 時点（最新を確認中…）」を添えてすぐ出し、開いたとき・予定タブに戻ったときに必ず最新を取りに行って
  差し替える(画面・通信が戻ったときは前に調べてから60秒以上たっていれば)。予定の中身(種別・時刻・お客様・住所)が変われば「最新の予定に
  更新しました」。取れなければ前回の表示を残して「〈理由〉。HH:MM 時点の表示のままです」、一部のカレンダーを読めなかった結果では前回の表示・
  端末の値を置き換えない。お知らせは予定タブが前に出ているときだけ出す。端末の前回の結果は24時間まで使う(`doc/02_機能仕様.md` 4章・
  `doc/05_バッチ・外部連携.md` 4.4)。
- サブモジュール `legacy/gas-childcare-visit-app` を GAS版 Ver. 1.1.45(katahimo-dev/gas-childcare-visit-app#8、`162e3cc`)に上げた。GAS版も
  予定を毎回カレンダーから読み、区間・住所ごとの共有キャッシュと前回の結果の即時表示にした(`gas_bridge` の閲覧でも担当変更がすぐ出る)。
  パリティテストは新しい `RouteSearch.js` でも一致。
- ご家庭の教育思考★(日報のダイアログ・お客様の情報)を PSI と同じ★の入力にした。「☆0」で未設定に戻せ(★2 として書く)、★の下に
  段階の呼称と教育語の使い方、「❓ 説明」で★1〜5の呼称・想定顧客像・教育語の使い方の表を出す(テナントの日報AIの調整の教育思考★が
  あればその文言)。API `PUT /api/customers/:id/report-profile` の `educationLevel: null`、`GET /api/ui-config` の `educationLevels`。
- 🛠 管理タブを組み直した: 「👤 スタッフ」「📋 報告一覧」「🤖 AI」「🔔 通知先」「📄 操作ログ」。「🤖 AI」に AIプロンプト・日報AIの調整
  (「② 日報の言葉の表」)・Gemini の APIキー/モデルをまとめ、上の「保育日報のAIのしくみ」でプロンプト(指示文の型)に表から選んだ言葉を
  差し込むこと(どちらかではなく両方を使う)と、表ごとの件数・使われ方を出す。設定ダイアログの「詳細設定(管理者のみ)」は
  「🤖 AI → APIキー・モデル」と「🔔 通知先」に移した(設定が2か所に分かれないように)。
- 管理タブの見た目を管理者向けに詰めた(小さめの文字・ボタン、スタッフの一覧は1人1行で ✏️ 編集・✉️ 案内メールはアイコン、
  タブは等幅に並べてアイコンの下に名前を出し、横にスクロールしない)。日報の言葉の表は上の「⬆ Excel取込」「⬇ Excel」「📊 利用状況」でまとめて読み書きする。
- GAS版のサブモジュール(`legacy/gas-childcare-visit-app`)を ed20b27(Ver. 1.1.43)に上げる。Ver. 1.1.39 は移行の取込のために
  スプレッドシート・領収書の画像のフォルダをサービスアカウントに閲覧共有する `MigrationShare.js`、Ver. 1.1.40〜1.1.42 は開いたまま
  日付をまたいだときの日付ずれ・領収書だけ送る画面の既定の時刻・週表示の古い応答の直し(画面の `index.html` だけ。計算は変わらない)、
  Ver. 1.1.43 は領収書のサーバー側の重複判定(シートの日時セルが Date で返り、既存の領収書と一致していなかった)の直し。
  新アプリの重複判定はキーを DB に文字列のまま持つため同じ不具合は無い(`core/domain/reports/receiptDedupe.ts` に記した)。
- 開いたまま日付をまたいだとき(PWA を開いたまま翌日に使ったとき)に、前の日のまま出続けていたのを直す(GAS版 Ver. 1.1.40・1.1.41 と同じ
  不具合)。画面に戻ったとき・開いている間の1分おきに日付を確かめる(`lib/useTodayJst`)。
  - 予定タブ: 選んでいる「☀️ 今日」「🌙 明日」を今の日付で読み直す(「明日」に今日の予定、「今日」に昨日の予定が出ていた)。
    🔄 最新にする を押したときも、日付がずれていれば前の日を計算し直さずに今の日付で読む。
  - 出勤簿タブの週の表示: 前の「今日」のまま見ていたら今日の週・今日にする。1日表示(記録を直す画面)の間は動かさない。
  - 今月のまとめ: 自分で選び直していない月の欄は、開くたびに今月にする。
  - 日報ダイアログ: 開いたまま日付をまたいでも書いている日付は変えず、「▶」(次の日へ)を押せるかどうかを今日で決め直す。
- お客様の指定なしの領収書で、レシートの日付を空にした写真が、隠れている日報の日付・時刻の欄の値(ページを開いた日・前の日報の値・
  既定の 09:00)で登録されていたのを、送る時点の日時にする(GAS版 Ver. 1.1.42 と同じ不具合)。通信の失敗のあと送り直すときは
  最初に送ろうとした日時のまま使う(重複の判定が変わらないように)。
- 🛠 管理タブの「📋 報告一覧」「操作ログ」: 期間の既定(今日まで)が開いた日のまま残り、開いたまま日付をまたぐと前の日で終わる
  一覧を出し続けていたのを、期間を自分で変えていなければ今日までにする(`features/admin/useFollowDefaultRange`)。
- 領収書は会計の記録として消せないようにする: アプリの DB ロールから `receipts`・`receipt_uploads` の DELETE・UPDATE を外し、
  `receipts` の取消の列・版・重複の判定の代表だけを UPDATE できるようにする。
- `pnpm db:doc`: 付録のテーブル定義の「権限」に列ごとの権限(`UPDATE(cancelled_at, …)` 等)も出す。

- 画面: 操作ログ・報告一覧・領収書の一覧の「CSVで保存」を、出勤簿の Excel と同じく API から受けてから保存する(`useFileDownload`)。
  断られた(403・429 等)ときに理由の JSON がファイルとして保存されていたのを、理由のお知らせにする。保存中は2回目を送らない。
- 画面: 日報の画面で領収書を送ったら領収書の一覧を読み直す(`queryKeys.receipts.all`)。
- 本番(`NODE_ENV=production`)で `CUSTOMER_CSV_LOCAL_DIR`(ローカル開発用の顧客CSVのフォルダ)が設定されていたら API・ワーカーを起動しない。
- 出勤簿の Excel: 式のセルに結果の値も書く(Excel の保護ビュー・プレビューで計算の列・合計が空に見えていた)。合計の行に
  距離の入力の列(#1・#2・出勤・退勤の距離)の合計を足す(テンプレートの35行目と同じ)。分の小数の列の表示をテンプレートと同じ
  `#,##0.00` にする(整数が「40.」と出ていた)。シート名の31文字を UTF-16 の単位で数え、「𠮷」等の途中で切らない。
- `SCHEDULE_PROVIDER=gas_bridge` のとき、夜間のカレンダー反映・翌日の予定のお知らせのジョブは `GAS_BRIDGE_TENANT` のテナントだけを
  処理し、他のテナントは飛ばす(INFO `attendance.nightly_sync.tenant_skipped` / `push.route_notice.tenant_skipped`)。テナントが
  2つ以上あると毎晩失敗(終了コード1)で終わっていた。
- `pnpm tenant:customer-source` は、別のテナントが顧客CSVの取込元にしている Drive のフォルダを設定しない(同じ顧客CSVを2つのテナントに
  取り込ませない。使っているテナントの slug を出して止まる)。
- 領収書の一覧・報告一覧で、他のスタッフ・全員分の閲覧を「もっと見る」の続きのページも含めて1ページごとに操作ログに残す
  (続きの位置は書き換えられるため、最初のページだけでは読んだ範囲を追えなかった)。
- 一覧の続きの位置(`cursor` / `before`)を DB に渡す前に厳しく確かめ(UUID・0001〜9999年の実在する日時)、書き換えた値は 500 ではなく
  400(`invalid_cursor`)にする(領収書の一覧・報告一覧・これまでの記録・操作ログ)。
- 日報の訪問日(`reportDate`)・領収書の `reportDate` / `receiptTimestamp` は実在する 2000〜2100年の日付だけを受け付ける(400)。
  OCR で読んだ領収書日時がこの範囲の外なら、読めない表記と同じく報告の日付+開始時刻・登録時刻にする。
- 顧客CSVの取込: 同じテナントの他の取込がロックを持ち続けている(`lock_timeout` の API 5秒・ワーカー 10秒を超えた)ときは結果
  `busy`「別の顧客の取込が実行中です。しばらくしてから送り直してください。」(管理者の手動取込は 409、夜間のジョブは失敗にして再試行)。
- 顧客CSVの取込対象のファイル名(`Kokyaku_YYYYMMDDHHmm.csv`)は末尾の `_N` を必須にせず、無くても取り込む(GAS版は必須にしていたが、
  RESERVAが実際にエクスポートするファイル名には付かないことがあり、厳密すぎて最新のCSVが取り込まれない不具合になっていた)。
- 画面: 読み込みの途中で取り消された応答(保存の後の読み直しが前の読み込みを取り消したとき)は取り消しとして扱い、
  「応答が契約と一致しません」のエラーにしない。契約と違う応答のコンソールのエラーに、食い違った項目の場所を出す。
- 「🛠 管理」タブをコーディネーターにも出す(中は「📋 報告一覧」だけ。スタッフ・AIプロンプト・操作ログは今までどおり管理者だけ)。
- 共有カレンダーの環境変数 `GOOGLE_CALENDAR_IDS` をやめ、テナントごとのカレンダーの設定(`pnpm tenant:calendars`)に置き換える。
  切替の前に、`GOOGLE_CALENDAR_IDS` に入れていたカレンダーを `pnpm tenant:calendars -- <slug> --add-shared …` で登録する。
- 顧客CSVの取込元の環境変数 `CUSTOMER_CSV_DRIVE_FOLDERS` をやめ、テナントごとの設定(`platform.tenants.customer_import_settings`、
  `pnpm tenant:customer-source`)に置き換える。設定の無いテナントは夜間の取込の対象外(ローカル開発の `CUSTOMER_CSV_LOCAL_DIR` は残す)。
- スプレッドシートへのミラーと `SCHEDULE_PROVIDER=gas_bridge` を1つのテナントに限る: GAS Bridge の持ち主のテナントの slug
  `GAS_BRIDGE_TENANT`(terraform の `gas_bridge_tenant`)を `GAS_BRIDGE_URL`・`GAS_BRIDGE_SECRET` と揃えて設定する(揃っていない・
  ミラーを有効にしてテナントが無いと起動しない)。API は他のテナントの `mirror.*` を積まず、ワーカーは残っていても送らずに完了にする
  (WARN `outbox.mirror_other_tenant_skipped`)。他のテナントの予定は Bridge に求めない(502)。`gas_bridge` では Bridge の地図
  (スタッフの自宅住所のジオコーディング)を使わない(住所だけを保存する)。
- terraform: `MIRROR_TO_GOOGLE_SHEETS` を API だけでなくワーカーにも渡す(今まではワーカーに渡っておらず、ミラーを有効にしても
  ワーカーが送らずに完了にしていた)。
- 報告の索引 `care_records (tenant_id, customer_id, occurred_at, id)` 等の降順の列を `DESC NULLS FIRST` にする(`ORDER BY … DESC`
  の並びに索引をそのまま使えるように)。
- GAS版と並べて撮る画面の見比べ(`tools/gas-preview`、`pnpm preview:*`)をやめ、実際の API・DB での通し確認を `tools/e2e`(`pnpm e2e`)に
  切り出す。通し確認に管理タブ(スタッフ・AIプロンプト・操作ログ)と、VAPID が無いときに「通知」欄が出ないことの確認を足す。
  画面の文言・振る舞いはこのアプリのコードが正で、GAS版は業務ロジック・計算結果の基準(gasParity のテスト)。

### 資料

- `doc/07_インフラ・運用.md` 3.4 に、再設定メールを Google Workspace の SMTP リレーで送る手順を追加(送信専用のユーザー
  `system@cutest.biz` でログインし、送信元は `noreply@cutest.biz`。アプリパスワード・リレーの設定・SPF / DKIM / DMARC・確かめ方)。
  8.3 に `smtp-pass` の替え方、`infra/gcp/terraform.tfvars.example` の `smtp` をリレーの例にした。
- `doc/11_GAS版との機能比較.md`: GAS版でできたこと全てと新アプリの判定(同等・改善・変更・GAS版のみと理由)、上位互換の状況、
  切替の日の運用に残っていること。
- キューテスト様向けのご説明資料(`doc/partner/`)を、スマホへの通知・管理者の画面・シートは見るだけの写しになることに合わせて
  更新(23枚)。画面の見比べの記述を外す。

## [Ver. 1.0.0-baseline] - 2026-09-26

GAS版 `gas-childcare-visit-app` と同じ画面・同じ結果を持つ katahimo-app の最初の版(ベースライン)。今後の変更はこの版を起点に記録する。
設計は `doc/`(索引 `doc/README.md`)。

### 機能(GAS版と同じ画面・同じ結果)

- ログイン・パスワード再設定/変更・設定(文字の大きさ・管理者の詳細設定: Gemini・Google Chat)。
- 今日/明日の予定とルート(Google Calendar + Maps Routes / Geocoding を直接呼ぶ。GAS Bridge も選べる)。
- お客様の一覧・お客様の情報・これまでの記録。
- 日報・事故報告・ヒヤリハット(AI の下書き)、訪問終わりました、領収書(読み取り・重複の確認・お客様の指定なし)。
- 出勤簿(週/日の表示・修正・月ロック・カレンダーとの見比べと取り込み・まとめて取り込む・今月のまとめ)。
- GAS版のコードを動かして出力の一致を確かめるテスト(出勤簿の計算・カレンダーの反映・予定の分類とルート)と、GAS版と並べて撮る
  見比べ(124場面、差分 0.05% 以下)・実際の API での通し確認。GAS版と意図的に変えた点(他人の日報は上書きできない・秘密値は
  伏せ字だけを返す 等)は `doc/02_機能仕様.md` 11章。

### 基盤

- PostgreSQL(Cloud SQL 17)を正データにし、マイグレーションは `0000_baseline.sql`(drizzle-kit)と `0001_baseline_custom.sql`(手書き)の2本。
  テナント分離は `tenant_id` + FORCE RLS + 複合外部キー、ロールは用途ごと(owner / migrator / app / worker / readonly)。
- 保存データは CMEK(Cloud SQL のディスク・バックアップと領収書バケットを、このアプリ専用の Cloud KMS の鍵で暗号化)と、RLS・最小権限・
  監査ログ・回数制限で守る。テナントの秘密値(Gemini の API キー・Google Chat の Webhook URL)は Cloud KMS で封をして保存する(SecretBox)。
- 全ての DB の読み書きを Unit of Work 越しに、書き込みと outbox を同じトランザクションに。ワーカーが GAS Bridge(Ver. 1.1.38 以降)への
  ミラーと再設定メールを送る。夜間のカレンダー反映(22:00)・顧客CSV の取込(03:00)・保守(04:00)のジョブ。
- Cloud Run(API + Web 画面 / ワーカー / ジョブ)・Cloud SQL・Secret Manager・Cloud KMS(CMEK・自動ローテーション)・GCS の Terraform、Cloud Build、GitHub Actions の CI。

### 資料・運用のコマンド

- 設計資料 `doc/01`〜`doc/10` と索引 `doc/README.md`(コードに合わせた詳細設計)。`doc/03_付録_テーブル定義.md` は DB から作る(`pnpm db:doc`)。資料のリンクの確認は `pnpm docs:check`。
- テナントと最初の管理者を作る運用スクリプト `pnpm tenant:create`。
- ルートの `package.json` から運用コマンド(`tenant:create`・`import:*`・`outbox:once`・`job:*`・`preview:*`・`db:doc`)を呼べる。取込スクリプトの相対パスはコマンドを打ったフォルダから解決する。
- 全パッケージの版は `1.0.0-baseline`(設定の画面の「Ver.」に出る)。
