# HANDOFF — v0.5 sync recovery

**現在の担当: ChatGPT（引き継ぎ・OWNER のマージ判断待ち）**

## 交代の記録
| 日時（JST） | 担当 | 内容 |
|---|---|---|
| 2026-12-18 11:50 | ChatGPT → Claude | 引き継ぎ作成（`f8bfe65`） |
| 2026-12-18 21:55 | Claude | 着手（RELAY_STOP なしを確認。Claude Code デスクトップ版・OWNER の PC で手動起動） |
| 2026-12-18 22:06 | Claude → Codex | 実装・模擬検証完了。レビュー依頼（`0b29a76`） |
| 2026-12-18 22:08 | Codex | レビュー：指摘 2 件（P1・P2） |
| 2026-12-18 22:56 | Codex → Claude → Codex | OWNER の指示で Claude が指摘 2 件を修正（relay-fix 1/2、`a206be7`）。再レビュー依頼 |
| 2026-12-18 22:58 | Codex | 再レビュー（`a206be7`）：指摘なし・👍 |
| 2026-12-18 23:01 | Codex → OWNER | Claude・Codex とも未解決の指摘なし。OWNER の指示で担当を OWNER（マージ判断待ち）に変更（`5132b99`） |
| 2026-12-18 23:08 | V17 | 初回の毎時巡回：担当が OWNER のため対象なし・書き込みなし（正常） |
| 2026-12-18 23:15 頃 | OWNER → ChatGPT | OWNER の指示で ChatGPT に引き継ぎ（下記「ChatGPT への引き継ぎ」） |

## 状態
- 基点: `f8bfe65` → 実装: `d492136` → HANDOFF: `0b29a76` → 修正: このファイルと同じコミット（`[AI-CLAUDE-01] [relay-fix]`、自動修正 1/2 回目）
- 作業ブランチ: `relay/study-sync-v05`（main・本番・実データ・認証情報には未接触。追加課金なし）

## 完了済み
1. **同期サーバーの復元** `sync/Code.gs`（main に無かったため、既存クライアントの送受信形式に合わせて新規作成）
   - 重複除去（ts+id+mode）。再送・応答喪失後の再試行・二重送信でも 1 行
   - LockService で同時送信を直列化。受信内容を厳密に検査（不正な行・501件以上・JSON以外・数式になり得る ID を拒否）
   - セルを文字列書式で書く（日付・TRUE の自動変換を防ぐ）。状態は 4 万文字ごとに分割保存
   - **履歴を消さない**：reset（全件送り直し）を受けたら旧 `log` を `log_old_日時` に退避（同じ秒の 2 回目は別名）
2. **導入手順** `sync/SETUP.md`（PC 約10分、子どもの iPhone は 1 回だけ URL を貼って保存、約1分。以後操作不要）
3. **分析** `analysis.js`（純粋関数・決定論的）：単元別の正答率・直近10問の正答率・回答時間の中央値/平均・20秒以上の割合・多い誤答（問題×選択肢 上位3）・苦手度
4. **苦手分野に応じた出題**：追加セットの練習問題を苦手単元から順に、単元を交互に出す（`app.js` buildMission）。通常ミッション（期限到来の復習＋新規）は従来どおり
5. 保護者画面に「単元別の分析」（この端末／子どもの記録の両方）。`APP_VERSION` 0.5.1、`sw.js` キャッシュ v0.5.1 に `analysis.js` を追加
6. 既存の学習履歴の保護：同期は端末の学習記録を一切書き換えない（テストで確認）。保存形式・バックアップ形式は変更なし（schema 1 のまま）
7. **Codex 指摘への修正（relay-fix 1/2）**
   - P1：ウェブアプリ実行中は `getActiveSpreadsheet()` を使えない（Google 公式ドキュメント「bound scripts」の Special methods で確認）。→ エディタで 1 回実行する `setup()` が記録先の ID をスクリプト プロパティに保存し、`doGet`/`doPost` は `openById()` で開く。未実行なら「セットアップ未実行」で拒否し、何も書かない。`SETUP.md` の手順 4 に追加（既存の承認手順と同じ場所なので、OWNER の作業時間はほぼ同じ）
   - P2：`tests/test.js` は `127.0.0.1` / `localhost` 以外では、ストレージに一切触れずに停止する（公開サイトや子どもの端末で開いても学習記録を消さない）

## 試験結果（修正後）
- `tests/test.html`：**61/61 合格**（Claude Code 内蔵ブラウザ／Chromium、127.0.0.1）
  - analysis 単体 19 件、Apps Script（模擬）24 件（setup 関連 4 件を追加）、実アプリとの結合 18 件
  - 模擬環境を実環境に合わせた：ウェブアプリ実行中に `getActiveSpreadsheet()` を呼ぶと例外
- 変異試験：①サーバーの重複除去を無効にすると失敗（前回）②修正前の `getActiveSpreadsheet()` に戻すと、サーバー試験が例外で失敗（今回。P1 を検出できる）
- 実行元ガードの確認：ホスト名が 127.0.0.1 / localhost でない環境（about:srcdoc、同じ localStorage）で読み込むと「停止」と表示し、`sa_data_v1`・`sa_sync_cfg_v1` は変化なし
- 実行方法：`powershell -NoProfile -ExecutionPolicy Bypass -File tests/serve.ps1` → `http://127.0.0.1:8765/tests/test.html`（Node 不要）
- **未検証**：①実際の Google Apps Script・スプレッドシート上での動作（模擬のみ。`setup()`・`openById()` も実環境では未実行）②iPhone 実機 ③Service Worker（内蔵ブラウザが SW 登録を拒否するため確認不能）

## ChatGPT への引き継ぎ（2026-12-18 23:15 頃、Claude から）
- **状態**：実装・模擬検証・Claude と Codex の相互レビューが完了（未解決の指摘なし）。最終コミットは `a206be7`（コード）とこのファイルの更新。試験 61/61 合格
- **ChatGPT にお願いしたいこと**
  1. OWNER のマージ判断の補助：PR #1 の要点（下記「完了済み」「未検証」）を OWNER に説明する。マージは OWNER だけ
  2. マージ後、`sync/SETUP.md` の手順を OWNER と一緒に進める（PC で Apps Script に貼り付け → `setup` を実行 → デプロイ → 保護者端末 → 子どもの iPhone に URL を 1 回）。ここで初めて実環境の動作を確認できる（未検証項目①）。うまくいかない場合は、症状を HANDOFF.md に書き、担当を「Claude」にして push すれば V17 が 1 時間以内に受け取る
  3. 次段の方針決め（任意）：シートから端末へ履歴を戻す「復元」機能を作るかどうか。作る場合は新しい作業ブランチ（`relay/` で始まる）と HANDOFF.md を作り、担当を「Claude」にして push する
- **Claude へ戻す方法**：HANDOFF.md の担当を「Claude」で始まる文言にして `relay/`・`codex/` ブランチへ push → V17（毎時 7 分・クラウド・PC 不要）が自動で着手。push 直後の即時起動は study-agent では未達のため、最大 約1時間待ち
- **Codex に頼む方法**：PR に `@codex review`（レビュー）または `@codex` 付きの依頼コメント

## 残作業
- [Codex] 再レビュー済み（`a206be7`、指摘なし）。自動修正は残り 1 回（未使用）
- [ChatGPT] 上記「ChatGPT への引き継ぎ」
- [OWNER] 下記「OWNER にお願いする操作」
- [任意・次段] シートから端末へ履歴を戻す「復元」機能（iOS が記録を消した場合の保険）

## OWNER にお願いする操作（まとめて1回）
1. PR #1 のマージ判断（＝本番反映。マージは OWNER のみ）
2. `sync/SETUP.md` の手順 1〜3（PC で Apps Script に貼り付け → **setup を実行** → デプロイ → 保護者端末 → 子どもの iPhone に URL を1回貼る）

## AI RELAY（study-agent の受け取り役）
- 自動起動しなかった原因（確認済み）：V15（relay-test のみ）・V16（relay-test・teru-ai）とも study-agent が対象外で、起動も毎日1回だけ。`@claude` に反応する仕組みも study-agent に無かった
- 対応（OWNER 承認済み・実施済み）：study-agent 専用の受け取り役 **V17** を新設（V16 は変更なし）
  - 毎時 7 分に巡回（担当が「Claude」で始まるブランチを処理）。二重起動防止（着手時に担当を「Claude（作業中・開始時刻）」にして push、3 時間更新なしなら再開）。完了時に PR コメントで `@codex review`
  - 手動実行で、study-agent の取得・RELAY_STOP 確認・担当判定・書き込みなし終了を確認済み
  - **push での即時起動は未達**：GitHub の push トリガーを付けたが、study-agent への push では起動しない（relay-test への push では V15 が 2 秒で起動するため、study-agent 固有の問題。原因不明）。そのため毎時巡回で代替（最大約1時間待ち、追加費用なし）
- Claude → Codex：PR コメントの `@codex review` で Codex のレビューが自動で始まることを確認済み

## 運用制約（変更なし）
- AI RELAY 共通停止: `hot1119mhz-jpg/relay-test` main の `RELAY_STOP` を開始・担当交代・書き込み・レビュー前に最新確認。存在・確認不能なら停止。
- この作業ブランチだけを編集。main 直接変更・マージ・本番反映・認証情報操作・追加課金は禁止。自動レビュー修正は最大2回。
- 作業区切りごとに担当、残作業、コミットSHA、試験結果をこのファイルに記録する。コミット識別子 `[AI-CLAUDE-01]` / `[AI-CHATGPT-01]`。
