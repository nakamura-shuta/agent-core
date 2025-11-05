import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import * as path from 'path';

export interface N8nEcsStackProps extends cdk.StackProps {
  vpc: ec2.Vpc;
  browserId: string;
  environment: string;
}

export class N8nEcsStack extends cdk.Stack {
  public readonly serviceName: string;

  constructor(scope: Construct, id: string, props: N8nEcsStackProps) {
    super(scope, id, props);

    // S3 Bucket for n8n data backup
    const dataBucket = new s3.Bucket(this, 'N8nDataBucket', {
      bucketName: `n8n-data-${props.environment}-${this.account}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      autoDeleteObjects: false,
      versioned: true, // Enable versioning for data protection
      lifecycleRules: [
        {
          noncurrentVersionExpiration: cdk.Duration.days(30),
        },
      ],
    });

    // ECS Cluster
    const cluster = new ecs.Cluster(this, 'N8nCluster', {
      vpc: props.vpc,
      clusterName: `n8n-cluster-${props.environment}`,
    });

    // Security Group for n8n (allow HTTP access on port 5678)
    const n8nSecurityGroup = new ec2.SecurityGroup(this, 'N8nSecurityGroup', {
      vpc: props.vpc,
      description: 'Security group for n8n ECS service',
      allowAllOutbound: true,
    });

    // Allow inbound HTTP traffic on port 5678
    n8nSecurityGroup.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(5678),
      'Allow HTTP access to n8n'
    );

    // Task Role
    const taskRole = new iam.Role(this, 'N8nTaskRole', {
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
    });

    // Add S3 permissions for data backup/restore
    taskRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          's3:GetObject',
          's3:PutObject',
          's3:DeleteObject',
          's3:ListBucket',
        ],
        resources: [
          dataBucket.bucketArn,
          `${dataBucket.bucketArn}/*`,
        ],
      })
    );

    // Add AgentCore Browser permissions
    taskRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          'bedrock-agentcore:StartBrowserSession',
          'bedrock-agentcore:GetBrowserSession',
          'bedrock-agentcore:StopBrowserSession',
        ],
        resources: ['*'],
      })
    );

    // Add Bedrock permissions
    taskRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['bedrock:InvokeModel'],
        resources: [
          `arn:aws:bedrock:${this.region}::inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0`,
        ],
      })
    );

    // Task Execution Role
    const taskExecutionRole = new iam.Role(this, 'N8nTaskExecutionRole', {
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonECSTaskExecutionRolePolicy'),
      ],
    });

    // CloudWatch Log Group
    const logGroup = new logs.LogGroup(this, 'N8nLogGroup', {
      logGroupName: `/ecs/n8n-${props.environment}`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Task Definition (no EFS volume)
    const taskDefinition = new ecs.FargateTaskDefinition(this, 'N8nTaskDef', {
      cpu: 512,
      memoryLimitMiB: 2048,
      taskRole,
      executionRole: taskExecutionRole,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });

    // Add container with custom Docker image including AgentCore Browser node
    const container = taskDefinition.addContainer('N8nContainer', {
      image: ecs.ContainerImage.fromAsset(
        path.join(__dirname, '../../../'),
        {
          file: 'infrastructure/n8n-docker-custom/Dockerfile',
          exclude: [
            'node_modules',
            'dist',
            '.git',
            '.gitignore',
            '.work',
            'docs',
            'scripts',
            'src',
            '*.md',
            '.env*',
            'infrastructure/cdk/cdk.out',
            'infrastructure/cdk/.cdk.staging',
            'infrastructure/cdk/node_modules',
            'infrastructure/lambda/*/node_modules',
            'infrastructure/lambda/*/dist',
          ],
        }
      ),
      logging: ecs.LogDriver.awsLogs({
        logGroup,
        streamPrefix: 'n8n',
      }),
      environment: {
        N8N_HOST: '0.0.0.0',
        N8N_PORT: '5678',
        N8N_PROTOCOL: 'http',
        N8N_SECURE_COOKIE: 'false', // Disable secure cookie for HTTP access
        BROWSER_IDENTIFIER: props.browserId,
        AWS_REGION: this.region,
        NODE_ENV: props.environment,
        BACKUP_BUCKET: dataBucket.bucketName, // S3 bucket for backups
        BACKUP_INTERVAL: '3600', // Backup every hour (in seconds)
      },
      portMappings: [
        {
          containerPort: 5678,
          protocol: ecs.Protocol.TCP,
        },
      ],
    });

    // ECS Service (Public subnet with public IP - cost-optimized: no ALB)
    const service = new ecs.FargateService(this, 'N8nService', {
      cluster,
      taskDefinition,
      desiredCount: 1,
      assignPublicIp: true, // Assign public IP for direct access
      vpcSubnets: {
        subnetType: ec2.SubnetType.PUBLIC,
      },
      securityGroups: [n8nSecurityGroup],
    });

    this.serviceName = service.serviceName;

    // CloudFormation outputs
    new cdk.CfnOutput(this, 'ClusterName', {
      value: cluster.clusterName,
      description: 'ECS Cluster Name',
    });

    new cdk.CfnOutput(this, 'ServiceName', {
      value: service.serviceName,
      description: 'ECS Service Name',
    });

    new cdk.CfnOutput(this, 'DataBucketName', {
      value: dataBucket.bucketName,
      description: 'S3 Bucket for n8n data backup',
    });

    new cdk.CfnOutput(this, 'AccessInstructions', {
      value: `To get the public IP: aws ecs list-tasks --cluster ${cluster.clusterName} --region ${this.region} --query 'taskArns[0]' --output text | xargs -I {} aws ecs describe-tasks --cluster ${cluster.clusterName} --tasks {} --region ${this.region} --query 'tasks[0].attachments[0].details[?name==\`networkInterfaceId\`].value' --output text | xargs -I {} aws ec2 describe-network-interfaces --network-interface-ids {} --region ${this.region} --query 'NetworkInterfaces[0].Association.PublicIp' --output text`,
      description: 'Command to retrieve n8n public IP address',
    });

    // Add tags
    cdk.Tags.of(this).add('Environment', props.environment);
    cdk.Tags.of(this).add('Project', 'n8n-agentcore-browser');
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
    cdk.Tags.of(this).add('CostOptimized', 'true');
  }
}
