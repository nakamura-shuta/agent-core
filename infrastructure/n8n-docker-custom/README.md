# n8n Custom Docker Image

このディレクトリには、AgentCore Browser カスタムノードを含む n8n カスタム Docker イメージの定義が含まれています。

## 概要

このカスタムイメージは以下を行います：

1. `n8nio/n8n:latest` をベースイメージとして使用
2. ビルド済みのカスタムノード (`n8n-nodes/dist`) をコンテナにコピー
3. カスタムノードの依存関係をインストール
4. ヘルスチェックを設定

## ビルド方法

### 前提条件

カスタムノードがビルド済みであること：

```bash
cd ../../n8n-nodes
npm install
npm run build
```

### ローカルビルド

```bash
# このディレクトリから実行
docker build -t n8n-agentcore:latest -f Dockerfile ../..

# または、プロジェクトルートから実行
docker build -t n8n-agentcore:latest -f infrastructure/n8n-docker-custom/Dockerfile .
```

### CDK デプロイ時

CDK は自動的にこの Dockerfile を使用してイメージをビルドし、ECR にプッシュします：

```typescript
const container = taskDefinition.addContainer('N8nContainer', {
  image: ecs.ContainerImage.fromAsset(
    path.join(__dirname, '../../../'),
    {
      file: 'infrastructure/n8n-docker-custom/Dockerfile',
    }
  ),
  // ...
});
```

## ディレクトリ構造

```
agent-core/
├── infrastructure/
│   └── n8n-docker-custom/
│       ├── Dockerfile          # カスタムイメージ定義
│       ├── .dockerignore       # ビルドコンテキスト除外設定
│       └── README.md           # このファイル
└── n8n-nodes/
    └── dist/                   # ビルド済みカスタムノード
```

## カスタムノードのロード確認

コンテナ起動後、以下のコマンドでカスタムノードがロードされているか確認できます：

```bash
# ECS タスク内で実行
ls -la /home/node/.n8n/custom/

# n8n ログで確認
docker logs <container-id> | grep -i "custom"
```

## トラブルシューティング

### カスタムノードが表示されない

1. **ビルド確認**:
   ```bash
   ls -la ../../n8n-nodes/dist/
   ```
   `nodes/`, `credentials/`, `utils/` が存在することを確認

2. **Docker イメージ確認**:
   ```bash
   docker run --rm n8n-agentcore:latest ls -la /home/node/.n8n/custom/
   ```

3. **n8n ログ確認**:
   ```bash
   docker logs <container-id>
   ```
   エラーメッセージを確認

### 依存関係エラー

カスタムノードの `package.json` が正しく配置されているか確認：

```bash
docker run --rm n8n-agentcore:latest cat /home/node/.n8n/custom/package.json
```

## セキュリティノート

- ベースイメージは `n8nio/n8n:latest` を使用
- 本番環境では特定のバージョンタグを使用することを推奨: `n8nio/n8n:1.x.x`
- カスタムノードは `node` ユーザー権限で実行
- 不要なファイルは `.dockerignore` で除外
