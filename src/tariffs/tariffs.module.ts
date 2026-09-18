import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { SearchesModule } from '../searches/searches.module';
import { Synonym } from './entities/synonym.entity';
import { SynonymCleanupBatch } from './entities/synonym-cleanup-batch.entity';
import { SynonymCleanupItem } from './entities/synonym-cleanup-item.entity';
import { Tariff } from './entities/tariff.entity';
import { TariffExportService } from './tariff-export.service';
import { TariffImportService } from './tariff-import.service';
import { TariffSynonymCleanupService } from './tariff-synonym-cleanup.service';
import { TariffsController } from './tariffs.controller';
import { TariffsService } from './tariffs.service';

@Module({
  imports: [
    // `app.module.ts` usa `autoLoadEntities: true`: no hay lista explicita de
    // entidades que mantener. Registrarlas aqui es lo que las da de alta.
    TypeOrmModule.forFeature([Tariff, Synonym, SynonymCleanupBatch, SynonymCleanupItem]),
    // AuthModule se importa porque SessionGuard se declara con @UseGuards SOBRE
    // el controlador, y en NestJS un guard declarado asi se instancia por DI en
    // el modulo donde vive el CONTROLADOR, no donde vive el guard. Sin este
    // import, la aplicacion no arranca: el injector no encuentra BETTER_AUTH.
    AuthModule,
    SearchesModule,
  ],
  controllers: [TariffsController],
  providers: [
    TariffsService,
    TariffImportService,
    TariffExportService,
    TariffSynonymCleanupService,
  ],
  exports: [TariffsService],
})
export class TariffsModule {}
