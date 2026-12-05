import { config } from 'zod/v4/core';

// Zod's optional JIT probes Function(), which violates the browser's Content Security Policy.
config({ jitless: true });
