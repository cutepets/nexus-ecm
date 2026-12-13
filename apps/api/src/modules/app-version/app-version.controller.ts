import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { AppVersionService } from './app-version.service';
// biome-ignore lint/style/useImportType: NestJS ValidationPipe requires runtime class metadata
import { type AppVersionResponse, GetAppVersionQueryDto } from './dto/get-app-version.dto';

@ApiTags('app-version')
@Public()
@Controller('app')
export class AppVersionController {
  constructor(private readonly appVersionService: AppVersionService) {}

  @Get('version')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate')
  @Header('Pragma', 'no-cache')
  @ApiOperation({ summary: 'Kiểm tra phiên bản ứng dụng di động mới nhất (OTA)' })
  getVersion(@Query() query: GetAppVersionQueryDto): AppVersionResponse {
    return this.appVersionService.getVersionInfo(query);
  }
}
