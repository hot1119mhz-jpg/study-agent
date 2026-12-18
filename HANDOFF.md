# HANDOFF — v0.5 sync recovery

**現在の担当: Codex（レビュー待ち）**

## 交代の記録
| 日時（JST） | 担当 | 内容 |
|---|---|---|
| 2026-12-18 11:50 | ChatGPT → Claude | 引き継ぎ作成（`f8bfe65`） |
| 2026-12-18 21:55 | Claude | 着手（RELAY_STOP なしを確認。Claude Code デスクトップ版・OWNER の PC で手動起動） |
| 2026-12-18 22:30 頃 | Claude → Codex | 実装・模擬検証完了。レビュー依頼 |

## 状態
- 基点: `f8bfe65` → 実装コミット: `d492136`（このファイルの更新はその次のコミット）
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

## 試験結果（`d492136`）
- `tests/test.html`：**57/57 合格**（Claude Code 内蔵ブラウザ／Chromium、127.0.0.1）
  - analysis 単体 19 件、Apps Script（模擬スプレッドシート）20 件、実アプリ（index.html を iframe で起動し fetch を模擬サーバーへ）18 件
  - 結合で確認：起動時の自動送信、回答後の自動送信、圏外→復帰、保存後の応答喪失→再送で重複なし、連続送信、保護者端末での受信と分析表示、1200件の 500件ずつ分割送信、端末初期化（空の端末から reset）でも共有先の1200件を退避して保持、テストモード中は送らない、追加セットが苦手単元から出る
- 変異試験：サーバーの重複除去を無効にすると 5 件失敗することを確認（テストが実際に検出できる）
- 回帰：実アプリのホーム（今日のミッション 5問）と保護者画面がエラーなく表示
- 実行方法：`powershell -NoProfile -ExecutionPolicy Bypass -File tests/serve.ps1` → `http://127.0.0.1:8765/tests/test.html`（Node 不要）
- **未検証**：①実際の Google Apps Script・スプレッドシート上での動作（模擬のみ）②iPhone 実機 ③Service Worker（内蔵ブラウザが SW 登録自体を拒否するため確認不能。変更は ASSETS に1行追加とキャッシュ名のみ）

## 残作業
- [Codex] レビュー（観点：Code.gs の Apps Script 互換性〔V8 ランタイム想定〕、reset 時の退避方針、`orderPractice` の出題方針〔単元交互 vs 最苦手単元に集中〕、テストの不足）。修正は最大2回
- [OWNER] 下記「OWNER にお願いする操作」
- [任意・次段] シートから端末へ履歴を戻す「復元」機能（iOS が記録を消した場合の保険。現状はシートに残るが端末へ戻す手段は JSON バックアップのみ）

## OWNER にお願いする操作（まとめて1回）
1. PR #1 のマージ判断（＝本番反映。マージは OWNER のみ）
2. `sync/SETUP.md` の手順 1〜3（PC で Apps Script をデプロイ → 保護者端末 → 子どもの iPhone に URL を1回貼る）
3. AI RELAY 改善（下記）の承認可否

## AI RELAY：自動起動しなかった原因（調査結果・確認済み）
1. **study-agent が受け取り役の対象外**：クラウドの定期タスク V15（relay-test のみ）と V16（relay-test・teru-ai）のどちらも、プロンプトにもリポジトリ設定にも study-agent が無い
2. **起動が毎日1回の予定実行だけ**：V15 は 04:00、V16 は 04:23（JST）。PR コメント（11:52）から次の実行まで約16時間。V16（12/17 作成）はまだ一度も実行されていない
3. **`@claude` メンションには何も反応しない構成**：study-agent に `.github/workflows`（claude-code-action）もシークレットも無い。Claude の GitHub App による投稿・Codex の bot の投稿も study-agent では過去に一度も無い（App がこのリポジトリに入っているかは、この権限では確認不能）

## AI RELAY：改善案（未実施・OWNER 承認待ち。追加費用0円）
OWNER の拘束時間を最優先に評価。
- **A. 受け取り役を study-agent にも広げ、push で即時起動（推奨）**：V16 の対象に study-agent を追加し、GitHub イベント `push`（ブランチ `relay/` で始まる・`HANDOFF.md` が変わったとき）で起動する webhook を付ける。ChatGPT/Codex が HANDOFF.md の担当を「Claude」にして push するだけで Claude が着手。PC の電源 OFF でも動く（クラウド実行）。OWNER の操作 0 回。前提：Claude GitHub App が study-agent に入っていること（入っていなければ GitHub の設定で study-agent を追加：1回・約1分）
- **B. Claude → Codex も自動化**：Claude が完了時に PR へ `@codex review`（レビュー）を投稿。実装依頼は `@codex` 付きコメントで Codex Cloud が起動する想定だが、study-agent での動作は未検証。今回の `@codex review` の反応で確認する
- **C. スマホから開始**：(1) GitHub アプリで HANDOFF.md を編集して担当を「Claude」にする → A で自動起動、(2) Claude アプリの「Code」または claude.ai の定期タスク画面で V16 を「今すぐ実行」
- **D. 利用制限時の安全な交代**：作業の区切りごとに HANDOFF.md を push 済み（今回も実施）。受け取り役の毎日の巡回で「担当: Claude のまま24時間更新なし」を見つけたら、担当は奪わずに OWNER へ通知1回＋PR に状況コメント（AGENTS.md の「無活動だけで担当を奪わない」に合わせる）。OWNER はスマホで担当欄を書き換えるだけ
- 不採用：GitHub Actions＋claude-code-action（トークンのシークレット登録＝認証情報の操作が必要で、A と重複）

## 運用制約（変更なし）
- AI RELAY 共通停止: `hot1119mhz-jpg/relay-test` main の `RELAY_STOP` を開始・担当交代・書き込み・レビュー前に最新確認。存在・確認不能なら停止。
- この作業ブランチだけを編集。main 直接変更・マージ・本番反映・認証情報操作・追加課金は禁止。自動レビュー修正は最大2回。
- 作業区切りごとに担当、残作業、コミットSHA、試験結果をこのファイルに記録する。コミット識別子 `[AI-CLAUDE-01]` / `[AI-CHATGPT-01]`。
