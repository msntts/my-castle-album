# AWS アーキテクチャ設計 — My Castle Album

## アーキテクチャ図

```mermaid
graph TB
    subgraph Browser["ブラウザ"]
        SPA["React SPA<br/>(Vite build)"]
    end

    subgraph AWS["AWS"]
        subgraph CDN["CloudFront"]
            CF_STATIC["静的ファイル配信<br/>（SPA）"]
            CF_IMG["画像配信<br/>（S3 OAC）"]
        end

        subgraph Auth["Cognito"]
            UP["User Pool<br/>(管理者1名・招待制)"]
        end

        subgraph API["API Layer"]
            APIGW["API Gateway HTTP API<br/>($1/百万リクエスト)"]
            L_CASTLE["Lambda castles-handler<br/>ARM64 / 128MB"]
            L_PHOTO["Lambda photos-handler<br/>ARM64 / 128MB"]
        end

        subgraph Batch["定期実行"]
            SCH["EventBridge Scheduler<br/>週1回"]
            L_CLEAN["Lambda cleanup-handler<br/>ARM64 / 128MB"]
        end

        subgraph Storage["Storage"]
            DDB["DynamoDB MyCastleAlbum<br/>PAY_PER_REQUEST<br/>シングルテーブル設計"]
            S3["S3 photos bucket<br/>BlockPublicAccess=ALL"]
        end
    end

    SPA -->|"GET /castles（認証不要）"| APIGW
    SPA -->|"POST/PUT/DELETE（JWT必須）"| APIGW
    SPA -->|"SRP認証"| UP
    UP -->|"JWT検証（JWKS）"| APIGW
    APIGW --> L_CASTLE
    APIGW --> L_PHOTO
    L_CASTLE <-->|"CRUD"| DDB
    L_PHOTO <-->|"メタデータ CRUD"| DDB
    L_PHOTO -->|"Presigned URL発行"| S3
    SPA -->|"PUT 画像バイナリ（Presigned URL直接）"| S3
    SCH --> L_CLEAN
    L_CLEAN -->|"持ち主のない写真を削除"| DDB
    L_CLEAN -->|"持ち主のない画像を削除"| S3
    S3 <-->|"OAC"| CF_IMG
    SPA -->|"GET 画像"| CF_IMG
```

---

## Phase 8: AWS基盤 (Terraform・DynamoDB・S3・CloudFront)

### 8-0: Terraform デプロイ前提条件

以下を準備する。

**1. AWS アカウント・CLI 設定**
```bash
aws configure  # または aws sso login
aws sts get-caller-identity  # 疎通確認
```

**2. Terraform インストール（1.10 以上、2.0 未満）**
```bash
terraform -version
```

**3. State バックエンド（S3）**

state は S3 バケット `my-castle-album-tfstate` に置き、ロックも S3 の機能（`use_lockfile = true`）で行う。ロック用の DynamoDB テーブルは使わない。設定の実物は [`packages/infra/main.tf`](../packages/infra/main.tf)。

**4. 構築とデプロイ**

初回構築の手順は [`docs/ops.md`](./ops.md#初回構築手順) に従う。構築後のデプロイは次のとおり。

| 方式 | 用途 | Credential 管理 |
|------|------|----------------|
| CI/CD（GitHub Actions） | 通常はこちら。`main` への push で動く | OIDC による一時クレデンシャル（アクセスキー不要） |
| ローカル手動デプロイ | 初回構築、緊急時、デプロイ用ロール自体の変更 | IAM Identity Center（SSO）など |

---

### 8-1: packages/infra パッケージ構成

```
packages/infra/
  main.tf              ← provider + backend 設定
  variables.tf         ← 変数定義
  outputs.tf           ← 出力値（API URL・Cognito ID 等）
  terraform.tfvars.example  ← 変数サンプル（gitignore 対象外）
  modules/
    storage/           ← DynamoDB + S3 + CloudFront
      main.tf
      variables.tf
      outputs.tf
    api/               ← Lambda + API Gateway HTTP API
      main.tf
      variables.tf
      outputs.tf
    auth/              ← Cognito User Pool
      main.tf
      variables.tf
      outputs.tf
    cicd/              ← GitHub Actions 用の OIDC と IAM ロール
      main.tf
      variables.tf
      outputs.tf
  lambda/              ← Lambda ソースコード（TypeScript + esbuild でバンドル）
    castles/
      handler.ts
    photos/
      handler.ts
    cleanup/
      handler.ts
    shared/            ← 共通処理（認証・応答・AWS クライアント）
  scripts/             ← 運用スクリプト（PowerShell）
  Makefile             ← 運用コマンド（Git Bash）
```

**`main.tf` の provider 設定:**
```hcl
terraform {
  required_version = "~> 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = "ap-northeast-1"
}
```

**.gitignore に追記:**
```
packages/infra/.terraform/
packages/infra/terraform.tfstate
packages/infra/terraform.tfstate.backup
packages/infra/*.tfvars
# .terraform.lock.hcl はコミット対象（provider バージョン固定・サプライチェーン攻撃防止）
```

（`terraform.tfvars.example` と `.terraform.lock.hcl` はコミット対象。実値を書いた `terraform.tfvars` は gitignore）

### 8-2: DynamoDB テーブル設計

**テーブル名: `MyCastleAlbum`（シングルテーブル設計）**

| 属性 | 型 | 説明 |
|------|-----|------|
| `PK` | String (Partition Key) | `CASTLE#{castleId}` |
| `SK` | String (Sort Key) | `METADATA` または `PHOTO#{photoId}` |
| `name` | String | 城名（Castle行のみ） |
| `latitude` | Number | 緯度（Castle行のみ） |
| `longitude` | Number | 経度（Castle行のみ） |
| `thumbnailPhotoId` | String | ピンに出す写真の photoId（Castle行のみ、任意） |
| `caption` | String | 写真説明（Photo行のみ、任意） |
| `GSI1PK` | String | `ALL_CASTLES`（findAll用） |
| `GSI1SK` | String | `CASTLE#{castleId}` |

**アクセスパターン:**

| アクセスパターン | 操作 |
|----------------|------|
| 全城一覧取得 | GSI2: `GSI1PK = ALL_CASTLES` |
| 城1件取得（写真込み） | Query: `PK = CASTLE#{id}` |
| 城保存（新規/更新） | PutItem: `PK=CASTLE#{id}, SK=METADATA` |
| 城削除（写真も一括） | Query で写真一覧取得 → BatchWriteItem で25件ずつ分割削除（TransactWrite は25オペ上限のため不使用）。補償処理: 分割途中でエラーが出た場合は再実行で冪等になるよう DeleteItem を繰り返す。Castle METADATA のない孤立 PHOTO レコードは、週1回の `cleanup-handler` が削除する |
| 写真追加 | PutItem: `PK=CASTLE#{id}, SK=PHOTO#{photoId}` |
| 写真削除 | DeleteItem: `PK=CASTLE#{id}, SK=PHOTO#{photoId}` |

**Terraform HCL（`modules/storage/main.tf` 抜粋）:**
```hcl
resource "aws_dynamodb_table" "main" {
  name         = "MyCastleAlbum"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute { name = "PK";     type = "S" }
  attribute { name = "SK";     type = "S" }
  attribute { name = "GSI1PK"; type = "S" }
  attribute { name = "GSI1SK"; type = "S" }

  global_secondary_index {
    name            = "GSI1"
    projection_type = "INCLUDE"
    non_key_attributes = ["name", "latitude", "longitude"]  # 旧・城一覧用。GSI2 の本番確認後に削除する
    key_schema {
      attribute_name = "GSI1PK"
      key_type       = "HASH"
    }
    key_schema {
      attribute_name = "GSI1SK"
      key_type       = "RANGE"
    }
  }

  global_secondary_index {
    name            = "GSI2"
    projection_type = "INCLUDE"
    # 一覧 API（listCastles）が返す属性だけを射影する。photos は PHOTO#{photoId} 行にあるため不要
    non_key_attributes = ["name", "latitude", "longitude", "thumbnailPhotoId"]
    # GSI1 とキー属性を共用（既存データの書き換えが不要）
    key_schema {
      attribute_name = "GSI1PK"
      key_type       = "HASH"
    }
    key_schema {
      attribute_name = "GSI1SK"
      key_type       = "RANGE"
    }
  }

  lifecycle { prevent_destroy = true }
}
```

**一覧に返す属性を増やすとき（GSI の射影の変更）:**

作成済みの GSI の射影は変更できない。Terraform で `non_key_attributes` を書き換えると、テーブルは残るが、GSI が削除→再作成され、その間は `GET /castles` が失敗する。新しい GSI を足して切り替える。

1. 新しい射影の GSI を追加し、`listCastles` の `IndexName` を切り替える（同じ apply でよい。Lambda はテーブルに依存するので、GSI が ACTIVE になってから更新される）
2. plan で、テーブルが `update in-place`、`0 to destroy` であることを確認して適用する
3. 本番で一覧を確認してから、別の変更で古い GSI を削除する（1回の UpdateTable で作成・削除できる GSI は1つ）

切り替え後に戻すときは `IndexName` だけを戻す。GSI の追加まで同時に取り消すと、Lambda の更新より先に GSI が消えて一覧が失敗する。

### 8-3: S3 バケット設計

**バケット名: `my-castle-album-photos-{accountId}-{region}`**
- `BlockPublicAccess` 全項目 BLOCK
- S3マネージド暗号化
- CORS: PUT/GET を本番ドメインからのみ許可（ワイルドカード禁止）

**オブジェクトキー命名規則:**
```
photos/{castleId}/{photoId}
```

`photoId` は、ファイル名を URL エンコードしたもの（ファイル名がなければ ULID）。拡張子は足さない。

**同じ城に同じ名前の写真を追加すると、前の写真を置き換える。これは意図した動き。**
- 写真を足したフォルダーを丸ごと入れ直しても、二重に並ばない
- 切り抜いて同じ名前で保存し直した写真は、新しいほうだけが残る。前と後の両方を残すと、見分けて消す手間が増える
- 前の写真は戻せない。同じ城に、別の写真を同じ名前で入れたときも置き換わる

**Terraform HCL（`modules/storage/main.tf` 抜粋）:**
```hcl
resource "aws_s3_bucket" "photos" {
  bucket = "my-castle-album-photos-${data.aws_caller_identity.current.account_id}-${var.region}"
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_public_access_block" "photos" {
  bucket                  = aws_s3_bucket.photos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_cors_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  cors_rule {
    allowed_methods = ["GET", "PUT"]
    allowed_origins = [var.frontend_origin]  # 本番ドメインのみ
    allowed_headers = ["Content-Type", "x-amz-*", "Authorization"]  # 最小権限
    max_age_seconds = 3000
  }
}
```

### 8-3b: SPA 静的ホスティング用 S3

アーキテクチャ図の `CF_STATIC` に対応。写真バケットとは別バケットで管理する。

```hcl
resource "aws_s3_bucket" "spa" {
  bucket = "my-castle-album-spa-${data.aws_caller_identity.current.account_id}"
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_public_access_block" "spa" {
  bucket                  = aws_s3_bucket.spa.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "spa" {
  bucket = aws_s3_bucket.spa.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_versioning" "spa" {
  bucket = aws_s3_bucket.spa.id
  versioning_configuration { status = "Enabled" }
  # デプロイ失敗時（壊れた JS/CSS が配信された場合）に旧バージョンへ即時ロールバックできる
}

resource "aws_s3_bucket_lifecycle_configuration" "spa" {
  bucket = aws_s3_bucket.spa.id
  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    noncurrent_version_expiration { noncurrent_days = 30 }
    # 古いデプロイバージョンを 30 日で自動削除してストレージ増加を防ぐ
  }
}
```

CloudFront ディストリビューションは 8-4 で写真バケットと同じく OAC で接続する（ディストリビューション 1 つに複数オリジンを設定してコスト節約）。

### 8-4: CloudFront ディストリビューション

- OAC（Origin Access Control）でS3に接続（OAIは非推奨のため不使用）
- `redirect-to-https` 強制
- `PriceClass_200`（アジア・北米・欧州含む）
- S3バケットポリシーは CloudFront の SourceArn で絞る
- 写真（`/photos/*`）は、同じ URL のまま置き換わるので、古いものを出し続けないようにする
  - CloudFront: `default_ttl = 0`。配信のたびに S3 へ更新の有無を確かめる
  - ブラウザー: `Cache-Control: no-cache` を付ける。表示のたびに確かめ、変わっていなければ 304 で済む
  - 追加・置き換えをした画面: URL に `?v=` を付け、表示済みの古い写真を使わせない（`AwsImageStorage.ts`）

実物: [`packages/infra/modules/storage/main.tf`](../packages/infra/modules/storage/main.tf)（設定の細かい中身はこちらが正。ここには写さない）

1つのディストリビューションで、SPA と写真の両方を配信する。

| パス | 配信元 | 備考 |
|------|--------|------|
| 既定 | SPA バケット | S3 が 403・404 を返したら `index.html` を返す（SPA のルーティング用） |
| `/photos/*` | 写真バケット | |

---

## Phase 9: バックエンドAPI (Lambda・API Gateway)

### API エンドポイント一覧

| メソッド | パス | 認証 | 説明 |
|---------|------|------|------|
| GET | `/castles` | 不要 | 全城一覧取得（photos は含まない。ピンに出す `thumbnailPhotoId` を含む） |
| GET | `/castles/{castleId}` | 不要 | 城1件取得（photos含む） |
| POST | `/castles` | JWT必須 | 城追加 |
| PUT | `/castles/{castleId}` | JWT必須 | 城更新 |
| DELETE | `/castles/{castleId}` | JWT必須 | 城削除（写真も連動削除） |
| POST | `/castles/{castleId}/photos` | JWT必須 | 写真メタデータ登録 + Presigned URL発行 |
| DELETE | `/castles/{castleId}/photos/{photoId}` | JWT必須 | 写真削除（S3 + DynamoDB） |

### Lambda 構成
- `castles-handler`: Castle CRUD
- `photos-handler`: Photo管理 + Presigned URL発行
- `cleanup-handler`: 週1回（日曜 2 時台、日本時間）、持ち主のない写真レコードと画像を削除（EventBridge Scheduler から起動）
- Runtime: Node.js 24.x / ARM64 (Graviton2・20%コスト削減) / **128MB** / タイムアウト10秒（`cleanup-handler` は300秒）
  - 256MB は過剰スペック。DynamoDB CRUD + Presigned URL 発行は 128MB で動作。無料枠終了後にコストが 2 倍になるため最小から始める
  - ⚠️ 本番投入前に SAM CLI または Lambda コンソールの `--memory-size 128` でスモークテストを実施し OOM が出ないことを確認する。OOM は CloudWatch Logs の `Runtime.OutOfMemory` エラー、または Lambda Insights の `memory_utilization` で検知可能。実測で不足する場合は 256MB に戻す

### 画像アップロードフロー（Presigned URL）

```
フロントエンド                Lambda                S3
    |                          |                     |
    |-- POST /photos --------->|                     |
    |   { contentType, fileName }                    |
    |                          |-- getSignedUrl ----->|
    |                          |<- presignedUrl ------|
    |<- { photoId, presignedUrl, imageUrl } ----------|
    |                          |                     |
    |-- PUT presignedUrl (画像バイナリ) ------------>|
    |<- 200 OK ----------------------------------------|
```

1. Lambda がファイル名から `photoId` を決める（8-3 参照）
2. S3 Presigned PUT URL を生成（有効期限5分）
3. DynamoDB に Photo メタデータを保存（URL の生成に失敗したとき、画像のない行を残さないため、この順にする）
4. フロントエンドが Presigned URL へ直接 PUT（Lambda・API Gateway を経由しない）

### IAM最小権限ロール

| ロール | 許可アクション | リソース |
|--------|---------------|---------|
| castles-handler | `dynamodb:GetItem`, `PutItem`, `DeleteItem`, `BatchWriteItem`, `Query` | MyCastleAlbum テーブルと索引のみ |
| photos-handler | `dynamodb:GetItem`, `PutItem`, `DeleteItem`, `Query` + `s3:PutObject`, `s3:DeleteObject` | MyCastleAlbum テーブルと索引、写真バケットの `photos/*` のみ |
| cleanup-handler | `dynamodb:Scan`, `BatchWriteItem` + `s3:ListBucket`, `s3:DeleteObject` | MyCastleAlbum テーブル、写真バケットの `photos/*` のみ |
| CloudFront OAC | `s3:GetObject` | バケット全体（読み取りのみ） |

各 Lambda に追加付与するのは `AWSLambdaBasicExecutionRole`（CloudWatch Logs）のみ。VPCアクセスは不要。

**CloudWatch Logs 保持期間（Terraform・`modules/api/main.tf`）:**
```hcl
resource "aws_cloudwatch_log_group" "castles" {
  name              = "/aws/lambda/${aws_lambda_function.castles.function_name}"
  retention_in_days = 30  # デフォルト無期限は NG。CIS Benchmark 推奨 30 日（最低ライン）
  # TODO(Phase 10): Cognito 認証導入後は JWT・ユーザー識別子がログに混入するため
  #   kms_key_id を設定して KMS 暗号化 + 保持期間 90 日への延長を検討する
}

resource "aws_cloudwatch_log_group" "photos" {
  name              = "/aws/lambda/${aws_lambda_function.photos.function_name}"
  retention_in_days = 30
}
```

> **既存環境への適用時の注意**: Lambda が先に実行されてロググループが自動生成済みの場合、terraform apply が `ResourceAlreadyExistsException` で失敗する。その場合は事前に import する:
> ```bash
> terraform import module.api.aws_cloudwatch_log_group.castles /aws/lambda/my-castle-album-castles-handler
> terraform import module.api.aws_cloudwatch_log_group.photos  /aws/lambda/my-castle-album-photos-handler
> terraform import module.api.aws_cloudwatch_log_group.cleanup /aws/lambda/my-castle-album-cleanup-handler
> ```

---

## Phase 10: 認証 (Cognito)

### Cognito User Pool 構成

| 設定項目 | 値 | 理由 |
|---------|-----|------|
| `selfSignUpEnabled` | false | 招待制・サイト所有者1名のみ |
| 認証フロー | SRP (`userSrpAuth`) | 平文パスワードを送信しない |
| `userPasswordAuth` | false | 平文認証を明示的に無効化 |
| MFA | TOTP Required | 管理者1名のみのため全員強制。**移行手順: ① 管理者アカウント作成 → ② TOTP アプリで設定完了 → ③ `mfa_configuration = "ON"` で `terraform apply`。手順②③を逆にするとサインインが即ブロックされる。ロールバック: ブロックされた場合は AWS Console から Cognito User Pool の MFA 設定を Optional に一時戻し、TOTP 設定後に再度 `terraform apply`** |
| パスワード | 12文字以上・大小英数記号必須 | |
| `generateSecret` | false | SPAはクライアントシークレット不要 |
| accessToken 有効期限 | 1時間 | |
| refreshToken 有効期限 | 30日 | |

### 認証フロー

1. ユーザーがメール・パスワードを入力
2. `amazon-cognito-identity-js` が Cognito へ SRP 認証
3. idToken・accessToken・refreshToken を取得する。ライブラリが3つとも **sessionStorage** に保存し、アプリは API 呼び出し用に accessToken をメモリにも持つ
4. 管理系APIリクエスト時に `Authorization: Bearer {accessToken}` を付与
5. API Gateway JWT Authorizer が Cognito JWKS で自動検証（Lambda内では検証不要）

- **accessToken を Bearer に使う**（idToken は身元証明用。API Gateway に渡すと email 等の PII がログに記録される）
- **トークンは localStorage ではなく sessionStorage に保存する**（localStorage はタブ跨ぎで永続するためセッション奪取リスクが高い。sessionStorage はタブ閉鎖で自動クリア）
- sessionStorage は同じページのスクリプトから読める。XSS が起きると3つとも盗まれうるので、メモリだけに持つ場合より守りは弱い

**Terraform HCL（`modules/auth/main.tf` 抜粋）:**
```hcl
resource "aws_cognito_user_pool" "main" {
  name                     = "MyCastleAlbumAdmins"
  username_attributes      = ["email"]

  admin_create_user_config { allow_admin_create_user_only = true }

  password_policy {
    minimum_length    = 12
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = true
  }

  mfa_configuration = "ON"  # TOTP Required
  software_token_mfa_configuration { enabled = true }

  lifecycle { prevent_destroy = true }
}

resource "aws_cognito_user_pool_client" "spa" {
  name         = "frontend-spa"
  user_pool_id = aws_cognito_user_pool.main.id

  explicit_auth_flows            = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  generate_secret                = false
  prevent_user_existence_errors  = "ENABLED"  # ユーザー列挙防止

  access_token_validity  = 60    # 分
  refresh_token_validity = 30    # 日
  id_token_validity      = 60    # 分

  token_validity_units {
    access_token  = "minutes"
    refresh_token = "days"
    id_token      = "minutes"
  }
}

# API Gateway HTTP API の JWT Authorizer（modules/api/main.tf）
resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  name             = "cognito-jwt"

  jwt_configuration {
    issuer   = "https://cognito-idp.${var.region}.amazonaws.com/${aws_cognito_user_pool.main.id}"
    audience = [aws_cognito_user_pool_client.spa.id]
  }
}
```

> **必須実装**: API Gateway HTTP API の JWT Authorizer は `token_use` クレームを強制できない。Lambda ハンドラーの先頭で以下を **必須チェック** とし、不一致時は即 401 を返すこと（Phase 9 タスク 9-5）。
> ```typescript
> const claims = event.requestContext.authorizer?.jwt?.claims;
> if (claims?.token_use !== 'access') {
>   return { statusCode: 401, body: 'Unauthorized' };
> }
> ```

### 管理モード

- 「管理モードへ」ボタンを押すと、未認証なら `LoginModal` を表示し、ログインに成功すると管理モードへ移る
- ログアウトボタンを管理モード中に表示

---

## Phase 11: フロントエンドAWS統合

### 追加ファイル

| ファイル | 説明 |
|---------|------|
| `src/infrastructure/aws/AwsCastleRepository.ts` | `CastleRepository` のAWS実装（fetch + JWT付与） |
| `src/infrastructure/aws/AwsImageStorage.ts` | `ImageStorage` のAWS実装（Presigned URL使用） |
| `src/infrastructure/aws/cognitoAuth.ts` | Cognito User Pool への接続（保存先は sessionStorage） |
| `src/infrastructure/backend/` | AWS とローカルの切り替え（`createBackend`） |
| `src/presentation/components/LoginModal.tsx` | ログインフォームモーダル |
| `src/presentation/hooks/useAuth.ts` | ログイン・MFA・ログアウトと、認証状態の管理 |

### 変更ファイル

| ファイル | 変更内容 |
|---------|---------|
| `src/App.tsx` | `useAuth` 統合・管理モードを認証に依存・`createBackend` の利用 |
| `src/presentation/components/PhotoGallery.tsx` | `imageStorage` を props 注入に変更（直接 `new` をやめる） |

### 環境変数切り替え

```
# packages/frontend/.env.local（開発・gitignore対象）
VITE_USE_AWS=false

# packages/frontend/.env.production（gitignore対象・値はCI環境変数から注入）
VITE_USE_AWS=true
VITE_API_BASE_URL=https://xxxx.execute-api.ap-northeast-1.amazonaws.com
VITE_COGNITO_USER_POOL_ID=ap-northeast-1_XXXXXXXXX
VITE_COGNITO_CLIENT_ID=XXXXXXXXXXXXXXXXXXXXXXXXXX
VITE_CLOUDFRONT_DOMAIN=https://dXXXXXXXXXXXX.cloudfront.net
```

**.gitignore に追記すること（Phase 11 開始前に必ず対応）:**
```
packages/frontend/.env.local
packages/frontend/.env.production
```

値のプレースホルダーを保持するため `.env.production.example` をリポジトリに含め、実際の値は CI/CD の環境変数（GitHub Actions Secrets 等）から `${{ secrets.XXX }}` で注入する。

切り替えは [`src/infrastructure/backend/index.ts`](../packages/frontend/src/infrastructure/backend/index.ts) の `createBackend` で行う。`VITE_USE_AWS` が `true` なら `AwsBackend`（API には accessToken を付ける）、そうでなければ `LocalBackend` を使う。

---

## コスト見積もり

個人サイト（月間数十〜数百PV想定）

| サービス | 月額コスト | 備考 |
|---------|-----------|------|
| DynamoDB | **$0** | PAY_PER_REQUEST・無料枠内（25GB / 200万req） |
| Lambda | **$0** | 無料枠内（100万req / 400,000 GB秒） |
| API Gateway HTTP API | **$0** | 無料枠内（100万req、12ヶ月） |
| S3 | **~$0.001** | 写真50枚（50MB）想定 |
| CloudFront | **$0** | 無料枠内（1TB転送、12ヶ月） |
| Cognito | **$0** | 50,000 MAU無料・管理者1名 |
| **合計** | **$0〜$0.003/月** | |

初年度後（無料枠終了）でも ~$0.10〜$0.20/月。目標の月$1未満を大幅に下回る。

### コスト最適化の選択理由

| 選択 | 代替案 | 理由 |
|------|--------|------|
| API Gateway **HTTP API** | REST API | $1/百万 vs $3.5/百万（71%安） |
| Lambda **ARM64 128MB** | x86_64 256MB | ARM64で20%安価 + メモリ半減で追加50%削減 |
| DynamoDB **PAY_PER_REQUEST** | PROVISIONED | デフォルト PROVISIONED は月$0.56〜0.65 の固定費が発生するため必ず明示 |
| **Cognito** | Auth0 / Firebase Auth | 50,000 MAUまで無料 |
| **amazon-cognito-identity-js** | AWS Amplify | Amplify は 200KB+ と重い・このユースケースでは過剰 |

---

## Phase 12: CI/CD (GitHub Actions)

### 概要

| ワークフロー | トリガー | AWS必要 | 目的 |
|------------|---------|---------|------|
| `ci.yml` | PR・全ブランチ push | 不要 | lint・typecheck・build |
| `cd-infra.yml` | main push（`packages/infra/**`） | 必要 | terraform plan/apply |
| `cd-frontend.yml` | main push（`packages/frontend/**`、`packages/shared/**`） | 必要 | SPA ビルド → S3 sync → CF invalidation |

認証方式: **OIDC（長期アクセスキー不使用）**

CD は CI の結果を待たずに動く。`main` に入れる前に、CI が通っていることを確かめる。

**ブランチ戦略:**

```
作業ブランチ ──→ PR ──→ main ──→ CD（apply / deploy）
                  ↑
                  CI が通ってからマージ
```

- `main` は常にデプロイ済み状態を保つ
- OIDC ロールの `sub` 条件は `ref:refs/heads/main` のみ許可（作業ブランチからの直接 apply を防ぐ）

---

### 12-1: IAM OIDC Provider + GitHub Actions ロール

実物: [`packages/infra/modules/cicd/main.tf`](../packages/infra/modules/cicd/main.tf)（権限の細かい中身はこちらが正。ここには写さない）

どちらのロールも、GitHub の OIDC で引き受ける。`sub` の条件で、このリポジトリの `main` ブランチからだけに限っている。

**`github-actions-terraform`（Terraform apply 用）**

- DynamoDB・S3・Lambda・CloudWatch Logs・アラーム・SNS は、このプロジェクトの名前のリソースだけに限る（ログの一覧と参照だけは全体）
- API Gateway・Cognito・CloudFront・Scheduler・Events は、ID が自動で決まり名前で絞りにくいため、`Resource = "*"`
- IAM ロールの作成と変更は `my-castle-album-*` だけ。付けられる管理ポリシーは `AWSLambdaBasicExecutionRole` だけ、`PassRole` の渡し先は Lambda・Scheduler・Events だけ
- `github-actions-*` ロールは読み取りだけ。自分の権限を自分で広げられないようにするため、**これらのロールを変えるときは手元から apply する**
- 残る弱点: インラインポリシーの中身は制限できない（対策の案は `main.tf` の TODO）

**`github-actions-deploy`（SPA デプロイ用）**

- SPA バケットへの書き込み・削除・一覧と、対象の CloudFront のキャッシュ無効化だけ

---

### 12-2: Terraform State バックエンド

ローカルから S3 への移行は済んでいる。今の構成は 8-0 を参照。

---

### 12-3: CI ワークフロー（`.github/workflows/ci.yml`）

実物: [`ci.yml`](../.github/workflows/ci.yml)（版や手順はこちらが正。ここには写さない）

全ブランチの push と PR で、次を確かめる。AWS の認証は使わない。

- frontend: lint、typecheck、test、build（`VITE_USE_AWS` は `false`）
- lambda: typecheck、build

---

### 12-4: CD インフラワークフロー（`.github/workflows/cd-infra.yml`）

実物: [`cd-infra.yml`](../.github/workflows/cd-infra.yml)（版や手順はこちらが正。ここには写さない）

`main` への push で `packages/infra/**` が変わったときに動く。

1. Lambda をビルドする（Terraform がビルド結果を zip にするため、先に行う）
2. OIDC で `github-actions-terraform` ロールを引き受ける（`id-token: write` が必須）
3. `terraform plan` の結果を、そのまま `terraform apply` する。**間に人の確認は入らない**ので、差分の確認は `main` に入れる前に済ませる

state の競合を防ぐため、同時には実行しない。

**GitHub Secrets に登録するもの:**

| シークレット名 | 値 |
|--------------|-----|
| `AWS_TERRAFORM_ROLE_ARN` | `arn:aws:iam::{accountId}:role/github-actions-terraform` |
| `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::{accountId}:role/github-actions-deploy` |
| `TF_VAR_ALERT_EMAIL` | 障害の通知先メールアドレス |

---

### 12-5: CD フロントエンドワークフロー（`.github/workflows/cd-frontend.yml`）

実物: [`cd-frontend.yml`](../.github/workflows/cd-frontend.yml)（版や手順はこちらが正。ここには写さない）

`main` への push で `packages/frontend/**` か `packages/shared/**` が変わったときに動く。

1. lint、typecheck、build（`VITE_USE_AWS` は `true`。ほかの値は下の Secrets から渡す）
2. OIDC で `github-actions-deploy` ロールを引き受ける
3. SPA バケットへ `aws s3 sync --delete` で同期する（`Cache-Control` は付けていない）
4. CloudFront のキャッシュをすべて無効化する

**追加 Secrets（フロントエンド用）:**

| シークレット名 | 値 |
|--------------|-----|
| `VITE_API_BASE_URL` | API Gateway エンドポイント URL |
| `VITE_COGNITO_USER_POOL_ID` | Cognito User Pool ID |
| `VITE_COGNITO_CLIENT_ID` | Cognito App Client ID |
| `VITE_CLOUDFRONT_DOMAIN` | CloudFront ドメイン（`https://dXXX.cloudfront.net`） |
| `SPA_BUCKET_NAME` | SPA S3 バケット名 |
| `CLOUDFRONT_DISTRIBUTION_ID` | CloudFront ディストリビューション ID |

---

## セキュリティ設計

| 項目 | 対策 |
|------|------|
| **S3直接公開を防ぐ** | BlockPublicAccess全項目ON + CloudFront OACのみGET許可 |
| **API認可** | 読み取り系は認証不要（パブリックギャラリー）、書き込み系はCognito JWT Authorizer必須 |
| **CORS** | `allowOrigins` は本番ドメインのみ（ワイルドカード禁止） |
| **IAM最小権限** | Lambda各関数に必要なアクション・リソースのみ付与 |
| **HTTPS強制** | CloudFront `REDIRECT_TO_HTTPS` |
| **Cognito設定** | セルフサインアップ無効・SRP認証・TOTP MFA Required・強力なパスワードポリシー |
| **Presigned URL有効期限** | 5分（300秒） |
| **画像タイプ検証** | Lambda で JPEG・PNG・WebP・GIF の4種類だけ許可（クライアント申告値の検証）。マジックバイト検証は個人サイトの脅威モデルでは許容範囲として未実装 |
| **オブジェクトキー** | ファイル名を使うため、推測できる。写真はすべて公開する前提なので許容する |
| **DynamoDBインジェクション** | AWS SDK のパラメータバインディングを使用（文字列結合なし） |
| **CI/CD認証** | GitHub Actions OIDC（長期アクセスキー不使用）・main ブランチのみ apply/deploy ロールを assume 可能・Terraform ロールはサービス限定ポリシー（AdministratorAccess 不使用） |
