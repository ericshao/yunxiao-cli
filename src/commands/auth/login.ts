/**
 * Auth 命令 - 登录
 */

import { Command } from 'commander';
import { login } from '../../utils/auth';
import { logger } from '../../utils/logger';

export function createLoginCommand(): Command {
  return new Command('login')
    .description('Authenticate with Yunxiao')
    .option('--with-token', 'Login with existing token')
    .action(async () => {
      try {
        await login();
      } catch (error) {
        logger.error('Login failed:', error instanceof Error ? error.message : error);
        process.exit(1);
      }
    });
}
