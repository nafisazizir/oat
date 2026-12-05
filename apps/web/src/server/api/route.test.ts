import { CreateWorkspaceSchema } from '@oat/services/dto/workspaces';
import { describe, expect, it } from 'vitest';

import { ApiError, errorResponse } from './errors';
import { readJson } from './route';

describe('readJson', () => {
  it('returns plain validation copy without field prefix and attaches field structurally', async () => {
    const request = new Request('http://localhost:3000/api/workspaces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '   ' }),
    });

    let caught: unknown;
    try {
      await readJson(request, CreateWorkspaceSchema);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe('bad_request');
    expect(apiError.message).toBe('Give the workspace a name.');

    const body = (await errorResponse(apiError).json()) as {
      error: { code: string; message: string };
      field?: string;
    };
    expect(body).toEqual({
      error: { code: 'bad_request', message: 'Give the workspace a name.' },
      field: 'name',
    });
  });
});
