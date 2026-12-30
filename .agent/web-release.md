# Web 用のタグを付けた版を検査して配布物をまとめる

リポジトリ直下の PLANS.md に従い、進捗、発見、判断、結果を作業中に更新する。

## Purpose / Big Picture

通常の開発中は GitHub Actions で本番構成も検査する。運用者が検査済みの main 上のコミットに web-v0.1.0 形式のタグを付けたら、同じコードから Docker イメージと Dashboard を作る。イメージは GitHub Container Registry（GHCR）用、静的ファイルと設定は手動配備用とする。タグ作成やサーバーへの配備は行わない。

## Progress

- [x] (2026-12-30 13:25Z) 既存 CI、検査スクリプト、配布方式案と公式 Action の版を確認した。
- [x] (2026-12-30 13:26Z) ローカルの CI とタグ用ワークフローを準備した。
- [x] (2026-12-30 13:29Z) ワークフローと配布物を検査し、設定と手順を記録した。

## Surprises & Discoveries

既存 dashboard ジョブは apps/dashboard が基準ディレクトリになる。本番検査はリポジトリ直下で行う。検査スクリプトは --image で指定したイメージを再ビルドせず、検査後もそのまま残す。

GitHub 公開 API の確認時点でリポジトリのルールセットは0件だった。配布前に web-v* を対象とするルールの有効化が必要。保護されていない場合は登録処理の前に失敗する。

## Decision Log

2026-12-30 Codex。手元での準備と GitHub への反映を分ける。通常 CI の権限はソースの読み取りに限る。Web タグに反応するワークフローは、タグの保護、版番号、main との関係、同じコミットの CI 成功を確認後、同じ成果物を検査してから GHCR に登録する。サーバーの認証情報は不要。

## Outcomes & Retrospective

actionlint 1.7.9 は両ファイルとも指摘なし。ネットワークを無効にした Linux コンテナ上でワークフローのシェルを抜き出し、タグ8条件、Git 履歴と CI 7条件、登録処理3条件を模擬検証した。代表的な不正条件はタグの保護なし、他のアプリ用タグ、別のコミット、CI 失敗と取得エラー、イメージの digest 欠落。実ビルドのアーカイブに privacy.html があること、sha256sum の5項目を確認した。linux/amd64 の専用イメージで --image の検査も成功した。GitHub 側の有効化と GHCR への実際の送信は未実施。

## Context and Orientation

.github/workflows/ci.yml が通常 CI、scripts/verify_production.py が使い捨て DB と Nginx による検査、docs/releases/production.md が運用手順を担う。既存の LAN タグと Web 用タグは用途が異なる。

## Plan of Work

既存の dashboard ジョブで通常ビルドを検査する。.github/workflows/web-release.yml でタグを選別し、検査済みイメージ、Dashboard、配備設定と照合用情報を準備する。タグを保護するための設定と配備判断の手順を記載する。

## Concrete Steps

リポジトリ直下で actionlint に両方の yml を渡す。Node 24 と Docker を使い、docs/releases/production.md のローカル検査を実行する。配布物は専用の一時領域で作成して sha256sum -c SHA256SUMS を実行する。外部への書き込みはローカル検証から除外する。

## Validation and Acceptance

Web 用以外のタグ、保護されていないタグ、main に含まれない SHA、CI の失敗または確認不能で登録処理へ進まないこと。成果物のアーカイブに privacy.html を含め、秘密情報を含めないこと。既存のサーバー、DNS、OAuth には接続しないこと。

## Idempotence and Recovery

通常の検査は繰り返せる。配布に失敗しても自動でサーバーが更新されることはない。失敗時はログを確認し、変更を伴う場合は別版のタグを付ける。以前の配布物は digest で識別する。

## Artifacts and Notes

配備時に Web タグ、Git の SHA、GHCR の digest とファイルのハッシュ値を照合できるようにする。

## Interfaces and Dependencies

GitHub ホストの Linux、Git、GitHub CLI、Docker Compose、Python 3、Node 24、GitHub 公式 Actions を使う。API、DB、アプリの動作は変更しない。

初版。Web 版をタグで管理し、サーバーへの配備とは分けて検証するために作成した。

2026-12-30 追記。ローカル検証の結果と、初回のタグ作成に必要な GitHub 側の設定を記録した。
