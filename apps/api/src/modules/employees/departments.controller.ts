import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DepartmentsService } from './departments.service';
import { CreateDepartmentDto, UpdateDepartmentDto } from './dto/department.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('departments')
@ApiBearerAuth()
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  private assertAllScope(user: RequestUser, permission: string): void {
    if (permissionScope(user, permission) !== 'ALL') {
      throw new ForbiddenException(
        `Cần quyền ${permission} phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  @Get()
  @RequirePermissions('employee:read')
  @ApiOperation({ summary: 'List departments with counts' })
  list() {
    return this.departments.list();
  }

  @Post()
  @RequirePermissions('department:create')
  @ApiOperation({ summary: 'Create a department' })
  create(@Body() dto: CreateDepartmentDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'department:create');
    return this.departments.create(dto, { actorId: user.id });
  }

  @Put(':id')
  @RequirePermissions('department:update')
  @ApiOperation({ summary: 'Update a department' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateDepartmentDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, 'department:update');
    return this.departments.update(id, dto, { actorId: user.id });
  }

  @Delete(':id')
  @RequirePermissions('department:delete')
  @ApiOperation({ summary: 'Delete an empty department' })
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'department:delete');
    return this.departments.remove(id, { actorId: user.id });
  }
}
