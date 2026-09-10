import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Search } from './entities/search.entity';
import { SearchesController } from './searches.controller';
import { SearchesService } from './searches.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Search]),
    // Igual que en TariffsModule: SessionGuard se declara con @UseGuards sobre el
    // controlador, asi que NestJS lo instancia por DI en ESTE modulo. Sin el
    // import, el injector no encuentra BETTER_AUTH y la aplicacion no arranca.
    AuthModule,
  ],
  controllers: [SearchesController],
  providers: [SearchesService],
  // Lo exporta para TariffsService: la bitacora se escribe como efecto de la
  // busqueda real, no por una llamada aparte del front.
  exports: [SearchesService],
})
export class SearchesModule {}
