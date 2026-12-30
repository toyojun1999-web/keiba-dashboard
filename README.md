# 競馬予想ダッシュボード

無料・個人利用の競馬予想アプリ。出馬表のコピペ取り込み、重み付き予想スコア、印（◎○▲△）表示、JSON入出力をブラウザ内だけで行う。サーバー・DB・APIの費用はかからない。

## 構成（Phase 1）

- Vite + React + TypeScript
- Tailwind CSS（ビルド時に生成。CDN不使用）
- データ保存: IndexedDB（Dexie）。旧版 localStorage データは初回起動時に自動移行
- PWA: manifest + service worker（ホーム画面追加・オフライン表示対応）
- テスト: Vitest（パーサー / スコア計算 / 保存・移行 / JSON検証）
- デプロイ想定: Vercel Hobby（個人・非商用）

詳細は [docs/architecture.md](docs/architecture.md) を参照。

## 開発

```bash
npm install
npm run dev      # 開発サーバー
npm test         # テスト
npm run build    # 本番ビルド（型チェック込み）
npm run preview  # ビルド結果の確認
```

## データについて

- レース・重み設定は利用者のブラウザ内（IndexedDB）にのみ保存される
- 設定画面から「全データバックアップJSON」を保存でき、別端末・別ブラウザへ移行できる
- 出馬表はコピペ取り込みが正式ルート。外部サイトの自動スクレイピングは行わない
- サンプルデータは実在レースではない

## 今後の予定

- Phase 2: 勝率・期待値表示、評価内訳、予想スナップショット、結果入力、検証ダッシュボード
- Phase 3: 過去走データ蓄積とオフライン機械学習（モデルをアプリへ組み込み、推論はブラウザ内）
