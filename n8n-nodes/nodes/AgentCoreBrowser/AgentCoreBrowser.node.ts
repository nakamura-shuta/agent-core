import {
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeOperationError,
} from 'n8n-workflow';
import { AgentCoreClient } from '../../utils/agentcore-client';
import { BedrockClient } from '../../utils/bedrock-client';
import { SecurityValidator, SessionLimiter } from '../../utils/security';
import { BrowserAction, AwsCredentials, ExecutionResult, ErrorCode } from '../../utils/types';

/**
 * グローバルセッションリミッター。
 *
 * すべてのノードインスタンス間で共有され、同時実行可能なブラウザセッション数を制限します。
 * デフォルトでは最大3セッションまで許可されます。
 */
const sessionLimiter = new SessionLimiter(3);

/**
 * AgentCore Browserノードの実装クラス。
 *
 * Amazon Bedrock AgentCore Browserを使用したブラウザ自動化を提供するn8nカスタムノードです。
 *
 * 主な機能：
 * - Execute Actions: JSON形式のアクション配列を直接実行
 * - Execute Instruction: 自然言語指示をLLMでアクションに変換して実行
 *
 * セキュリティ機能：
 * - ドメインホワイトリスト
 * - 禁止アクションタイプのブロック
 * - セッション数制限
 * - 機密データのマスキング
 *
 * 各実行は以下の流れで処理されます：
 * 1. AWS認証情報の取得
 * 2. ブラウザセッションの開始
 * 3. CDP経由でブラウザに接続
 * 4. アクションの取得（JSON直接またはLLM変換）
 * 5. アクションのセキュリティ検証
 * 6. アクションの実行
 * 7. 結果の返却（スクリーンショット含む）
 * 8. セッションのクリーンアップ
 */
export class AgentCoreBrowser implements INodeType {
  /** n8nノードの定義（UI表示、パラメータ、動作設定） */
  description: INodeTypeDescription = {
    displayName: 'AgentCore Browser',
    name: 'agentCoreBrowser',
    icon: 'file:agentcore.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"]}}',
    description: 'Automate browser operations using Amazon Bedrock AgentCore',
    defaults: {
      name: 'AgentCore Browser',
    },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [
      {
        name: 'agentCoreAwsApi',
        required: true,
      },
    ],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        options: [
          {
            name: 'Execute Actions',
            value: 'executeActions',
            description: 'Execute predefined JSON actions',
            action: 'Execute browser actions from JSON',
          },
          {
            name: 'Execute Instruction',
            value: 'executeInstruction',
            description: 'Convert natural language to actions and execute',
            action: 'Execute browser actions from natural language',
          },
        ],
        default: 'executeActions',
      },
      // Execute Actions parameters
      {
        displayName: 'Target URL',
        name: 'targetUrl',
        type: 'string',
        displayOptions: {
          show: {
            operation: ['executeActions'],
          },
        },
        default: '',
        placeholder: 'https://example.com',
        description: 'Initial URL to navigate to',
      },
      {
        displayName: 'Actions (JSON)',
        name: 'actions',
        type: 'json',
        displayOptions: {
          show: {
            operation: ['executeActions'],
          },
        },
        default: '[]',
        required: true,
        description: 'Browser actions to execute in JSON format',
        placeholder: '[{"type": "goto", "url": "https://example.com"}, {"type": "screenshot", "fullPage": true}]',
      },
      // Execute Instruction parameters
      {
        displayName: 'Target URL',
        name: 'instructionUrl',
        type: 'string',
        displayOptions: {
          show: {
            operation: ['executeInstruction'],
          },
        },
        default: '',
        placeholder: 'https://example.com',
        description: 'Target URL for the instruction (optional)',
      },
      {
        displayName: 'Instruction',
        name: 'instruction',
        type: 'string',
        displayOptions: {
          show: {
            operation: ['executeInstruction'],
          },
        },
        typeOptions: {
          rows: 4,
        },
        default: '',
        required: true,
        description: 'Natural language instruction for browser automation',
        placeholder: 'Navigate to example.com and take a screenshot',
      },
      // Common parameters
      {
        displayName: 'Session Name',
        name: 'sessionName',
        type: 'string',
        default: '',
        description: 'Optional name for the browser session',
        placeholder: 'my-automation-session',
      },
      {
        displayName: 'Timeout (ms)',
        name: 'timeout',
        type: 'number',
        default: 60000,
        description: 'Maximum execution time in milliseconds',
      },
      {
        displayName: 'Allowed Domains',
        name: 'allowedDomains',
        type: 'string',
        default: '',
        description: 'Comma-separated list of allowed domains (e.g., example.com, *.test.com). Leave empty to allow all.',
        placeholder: 'example.com, *.test.com',
      },
    ],
  };

  /**
   * JSONパラメータからブラウザアクションの配列をパースします。
   *
   * n8nのJSON型パラメータは既にパース済みのオブジェクト/配列を返しますが、
   * 文字列や単一オブジェクトの場合もハンドリングします。
   *
   * @param context - n8n実行コンテキスト
   * @param itemIndex - アイテムインデックス
   * @returns パースされたブラウザアクションの配列
   * @throws {NodeOperationError} パースに失敗した場合
   */
  private static parseActionsFromParameter(context: IExecuteFunctions, itemIndex: number): BrowserAction[] {
    const rawActions = context.getNodeParameter('actions', itemIndex);

    // actionsが配列であることを保証
    if (Array.isArray(rawActions)) {
      return rawActions as BrowserAction[];
    } else if (typeof rawActions === 'string') {
      // フォールバック: 文字列としてパースを試みる
      try {
        return JSON.parse(rawActions) as BrowserAction[];
      } catch (e) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        throw new NodeOperationError(
          context.getNode(),
          `Failed to parse actions JSON: ${errorMessage}`
        );
      }
    } else if (rawActions && typeof rawActions === 'object') {
      // 配列ではなく単一のアクションオブジェクト - 配列でラップ
      return [rawActions] as BrowserAction[];
    } else {
      throw new NodeOperationError(
        context.getNode(),
        'Actions must be a JSON array or valid JSON string'
      );
    }
  }

  /**
   * 実行結果を構築します。
   *
   * アクション実行の結果、ログ、スクリーンショットなどを含む
   * ExecutionResultオブジェクトを生成します。機密データは自動的にマスキングされます。
   *
   * @param sessionId - セッションID
   * @param results - アクション実行結果の配列
   * @param logs - 実行ログ
   * @param executionTime - 実行時間（ミリ秒）
   * @param generatedActions - LLMが生成したアクション（オプション）
   * @returns 実行結果オブジェクト
   */
  private static buildExecutionResult(
    sessionId: string,
    results: any[],
    logs: string[],
    executionTime: number,
    generatedActions?: BrowserAction[]
  ): ExecutionResult {
    // スクリーンショットがあれば取得
    let screenshot: Buffer | undefined;
    for (const result of results) {
      if (result.data?.screenshot) {
        screenshot = result.data.screenshot;
        break;
      }
    }

    return {
      success: true,
      sessionId,
      results,
      generatedActions,
      executionTime,
      logs: logs.map(log => SecurityValidator.maskSensitiveData(log)),
      screenshot,
    };
  }

  /**
   * エラー実行結果を構築します。
   *
   * エラー情報を含むExecutionResultオブジェクトを生成します。
   * 機密データは自動的にマスキングされます。
   *
   * @param sessionId - セッションID（不明な場合は'unknown'）
   * @param error - エラーオブジェクト
   * @param logs - 実行ログ
   * @param executionTime - 実行時間（ミリ秒）
   * @returns エラー実行結果オブジェクト
   */
  private static buildErrorResult(
    sessionId: string,
    error: any,
    logs: string[],
    executionTime: number
  ): ExecutionResult {
    return {
      success: false,
      sessionId: sessionId || 'unknown',
      results: [],
      executionTime,
      logs: logs.map(log => SecurityValidator.maskSensitiveData(log)),
      error: {
        code: error.code || ErrorCode.PLAYWRIGHT_ERROR,
        message: error.message,
        detail: SecurityValidator.maskSensitiveData(error.detail),
      },
    };
  }

  /**
   * ノードの実行メソッド。
   *
   * n8nワークフローからノードが実行されるときに呼び出されます。
   * 各入力アイテムに対して、以下の処理を実行します：
   *
   * 1. AWS認証情報とパラメータの取得
   * 2. AgentCoreクライアントとBedrockクライアントの初期化
   * 3. セッション数制限のチェック
   * 4. ブラウザセッションの開始とCDP接続
   * 5. アクションの取得（operationに応じてJSONまたはLLM変換）
   * 6. セキュリティ検証
   * 7. アクションの実行
   * 8. 実行結果の構築（ログ、スクリーンショット含む）
   * 9. セッションのクリーンアップ（finally句で確実に実行）
   *
   * エラーハンドリング：
   * - 実行エラーは ExecutionResult の error フィールドに格納
   * - 機密データは自動的にマスキング
   * - セッションは失敗時も確実にクリーンアップ
   *
   * @param this - n8nの実行コンテキスト
   * @returns ノードの出力データ配列
   */
  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];

    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      try {
        const operation = this.getNodeParameter('operation', itemIndex) as string;

        // AWS認証情報を取得
        const credentials = await this.getCredentials('agentCoreAwsApi', itemIndex);
        const awsCredentials: AwsCredentials = {
          accessKeyId: credentials.accessKeyId as string,
          secretAccessKey: credentials.secretAccessKey as string,
          sessionToken: credentials.sessionToken as string | undefined,
          region: credentials.region as string,
          browserIdentifier: credentials.browserIdentifier as string,
        };

        // 共通パラメータを取得
        const sessionName = this.getNodeParameter('sessionName', itemIndex, '') as string;
        // timeoutパラメータは定義されているが、現在の実装では使用されていない
        // const timeout = this.getNodeParameter('timeout', itemIndex, 60000) as number;
        const allowedDomainsStr = this.getNodeParameter('allowedDomains', itemIndex, '') as string;
        const allowedDomains = allowedDomainsStr
          ? allowedDomainsStr.split(',').map(d => d.trim()).filter(d => d.length > 0)
          : [];

        // クライアントを初期化
        const agentCoreClient = new AgentCoreClient(awsCredentials);
        const bedrockClient = new BedrockClient(awsCredentials);
        const securityValidator = new SecurityValidator(allowedDomains);

        let sessionId: string | undefined;
        const startTime = Date.now();

        try {
          // セッション数制限をチェック
          if (!sessionLimiter.canCreateSession()) {
            throw new NodeOperationError(
              this.getNode(),
              'Session limit reached. Please wait for existing sessions to complete.',
              { itemIndex }
            );
          }

          // セッションを開始
          const session = await agentCoreClient.startSession(sessionName || undefined);
          sessionId = session.sessionId;
          sessionLimiter.addSession(sessionId);

          // ブラウザに接続
          await agentCoreClient.connectToBrowser(session.cdpUrl);

          // operationに基づいてアクションを取得
          let actions: BrowserAction[] = [];
          let generatedActions: BrowserAction[] | undefined;

          if (operation === 'executeActions') {
            actions = AgentCoreBrowser.parseActionsFromParameter(this, itemIndex);
          } else if (operation === 'executeInstruction') {
            const instruction = this.getNodeParameter('instruction', itemIndex) as string;
            const targetUrl = this.getNodeParameter('instructionUrl', itemIndex, '') as string;
            actions = await bedrockClient.convertInstructionToActions(instruction, targetUrl || undefined);
            generatedActions = actions;
          }

          // アクションを検証
          securityValidator.validateActions(actions);

          // アクションを実行
          const results = await agentCoreClient.executeActions(actions);

          // レスポンスを構築
          const executionTime = Date.now() - startTime;
          const logs = agentCoreClient.getLogs();

          const executionResult = AgentCoreBrowser.buildExecutionResult(
            sessionId,
            results,
            logs,
            executionTime,
            generatedActions
          );

          // データを返却
          const outputItem: INodeExecutionData = {
            json: executionResult,
          };

          // スクリーンショットが存在する場合、バイナリデータを追加
          if (executionResult.screenshot) {
            outputItem.binary = {
              screenshot: {
                data: executionResult.screenshot.toString('base64'),
                mimeType: 'image/png',
                fileExtension: 'png',
                fileName: `screenshot-${sessionId}.png`,
              },
            };
          }

          returnData.push(outputItem);

        } catch (error: any) {
          // エラーレスポンスを作成
          const executionTime = Date.now() - startTime;
          const logs = agentCoreClient.getLogs();

          const executionResult = AgentCoreBrowser.buildErrorResult(
            sessionId || 'unknown',
            error,
            logs,
            executionTime
          );

          returnData.push({
            json: executionResult,
          });

        } finally {
          // クリーンアップ
          try {
            await agentCoreClient.disconnect();
            if (sessionId) {
              await agentCoreClient.stopSession(sessionId);
              sessionLimiter.removeSession(sessionId);
            }
          } catch (cleanupError) {
            // クリーンアップエラーはログに記録するが、スローしない
            console.error('Cleanup error:', cleanupError);
          }
        }

      } catch (error: any) {
        // セッションライフサイクル外のエラーを処理
        throw new NodeOperationError(
          this.getNode(),
          `AgentCore Browser execution failed: ${error.message}`,
          { itemIndex }
        );
      }
    }

    return [returnData];
  }
}
