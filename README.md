# Bakerization Kitchen Planner

ChatGPT 上で架空のベーカリーを操作できる Next.js App Router デモと、実証用の Python 図面・配置エンジンをまとめたディレクトリです。

## Next.js デモ

```sh
cd web
npm install
npm test
npm run build
```

Node.js 22 以降。デモは静的書き出しで、成果物は `web/out` に生成されます。3案の配置と価格を比較でき、配置変更に対する境界・衝突検査、製造能力の試算、基準の確認事項、原図と相談用サンプル出力を確認できます。配置・条件の変更はタブ内の状態に保持されます。実図面のアップロードとサーバー側の再探索は公開デモの対象外です。架空の図面・機器・価格だけを使います。

デモデータの再作成には Python、Poppler、Tesseract が必要です。

```sh
python3 web/scripts/generate_demo.py
```

## ローカルの実証エンジン

```sh
cd engine
python3 -m unittest discover -v
python3 -m app.server user-add admin --role admin
python3 -m app.server serve
```

Python 3.11 以降、Poppler、FFmpeg、Tesseract。日本語の画像OCRには Tesseract の日本語辞書も使います。サーバーはループバックにのみバインドします。元のローカルUIからPDF・JPEG・PNGを取り込めます。実図面の受入試験、専門家レビュー、クラウドでの運用整備の状況は `engine/ACCEPTANCE.md` に記録しています。

## GitHub から操作する場合

GitHub Pages は Next.js の静的デモ用です。専用リポジトリの Settings → Pages で公開元を GitHub Actions に設定し、Actions の **Publish Kitchen Planner demo** を手動実行します。プロジェクトのサブパスは公開先に合わせてビルドに渡します。

実図面を取り込む実証エンジンは GitHub Codespaces でも開発用に起動できます。専用リポジトリの Code → Codespaces から作成し、上の Python コマンドを実行します。転送ポート 8765 から開けます。開発中の確認用としてポートをプライベートのまま使います。動作は Codespace の稼働中に限られます。
