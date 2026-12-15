import { Global, Module } from '@nestjs/common';

import { API_CONFIG, loadApiConfig } from './api-config.js';

@Global()
@Module({
  providers: [{ provide: API_CONFIG, useFactory: () => loadApiConfig(process.env) }],
  exports: [API_CONFIG],
})
export class ConfigModule {}
