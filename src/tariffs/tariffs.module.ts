import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { SearchesModule } from '../searches/searches.module';
import { Synonym } from './entities/synonym.entity';
import { Tariff } from './entities/tariff.entity';
import { TariffExportService } from './tariff-export.service';
import { TariffImportService } from './tariff-import.service';
import { TariffsController } from './tariffs.controller';
import { TariffsService } from './tariffs.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Tariff, Synonym]),
    // AuthModule se importa porque SessionGuard se declara con @UseGuards SOBRE
    // el controlador, y en NestJS un guard declarado asi se instancia por DI en
    // el modulo donde vive el CONTROLADOR, no donde vive el guard. Sin este
    // import, la aplicacion no arranca: el injector no encuentra BETTER_AUTH.
    AuthModule,
    SearchesModule,
  ],
  controllers: [TariffsController],
  providers: [TariffsService, TariffImportService, TariffExportService],
  exports: [TariffsService],
})
export class TariffsModule {}
