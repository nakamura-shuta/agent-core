import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { BrowserAction, AwsCredentials, ErrorCode } from './types';

/**
 * 自然言語指示をブラウザアクションに変換するBedrockクライアント。
 *
 * Amazon Bedrock上のClaude LLMを使用して、ユーザーの自然言語指示を
 * Playwrightで実行可能なブラウザアクションの配列に変換します。
 *
 * LLMには詳細なプロンプトテンプレートが提供され、適切なセレクタの選択、
 * アクションの順序、セキュリティ制約（evaluateの禁止など）が指示されます。
 *
 * @example
 * ```ts
 * const client = new BedrockClient({
 *   accessKeyId: 'AKIA...',
 *   secretAccessKey: '...',
 *   region: 'us-west-2',
 *   browserIdentifier: 'browser-id'
 * });
 *
 * const actions = await client.convertInstructionToActions(
 *   'example.comにアクセスしてスクリーンショットを撮影',
 *   'https://example.com'
 * );
 * // => [
 * //   { type: 'goto', url: 'https://example.com' },
 * //   { type: 'screenshot', fullPage: true }
 * // ]
 * ```
 */
export class BedrockClient {
  /** Bedrock Runtime APIクライアント */
  private client: BedrockRuntimeClient;
  /** 使用するBedrockモデルID */
  private modelId: string;

  /**
   * BedrockClientインスタンスを作成します。
   *
   * @param credentials - AWS認証情報
   * @param modelId - 使用するBedrockモデルID（デフォルト: Claude Haiku 4.5）
   */
  constructor(credentials: AwsCredentials, modelId = 'anthropic.claude-haiku-4-5-20251001-v1:0') {
    this.modelId = modelId;
    this.client = new BedrockRuntimeClient({
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
      },
    });
  }

  /**
   * 自然言語の指示をブラウザアクションに変換します。
   *
   * Bedrock上のLLMに指示を送信し、ブラウザアクションのJSON配列を生成します。
   * LLMの出力からJSON配列を抽出し、パースして返します。
   *
   * LLMには以下が指示されます：
   * - 使用可能なアクションタイプとその例
   * - セレクタの書き方（具体的で確実なものを優先）
   * - セキュリティ制約（evaluateアクションの禁止）
   * - 出力フォーマット（JSON配列のみ）
   *
   * @param instruction - ユーザーの自然言語指示（例: 「Googleで検索してスクリーンショット」）
   * @param targetUrl - 対象URL（オプション）。指定された場合はプロンプトに含まれます
   * @returns 生成されたブラウザアクションの配列
   * @throws {Error} LLM呼び出しまたはJSON解析に失敗した場合、ErrorCode.LLM_CONVERSION_ERRORエラー
   */
  async convertInstructionToActions(
    instruction: string,
    targetUrl?: string
  ): Promise<BrowserAction[]> {
    try {
      const prompt = this.buildPrompt(instruction, targetUrl);

      const response = await this.client.send(
        new InvokeModelCommand({
          modelId: this.modelId,
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({
            anthropic_version: 'bedrock-2023-05-31',
            max_tokens: 2000,
            temperature: 0,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: prompt,
                  },
                ],
              },
            ],
          }),
        })
      );

      const result = JSON.parse(new TextDecoder().decode(response.body));
      const content = result.content[0].text;

      // LLM出力からJSON配列を抽出
      const actions = this.extractActions(content);

      return actions;
    } catch (error: any) {
      const err = new Error(`Failed to convert instruction to actions: ${error.message}`) as any;
      err.code = ErrorCode.LLM_CONVERSION_ERROR;
      err.detail = error;
      throw err;
    }
  }

  /**
   * LLM用のプロンプトを構築します。
   *
   * ユーザーの指示を含む詳細なプロンプトを生成します。プロンプトには以下が含まれます：
   * - 使用可能なアクションタイプの一覧と例
   * - セレクタの書き方のガイドライン
   * - セキュリティ制約（evaluateの禁止）
   * - 出力フォーマットの指定（JSON配列のみ）
   * - 実例（フォーム送信、スクリーンショット取得）
   *
   * @param instruction - ユーザーの自然言語指示
   * @param targetUrl - 対象URL（オプション）
   * @returns LLMに送信するプロンプト文字列
   */
  private buildPrompt(instruction: string, targetUrl?: string): string {
    return `あなたはWebブラウザ自動化のエキスパートです。ユーザーの自然言語指示を、Playwrightで実行可能なアクション配列に変換してください。

使用可能なアクション:

1. goto: URLに遷移
   例: {"type": "goto", "url": "https://example.com"}

2. fill: フォーム入力
   例: {"type": "fill", "selector": "input[name='username']", "value": "testuser"}

3. click: クリック
   例: {"type": "click", "selector": "button[type='submit']"}

4. waitForSelector: 要素待機
   例: {"type": "waitForSelector", "selector": "#result", "timeout": 5000}

5. waitForNavigation: ナビゲーション待機
   例: {"type": "waitForNavigation"}

6. getText: テキスト取得
   例: {"type": "getText", "selector": "h1", "key": "title"}

7. getAttribute: 属性取得
   例: {"type": "getAttribute", "selector": "img", "attribute": "src", "key": "imageUrl"}

8. screenshot: スクリーンショット
   例: {"type": "screenshot", "fullPage": true}

重要なルール:
- 必ずJSON配列のみを返してください（説明文は不要）
- セレクタは具体的に指定（ID、name属性、CSSセレクタなど）
- セレクタはシンプルで確実なものを優先
- フォーム送信ボタンは "button" を使用（"button[type='submit']" は使わない）
- フォーム送信後は waitForNavigation を含める
- スクリーンショットや結果取得が必要な場合は明示的に含める
- evaluate アクションは使用しないでください（セキュリティ上の理由）

例1（フォーム送信）:
指示: "フォームに名前'田中'、メール'tanaka@example.com'を入力して送信"
出力: [
  {"type": "fill", "selector": "input[name='name']", "value": "田中"},
  {"type": "fill", "selector": "input[name='email']", "value": "tanaka@example.com"},
  {"type": "click", "selector": "button"},
  {"type": "waitForNavigation"}
]

例2（スクリーンショット）:
指示: "https://example.com にアクセスしてスクリーンショット取得"
出力: [
  {"type": "goto", "url": "https://example.com"},
  {"type": "screenshot", "fullPage": true}
]

${targetUrl ? `対象URL: ${targetUrl}` : ''}

ユーザーの指示:
${instruction}

JSON配列のみを返してください:`;
  }

  /**
   * LLM出力からJSON配列を抽出します。
   *
   * LLMの出力テキストからコードブロック（```json ... ```）を削除し、
   * JSONとしてパースします。LLMが配列以外を返した場合はエラーをスローします。
   *
   * @param content - LLMからの出力テキスト
   * @returns パースされたブラウザアクションの配列
   * @throws {Error} JSON解析に失敗した場合、または配列でない場合
   */
  private extractActions(content: string): BrowserAction[] {
    try {
      // コードブロックを削除
      const cleaned = content
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .trim();

      // JSON配列をパース
      const actions = JSON.parse(cleaned);

      if (!Array.isArray(actions)) {
        throw new Error('LLM output is not an array');
      }

      return actions;
    } catch (error: any) {
      throw new Error(`Failed to parse LLM output: ${error.message}`);
    }
  }
}
