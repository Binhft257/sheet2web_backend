import { GoogleSheetsWriter } from './google-sheets.writer';
import { SourceOperationLock } from './source-operation-lock';
import { GoogleConnectionsModule } from '../modules/google-connections/google-connections.module';
import { Module } from '@nestjs/common';
import { GoogleSheetsService } from './google-sheets.service';
import { GoogleSheetsRequestExecutor } from './google-sheets-request.executor';
import { GoogleSheetsQuotaService } from './google-sheets-quota.service';

@Module({
  imports: [GoogleConnectionsModule],
  providers: [
    GoogleSheetsService,
    GoogleSheetsRequestExecutor,
    GoogleSheetsQuotaService,
    GoogleSheetsWriter,
    SourceOperationLock,
  ],
  exports: [
    GoogleSheetsService,
    GoogleSheetsRequestExecutor,
    GoogleConnectionsModule,
    GoogleSheetsWriter,
    SourceOperationLock,
  ],
})
export class GoogleSheetsModule {}
