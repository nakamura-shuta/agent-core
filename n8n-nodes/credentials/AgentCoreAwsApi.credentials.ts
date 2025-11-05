import {
  IAuthenticateGeneric,
  ICredentialType,
  INodeProperties,
} from 'n8n-workflow';

/**
 * AgentCore AWS API用のn8n認証情報タイプ定義。
 *
 * Amazon Bedrock AgentCore Browserサービスに接続するために必要な
 * AWS認証情報とブラウザ識別子を定義します。
 *
 * 必須フィールド：
 * - AWS Access Key ID: AWS IAMユーザーのアクセスキー
 * - AWS Secret Access Key: AWS IAMユーザーのシークレットキー
 * - Region: AgentCore Browserが利用可能なリージョン
 * - Browser Identifier: AgentCoreブラウザの識別子
 *
 * オプションフィールド：
 * - Session Token: 一時認証情報のセッショントークン
 *
 * 認証はAWS SDKを介してプログラム的に処理されるため、
 * HTTP認証やn8nの認証情報テストは使用されません。
 */
export class AgentCoreAwsApi implements ICredentialType {
  /** n8n内部での認証情報タイプ名 */
  name = 'agentCoreAwsApi';
  /** n8n UIに表示される認証情報名 */
  displayName = 'AgentCore AWS API';
  /** ドキュメントURL */
  documentationUrl = 'https://docs.aws.amazon.com/bedrock/';
  /** 認証情報フィールドの定義 */
  properties: INodeProperties[] = [
    {
      displayName: 'AWS Access Key ID',
      name: 'accessKeyId',
      type: 'string',
      default: '',
      required: true,
      description: 'AWS Access Key ID for authentication',
    },
    {
      displayName: 'AWS Secret Access Key',
      name: 'secretAccessKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'AWS Secret Access Key for authentication',
    },
    {
      displayName: 'Session Token',
      name: 'sessionToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description: 'Optional AWS Session Token for temporary credentials',
    },
    {
      displayName: 'Region',
      name: 'region',
      type: 'string',
      default: 'us-west-2',
      required: true,
      description: 'AWS region where AgentCore Browser is available',
      placeholder: 'us-west-2',
    },
    {
      displayName: 'Browser Identifier',
      name: 'browserIdentifier',
      type: 'string',
      default: '',
      required: true,
      description: 'AgentCore Browser identifier (e.g., browser-v1)',
      placeholder: 'browser-v1',
    },
  ];

  /**
   * 認証設定。
   *
   * AWS SDKを使用してプログラム的に認証を処理するため、
   * n8nのHTTP認証機能は使用しません。
   */
  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {},
  };

  /**
   * 認証情報テストは無効化されています。
   *
   * AgentCore BrowserはAWS SDK経由の認証が必要なため、
   * n8nの標準的な認証情報テストは使用できません。
   * 認証の検証は、ノードが実際に使用されるときに実行されます。
   */
}
