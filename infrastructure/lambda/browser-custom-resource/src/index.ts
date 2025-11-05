import {
  BedrockAgentCoreControlClient,
  CreateBrowserCommand,
  DeleteBrowserCommand,
  GetBrowserCommand,
} from '@aws-sdk/client-bedrock-agentcore-control';

interface CloudFormationCustomResourceEvent {
  RequestType: 'Create' | 'Update' | 'Delete';
  ResponseURL: string;
  StackId: string;
  RequestId: string;
  ResourceType: string;
  LogicalResourceId: string;
  PhysicalResourceId?: string;
  ResourceProperties: {
    BrowserName: string;
    NetworkMode?: 'PUBLIC' | 'VPC';
    Description?: string;
  };
}

interface CloudFormationResponse {
  Status: 'SUCCESS' | 'FAILED';
  Reason?: string;
  PhysicalResourceId: string;
  StackId: string;
  RequestId: string;
  LogicalResourceId: string;
  Data?: {
    BrowserId?: string;
    BrowserArn?: string;
  };
}

const client = new BedrockAgentCoreControlClient({
  region: process.env.AWS_REGION || 'us-west-2',
});

export async function handler(
  event: CloudFormationCustomResourceEvent
): Promise<void> {
  console.log('Event:', JSON.stringify(event, null, 2));

  const response: CloudFormationResponse = {
    Status: 'SUCCESS',
    PhysicalResourceId: event.PhysicalResourceId || 'browser-resource',
    StackId: event.StackId,
    RequestId: event.RequestId,
    LogicalResourceId: event.LogicalResourceId,
  };

  try {
    if (event.RequestType === 'Create') {
      console.log('Creating AgentCore Browser:', event.ResourceProperties.BrowserName);

      const createCommand = new CreateBrowserCommand({
        name: event.ResourceProperties.BrowserName,
        networkConfiguration: {
          networkMode: event.ResourceProperties.NetworkMode || 'PUBLIC',
        },
        description: event.ResourceProperties.Description,
      });

      const createResponse = await client.send(createCommand);
      console.log('Create response:', createResponse);

      // Wait for browser to be ready
      const browserId = createResponse.browserId;
      if (!browserId) {
        throw new Error('Browser ID not returned from CreateBrowser API');
      }

      // Poll for browser status
      let attempts = 0;
      const maxAttempts = 60; // 5 minutes (5 seconds * 60)

      while (attempts < maxAttempts) {
        const getCommand = new GetBrowserCommand({ browserId });
        const getResponse = await client.send(getCommand);

        console.log(`Browser status (attempt ${attempts + 1}): ${getResponse.status}`);

        if (getResponse.status === 'READY') {
          response.PhysicalResourceId = browserId;
          response.Data = {
            BrowserId: browserId,
            BrowserArn: createResponse.browserArn,
          };
          break;
        } else if (getResponse.status === 'CREATE_FAILED') {
          throw new Error('Browser creation failed');
        }

        attempts++;
        await new Promise(resolve => setTimeout(resolve, 5000)); // Wait 5 seconds
      }

      if (attempts >= maxAttempts) {
        throw new Error('Browser creation timeout');
      }

    } else if (event.RequestType === 'Update') {
      console.log('Update: Retrieving existing browser info');
      response.PhysicalResourceId = event.PhysicalResourceId!;

      // Get existing browser to return its attributes
      if (event.PhysicalResourceId && event.PhysicalResourceId !== 'browser-resource') {
        const getCommand = new GetBrowserCommand({
          browserId: event.PhysicalResourceId,
        });
        const getResponse = await client.send(getCommand);

        response.Data = {
          BrowserId: event.PhysicalResourceId,
          BrowserArn: getResponse.browserArn,
        };
      }

    } else if (event.RequestType === 'Delete') {
      console.log('Deleting AgentCore Browser:', event.PhysicalResourceId);

      if (event.PhysicalResourceId && event.PhysicalResourceId !== 'browser-resource') {
        const deleteCommand = new DeleteBrowserCommand({
          browserId: event.PhysicalResourceId,
        });
        await client.send(deleteCommand);
        console.log('Browser deleted successfully');
      }

      response.PhysicalResourceId = event.PhysicalResourceId!;
    }

  } catch (error) {
    console.error('Error:', error);
    response.Status = 'FAILED';
    response.Reason = error instanceof Error ? error.message : 'Unknown error';
  }

  // Send response to CloudFormation
  await sendResponse(event.ResponseURL, response);
}

async function sendResponse(
  url: string,
  response: CloudFormationResponse
): Promise<void> {
  const responseBody = JSON.stringify(response);
  console.log('Response:', responseBody);

  const parsedUrl = new URL(url);
  const options = {
    hostname: parsedUrl.hostname,
    port: parsedUrl.port || 443,
    path: parsedUrl.pathname + parsedUrl.search,
    method: 'PUT',
    headers: {
      'Content-Type': '',
      'Content-Length': responseBody.length,
    },
  };

  return new Promise((resolve, reject) => {
    const https = require('https');
    const req = https.request(options, (res: any) => {
      console.log('Response status:', res.statusCode);
      resolve();
    });

    req.on('error', (error: Error) => {
      console.error('Send response error:', error);
      reject(error);
    });

    req.write(responseBody);
    req.end();
  });
}
