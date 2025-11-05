/**
 * ブラウザアクションの型定義。
 *
 * ブラウザ操作を表すアクションオブジェクトの構造を定義します。
 * 各アクションタイプに応じて、異なるプロパティが使用されます。
 *
 * @example
 * ```ts
 * const gotoAction: BrowserAction = { type: 'goto', url: 'https://example.com' };
 * const fillAction: BrowserAction = { type: 'fill', selector: 'input', value: 'test' };
 * const screenshotAction: BrowserAction = { type: 'screenshot', fullPage: true };
 * ```
 */
export interface BrowserAction {
  /** アクションのタイプ (goto, fill, click, screenshot など) */
  type: string;
  /** 要素のCSSセレクタ (fill, click, waitForSelectorで使用) */
  selector?: string;
  /** 入力する値 (fillで使用) */
  value?: string;
  /** 遷移先のURL (gotoで使用) */
  url?: string;
  /** タイムアウト時間（ミリ秒） */
  timeout?: number;
  /** 結果を格納するキー (getText, getAttributeで使用) */
  key?: string;
  /** 取得する属性名 (getAttributeで使用) */
  attribute?: string;
  /** 実行するスクリプト（非推奨：セキュリティリスクあり） */
  script?: string;
  /** フルページスクリーンショットを取得するか (screenshotで使用) */
  fullPage?: boolean;
  /** ナビゲーション完了の待機条件 */
  waitUntil?: 'load' | 'domcontentloaded' | 'networkidle';
}

/**
 * AWS認証情報の型定義。
 *
 * Amazon Bedrock AgentCore Browserに接続するために必要な
 * AWS認証情報とブラウザ識別子を含みます。
 */
export interface AwsCredentials {
  /** AWSアクセスキーID */
  accessKeyId: string;
  /** AWSシークレットアクセスキー */
  secretAccessKey: string;
  /** AWSセッショントークン（一時認証情報の場合） */
  sessionToken?: string;
  /** AWSリージョン（例: us-west-2） */
  region: string;
  /** AgentCore Browserの識別子 */
  browserIdentifier: string;
}

/**
 * ブラウザセッションの型定義。
 *
 * AgentCore Browserセッションの状態とCDP（Chrome DevTools Protocol）
 * 接続情報を保持します。
 */
export interface BrowserSession {
  /** セッションID（AgentCoreが発行） */
  sessionId: string;
  /** CDP WebSocket URL */
  cdpUrl: string;
  /** セッションの状態 */
  status: 'ACTIVE' | 'STOPPED' | 'FAILED';
}

/**
 * アクション実行結果の型定義。
 *
 * 個々のブラウザアクションの実行結果を表します。
 */
export interface ActionResult {
  /** 実行されたアクションのタイプ */
  type: string;
  /** 実行が成功したかどうか */
  success: boolean;
  /** アクションの実行結果データ（getText, getAttributeの結果など） */
  data?: any;
  /** エラーメッセージ（失敗時） */
  error?: string;
}

/**
 * 全体の実行結果の型定義。
 *
 * n8nノードの実行全体の結果を表します。セッション情報、
 * アクション結果、ログ、スクリーンショットなどを含みます。
 */
export interface ExecutionResult {
  /** 追加の任意プロパティ */
  [key: string]: any;
  /** 実行全体が成功したかどうか */
  success: boolean;
  /** ブラウザセッションID */
  sessionId: string;
  /** 各アクションの実行結果 */
  results: ActionResult[];
  /** LLMが生成したアクション（Execute Instructionモードの場合） */
  generatedActions?: BrowserAction[];
  /** 実行時間（ミリ秒） */
  executionTime: number;
  /** 実行ログ */
  logs: string[];
  /** スクリーンショット画像（Bufferとして） */
  screenshot?: Buffer;
  /** エラー情報（失敗時） */
  error?: {
    /** エラーコード */
    code: string;
    /** エラーメッセージ */
    message: string;
    /** エラー詳細情報 */
    detail?: any;
  };
}

/**
 * エラーコードの列挙型。
 *
 * システム内で使用される標準化されたエラーコードを定義します。
 * これにより、エラーハンドリングとユーザーへのエラー表示が統一されます。
 */
export enum ErrorCode {
  /** 認証失敗（AWS認証情報が無効、または権限不足） */
  AUTH_FAILED = 'AUTH_FAILED',
  /** セッション数上限超過 */
  SESSION_LIMIT = 'SESSION_LIMIT',
  /** ドメインがホワイトリストでブロックされた */
  DOMAIN_BLOCKED = 'DOMAIN_BLOCKED',
  /** LLMによるアクション変換エラー */
  LLM_CONVERSION_ERROR = 'LLM_CONVERSION_ERROR',
  /** Playwrightブラウザ操作エラー */
  PLAYWRIGHT_ERROR = 'PLAYWRIGHT_ERROR',
  /** タイムアウトエラー */
  TIMEOUT = 'TIMEOUT',
  /** 無効なアクション（スキーマ違反、禁止アクションなど） */
  INVALID_ACTION = 'INVALID_ACTION',
}
