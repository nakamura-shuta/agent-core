import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import * as path from 'path';

export interface AgentCoreBrowserStackProps extends cdk.StackProps {
  environment: string;
}

export class AgentCoreBrowserStack extends cdk.Stack {
  public readonly browserId: string;
  public readonly browserArn: string;

  constructor(scope: Construct, id: string, props: AgentCoreBrowserStackProps) {
    super(scope, id, props);

    // Lambda execution role
    const lambdaRole = new iam.Role(this, 'BrowserCustomResourceRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
      ],
    });

    // Add permissions for AgentCore Browser operations
    lambdaRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          'bedrock-agentcore:CreateBrowser',
          'bedrock-agentcore:DeleteBrowser',
          'bedrock-agentcore:GetBrowser',
          'bedrock-agentcore:ListBrowsers',
        ],
        resources: ['*'],
      })
    );

    // Lambda function for Custom Resource
    const browserCustomResourceLambda = new lambda.Function(this, 'BrowserCustomResourceFunction', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(
        path.join(__dirname, '../../lambda/browser-custom-resource/dist')
      ),
      timeout: cdk.Duration.minutes(10),
      role: lambdaRole,
      logRetention: logs.RetentionDays.ONE_WEEK,
      description: 'Custom Resource for creating AgentCore Browser',
    });

    // Grant CloudFormation permission to invoke Lambda
    browserCustomResourceLambda.grantInvoke(new iam.ServicePrincipal('cloudformation.amazonaws.com'));

    // Custom Resource (directly using Lambda function without Provider wrapper)
    // This avoids the Provider framework which was causing PhysicalResourceId issues
    const browserResource = new cdk.CustomResource(this, 'AgentCoreBrowser', {
      serviceToken: browserCustomResourceLambda.functionArn,
      properties: {
        BrowserName: `n8n_browser_${props.environment}`, // Use underscore instead of hyphen (AWS naming constraint)
        NetworkMode: 'PUBLIC',
        Description: `AgentCore Browser for n8n (${props.environment})`,
      },
    });

    // Export browser information
    this.browserId = browserResource.getAttString('BrowserId');
    this.browserArn = browserResource.getAttString('BrowserArn');

    // CloudFormation outputs
    new cdk.CfnOutput(this, 'BrowserId', {
      value: this.browserId,
      description: 'AgentCore Browser ID',
      exportName: `${props.environment}-AgentCoreBrowserId`,
    });

    new cdk.CfnOutput(this, 'BrowserArn', {
      value: this.browserArn,
      description: 'AgentCore Browser ARN',
      exportName: `${props.environment}-AgentCoreBrowserArn`,
    });

    // Add tags
    cdk.Tags.of(this).add('Environment', props.environment);
    cdk.Tags.of(this).add('Project', 'n8n-agentcore-browser');
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
  }
}
