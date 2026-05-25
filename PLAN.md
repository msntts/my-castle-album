# My Castle Album - Implementation Plan

## プロジェクト概要
訪れた日本のお城を地図上のピンで管理し、写真を閲覧・アップロードできるアルバムサイト。

## 環境
- macOS + Windows（クロスプラットフォーム対応）
- モノレポ（pnpm workspaces）
  - `packages/frontend` — React + TypeScript（Vite）
  - `packages/shared` — 型定義・ユビキタス言語（将来的に backend と共有）
- Leaflet.js + OpenStreetMap（地図・ピン表示、APIキー不要）
- Nominatim（OSMジオコーディング、城名検索）
- localStorage（初回ストレージ、後にAWS S3/DynamoDBへ差し替え）
- CSS Modules or Tailwind CSS

## 操作仕様
- **閲覧モード（パブリック）**
  - 日本地図上に訪問済み城がピンで表示される
  - ピンをクリックすると城の名前・写真ギャラリーが開く
- **管理モード（アドミン）**
  - Nominatim（OSM）でお城を名前検索してピンを追加できる
  - 城ごとに写真をアップロードできる（Base64でlocalStorageに保存）
  - 管理/閲覧モードの切り替えボタン

## 受け入れ条件
- 日本地図が表示され、登録したお城のピンが表示される
- ピンをクリックすると写真ギャラリーが表示される
- 管理モードでお城を追加・写真をアップロードできる
- ページリロード後もデータが保持される（localStorage）

## 完了条件
- TypeScript の型エラーがないこと（`tsc --noEmit`）
- 不要ファイル・生成物がバージョン管理から外れていること（.gitignore）

---

## 🔥 Hotfix（最優先）

- [ ] HF-1: CI/CD ビルドエラー修正（`useAuth.ts` 型エラー）
  - `src/presentation/hooks/useAuth.ts:42`: `getUserPool()` の戻り値 `CognitoUserPool | null` を `CognitoUser` の `Pool`（非 null）に直接渡していた
  - 修正: `pool` 変数に取り出して null チェック → null 時は `reject` してリターン

---

## メモ・決定事項
- 初回はフロントエンドのみ。AWSバックエンドは後フェーズ
- Repository パターンで localStorage ↔ AWS の差し替えを吸収する
- 戦略的DDD：ユビキタス言語を先に定義し、コードの命名に一貫して使う
- 認証は初回スコープ外（管理モードはURLアクセスのみで保護なし）
- 画像データはドメインに持たせない。`ImageStorage` インターフェースで隔離（localStorage実装ではBase64、将来S3 URLを返す）
- `Photo` ドメインは画像メタデータのみ（photoId, castleId, caption）。日付系は不要と判断
- `Castle` ドメインも visitedAt 不要。castleId, name, location のみ
- モノレポ：pnpm workspaces を採用。将来 `packages/backend`（AWS Lambda等）を追加しやすい構成
- クロスプラットフォーム：`.gitattributes` で LF 統一、npm scripts は `cross-env` 使用、パス区切り文字は `/` に統一
- 地図：Google Maps を使わず Leaflet.js + OpenStreetMap を採用（APIキー・クレカ登録不要）。城検索は Nominatim（無料）

## Phase 13: UI/UX改善（レスポンシブ・地図幅・ピンサイズ・ボタン位置）

- [x] 13-1. ズームコントロール位置変更でボタン重なり解消
  - `CastleMap.tsx`: `zoomControl={false}` 追加、`<ZoomControl position="bottomleft" />` を追加
- [x] 13-2. ズームレベル連動ピンサイズ
  - `CastlePin.tsx`: `useMap()` + `map.on('zoom')` でズーム追跡し、ズームに応じた `L.icon` を `<Marker>` に渡す
  - ズーム≤6: 12×20px / ズーム≤8: 18×30px / ズーム9+: 25×41px（デフォルト）
- [x] 13-3. レスポンシブレイアウト・地図幅制約
  - `AppLayout.module.css`: `.layout` に `max-width: 960px; margin: 0 auto; box-shadow` を追加
  - `index.css`: `body` に背景色を追加（マップ外エリアの余白）
  - モバイル（≤600px）: `max-width: 100%`、`box-shadow: none`

---

## Phase 14: 写真ギャラリー UX 改善（詳細パネル幅拡張・ボトムシート対応）

方針: 案 B — 詳細パネルを広くして 3 列グリッドへ変更。モバイルはボトムシートに切り替え。

- [x] 14-1. デスクトップ: 詳細パネル幅拡張 + 3 列グリッド
  - `CastleDetail.tsx`: `maxWidth: 320px` → `maxWidth: 420px`、パネルをスクロール可能に（`overflowY: auto`、`maxHeight: calc(100dvh - 32px)`）
  - `PhotoGallery.tsx`: `gridTemplateColumns: 'repeat(4, 1fr)'` → `repeat(3, 1fr)`、`gap: 4px` → `6px`
  - サムネイル 1 枚: 約 65px → 約 120px

- [x] 14-2. モバイル（≤600px）: ボトムシート化
  - `CastleDetail.tsx`: 画面幅 600px 以下のとき `position: fixed; bottom: 0; left: 0; right: 0; top: auto` にして画面下部に表示
  - 高さ: `max-height: 60dvh`、スクロール可能
  - 上端を掴んで閉じられるよう上部に drag handle バーを表示
  - 写真グリッドは 3 列を維持（モバイル幅でも 3 列は確保できる）

→ 詳細設計は本フェーズのみで完結するため `docs/` 分離不要

---

## 完了済みフェーズ
- Phase 1: プロジェクト基盤 `8057337..3ad56e1`
- Phase 2: ドメインモデル `41158dc..207a691`
- Phase 2b: ドメインモデル再設計 `c83e835..5dd34d6`
- Phase 3: インフラ層（LocalStorage） `a01871c..e37be15`
- Phase 4: 地図・ピン表示 `c71d76c..8dbdbbb`
- Phase 5: 写真ギャラリー `e01f071..e01f071`
- Phase 6: 管理機能 `e2f9b94..f282ca5`
- Phase 7: ギャラリー改善 `026cf91..da1c911`
- Phase 8: AWS基盤 (Terraform・DynamoDB・S3・CloudFront) `ca90fa8..9a297a9`
- Phase 9: バックエンドAPI (Lambda・API Gateway) `aa4f096..c1ebbc3`
- Phase 10: 認証 (Cognito) `fc4e645..bfc492f`
- Phase 11: フロントエンドAWS統合 `c021479..a60764e`
- Phase 12: CI/CD (GitHub Actions) `04f5af9..c7d6e7c`
