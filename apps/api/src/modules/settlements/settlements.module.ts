import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FinancialLedgerModule } from './financial-ledger';
import { BankService } from './bank.service';
import { FinancePermissions } from './settlement-policy';
import { DoctorEarnings, FinancialReporting } from './financial-reporting';
import { SettlementAdminController, EarningsController } from './settlements.controller';
import { AdminSettlements } from './admin-settlements.service';
import { PayoutProviderPort, DisabledPayoutProvider } from './payout-provider';
import { SettlementCalculation } from './settlement-calculation';
import { SettlementReconciliation } from './settlement-reconciliation';
import { SettlementScheduler } from './settlement-scheduler';
@Module({
  imports: [AuthModule, FinancialLedgerModule],
  controllers: [EarningsController, SettlementAdminController],
  providers: [
    BankService,
    FinancePermissions,
    DoctorEarnings,
    FinancialReporting,
    AdminSettlements,
    SettlementCalculation,
    SettlementReconciliation,
    SettlementScheduler,
    { provide: PayoutProviderPort, useClass: DisabledPayoutProvider },
  ],
})
export class SettlementsModule {}
