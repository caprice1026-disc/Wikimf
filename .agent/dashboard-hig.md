# wikimf の読書ダッシュボードを小さな画面でも見渡せるようにする

この実行計画はリポジトリ直下の PLANS.md に従い、作業と検証のたびに更新する。

## Purpose / Big Picture

読者が /app を開き、最近読んだ記事、今までの記事数、直近の読書時間をすぐ確かめ、読みたい記事の記録へ戻れるようにする。白・セージ・深緑の使い分け、英語の画面名と日本語の説明、全ルートと記録の扱いを維持する。Apple の Human Interface Guidelines の考え方を Web で活かし、見出しと数値の大小、整列、余白で読む順を示す。操作に使う透明感はナビゲーションに限定し、記事と数値の背景を安定させる。

## Progress

- [x] 2026-12-27 12:34 UTC　既存実装、画面例、設計書、Apple のレイアウト・素材・文字・グラフ・アクセシビリティの方針を確認した。変更前の日時と称号の単体検査が通り、ローカルの Chrome を起動できた。
- [x] 2026-12-27 12:44 UTC　共通の外枠、明暗の表示、サイドバーと下部タブ、ログイン前の入口を実装した。
- [x] 2026-12-27 12:45 UTC　概要の検索、日別の履歴へのリンク、表示率の数値、各画面の共通部品を実装した。既存ブラウザ検査26項目と一覧復帰10項目が成功した。
- [x] 2026-12-27 12:46 UTC　初回の空画面を調整し、狭い画面で検索から入力欄へ移れるようにした。日付の境界と画面操作の検査を追加した。
- [x] 2026-12-27 12:48 UTC　ビルド、Chrome 31項目、一覧復帰10項目の成功後に、今回の変更のみで 979a993 を作成し、origin/main へプッシュした。GitHub Actions の対象コミットも一致した。
- [x] 2026-12-27 12:50 UTC　合成ユーザー専用の SQLite と FastAPI で実 HTTP 検査15項目が成功。13画面で幅・文字サイズ・データ量を組み合わせて初回の追加表示検査を実施した。
- [x] 2026-12-27 12:57 UTC　最初のプッシュに対する GitHub Actions で dashboard、backend、tracker-extension、lan-stack、android がすべて成功。文字拡大、狭い集計欄、統計画面の余白と期間選択を調整した。
- [x] 2026-12-27 13:00 UTC　合成記録の PC、スマートフォン、ダーク表示の画像を docs/dashboard に保存し、README の画面例を更新した。既存リリースの画像は維持した。
- [x] 2026-12-27 13:03 UTC　週間グラフと画面の読み上げ構造を修正した。明暗と幅の組み合わせ52件、Chrome と WebKit 各910件の配置の再検査が成功した。
- [x] 2026-12-27 13:04 UTC　両ブラウザで各33項目の操作、Chrome で一覧復帰10項目と実 HTTP 15項目、両ブラウザで各3サイズのタッチ操作を検証した。最終差分を main へ反映する前に、画像とステージ対象を照合する。

## Surprises & Discoveries

既存の apps/dashboard/src/styles.css には初期のスタイルと前回の刷新時の上書きが同居している。390px の画面例では横スクロールする集計の右側が見切れ、週間のグラフは最大12件の履歴の後に現れる。履歴の表示件数を保ちながら、先に集計を把握できる配置にする。

初回の追加検査では、画面幅を保ったままルート文字サイズを32pxにすると、画面幅だけで表示を切り替える一覧とグラフで一部文字が重なった。通常の文字サイズでもサイドバーの最小幅付近で記録受付中の最後の一文字が折り返した。テストで利用する scripts/local_smoke_server.py の起動表示と apps/dashboard/scripts/api-smoke.mjs の出力はデータベース名が固定だった。ブラウザ検査の出力は HTTP の接続先が検証環境であることを示す記載に修正した。今回は SQLite を使っている。

WebKit では OAuth のキャンセル画面が描画された後にログイン済みリンクが表示された。ブラウザ検査ではユーザー情報の取得を待つようにした。axe-core の初回検査で、週間グラフのリンク名から表示中の曜日が抜けていること、補足領域を区別できないこと、端末連携画面の本文の範囲が不明なことが分かり、読み上げ順と HTML の構造を直した。

## Decision Log

2026-12-27　Codex は、色と機能が揃っているという依頼を受け、既存の配色に沿う役割別の CSS 変数を一組に整理し、端末標準の書体、既存の React、HTML、SVG、CSS を使うと決めた。API や認証、クラウド保存、集計方法は対象外とする。ログイン前と初回の空画面では、本をモチーフにした一枚の挿絵で読書のサービスであることを伝える。

2026-12-27　Codex は、広い画面では検索欄を概要に置き、狭い画面では検索アイコンから Library の入力欄へ直接移動させることにした。390pxで常に検索欄を開いておくと長い記事の最初の行が下部タブに近すぎた。日別グラフには指定日の履歴を開くリンクを付けた。集計は日をまたぐ読書時間を分けるが、履歴は開始日時で絞るので、別々の意味を表示する。

2026-12-27　利用者から作業中の main への反映を依頼された。開始時点の origin/main と手元の main はともに 55238f0。既存の未追跡ファイルを対象から外し、検証済みの変更を通常の push で反映する。稼働中のサービスの配備は行わない。

2026-12-27　領域ごとの実際の幅と文字サイズを CSS のコンテナークエリーで判定する。週間グラフが狭いときは日ごとの横棒に変える。統計の期間と記事の読書状態は、キーボードでも選べる標準のラジオボタンを使い、選択肢を並べて表示する。統計画面の期間以外の絞り込みとタイムゾーンはそのまま保つ。

## Outcomes & Retrospective

初回ビルド後の Chrome 検査で、2件分の履歴、空状態、長い日英タイトル、明暗表示、絞り込みと復帰を確認した。既存の横スクロール式の指標を、画面内で折り返せる配置に変更した。

本番ビルドで13画面を、標準のデータと長い名前・大きな数値の2種類、幅320〜1920pxの31条件と文字サイズ32pxの4条件で確認した。Chrome と Playwright WebKit で各910件の検査対象に横方向のはみ出しや文字の重なりを検出しなかった。13画面の明暗・1440pxと390pxの計52件で axe-core の自動検査の指摘は0件だった。タッチ操作は390×844、844×390、320×568で、週間グラフ、統計、検索、詳細からの復帰まで確認した。Apple の実機での Safari、実アカウントでの OAuth、読み上げソフトを使った聴取は未検証。

## Context and Orientation

作業はリポジトリ直下から行う。apps/dashboard は React と TypeScript の単一ページアプリで、Vite が開発時の配信と本番用の変換を担う。apps/dashboard/src/App.tsx の AppShell がログイン後の外枠、OverviewPage が概要、BasicShell がログイン前と公開側の外枠を描く。apps/dashboard/src/components.tsx には共通の行、グラフ、数値、読み込みと失敗時の表示があり、apps/dashboard/src/pages.tsx が残りの画面を構成する。apps/dashboard/src/format.ts が日時と単位、apps/dashboard/src/icons.tsx がアイコン、apps/dashboard/src/styles.css が配色と配置を決める。apps/dashboard/src/hooks.ts の useResource は URL ごとの応答を保持する。個人の記録を画面例に使わない。

## Plan of Work

### 第1段階　読む場所と操作の分離

apps/dashboard/index.html と App.tsx のテーマ適用と外枠を整え、icons.tsx の既存方式でアイコンを補う。styles.css の重複を整理し、広い画面ではサイドバー、狭い画面では下部のタブを表示する。端末の明暗の選択と手動の切替、キーボードのフォーカス、画面下端の余白を確認する。ログイン済みでなくても / と /login で表示と遷移を確かめられる。

### 第2段階　履歴と統計を同じ画面で把握する

OverviewPage、components.tsx の StatRail、ReadingRow、DailyBars、Achievements の配置と説明を整える。現在の状態と選択期間の集計を区別し、日別の値は文字でも読めるようにする。pages.tsx の一覧、詳細、統計、端末、公開範囲で同じ見出しと操作部品を使う。データなし、読み込み中、一部失敗、長いタイトル、手動設定、計測なしを確認する。記事詳細から戻ったときの URL、検索条件、スクロール位置を維持する。

### 第3段階　操作と見た目の検証

apps/dashboard/scripts/smoke.mjs のテスト専用の応答を使い、表示の退行を防ぐ検査を追加する。通常版の変換後、デスクトップとスマートフォンの明暗、狭い画面と中間幅も検証する。実際の Chrome に表示して、主要な操作が固定ナビゲーションで隠れず、履歴や数値が読めるまで調整する。

## Concrete Steps

Windows の PowerShell でリポジトリのルートに移動し、Node.js 24 と apps/dashboard/node_modules があれば次を実行する。依存関係のない新規環境では npm.cmd --prefix apps/dashboard ci を先に実行する。

    $env:Path=(Resolve-Path -LiteralPath '.tooling/node-v24.21.0-win-x64').Path+';'+$env:Path
    npm.cmd --prefix apps/dashboard run test:unit
    npm.cmd --prefix apps/dashboard run build
    npm.cmd --prefix apps/dashboard run preview -- --port 4173 --strictPort

サーバーを残して別の PowerShell で同じ Node.js を PATH に設定し、次を実行する。ポートが使用中なら空きポートに合わせて両方を変える。Chrome とテスト用の合成データを使うため、実アカウントや実サービスへのログインは不要。

    $env:DASHBOARD_URL='http://127.0.0.1:4173'
    node apps/dashboard/scripts/smoke.mjs
    node apps/dashboard/scripts/heavy-user-smoke.mjs

WebKit の検査には Playwright のブラウザを使用する。今回の検証用のブラウザ、axe-core、SQLite は .tmp/dashboard-hig に隔離した。ブラウザの標準保存先を使う場合は次の手順で再現できる。

    Push-Location apps/dashboard
    npx.cmd playwright install webkit
    $env:DASHBOARD_BROWSER='webkit'
    node scripts/smoke.mjs
    Remove-Item Env:DASHBOARD_BROWSER
    Pop-Location

実 HTTP 検査では .tmp/backend-smoke.json が未使用であることを先に確かめ、開発用 API を専用の一時ファイルだけで動かした。既存のデータベースや実ユーザーは使わない。ルートから実行する。

    $env:DATABASE_URL=$env:SMOKE_DATABASE_URL="sqlite:///$((Get-Location).Path.Replace('\','/'))/.tmp/dashboard-hig/qa.sqlite"
    $env:DASHBOARD_ORIGIN='http://localhost:4173'
    $env:API_ORIGIN='http://localhost:8000'
    $env:SMOKE_LIVE_WIKIPEDIA='0'
    .venv\Scripts\python.exe -X utf8 -B scripts/local_smoke_server.py

起動後、別のシェルで node apps/dashboard/scripts/api-smoke.mjs を実行する。停止後は検証用セッションを含む .tmp/backend-smoke.json と専用の一時フォルダーだけを片付ける。

## Validation and Acceptance

各コマンドの終了コードが 0 となり、テストが保存する apps/dashboard/output 内の画面で見出し、4つの指標、7日間のグラフ、記事へのリンク、設定項目を確認できること。幅390pxで左右に動かさず全指標が読め、幅1440pxでは履歴のそばで統計を見られること。50行ある一覧で25番目を開いて戻ると検索条件を保ち、元のスクロール位置からのずれが8px未満であること。確認操作を伴う設定変更や削除のテストは合成応答に限定する。

## Idempotence and Recovery

ビルドと合成検査は繰り返せる。検査後はこの作業で起動した配信のみを停止する。出力は無視対象の apps/dashboard/dist と apps/dashboard/output に分離し、以前のリリース記録や開始時点から存在する .agent 内と docs/reviews 内の未追跡ファイルには触れない。修正を取り消す場合は今回変更した箇所だけを差分で確認して戻す。

## Artifacts and Notes

変更前の単体検査の出力を抜粋する。

    Dashboard date/time formatting checks: PASS (JST boundary and 23/25-hour DST days).
    Achievement unit checks: PASS (minutes, goal boundary, article and language counts).

入口と空画面で使用する apps/dashboard/src/journal.webp は内蔵 image_gen で生成した透過画像を、ブラウザの WebP 形式に変換したもの。元の透過性を保持し、配信時に外部への画像要求を発生させない。生成に使用したプロンプトを残す。

    Use case: illustration-story
    Asset type: a single original editorial illustration for the introduction to a Japanese personal Wikipedia reading journal web app. Transparent background.
    An open deep forest-green clothbound book, viewed from above and a little from the front, its beautiful warm ivory leaves gently fanned and curving, a fine muted gold silk bookmark. A tiny landscape of overlapping folded-paper sage-green mountains and fine evergreen trees rises directly out of its pages. A narrow stream of blank ivory paper meanders through the valley down to the center of the open book. A small soft pale golden sun and three tiny dark flying birds float above the peaks. Calm, poetic, quietly joyful. Sophisticated tactile handmade paper diorama with very subtle printed grain and soft dimensional shadows between layers, simple graphic shapes, the craft of Japanese book illustration. Limited palette of forest green #205942, sage, eucalyptus, warm ivory, antique gold. Landscape format 3:2, one centered silhouette with breathing space all around. The whole book and all details are fully visible, isolated on genuine transparency, no background scenery outside the book, no ground plane. No text, no letters, no symbols or signs, no UI, no people, no watermarks.

## Interfaces and Dependencies

画面は apps/dashboard/src/types.ts の Activity、Stats、ReadingRecord、Achievement と既存の API を使う。テストのブラウザ操作には導入済みの Playwright を使う。外部フォント、解析用スクリプト、追加の実行時パッケージは不要。保存対象は従来どおりテーマの選択だけとする。

改訂履歴　2026-12-27　依頼の範囲と実画面での判定基準を記録した。同日に初回検査で判明した狭い画面の修正と main への反映方針、挿絵の生成条件を追記した。最終検査後、表示幅に応じた配置の根拠と、再現に必要な手順、確認できた範囲を追記した。
