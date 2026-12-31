# My Castle Album

訪れた日本のお城を地図上のピンで管理し、写真を閲覧・アップロードできるアルバムサイト。

## 技術スタック

| カテゴリ | 技術 |
|---------|------|
| フロントエンド | React 19 + TypeScript + Vite |
| 地図 | Leaflet.js + OpenStreetMap（APIキー不要） |
| 城検索 | Nominatim（OSM ジオコーディング） |
| モノレポ | pnpm workspaces |
| バックエンド | AWS Lambda + API Gateway HTTP API |
| ストレージ | DynamoDB（シングルテーブル）+ S3 |
| 認証 | Amazon Cognito（SRP + TOTP MFA） |
| CDN | CloudFront |
| IaC | Terraform |
| CI/CD | GitHub Actions (OIDC) |

## パッケージ構成

```
packages/
  frontend/   # React SPA (Vite)
  shared/     # 共有型定義の置き場（まだ中身はない）
  infra/      # Terraform + Lambda ソース
```

---

## ローカル開発環境のセットアップ

### 前提条件

- Node.js 24 以上
- pnpm 11.29.1 以上（`package.json` の `packageManager` で固定）

```bash
# pnpm が未インストールの場合
npm install -g pnpm
```

### 手順

```bash
# 1. リポジトリをクローン
git clone https://github.com/msntts/my-castle-album.git
cd my-castle-album

# 2. 依存関係をインストール
pnpm install

# 3. 開発サーバーを起動（ローカルストレージモード）
pnpm dev
```

ブラウザで `http://localhost:5173` を開く。

ローカル開発では AWS 不要。データは `localStorage` に保存される。

---

## 環境変数

`.env.local` はデフォルトで `.gitignore` 対象のため自動的に AWS モードが OFF になる（`VITE_USE_AWS` 未設定 = `false` 扱い）。

AWS バックエンドを使って開発したい場合は `packages/frontend/.env.local` を作成する：

```bash
# packages/frontend/.env.local
VITE_USE_AWS=true
VITE_API_BASE_URL=https://xxxx.execute-api.ap-northeast-1.amazonaws.com
VITE_COGNITO_USER_POOL_ID=ap-northeast-1_XXXXXXXXX
VITE_COGNITO_CLIENT_ID=XXXXXXXXXXXXXXXXXXXXXXXXXX
VITE_CLOUDFRONT_DOMAIN=https://dXXXXXXXXXXXX.cloudfront.net
```

値の形式は `packages/frontend/.env.production.example` を参照。

---

## 開発コマンド

```bash
# 開発サーバー起動
pnpm dev

# 本番ビルド
pnpm build

# 型チェック（全パッケージ）
pnpm typecheck

# リント（今あるのは frontend だけ）
pnpm lint

# テスト（frontend）
pnpm -F frontend test
```

パッケージ個別に実行する場合：

```bash
pnpm -F frontend dev
pnpm -F frontend typecheck
pnpm -F frontend lint
```

---

## AWS インフラのセットアップ（本番環境）

### 前提条件

- AWS CLI（設定済み）
- Terraform 1.10 以上（2.0 未満）

```bash
aws configure          # または aws sso login
aws sts get-caller-identity  # 疎通確認
terraform -version
```

### デプロイ

初回は、state の保存先の作成、Lambda のビルド、`terraform apply` を決まった順に行う。手順は [`docs/ops.md` の「初回構築手順」](./docs/ops.md#初回構築手順) に従う。

構築後は、`main` への push で自動的に反映される。

`terraform output` で API URL・Cognito ID・CloudFront ドメインを確認し、`.env.production` に設定する。

### Cognito 管理者ユーザーの作成

アプリには、仮パスワードの変更と TOTP（認証アプリ）の登録の画面がない。どちらも `docs/ops.md` の [Step 5](./docs/ops.md#step-5-管理者ユーザー作成cognito) と [Step 8](./docs/ops.md#step-8-管理者としてサインインする) に従い、コマンドで行う。

---

## CI/CD

GitHub Actions で以下のワークフローが動作する：

| ワークフロー | トリガー | 内容 |
|------------|---------|------|
| `ci.yml` | 全ブランチ push / PR | lint・typecheck・build |
| `cd-infra.yml` | main push（`packages/infra/**`） | terraform plan + apply |
| `cd-frontend.yml` | main push（`packages/frontend/**`、`packages/shared/**`） | S3 sync + CloudFront キャッシュ無効化 |

CD は CI の結果を待たずに動く。`main` に入れる前に、CI が通っていることを確かめる。

GitHub Secrets に以下を登録する（詳細: `docs/aws-architecture.md`）：

- `AWS_TERRAFORM_ROLE_ARN`
- `AWS_DEPLOY_ROLE_ARN`
- `TF_VAR_ALERT_EMAIL`
- `VITE_API_BASE_URL`
- `VITE_COGNITO_USER_POOL_ID`
- `VITE_COGNITO_CLIENT_ID`
- `VITE_CLOUDFRONT_DOMAIN`
- `SPA_BUCKET_NAME`
- `CLOUDFRONT_DISTRIBUTION_ID`

---

## ドキュメント

- [`PLAN.md`](./PLAN.md) — フェーズ概要と実装計画
- [`docs/aws-architecture.md`](./docs/aws-architecture.md) — AWS アーキテクチャ詳細設計
- [`docs/ops.md`](./docs/ops.md) — 構築・運用・廃棄の手順
