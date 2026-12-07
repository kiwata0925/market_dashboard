# 市場ダッシュボード

PC・カメラ・プリンター・車載・メモリの公開データだけを並べた静的サイトです。数値は `site/data.json` に入っているものだけを表示します。グラフ用に足している計算は次の二つです。

- 前年比の増減率（%）= 公表の前年比（前年=100）− 100。データがすでに `+9.6` のように符号付きのときは、その値をそのまま使います。
- 国内PCの平均単価（万円）= 出荷金額（億円）÷ 出荷台数（千台）× 10（小数第1位、四捨五入）。

公開URL: https://kiwata0925.github.io/market_dashboard/

iPhoneのSafariで開き、共有ボタンから「ホーム画面に追加」すると、アイコンから単体の画面で開きます。

## データを更新する

数値の追加は、Notion の「市場ダッシュボード データ」に行を足すのが本線です。毎日、日本時間の 6:30 と 8:30 に GitHub Actions が Notion から `site/data.json` へ取り込み、変わっていればサイトを公開し直します。設定手順は下の「Notion から毎日自動で更新する」です。

手で直すとき:

1. `site/data.json` を編集する。中身は `{ updated_at, rows }` で、`rows` の各要素は `{section, metric, period, value, unit, source_url, retrieved}` です。`updated_at` は最終更新の時刻（日本時間）です。行だけの配列でもサイトは読めます。
2. `value` は出典の表記のまま書く。カンマや「前年比」の付け方も元のまま残す。ファイルにない数値はサイト側で補間・推計しません。
3. `main` に push すると GitHub Actions が GitHub Pages へ公開します。ビルド手順はありません。次の自動同期で、Notion 側にない手修正は上書きされます。

Notion 側はデータベースではなく、ページの中の表です。見出し（`1. メモリ小売価格…` のような節）の下に、列が「指標・期間・値・単位・出典URL・取得日」の表が一つずつあります。末尾の「データ未取得」は取り込みません。見出しと `section` の対応、表の列名は `scripts/sync-notion.mjs` の先頭にある `CONFIG` だけを直します。確認用のテストは `node --test scripts/sync-notion.test.mjs` です。

ローカルで見るとき:

```bash
cd site
python3 -m http.server 8765
```

ブラウザで http://127.0.0.1:8765/ を開きます。

## 最初の公開（リポジトリの Settings）

GitHub の **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にしてください。`main` への push でワークフロー `.github/workflows/pages.yml` が `site/` を公開します。

初回は Actions の `github-pages` 環境の利用許可を求められることがあります。その画面が出たら許可してください。

## Notion から毎日自動で更新する

スマホのブラウザでも、パソコンでも、同じ操作です。GitHub のアプリではなく、ブラウザで開いてください。Notion もブラウザで開くと確実です。

ワークフロー「Sync Notion data」が `main` にある状態で、次を一度だけ行います。シークレット（`secret_` で始まる文字列）は、チャットやメールに貼らず、GitHub のシークレット欄にだけ入れます。

1. ブラウザで https://www.notion.so/profile/integrations を開く。Notion にログインしていないときは、先にログインする。
2. 「新しいインテグレーション」または「New integration」を押す。種類は内部（Internal）のまま、名前は「市場ダッシュボード同期」などでよい。作ったら、表示されるシークレット（内部インテグレーションシークレット）をコピーする。一度しか全部を表示しない画面なら、その場でコピーする。
3. 「市場ダッシュボード データ」のページを開く。 https://app.notion.com/p/42ec9a8661138146b27cfd618b56e5f6
4. ページ右上の「…」（点が三つ）を押す。メニューの「コネクト」または「Connections」を開き、いま作ったインテグレーションを選んで追加する。データはこのページの中の表なので、ページへの接続が必要です。これをしないと、同期はページを読めません。
5. GitHub でこのリポジトリを開き、上の「Settings」を押す。左の「Secrets and variables」→「Actions」を開く。
6. 「New repository secret」を押す。Name に `NOTION_TOKEN` と入れ（この文字そのもの）、Secret にコピーしたシークレットを貼る。「Add secret」を押す。
7. 上の「Actions」を開き、左の一覧から「Sync Notion data」を選ぶ。「Run workflow」を押し、ブランチが `main` になっていることを確認して、もう一度「Run workflow」を押す。
8. 実行が終わるまで待つ。緑のチェックで、ログに「差分はありません」と出ていれば接続できています。`site/data.json` が変わったときは、自動でコミットされ、サイトも更新されます。シークレットがまだ無いときは赤くならず、ログに「NOTION_TOKEN が未設定のため、Notion同期をスキップしました」と出ます。そのときは 5 と 6 をやり直してください。

あとは毎日、日本時間の 6:30 と 8:30 に同じ処理が動きます。GitHub の都合で、開始が数分から数十分遅れることがあります。表の見出し行や節の名前が合わずに失敗したときは、Actions のログにその名前が出ます。`scripts/sync-notion.mjs` の `CONFIG.columns` または `CONFIG.sections` を、ログの名前に合わせてください。
