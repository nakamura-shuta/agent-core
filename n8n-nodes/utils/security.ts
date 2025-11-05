import Ajv from 'ajv';
import { BrowserAction, ErrorCode } from './types';

/**
 * セキュリティ上の理由で禁止されているアクションタイプのリスト。
 *
 * これらのアクションは任意のコード実行を許可するため、悪用される可能性があります。
 * 攻撃者によるブラウザ操作の乗っ取りや、機密情報の窃取を防ぐために、
 * これらのアクションタイプは明示的にブロックされます。
 *
 * @constant
 */
const FORBIDDEN_ACTIONS = ['evaluate', 'executeCdpCommand', 'addInitScript'];

/**
 * ブラウザアクションを検証するためのJSONスキーマ定義。
 *
 * すべてのアクションオブジェクトが期待される構造と型に準拠していることを保証します。
 * Ajvライブラリを使用して、実行時にアクションオブジェクトの妥当性を検証し、
 * 不正な形式のアクションがブラウザに渡されることを防ぎます。
 *
 * @constant
 */
const actionSchema = {
  type: 'object',
  required: ['type'],
  properties: {
    type: {
      type: 'string',
      enum: ['goto', 'fill', 'click', 'waitForSelector', 'waitForNavigation', 'getText', 'getAttribute', 'screenshot']
    },
    selector: { type: 'string' },
    value: { type: 'string' },
    url: { type: 'string' },
    timeout: { type: 'number' },
    key: { type: 'string' },
    attribute: { type: 'string' },
    fullPage: { type: 'boolean' },
    waitUntil: {
      type: 'string',
      enum: ['load', 'domcontentloaded', 'networkidle']
    }
  },
  additionalProperties: false
};

/**
 * ブラウザアクションをセキュリティルールに基づいて検証するクラス。
 *
 * このクラスは、ブラウザアクションの包括的なセキュリティ検証を提供します：
 * - 任意のコード実行が可能な禁止アクションタイプをブロック
 * - JSONスキーマに基づいてアクション構造を検証
 * - ドメインホワイトリストの適用（設定されている場合）
 * - ログ出力時の機密データマスキング
 *
 * これにより、n8nワークフローが悪意のあるアクションを実行することを防ぎ、
 * 信頼できるドメインのみへのアクセスを保証し、ログに機密情報が含まれないようにします。
 *
 * @example
 * ```ts
 * // ドメインホワイトリストを指定して作成
 * const validator = new SecurityValidator(['example.com', '*.trusted.com']);
 *
 * // アクションを検証
 * validator.validateActions([
 *   { type: 'goto', url: 'https://example.com' },
 *   { type: 'screenshot' }
 * ]);
 * ```
 */
export class SecurityValidator {
  /** Ajv JSONスキーマバリデーター */
  private ajv: Ajv;
  /** 許可されたドメインのリスト（ワイルドカード対応） */
  private allowedDomains: string[];

  /**
   * SecurityValidatorインスタンスを作成します。
   *
   * @param allowedDomains - 許可されたドメインのリスト（オプション）。
   *                         ワイルドカードをサポート（例: '*.example.com'）。
   *                         空の配列の場合、ドメイン制限は適用されません。
   */
  constructor(allowedDomains: string[] = []) {
    this.ajv = new Ajv();
    this.allowedDomains = allowedDomains;
  }

  /**
   * ブラウザアクションの配列をすべてのセキュリティルールに基づいて検証します。
   *
   * このメソッドは3つの検証チェックを実行します：
   * 1. 禁止されたアクションタイプのチェック
   * 2. アクションスキーマの検証
   * 3. ドメインホワイトリストのチェック（設定されている場合）
   *
   * いずれかの検証が失敗した場合、適切なエラーコードを含むエラーをスローします。
   * これにより、不正なアクションがブラウザに渡される前にブロックされます。
   *
   * @param actions - 検証するブラウザアクションの配列
   * @throws {Error} 検証が失敗した場合、ErrorCode.INVALID_ACTIONエラー
   * @throws {Error} ドメインがホワイトリストにない場合、ErrorCode.DOMAIN_BLOCKEDエラー
   */
  validateActions(actions: BrowserAction[]): void {
    // 禁止アクションのチェック
    this.checkForbiddenActions(actions);

    // アクションスキーマの検証
    this.validateSchema(actions);

    // ドメインホワイトリストのチェック
    if (this.allowedDomains.length > 0) {
      this.checkDomainWhitelist(actions);
    }
  }

  /**
   * 禁止されたアクションタイプをチェックします。
   *
   * FORBIDDEN_ACTIONSリストに含まれるアクションタイプが見つかった場合、
   * セキュリティエラーをスローします。これにより、任意のコード実行を
   * 可能にする危険なアクションがブロックされます。
   *
   * @param actions - チェックするアクションの配列
   * @throws {Error} 禁止されたアクションタイプが見つかった場合
   */
  private checkForbiddenActions(actions: BrowserAction[]): void {
    for (const action of actions) {
      if (FORBIDDEN_ACTIONS.includes(action.type)) {
        const error = new Error(
          `Forbidden action type: ${action.type}. This action is blocked for security reasons.`
        ) as any;
        error.code = ErrorCode.INVALID_ACTION;
        error.detail = { action, forbiddenTypes: FORBIDDEN_ACTIONS };
        throw error;
      }
    }
  }

  /**
   * アクションをJSONスキーマに基づいて検証します。
   *
   * 各アクションオブジェクトが定義されたスキーマに準拠しているかを検証します。
   * 不正なプロパティや型、必須フィールドの欠落などがある場合はエラーをスローします。
   *
   * @param actions - 検証するアクションの配列
   * @throws {Error} スキーマ検証が失敗した場合
   */
  private validateSchema(actions: BrowserAction[]): void {
    const validate = this.ajv.compile({
      type: 'array',
      items: actionSchema
    });

    const valid = validate(actions);

    if (!valid) {
      const error = new Error(
        `Invalid action schema: ${this.ajv.errorsText(validate.errors)}`
      ) as any;
      error.code = ErrorCode.INVALID_ACTION;
      error.detail = validate.errors;
      throw error;
    }
  }

  /**
   * gotoアクションのURLが許可されたドメインに含まれているかをチェックします。
   *
   * ドメインホワイトリストが設定されている場合、すべてのgotoアクションのURLが
   * 許可されたドメインに一致するかを検証します。ワイルドカード（*.example.com）
   * の使用もサポートしています。
   *
   * @param actions - チェックするアクションの配列
   * @throws {Error} 許可されていないドメインへのアクセスが見つかった場合
   */
  private checkDomainWhitelist(actions: BrowserAction[]): void {
    for (const action of actions) {
      if (action.type === 'goto' && action.url) {
        const url = new URL(action.url);
        const hostname = url.hostname;

        const isAllowed = this.allowedDomains.some(domain => {
          // ワイルドカードドメインのサポート (例: *.example.com)
          if (domain.startsWith('*.')) {
            const baseDomain = domain.slice(2);
            return hostname.endsWith(baseDomain);
          }
          return hostname === domain;
        });

        if (!isAllowed) {
          const error = new Error(
            `Domain not allowed: ${hostname}. Only allowed domains: ${this.allowedDomains.join(', ')}`
          ) as any;
          error.code = ErrorCode.DOMAIN_BLOCKED;
          error.detail = { url: action.url, allowedDomains: this.allowedDomains };
          throw error;
        }
      }
    }
  }

  /**
   * ログ出力時に機密データをマスキングします。
   *
   * パスワード、メールアドレス、クレジットカード番号、AWSアクセスキーなどの
   * 機密情報を検出し、アスタリスクでマスキングします。文字列、配列、
   * オブジェクトなど、さまざまなデータ型に対応しています。
   *
   * これにより、ログファイルやエラーメッセージに機密情報が平文で記録されることを防ぎます。
   *
   * @param data - マスキングするデータ（文字列、配列、オブジェクトなど）
   * @returns マスキングされたデータ
   * @example
   * ```ts
   * // 文字列のマスキング
   * maskSensitiveData('password=secret123') // => 'password=***'
   *
   * // オブジェクトのマスキング
   * maskSensitiveData({ user: 'john', password: 'secret' })
   * // => { user: 'john', password: '***' }
   * ```
   */
  static maskSensitiveData(data: any): any {
    if (typeof data === 'string') {
      return data
        // パスワードのマスキング
        .replace(/(password|pass|pwd)['"]?\s*[:=]\s*['"]?([^'",\s}]+)/gi, '$1=***')
        // メールアドレスのマスキング
        .replace(/([a-zA-Z0-9._%+-]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, '***@$2')
        // クレジットカード番号のマスキング
        .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '****-****-****-****')
        // AWSアクセスキーのマスキング
        .replace(/AKIA[0-9A-Z]{16}/g, 'AKIA****************');
    }

    if (Array.isArray(data)) {
      return data.map(item => SecurityValidator.maskSensitiveData(item));
    }

    if (typeof data === 'object' && data !== null) {
      const masked: any = {};
      for (const [key, value] of Object.entries(data)) {
        if (key.toLowerCase().includes('password') ||
            key.toLowerCase().includes('secret') ||
            key.toLowerCase().includes('token')) {
          masked[key] = '***';
        } else {
          masked[key] = SecurityValidator.maskSensitiveData(value);
        }
      }
      return masked;
    }

    return data;
  }
}

/**
 * セッション管理のためのレート制限クラス。
 *
 * 同時に実行可能なブラウザセッション数を制限します。
 * これにより、リソース消費を抑え、AWS AgentCore Browserの
 * 同時セッション制限を超えないようにします。
 *
 * @example
 * ```ts
 * const limiter = new SessionLimiter(3); // 最大3セッション
 *
 * if (limiter.canCreateSession()) {
 *   limiter.addSession('session-123');
 * }
 *
 * // セッション完了後
 * limiter.removeSession('session-123');
 * ```
 */
export class SessionLimiter {
  /** アクティブなセッションIDのセット */
  private activeSessions: Set<string> = new Set();
  /** 許可される最大セッション数 */
  private maxSessions: number;

  /**
   * SessionLimiterインスタンスを作成します。
   *
   * @param maxSessions - 許可される最大セッション数（デフォルト: 3）
   */
  constructor(maxSessions: number = 3) {
    this.maxSessions = maxSessions;
  }

  /**
   * 新しいセッションを作成できるかどうかをチェックします。
   *
   * @returns セッション数が上限未満の場合はtrue、それ以外はfalse
   */
  canCreateSession(): boolean {
    return this.activeSessions.size < this.maxSessions;
  }

  /**
   * セッションをアクティブセッションリストに追加します。
   *
   * セッション数が上限に達している場合はエラーをスローします。
   *
   * @param sessionId - 追加するセッションのID
   * @throws {Error} セッション数が上限に達している場合、ErrorCode.SESSION_LIMITエラー
   */
  addSession(sessionId: string): void {
    if (!this.canCreateSession()) {
      const error = new Error(
        `Session limit reached: ${this.maxSessions}. Please wait for existing sessions to complete.`
      ) as any;
      error.code = ErrorCode.SESSION_LIMIT;
      error.detail = { activeSessions: this.activeSessions.size, maxSessions: this.maxSessions };
      throw error;
    }
    this.activeSessions.add(sessionId);
  }

  /**
   * セッションをアクティブセッションリストから削除します。
   *
   * セッションが完了したときに呼び出され、新しいセッションの作成を可能にします。
   *
   * @param sessionId - 削除するセッションのID
   */
  removeSession(sessionId: string): void {
    this.activeSessions.delete(sessionId);
  }

  /**
   * 現在のアクティブセッション数を取得します。
   *
   * @returns アクティブなセッションの数
   */
  getActiveSessionCount(): number {
    return this.activeSessions.size;
  }
}
