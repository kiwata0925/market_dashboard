# 市場ダッシュボード

PC・カメラ・プリンター・車載・メモリの公開データだけを並べた静的サイトです。数値は `site/data.json` に入っているものだけを表示します。グラフ用に足している計算は次の二つです。

- 前年比の増減率（%）= 公表の前年比（前年=100）− 100。データがすでに `+9.6` のように符号付きのときは、その値をそのまま使います。
- 国内PCの平均単価（万円）= 出荷金額（億円）÷ 出荷台数（千台）× 10（小数第1位、四捨五入）。

公開URL: https://kiwata0925.github.io/market_dashboard/

iPhoneのSafariで開き、共有ボタンから「ホーム画面に追加」すると、アイコンから単体の画面で開きます。

## データを更新する

1. `site/data.json` を編集する。各要素は `{section, metric, period, value, unit, source_url, retrieved}` です。
2. `value` は出典の表記のまま書く。カンマや「前年比」の付け方も元のまま残す。ファイルにない数値はサイト側で補間・推計しません。
3. `main` に push すると GitHub Actions が GitHub Pages へ公開します。ビルド手順はありません。

ローカルで見るとき:

```bash
cd site
python3 -m http.server 8765
```

ブラウザで http://127.0.0.1:8765/ を開きます。

## 最初の公開（リポジトリの Settings）

GitHub の **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にしてください。`main` への push でワークフロー `.github/workflows/pages.yml` が `site/` を公開します。

初回は Actions の `github-pages` 環境の利用許可を求められることがあります。その画面が出たら許可してください。
