# My Castle Album — 運用手順書

## 前提条件

| ツール | バージョン | インストール確認 |
|---|---|---|
| AWS CLI v2 | 最新 | `aws --version` |
| Terraform | ~> 1.10 | `terraform --version` |
| pnpm | 11.29.1 以上（`package.json` の `packageManager` で固定） | `pnpm --version` |
| GitHub CLI | 最新 | `gh --version` |
| Node.js | 24 以上 | `node --version` |

### AWS 認証

IAM Identity Center（SSO）で認証する。Terraform 実行前に毎回ログインする。

```powershell
aws sso login --profile msntts-sso-admin
```

PS1 スクリプトは内部で `aws sso get-role-credentials` を呼び出して認証情報を環境変数に展開するため、ログイン後は追加操作不要。

### コマンドの実行場所

すべてのコマンドは `packages/infra/` ディレクトリで実行する。

---

## コマンドリファレンス

| 操作 | Makefile (Git Bash) | PowerShell |
|---|---|---|
| State バックエンド初期化 | `make init-backend` | `.\scripts\init-backend.ps1` |
| Lambda ビルド | `make lambda-build` | `cd lambda; pnpm install --frozen-lockfile; pnpm build` |
| terraform init | `make tf-init` | `terraform init` |
| terraform plan | `make tf-plan ALERT_EMAIL=x` | `.\scripts\tf-plan.ps1 -AlertEmail x` |
| terraform apply | `make tf-apply` | `terraform apply -input=false tfplan` |
| GitHub OIDC ロール import | `make tf-import-cicd` | `.\scripts\import-cicd.ps1` |
| GitHub Secrets 設定 | `make set-secrets ALERT_EMAIL=x` | `.\scripts\set-secrets.ps1 -AlertEmail x` |
| 管理者ユーザー作成 | `make create-admin USERNAME=x PASSWORD=y` | `.\scripts\create-admin.ps1 -Username x -Password y` |
| MFA TOTP 登録 | `make setup-mfa USERNAME=x` | `.\scripts\setup-mfa.ps1 -Username x` |
| フロントエンド手動デプロイ | `make deploy-frontend` | `.\scripts\deploy-frontend.ps1` |
| 全リソース廃棄（⚠️ 今は実行しない。[廃棄手順](#廃棄手順) を参照） | `make destroy` | `.\scripts\destroy.ps1` |
| State バックエンド削除 | `make destroy-backend` | `.\scripts\destroy-backend.ps1` |
| GitHub Secrets 削除 | `make delete-secrets` | `.\scripts\delete-secrets.ps1` |

---

## 初回構築手順

### Step 1: Terraform State バックエンド作成

S3 バックエンドを使う Terraform 自体は Terraform で管理できないため、ここだけ手動で作成する。

```
make init-backend  /  .\scripts\init-backend.ps1
```

### Step 2: Lambda ビルド

```
make lambda-build
```

### Step 3: Terraform 初回 apply（1回目）

> **先に MFA を任意にする**: `packages/infra/modules/auth/main.tf` の `mfa_configuration` は、運用中の設定の `"ON"`（必須）になっている。新しく構築するときは、apply の前に `"OPTIONAL"` に変える。`"ON"` のままだと、TOTP の登録に要るサインインができず、Step 8 で止まる。登録後に `"ON"` へ戻す。

`frontend_origin` はこの時点では CloudFront ドメインが未確定のため、スクリプトが自動でプレースホルダーを使用する。

```
make tf-init
```

> **通知先のメールを必ず渡す**: このあとの `tf-plan` は、省くと見本のアドレス（`your@email.com`）を通知先にする。運用中に省いて apply すると、障害の通知が届かなくなる。
>
> - Makefile: `make tf-plan ALERT_EMAIL=<メールアドレス>`
> - PowerShell: `.\scripts\tf-plan.ps1 -AlertEmail <メールアドレス>`
>
> 初めて登録したときは、AWS から届く確認メールのリンクを押すまで通知は届かない。

GitHub OIDC プロバイダーまたは IAM ロール (`github-actions-terraform` / `github-actions-deploy`) がアカウントに既存の場合は、plan 前に import して State に取り込む:

```
make tf-import-cicd  /  .\scripts\import-cicd.ps1
```

```
make tf-plan ALERT_EMAIL=<メールアドレス>
make tf-apply
```

### Step 4: CloudFront ドメインを取得して再 apply

```
terraform output cloudfront_domain
make tf-plan ALERT_EMAIL=<メールアドレス>
make tf-apply
```

### Step 5: 管理者ユーザー作成（Cognito）

`PASSWORD` は 12 文字以上・大文字小文字・数字・記号を混在させること（Cognito の設定）。16 文字以上を推奨する。

```
make create-admin USERNAME=your@email.com PASSWORD=xxxxxx
```

内部で `admin-create-user` → `admin-set-user-password --permanent` の順に実行される。
フロントエンドが Cognito の `NEW_PASSWORD_REQUIRED` チャレンジに未対応のため、恒久パスワードへの昇格が必須。

### Step 6: GitHub Secrets 設定

```
make set-secrets ALERT_EMAIL=<メールアドレス>  /  .\scripts\set-secrets.ps1 -AlertEmail <メールアドレス>
```

`TF_VAR_ALERT_EMAIL` は `Makefile` の `ALERT_EMAIL` 変数または `set-secrets.ps1` の `-AlertEmail` 引数で指定する。省くと見本のアドレスが登録され、自動の反映でも通知先がそのアドレスになる。

### Step 7: 初回デプロイ

```
git push -u origin main
gh run list --limit 5
gh run watch
```

### Step 8: 管理者としてサインインする

デプロイ完了後、CloudFront URL をブラウザで開く。

```
terraform output cloudfront_domain
```

1. 画面左上の **「管理モードへ」** ボタンをクリック
2. Step 5 で指定したメールアドレスとパスワードでサインイン

> **注意**: 初回構築では Step 3 で MFA を任意にしているため、必須に戻すまでパスワードのみでサインイン可能な状態になる。この期間中はサイトを外部公開しないこと。
>
> MFA 設定手順（アプリに TOTP 登録 UI がないため AWS CLI で実施する）:
>
> **手順 1: TOTP デバイスを登録する**
>
> ```
> make setup-mfa USERNAME=<メールアドレス>
> ```
> PowerShell: `.\scripts\setup-mfa.ps1 -Username <メールアドレス>`
>
> パスワードは実行時に対話入力を求められる（シェル履歴に残さないため）。
>
> 実行すると SecretCode が表示されるので、Google Authenticator の「セットアップキーを入力」で登録する。
> 表示された 6 桁コードをプロンプトに入力すると登録が確定する。
>
> **手順 2: `packages/infra/modules/auth/main.tf` の `mfa_configuration` を、Step 3 で変えた `"OPTIONAL"` から `"ON"` に戻す**
>
> **手順 3: `make tf-plan ALERT_EMAIL=<メールアドレス> && make tf-apply` を再実行 → MFA 必須化**

---

## 通常の運用

### コードを変更してデプロイ

```
git add .
git commit -m "変更内容"
git push
```

GitHub Actions が自動で以下を実行:
- 全ブランチの push → CI
- `main` への push で `packages/frontend/**` か `packages/shared/**` が変更 → CD Frontend（S3 sync + CloudFront invalidation）
- `main` への push で `packages/infra/**` が変更 → CD Infra（terraform plan + apply）

> CD は CI の結果を待たずに、同時に動く。`main` に入れる前に、CI が通っていることを確かめる。

### Terraform を手動で apply する（緊急時）

```
make tf-plan ALERT_EMAIL=<メールアドレス> && make tf-apply
```

### フロントエンドを手動でデプロイする（緊急時）

```
make deploy-frontend  /  .\scripts\deploy-frontend.ps1
```

---

## 廃棄手順

> 完全削除。元に戻せない操作を含む。CloudFront の無効化には 15〜30 分かかる場合がある。

### Step 1-2: リソース削除

> ⚠️ **今のスクリプト（`make destroy` / `.\scripts\destroy.ps1`）は実行しない。** 写真と画面のファイルを先にすべて削除し、そのあとの `terraform destroy` は削除防止の設定で止まる。リソースは残ったまま、写真が失われる。PowerShell 版は、止まったあとも続けて Cognito の管理者ユーザーまで削除する。

廃棄するときは、先にスクリプトと設定を次のように直す（直したあとの手順は未検証）。

1. 残したい写真を、別の場所に保存する
2. `packages/infra/modules/storage/main.tf` の DynamoDB テーブルと S3 バケット2つから `prevent_destroy = true` を外し、テーブルの `deletion_protection_enabled` を `false` にして apply する
3. SPA バケットはバージョニングが有効なので、古いバージョンも含めて空にする（`aws s3 rm` では残る）
4. `terraform plan -destroy` が最後まで通ることを確かめてから、写真の削除と `terraform destroy` を行う

Cognito User Pool にも `prevent_destroy = true` があるが、こちらはスクリプトが State から除外し、最後に AWS CLI で削除する。

### Step 3: Terraform State バックエンドを削除

Step 1-2 がすべて終わってから行う。先に消すと、残ったリソースを Terraform で管理できなくなる。

```
make destroy-backend  /  .\scripts\destroy-backend.ps1
```

### Step 4: GitHub Secrets 削除

```
make delete-secrets  /  .\scripts\delete-secrets.ps1
```
