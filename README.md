# FSRS Sheets

Google スプレッドシートのプルダウンで理解度を選ぶと、[FSRS-7](https://open-spaced-repetition.github.io/ts-fsrs/guide/model/) が次の復習日時を決めます。学習データも計算結果も、そのスプレッドシートに置きます。サーバーの用意や API キーは不要です。

**English:** A small Google Sheets flashcard deck. Rate one row to schedule its next review with FSRS-7. Paste [Code.gs](dist/Code.gs) into a new spreadsheet’s bound Apps Script project, save and reload. Choose **FSRS → Set up demo**, then use column D. **Next due** jumps to the oldest due card, then new cards. **Retry row** processes a pending grade without reapplying a cleared one.

## まず3枚のサンプルで試す

1. PC のブラウザで **空の Google スプレッドシート** を新規作成します。既存のスクリプトが入ったファイルは使いません。
2. **拡張機能 → Apps Script** を開きます。初期コードを、[dist/Code.gs](dist/Code.gs) の全文に置き換えて保存します。ビルドもデプロイも不要です。
3. シートを再読み込みし、**FSRS → 初期設定 / Set up demo** を選びます。権限確認が出たら内容を確認してください。同名のタブがあれば上書きせずに終了します。
4. 新しくできた **FSRS Cards** タブで、D2 のプルダウンから **1 Again / もう一度** を選びます。D2 が空に戻り、F2 が 1、E2 が H2 の約1分後になれば初回の記録は成功です。
5. **FSRS → 次のカード / Next due** を選びます。期限が来ているものを古い順に、なければ未学習のものを上から選びます。評価済みでも期限前に自分で再評価すると、新しい復習として数えます。

列の意味とサンプルは次のとおりです。

| 列 | 内容 | 例 |
| --- | --- | --- |
| A | カードごとの重複しない、固定の文字列 ID | demo-1 |
| B・C | 問題と答え | apple・りんご |
| D | 今回の評価。記録後は自動で空欄に戻る | 1 もう一度 / 2 難しい / 3 正解 / 4 簡単 |
| E・F | 次の復習日時と累計回数 | 自動 |
| G・H | 最後の評価と復習日時 | 自動 |
| I | カードの状態と履歴を保持する非表示列 | 自動 |

自分のカードは **空き行の A〜C だけ** に追加します。ID は前後に空白を付けず、100文字以内にしてください。別の問題に差し替える場合は新しい行と新しい ID を使います。並べ替えるなら非表示の I 列を含む行全体を選びます。日時の表示はスプレッドシートのタイムゾーンに従います。

## 記録を守るための仕様

- 一度に評価するのは D 列の1セルだけです。D が空になるまで次の操作を待ってください。複数セルの貼り付けやスクリプトからの変更は自動採点しません。
- [Google の単純トリガー](https://developers.google.com/apps-script/guides/triggers) は連続した編集をすべて処理できるとは限りません。D 列に評価が残った場合は、その行を選んで **FSRS → 選択行の評価を再処理 / Retry row**。空欄ならカウントは増えません。処理時刻が復習日時になります。
- 対象行の数式、ID の重複、見出しの変更、表示値と保存記録の不一致などを検出した場合は更新を止めます。原因を直して再処理するか、変更履歴から整合した行全体を復元してください。I 列だけを削除しないでください。
- [ドキュメントロック](https://developers.google.com/apps-script/reference/lock/lock-service) と書き込み直前の再読込で競合を減らし、D〜I を1回の書き込みで更新します。人の手入力や並べ替えはロックできないため、同時編集は避けてください。単独利用・小規模デッキ向けです。
- I 列には FSRS の全カード状態と、各復習の [Unix 時刻（ミリ秒）, 評価番号] を記録します。保存内容が48,000文字を超える直前に更新を止めます。自動アーカイブや履歴の間引きは行いません。
- 非表示列も閲覧権限の代わりにはなりません。実際の記録を含むシートは公開しないでください。スクリプトには [@OnlyCurrentDoc](https://developers.google.com/apps-script/guides/services/authorization) を指定し、外部 API 呼び出しや別ファイルへの転送は行いません。

## 開発と検証

Node.js 24 以降と npm を使います。デモを試すだけならこの手順は不要です。

~~~sh
npm ci --ignore-scripts
npm test
~~~

- [src/sheets.mjs](src/sheets.mjs) が操作画面・トリガー・読み書き、[src/scheduler.mjs](src/scheduler.mjs) が入力検証とスケジューリングを担当します。
- [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) **6.0.1** の **FSRS-7** モデルを使用。ライブラリ名の数字とモデルの世代は別です。標準の重み、目標定着率 0.90、最長365日、ランダムな揺らぎなし。個人データによる重みの最適化はありません。
- Apps Script で動的 import を使わないよう、同期型の defineScheduler にモデルと各処理を組み合わせています。定着率や上限を変更する場合は makeScheduler と比較テストの条件を一緒に変更します。
- ソース変更後は **npm run build**、続けて **npm test**。生成された Code.gs を貼り直してください。生成ファイルを直接編集すると次のビルドで変更が消えます。
- [テスト](tests/sheets.test.mjs) は生成物の再現性を調べ、Node の仮想環境で実際の Code.gs のメニュー・編集イベントを実行します。4評価および100回の連続復習について、公式 DefaultScheduler の出力と比較します。Google の画面や権限設定までは再現しません。実機での確認には上のデモ手順を使ってください。

不具合の報告には、デモでの再現手順・期待した結果・実際の結果だけを記載してください。私物のシートの URL や学習履歴、認証情報は添付不要です。

## License

Original integration: [MIT](LICENSE). Bundled components and build helper notices: [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Keep these notices when redistributing the bundle.
