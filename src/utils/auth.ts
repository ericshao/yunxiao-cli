/**
 * 认证工具
 * 处理用户认证和 API 客户端创建
 */

import inquirer from 'inquirer';
import { YunxiaoApiClient, YunxiaoApiError } from '../lib/yunxiao-client';
import { Organization, PlatformUser, YunxiaoConfig } from '../types/yunxiao';
import { configManager } from './config';
import { logger } from './logger';

const DEFAULT_BASE_URL = 'https://openapi-rdc.aliyuncs.com/oapi/v1/projex';

/**
 * 获取已认证的 API 客户端
 */
export async function getAuthenticatedClient(): Promise<YunxiaoApiClient> {
  const auth = configManager.getAuth();

  if (!auth?.access_token || !auth?.organization_id) {
    logger.error('Not authenticated. Please run: yunxiao auth login');
    process.exit(1);
  }

  const config: YunxiaoConfig = {
    organizationId: auth.organization_id,
    accessToken: auth.access_token,
    baseURL: auth.base_url || DEFAULT_BASE_URL,
  };

  return new YunxiaoApiClient(config);
}

/**
 * 校验访问令牌和组织 ID
 * 使用平台级接口（不依赖具体项目/空间），避免因探测参数不存在而误判登录失败。
 */
async function verifyCredentials(
  client: YunxiaoApiClient,
  organizationId: string
): Promise<PlatformUser | undefined> {
  let user: PlatformUser | undefined;

  try {
    user = await client.getCurrentUser();
  } catch (error) {
    // 旧版/专有部署或权限受限的令牌可能没有平台接口，
    // 此时退回到项目级探测，避免再次因探测方式而误判登录失败
    if (error instanceof YunxiaoApiError && (error.status === 403 || error.status === 404)) {
      logger.verbose('Platform user API is unavailable, falling back to project probe');
      await client.checkOrganizationAccess();
      return undefined;
    }
    throw error;
  }

  let organizations: Organization[];
  try {
    organizations = await client.listOrganizations({ perPage: 100 });
  } catch (error) {
    if (error instanceof YunxiaoApiError && (error.status === 403 || error.status === 404)) {
      logger.verbose('Organization list API is unavailable, skipping organization check');
      return user;
    }
    throw error;
  }

  const target = organizationId.trim().toLowerCase();
  if (
    organizations.length > 0 &&
    !organizations.some((org) => String(org.id).toLowerCase() === target)
  ) {
    const available = organizations.map((org) => `${org.name} (${org.id})`).join(', ');
    throw new Error(
      `Organization "${organizationId}" is not accessible with this token. Available organizations: ${available}`
    );
  }

  return user;
}

/**
 * 将校验阶段的错误转换为可读的提示
 */
function describeLoginError(error: unknown): string {
  if (error instanceof YunxiaoApiError) {
    if (error.status === 401) {
      return 'Access Token is invalid or expired (401). Generate a new personal access token in Yunxiao and try again.';
    }
    if (error.status === 400 || error.status === 403 || error.status === 404) {
      return `Organization is not accessible with this token (${error.status}): ${error.message}`;
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * 登录流程
 */
export async function login(): Promise<void> {
  logger.title('🔐 Yunxiao Authentication');

  const answers = await inquirer.prompt([
    {
      type: 'input',
      name: 'organizationId',
      message: 'Organization ID:',
      filter: (input: string) => (input || '').trim(),
      validate: (input: string) => {
        if (!input || input.trim().length === 0) {
          return 'Organization ID is required';
        }
        return true;
      },
    },
    {
      type: 'password',
      name: 'accessToken',
      message: 'Access Token:',
      mask: '*',
      filter: (input: string) => (input || '').trim(),
      validate: (input: string) => {
        if (!input || input.trim().length === 0) {
          return 'Access Token is required';
        }
        return true;
      },
    },
    {
      type: 'input',
      name: 'baseURL',
      message: 'API Base URL:',
      default: DEFAULT_BASE_URL,
      filter: (input: string) => ((input || '').trim() || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    },
  ]);

  logger.verbose('Verifying credentials...');
  const client = new YunxiaoApiClient({
    organizationId: answers.organizationId,
    accessToken: answers.accessToken,
    baseURL: answers.baseURL,
  });

  let user: PlatformUser | undefined;
  try {
    user = await verifyCredentials(client, answers.organizationId);
  } catch (error) {
    throw new Error(describeLoginError(error));
  }

  // 保存认证信息
  configManager.setAuth({
    access_token: answers.accessToken,
    organization_id: answers.organizationId,
    base_url: answers.baseURL,
  });

  logger.success('Authentication successful');
  if (user?.name) {
    logger.item('Authenticated as', user.name);
  }
  logger.item('Organization ID', answers.organizationId);
  logger.item('Config file', configManager.getConfigPath());
}

/**
 * 登出
 */
export function logout(): void {
  if (!configManager.isAuthenticated()) {
    logger.warn('Not currently logged in');
    return;
  }

  configManager.clearAuth();
  logger.success('Logged out successfully');
}

/**
 * 获取认证状态
 */
export function getAuthStatus(): {
  authenticated: boolean;
  organizationId?: string;
  baseURL?: string;
} {
  const auth = configManager.getAuth();

  if (!auth?.access_token || !auth?.organization_id) {
    return { authenticated: false };
  }

  return {
    authenticated: true,
    organizationId: auth.organization_id,
    baseURL: auth.base_url,
  };
}

/**
 * 显示认证状态
 */
export function showAuthStatus(): void {
  const status = getAuthStatus();

  if (!status.authenticated) {
    logger.info('Not authenticated');
    logger.info('Run "yunxiao auth login" to authenticate');
    return;
  }

  logger.title('Authentication Status');
  logger.item('Status', '✓ Authenticated');
  logger.item('Organization ID', status.organizationId || 'N/A');
  logger.item('API Base URL', status.baseURL || 'N/A');
  logger.item('Config file', configManager.getConfigPath());
}
