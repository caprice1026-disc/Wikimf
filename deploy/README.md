# Wikimf の自動更新をホストに設定する

GitHub でリポジトリ所有者が main の先頭に新しい `web-vX.Y.Z` タグを作る操作を、DB 移行を含む更新の承認として扱う。対象は Web 版だけ。配布物作成、取り込み、動作確認は [Web の手順](../docs/releases/production.md) も参照する。ドメイン、Nginx サイト、Cloudflare、証明書の変更は自動更新の対象外。

## ホストの準備

管理者が Linux ホストに Docker と Compose v2.24.4 以降、Python 3.10 以降、暗号化したサービス資格情報を読める systemd を用意する。GitHub の公開リポジトリ、Actions、Release の読み取りと GHCR からの pull に、認証基盤がすでに保存した暗号化ファイル `/etc/yurufuwa-auth/ghcr.cred` を使う。秘密値をコピーしない。資格情報名は暗号化時と同じ `yurufuwa-auth-ghcr` で、実行中のサービスだけに読み出す。GitHub で実際に付与された権限は読み取りより広い場合がある。ホスト側プログラムは GitHub API への GET とレジストリからの取得だけに使用する。トークンの期限切れや失効は両サービスの更新に影響する。

認証基盤の Wikimf 専用ファイル `/opt/yurufuwa-auth/shared/.secrets/wikimf_secret` だけを API に読み取り専用でマウントする。ホスト上の親ディレクトリは root 所有の 0700 とし、コンテナ内の UID 10001 がこのファイルを読めるようにする。DB や共通認証の他の鍵を渡さない。API のホスト側は `127.0.0.1:18080` を使う。新旧の DB が並行稼働するため、`172.30.64.0/28` と `172.30.65.0/28` の両方が既存経路や Docker ネットワークと重ならないことを確認する。

## インストール

管理者がレビューしたソースから、リポジトリ直下で実行する。既存の暗号化資格情報を作り直さない。`/etc/wikimf/production.env` が存在しないときだけ、DB 管理者・アプリ・セッション用に別々の乱数を生成する。設定は root 所有の 0600。検査では Compose の設定を画面に出さず、GitHub の読み取りと候補を確認する。サービス起動やイメージの取得は行わない。

    sudo bash deploy/install-updater.sh

更新プログラムは `/opt/wikimf/ops/`、版ごとの配備設定は `/opt/wikimf/releases/`、公開対象の静的ファイルだけを `/var/www/wikimf/releases/` に置く。インストール時はタイマーを起動しない。更新対象の有無を確認してから次を実行する。すでに承認済みの候補があれば初回から取り込みが始まる。

    sudo systemctl enable --now wikimf-update.timer
    sudo systemctl list-timers wikimf-update.timer
    sudo journalctl -u wikimf-update.service -n 30 --no-pager

タイマーは起動後5分と各処理終了の約5分後に実行する。通常の `main` の変更、下書き、プレリリース、LAN・Android・Chrome のタグは対象外。現在より新しい正式版のうち最大の版番号を確認する。適合する候補がなければ何も変更しない。現在の main からタグが外れた場合や検証用 Actions 成果物の有効期限が切れた場合は取得を拒否する。

## 更新と失敗時の扱い

運用者が承認したホスト側の Compose、DB 初期化 SQL、Nginx テンプレートを配布物と比較する。イメージの digest 以外に差があれば停止する。通常のアプリ更新でホスト上の権限やマウント先を変更させない。設定変更時には運用者が差分を確認し、タイマーを止めて処理の終了を待ち、ホスト側のツールを再インストールする。稼働中の Nginx 設定は管理者が別途変更する。

配備中は `/var/www/wikimf/maintenance` により Nginx が API に 503 を返す。既存の API を止め、従来の DB を残したまま新しい版専用の空の DB に直接データを転送する。新しい DB だけで Alembic の更新とスキーマ照合を行う。API のヘルスチェックと配信元を確認した後、静的ファイルと運用ディレクトリの `current` リンクを切り替えてからメンテナンス状態を解除する。既存の全 DB ボリュームは保持される。容量を監視し、運営者が保存期間とバックアップの方針に従って不要な旧版を処理する。旧 DB はホスト障害に備えた独立バックアップの代替にはならない。

移行、起動、動作確認に失敗したら新しい版を停止して旧版を起動し、動作を確認してから旧版に戻す。復帰にも失敗した場合や処理が強制終了した場合、メンテナンス中の印を残して以降の更新をブロックする。次の順で調べる。

    sudo systemctl stop wikimf-update.timer
    sudo systemctl status wikimf-update.service --no-pager
    sudo journalctl -u wikimf-update.service -n 50 --no-pager
    sudo readlink /opt/wikimf/current
    sudo readlink /var/www/wikimf/current
    sudo docker compose ls --all

同じタグの作業先や DB が残っていれば上書きしない。タグの付け直しや `down -v` は行わない。失敗した段階と旧版・新版のデータを確認して原因を修正し、新しい版番号を使う。手動で復旧する場合も、API の状態、配備版と静的ファイルの一致、更新中の書き込みがないことを確認してから印を解除する。更新完了後に書き込みがあった DB を古いデータに戻すと変更や削除が失われるため、[復旧手順](../docs/releases/operations.md) に従う。
