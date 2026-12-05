import inquirer from 'inquirer';
import { login } from '../../src/utils/auth';
import { configManager } from '../../src/utils/config';
import { logger } from '../../src/utils/logger';

jest.mock('inquirer', () => ({
  prompt: jest.fn(),
}));

// conf 是纯 ESM 包，Jest 默认无法加载，测试中用一个内存实现替代
jest.mock('conf', () => {
  class MockConf {
    readonly path = '/tmp/yunxiao-cli-test-config.json';
    private store: Record<string, unknown> = {};
    get(key?: string) {
      return key ? this.store[key] : this.store;
    }
    set(key: string, value: unknown) {
      this.store[key] = value;
    }
    has(key: string) {
      return key in this.store;
    }
    delete(key: string) {
      delete this.store[key];
    }
    clear() {
      this.store = {};
    }
  }
  return { __esModule: true, default: MockConf };
});

const promptMock = inquirer.prompt as unknown as jest.Mock;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('auth login', () => {
  const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

  beforeEach(() => {
    fetchMock.mockReset();
    promptMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(configManager, 'setAuth').mockImplementation(() => undefined);
    jest.spyOn(logger, 'success').mockImplementation(() => undefined);
    jest.spyOn(logger, 'item').mockImplementation(() => undefined);
    jest.spyOn(logger, 'title').mockImplementation(() => undefined);
    jest.spyOn(logger, 'verbose').mockImplementation(() => undefined);

    promptMock.mockResolvedValue({
      organizationId: 'org-1',
      accessToken: 'token-1',
      baseURL: 'https://example.aliyun.com/oapi/v1/projex',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('verifies the token through the platform APIs instead of a fake space', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'user-1', name: 'Alice' }))
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 'org-1', name: 'Acme' },
          { id: 'org-2', name: 'Other' },
        ])
      );

    await login();

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://example.aliyun.com/oapi/v1/platform/user',
      expect.objectContaining({
        headers: expect.objectContaining({ 'x-yunxiao-token': 'token-1' }),
      })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://example.aliyun.com/oapi/v1/platform/organizations?perPage=100',
      expect.objectContaining({
        headers: expect.objectContaining({ 'x-yunxiao-token': 'token-1' }),
      })
    );
    expect(configManager.setAuth).toHaveBeenCalledWith({
      access_token: 'token-1',
      organization_id: 'org-1',
      base_url: 'https://example.aliyun.com/oapi/v1/projex',
    });
  });

  it('rejects an invalid token with a 401 hint', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ errorCode: 'InvalidToken', errorMessage: 'Invalid token.' }, 401)
    );

    await expect(login()).rejects.toThrow(/invalid or expired \(401\)/);
    expect(configManager.setAuth).not.toHaveBeenCalled();
  });

  it('lists accessible organizations when the organization ID does not match', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'user-1', name: 'Alice' }))
      .mockResolvedValueOnce(jsonResponse([{ id: 'org-9', name: 'Acme' }]));

    await expect(login()).rejects.toThrow(/not accessible.*Acme \(org-9\)/);
    expect(configManager.setAuth).not.toHaveBeenCalled();
  });

  it('falls back to a project probe when the platform API is unavailable', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ errorCode: 'NotFound' }, 404))
      .mockResolvedValueOnce(jsonResponse([]));

    await login();

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://example.aliyun.com/oapi/v1/projex/organizations/org-1/projects:search',
      expect.objectContaining({ method: 'POST' })
    );
    expect(configManager.setAuth).toHaveBeenCalled();
  });

  it('reports an inaccessible organization when the fallback probe fails', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ errorCode: 'NotFound' }, 404))
      .mockResolvedValueOnce(
        jsonResponse({ errorCode: '400', errorMessage: '组织不存在或无权访问' }, 400)
      );

    await expect(login()).rejects.toThrow(/Organization is not accessible.*组织不存在或无权访问/);
    expect(configManager.setAuth).not.toHaveBeenCalled();
  });
});
