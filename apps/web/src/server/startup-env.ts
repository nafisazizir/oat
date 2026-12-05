import { exit } from 'node:process';

import { serverEnv } from '@/lib/env';

import { getAuthConfig } from './auth';

export function validateStartupEnv() {
  try {
    serverEnv();
    getAuthConfig();
  } catch (error) {
    // Next logs rejected instrumentation hooks but can leave the production listener running.
    console.error(error instanceof Error ? error.message : 'Invalid production environment.');
    exit(1);
  }
}
