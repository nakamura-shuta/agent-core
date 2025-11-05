import { BedrockAgentCoreClient, StartBrowserSessionCommand, GetBrowserSessionCommand, StopBrowserSessionCommand } from '@aws-sdk/client-bedrock-agentcore';
import { SignatureV4 } from '@aws-sdk/signature-v4';
import { Sha256 } from '@aws-crypto/sha256-js';
import { HttpRequest } from '@aws-sdk/protocol-http';
import { chromium, Browser, Page } from 'playwright-core';
import { AwsCredentials, BrowserSession, BrowserAction, ActionResult, ErrorCode } from './types';

/**
 * Amazon Bedrock AgentCore Browserクライアントのラッパークラス。
 *
 * AWS AgentCore Browser APIとPlaywright Coreを組み合わせて、
 * ブラウザセッションの管理とブラウザ操作を提供します。
 *
 * 主な機能：
 * - ブラウザセッションの開始・停止
 * - SigV4認証を使用したCDP（Chrome DevTools Protocol）接続
 * - Playwrightによるブラウザ操作（goto, fill, click, screenshotなど）
 * - 実行ログの記録
 *
 * @example
 * ```ts
 * const client = new AgentCoreClient({
 *   accessKeyId: 'AKIA...',
 *   secretAccessKey: '...',
 *   region: 'us-west-2',
 *   browserIdentifier: 'browser-id'
 * });
 *
 * const session = await client.startSession();
 * await client.connectToBrowser(session.cdpUrl);
 * await client.executeActions([{ type: 'goto', url: 'https://example.com' }]);
 * await client.disconnect();
 * await client.stopSession(session.sessionId);
 * ```
 */
export class AgentCoreClient {
  /** Bedrock AgentCore APIクライアント */
  private client: BedrockAgentCoreClient;
  /** AWS認証情報とブラウザ識別子 */
  private credentials: AwsCredentials;
  /** Playwrightブラウザインスタンス */
  private browser?: Browser;
  /** 現在のブラウザページ */
  private page?: Page;
  /** 実行ログの配列 */
  private logs: string[] = [];

  /**
   * AgentCoreClientインスタンスを作成します。
   *
   * @param credentials - AWS認証情報とブラウザ識別子
   */
  constructor(credentials: AwsCredentials) {
    this.credentials = credentials;
    this.client = new BedrockAgentCoreClient({
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
      },
    });
  }

  /**
   * ブラウザセッションを開始します。
   *
   * AWS AgentCore Browserサービスに新しいブラウザセッションを作成し、
   * CDP（Chrome DevTools Protocol）接続用のURLを取得します。
   * デフォルトのセッションタイムアウトは15分です。
   *
   * @param sessionName - セッションの名前（オプション）。未指定の場合は自動生成されます。
   * @returns セッションID、CDP URL、ステータスを含むBrowserSessionオブジェクト
   * @throws {Error} セッション開始に失敗した場合、ErrorCode.AUTH_FAILEDエラー
   */
  async startSession(sessionName?: string): Promise<BrowserSession> {
    try {
      const command = new StartBrowserSessionCommand({
        browserIdentifier: this.credentials.browserIdentifier,
        name: sessionName || `n8n-session-${Date.now()}`,
        sessionTimeoutSeconds: 900, // 15 minutes default timeout
      });

      const response = await this.client.send(command);

      if (!response.sessionId) {
        throw new Error('Failed to start browser session: missing sessionId');
      }

      this.log(`Session started: ${response.sessionId}`);

      // GetBrowserSessionからCDP URLを取得
      const session = await this.getSession(response.sessionId);

      return session;
    } catch (error: any) {
      this.log(`Failed to start session: ${error.message}`);
      throw this.createError(ErrorCode.AUTH_FAILED, 'Failed to start browser session', error);
    }
  }

  /**
   * ブラウザセッションの状態を取得します。
   *
   * 指定されたセッションIDのブラウザセッション情報を取得し、
   * CDP接続用のWebSocket URLを含むセッション情報を返します。
   *
   * @param sessionId - 取得するセッションのID
   * @returns セッション情報（セッションID、CDP URL、ステータス）
   * @throws {Error} セッション取得に失敗した場合、ErrorCode.AUTH_FAILEDエラー
   */
  async getSession(sessionId: string): Promise<BrowserSession> {
    try {
      const command = new GetBrowserSessionCommand({
        browserIdentifier: this.credentials.browserIdentifier,
        sessionId,
      });

      const response = await this.client.send(command);

      const cdpUrl = response.streams?.automationStream?.streamEndpoint;
      if (!cdpUrl) {
        throw new Error('Failed to get browser session: missing cdpUrl');
      }

      return {
        sessionId,
        cdpUrl,
        status: 'ACTIVE',
      };
    } catch (error: any) {
      this.log(`Failed to get session: ${error.message}`);
      throw this.createError(ErrorCode.AUTH_FAILED, 'Failed to get browser session', error);
    }
  }

  /**
   * ブラウザセッションを停止します。
   *
   * 指定されたセッションIDのブラウザセッションを終了します。
   * セッション停止に失敗してもエラーはスローせず、ログに記録するのみです。
   * これにより、クリーンアップ処理が他のエラーで中断されることを防ぎます。
   *
   * @param sessionId - 停止するセッションのID
   */
  async stopSession(sessionId: string): Promise<void> {
    try {
      const command = new StopBrowserSessionCommand({
        browserIdentifier: this.credentials.browserIdentifier,
        sessionId,
      });

      await this.client.send(command);
      this.log(`Session stopped: ${sessionId}`);
    } catch (error: any) {
      this.log(`Failed to stop session: ${error.message}`);
      // セッション停止失敗時にエラーをスローしない
    }
  }

  /**
   * SigV4認証を使用してブラウザにCDP経由で接続します。
   *
   * AWS SigV4署名を生成し、WebSocket経由でChrome DevTools Protocolに接続します。
   * Playwrightを使用してブラウザインスタンスを取得し、既存のページがあれば再利用し、
   * なければ新しいページを作成します。
   *
   * @param cdpUrl - Chrome DevTools ProtocolのWebSocket URL
   * @throws {Error} ブラウザ接続に失敗した場合、ErrorCode.PLAYWRIGHT_ERRORエラー
   */
  async connectToBrowser(cdpUrl: string): Promise<void> {
    try {
      // SigV4ヘッダーを生成
      const headers = await this.generateSigV4Headers(cdpUrl);

      // ブラウザに接続
      this.browser = await chromium.connectOverCDP(cdpUrl, { headers });

      // ページを取得または作成
      const contexts = this.browser.contexts();
      if (contexts.length === 0) {
        const context = await this.browser.newContext();
        this.page = await context.newPage();
      } else {
        const pages = contexts[0].pages();
        this.page = pages.length > 0 ? pages[0] : await contexts[0].newPage();
      }

      this.log('Connected to browser via CDP');
    } catch (error: any) {
      this.log(`Failed to connect to browser: ${error.message}`);
      throw this.createError(ErrorCode.PLAYWRIGHT_ERROR, 'Failed to connect to browser', error);
    }
  }

  /**
   * ブラウザアクションを実行します。
   *
   * 指定されたアクションの配列を順次実行します。各アクションは独立しているため、
   * 1つのアクションが失敗しても、残りのアクションは引き続き実行されます。
   * 各アクションの成功・失敗の結果が配列として返されます。
   *
   * @param actions - 実行するブラウザアクションの配列
   * @returns 各アクションの実行結果を含むActionResult配列
   * @throws {Error} ブラウザが接続されていない場合
   */
  async executeActions(actions: BrowserAction[]): Promise<ActionResult[]> {
    if (!this.page) {
      throw new Error('Browser not connected. Call connectToBrowser first.');
    }

    const results: ActionResult[] = [];

    for (const action of actions) {
      try {
        const result = await this.executeAction(action);
        results.push(result);
        this.log(`Action ${action.type} executed successfully`);
      } catch (error: any) {
        this.log(`Action ${action.type} failed: ${error.message}`);
        results.push({
          type: action.type,
          success: false,
          error: error.message,
        });
        // 1つのアクションが失敗しても次のアクションを続行
      }
    }

    return results;
  }

  /**
   * 単一のブラウザアクションを実行します。
   *
   * アクションタイプに応じて、適切なPlaywright APIを呼び出します。
   * サポートされているアクション：
   * - goto: URLに遷移
   * - fill: 入力フィールドに値を設定
   * - click: 要素をクリック
   * - waitForSelector: 要素が表示されるまで待機
   * - waitForNavigation: ナビゲーション完了まで待機
   * - getText: 要素のテキストコンテンツを取得
   * - getAttribute: 要素の属性値を取得
   * - screenshot: スクリーンショットを撮影
   * - evaluate: JavaScriptコードを実行（非推奨：セキュリティリスクあり）
   *
   * @param action - 実行するブラウザアクション
   * @returns アクション実行結果（成功/失敗、データ）
   * @throws {Error} アクションの実行に失敗した場合、または不明なアクションタイプの場合
   */
  private async executeAction(action: BrowserAction): Promise<ActionResult> {
    if (!this.page) {
      throw new Error('Page not available');
    }

    const timeout = action.timeout || 30000;

    switch (action.type) {
      case 'goto':
        if (!action.url) throw new Error('URL is required for goto action');
        await this.page.goto(action.url, {
          waitUntil: action.waitUntil || 'load',
          timeout
        });
        return { type: action.type, success: true };

      case 'fill':
        if (!action.selector || action.value === undefined) {
          throw new Error('Selector and value are required for fill action');
        }
        await this.page.fill(action.selector, action.value, { timeout });
        return { type: action.type, success: true };

      case 'click':
        if (!action.selector) throw new Error('Selector is required for click action');
        await this.page.click(action.selector, { timeout });
        return { type: action.type, success: true };

      case 'waitForSelector':
        if (!action.selector) throw new Error('Selector is required for waitForSelector action');
        await this.page.waitForSelector(action.selector, { timeout });
        return { type: action.type, success: true };

      case 'waitForNavigation':
        await this.page.waitForLoadState(action.waitUntil || 'load', { timeout });
        return { type: action.type, success: true };

      case 'getText':
        if (!action.selector) throw new Error('Selector is required for getText action');
        const text = await this.page.textContent(action.selector, { timeout });
        return {
          type: action.type,
          success: true,
          data: { [action.key || 'text']: text }
        };

      case 'getAttribute':
        if (!action.selector || !action.attribute) {
          throw new Error('Selector and attribute are required for getAttribute action');
        }
        const value = await this.page.getAttribute(action.selector, action.attribute, { timeout });
        return {
          type: action.type,
          success: true,
          data: { [action.key || 'value']: value }
        };

      case 'screenshot':
        const screenshot = await this.page.screenshot({
          fullPage: action.fullPage || false,
          timeout
        });
        return {
          type: action.type,
          success: true,
          data: { screenshot }
        };

      case 'evaluate':
        if (!action.script) throw new Error('Script is required for evaluate action');
        const result = await this.page.evaluate(action.script);
        return {
          type: action.type,
          success: true,
          data: { [action.key || 'result']: result }
        };

      default:
        throw new Error(`Unknown action type: ${action.type}`);
    }
  }

  /**
   * ブラウザ接続を閉じます。
   *
   * Playwrightブラウザインスタンスとページ参照をクリーンアップします。
   * この操作後、再度connectToBrowserを呼び出さない限り、
   * ブラウザアクションを実行できなくなります。
   */
  async disconnect(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = undefined;
      this.page = undefined;
      this.log('Disconnected from browser');
    }
  }

  /**
   * 実行ログを取得します。
   *
   * これまでに記録されたすべてのログメッセージのコピーを返します。
   * タイムスタンプ付きでセッション開始、アクション実行、エラーなどが記録されています。
   *
   * @returns ログメッセージの配列（コピー）
   */
  getLogs(): string[] {
    return [...this.logs];
  }

  /**
   * WebSocket接続用のSigV4ヘッダーを生成します。
   *
   * AWS SigV4署名プロトコルを使用して、CDP WebSocket接続用の
   * 認証ヘッダーを生成します。これにより、AWS認証情報を使用して
   * AgentCore Browserへの安全な接続が可能になります。
   *
   * @param cdpUrl - CDP WebSocket URL
   * @returns 署名済みHTTPヘッダーのレコード
   */
  private async generateSigV4Headers(cdpUrl: string): Promise<Record<string, string>> {
    const url = new URL(cdpUrl);

    const request = new HttpRequest({
      method: 'GET',
      protocol: 'https:',
      hostname: url.hostname,
      path: url.pathname + url.search,
      headers: {
        host: url.hostname,
      },
    });

    const signer = new SignatureV4({
      service: 'bedrock-agentcore',
      region: this.credentials.region,
      credentials: {
        accessKeyId: this.credentials.accessKeyId,
        secretAccessKey: this.credentials.secretAccessKey,
        sessionToken: this.credentials.sessionToken,
      },
      sha256: Sha256,
    });

    const signedRequest = await signer.sign(request);

    return signedRequest.headers as Record<string, string>;
  }

  /**
   * ログメッセージを記録します。
   *
   * ISO形式のタイムスタンプ付きでメッセージをログ配列に追加します。
   * これらのログは後でgetLogs()で取得でき、デバッグやトラブルシューティングに使用されます。
   *
   * @param message - 記録するログメッセージ
   */
  private log(message: string): void {
    const timestamp = new Date().toISOString();
    this.logs.push(`[${timestamp}] ${message}`);
  }

  /**
   * エラーオブジェクトを作成します。
   *
   * 標準化されたエラーコードと詳細情報を含むエラーオブジェクトを生成します。
   * これにより、呼び出し側で適切なエラーハンドリングとユーザーへのエラー表示が可能になります。
   *
   * @param code - エラーコード（ErrorCode列挙型）
   * @param message - エラーメッセージ
   * @param originalError - 元のエラーオブジェクト（オプション）
   * @returns エラーコードと詳細情報を含むErrorオブジェクト
   */
  private createError(code: ErrorCode, message: string, originalError?: any): Error {
    const error = new Error(message) as any;
    error.code = code;
    error.detail = originalError?.message || originalError;
    return error;
  }
}
