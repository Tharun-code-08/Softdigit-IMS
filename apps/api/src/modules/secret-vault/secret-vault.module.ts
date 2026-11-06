import { Module } from '@nestjs/common';
import { SecretVaultController } from './secret-vault.controller';
import { SecretVaultService } from './secret-vault.service';

@Module({
  controllers: [SecretVaultController],
  providers: [SecretVaultService],
  exports: [SecretVaultService],
})
export class SecretVaultModule {}
