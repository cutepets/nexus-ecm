import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PositionsService } from './positions.service';
import { CreatePositionDto, UpdatePositionDto } from './dto/position.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('positions')
@ApiBearerAuth()
@Controller('positions')
export class PositionsController {
  constructor(private readonly positions: PositionsService) {}

  private assertAllScope(user: RequestUser, permission: string): void {
    if (permissionScope(user, permission) !== 'ALL') {
      throw new ForbiddenException(
        `Cần quyền ${permission} phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  @Get()
  @RequirePermissions('employee:read')
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiOperation({ summary: 'List positions, optionally filtered by department' })
  list(@Query('departmentId') departmentId?: string) {
    return this.positions.list(departmentId);
  }

  @Post()
  @RequirePermissions('position:create')
  @ApiOperation({ summary: 'Create a position' })
  create(@Body() dto: CreatePositionDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'position:create');
    return this.positions.create(dto, { actorId: user.id });
  }

  @Put(':id')
  @RequirePermissions('position:update')
  @ApiOperation({ summary: 'Update a position' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePositionDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, 'position:update');
    return this.positions.update(id, dto, { actorId: user.id });
  }

  @Delete(':id')
  @RequirePermissions('position:delete')
  @ApiOperation({ summary: 'Delete an empty position' })
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'position:delete');
    return this.positions.remove(id, { actorId: user.id });
  }
}
