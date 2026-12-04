import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import { AuditEmailHasher } from './audit-email-hasher.service';
import { AuditExceptionFilter } from './audit-exception.filter';
import { AuditLogService } from './audit-log.service';

@Global()
@Module({
  providers: [
    AuditLogService,
    AuditEmailHasher,
    { provide: APP_FILTER, useClass: AuditExceptionFilter },
  ],
  exports: [AuditLogService],
})
export class AuditModule {}
