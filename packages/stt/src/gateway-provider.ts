import { GatewaySttStream } from './browser.ts';
import type { GatewayStreamOptions } from './gateway-live.ts';
import type { SttProvider, SttStreamOptions } from './types.ts';

export class GatewaySttProvider implements SttProvider {
  readonly name = 'ai-gateway';

  constructor(
    readonly options: GatewayStreamOptions,
    readonly transcribe?: SttProvider['transcribe'],
  ) {}

  openStream(options: SttStreamOptions) {
    return new GatewaySttStream({ ...options, ...this.options });
  }
}
