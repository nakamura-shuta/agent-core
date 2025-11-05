#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { NetworkStack } from '../lib/network-stack';
import { AgentCoreBrowserStack } from '../lib/agentcore-browser-stack';
import { N8nEcsStack } from '../lib/n8n-ecs-stack';

const app = new cdk.App();

// Get environment from context (default: dev)
const environment = app.node.tryGetContext('environment') || 'dev';

// AWS environment configuration
const accountFromEnv =
  process.env.CDK_DEFAULT_ACCOUNT || app.node.tryGetContext('account');

if (!accountFromEnv) {
  throw new Error(
    'CDK_DEFAULT_ACCOUNT is not set. Export CDK_DEFAULT_ACCOUNT=123456789012 or pass --context account=123456789012.'
  );
}

const env = {
  account: accountFromEnv,
  region: process.env.CDK_DEFAULT_REGION || 'us-west-2', // default region
};

// Network Stack (VPC, Subnets)
const networkStack = new NetworkStack(app, `NetworkStack-${environment}`, {
  env,
  environment,
  description: `Network infrastructure for n8n AgentCore Browser (${environment})`,
});

// AgentCore Browser Stack (Custom Resource for Browser creation)
const browserStack = new AgentCoreBrowserStack(app, `AgentCoreBrowserStack-${environment}`, {
  env,
  environment,
  description: `AgentCore Browser creation via Custom Resource (${environment})`,
});

// N8n ECS Stack (Fargate, ALB, EFS)
const n8nStack = new N8nEcsStack(app, `N8nEcsStack-${environment}`, {
  env,
  environment,
  vpc: networkStack.vpc,
  browserId: browserStack.browserId,
  description: `n8n on ECS Fargate with AgentCore Browser integration (${environment})`,
});

// Stack dependencies
browserStack.addDependency(networkStack);
n8nStack.addDependency(networkStack);
n8nStack.addDependency(browserStack);

// App tags
cdk.Tags.of(app).add('Project', 'n8n-agentcore-browser');
cdk.Tags.of(app).add('Environment', environment);
cdk.Tags.of(app).add('ManagedBy', 'CDK');

app.synth();
