# n8n AgentCore Browser

n8n と Amazon Bedrock AgentCore Browser のデモ。

## 特徴

- ECS Fargate でサーバーレス運用
- n8n の UI でノーコード自動化

## クイックスタート

### 前提条件

- AWS CLI v2
- Node.js 20.0.0+

### デプロイ

```bash
# 1. n8n カスタムノードビルド
cd n8n-nodes
npm install && npm run build
cd ..

# 2. Lambda関数ビルド
cd infrastructure/lambda/browser-custom-resource
npm install && npm run build
cd ../../cdk

# 3. AWS設定
export CDK_DEFAULT_ACCOUNT=<your-aws-account-id>
export CDK_DEFAULT_REGION=us-west-2

# 4. デプロイ
npm install
npx cdk bootstrap
npx cdk deploy --all
```

### アクセス

デプロイ完了後、ECS TaskのパブリックIPを取得：

```bash
aws ecs list-tasks --cluster n8n-cluster-dev --region us-west-2 --query 'taskArns[0]' --output text | \
xargs -I {} aws ecs describe-tasks --cluster n8n-cluster-dev --tasks {} --region us-west-2 \
--query 'tasks[0].attachments[0].details[?name==`networkInterfaceId`].value' --output text | \
xargs -I {} aws ec2 describe-network-interfaces --network-interface-ids {} --region us-west-2 \
--query 'NetworkInterfaces[0].Association.PublicIp' --output text
```

ブラウザで `http://<IP>:5678` にアクセス（初回: admin/admin）
