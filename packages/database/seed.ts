/**
 * Nexus ECM — Database seed
 * Seeds: permissions, the default roles, an ADMIN store owner, and core master data.
 * Run: pnpm db:seed
 */
import { Prisma, PrismaClient, type RewardPenaltyType } from "@prisma/client";
import * as argon2 from "argon2";

const prisma = new PrismaClient();

// ---- Permission catalog (module:action) ----
const MODULE_PERMISSIONS: Record<string, string[]> = {
  dashboard: ["read"],
  employee: ["create", "read", "update", "delete"],
  candidate: ["create", "read", "update", "delete"],
  attendance: ["create", "read", "update", "delete", "face:enroll", "review", "correction:approve"],
  "attendance-policy": ["create", "read", "update", "delete"],
  "attendance-correction": ["create", "read", "update", "delete"],
  leave: ["create", "read", "approve"],
  project: ["create", "read", "update", "delete"],
  task: ["create", "read", "update", "delete"],
  document: ["create", "read", "update", "delete"],
  chat: ["create", "read"],
  announcement: ["create"],
  notification: ["read"],
  audit: ["read"],
  report: ["export"],
  rbac: ["create", "read", "update", "delete"],
  user: ["read", "update", "delete", "reset-password", "manage-roles"],
  settings: ["read", "update"],
  branch: ["create", "read", "update", "delete"],
  payroll: ["read", "create", "update"],
  "payroll-adjustment": ["read", "create", "update", "review", "approve", "collect"],
  payslip: ["read", "confirm", "pay", "update", "reopen", "export"],
  integration: ["create", "read", "update", "delete"],
  timesheet: ["create", "read", "update", "delete"],
};

const PERMISSION_DESCRIPTIONS: Record<string, string> = {
  "payroll-adjustment:read": "Xem phiếu thưởng phạt",
  "payroll-adjustment:create": "Tạo phiếu thưởng phạt, tải ảnh và gửi kiểm tra",
  "payroll-adjustment:update": "Chỉnh sửa phiếu thưởng phạt ở trạng thái Nháp",
  "payroll-adjustment:review": "Kiểm tra và trả lại phiếu thưởng phạt",
  "payroll-adjustment:approve": "Duyệt phiếu thưởng phạt và hủy phiếu đã duyệt",
  "payroll-adjustment:collect": "Đánh dấu đã thu/chi tiền mặt cho dòng thưởng phạt",
  "payslip:read": "Xem bảng lương và chi tiết phiếu lương",
  "payslip:confirm": "Xác nhận công trên phiếu lương",
  "payslip:pay": "Ghi nhận đã trả lương trên phiếu lương",
  "payslip:update": "Chỉnh sửa tay các khoản nhập và tính lại phiếu lương",
  "payslip:reopen": "Mở lại phiếu lương (mở lại phiếu đã trả chỉ dành cho Admin)",
  "payslip:export": "Xuất bảng lương Excel/CSV",
};

function buildPermissionKeys(): { key: string; module: string; description?: string }[] {
  const keys = Object.entries(MODULE_PERMISSIONS).flatMap(([module, actions]) =>
    actions.map((action) => `${module}:${action}`),
  );
  return [...keys].map((key) => ({
    key,
    module: key.split(":")[0],
    description: PERMISSION_DESCRIPTIONS[key],
  }));
}

const HR_BASELINE_READ_PERMISSIONS = [
  "dashboard:read",
  "employee:read",
  "branch:read",
  "notification:read",
  "attendance:read",
  "leave:read",
] as const;

const HR_BASELINE_READ_PERMISSION_SET: ReadonlySet<string> = new Set(
  HR_BASELINE_READ_PERMISSIONS,
);

// ---- Role → permission mapping ----
const ROLE_PERMISSIONS: Record<string, (key: string) => boolean> = {
  ADMIN: () => true, // all permissions
  // HR manages company-wide timesheets, payroll, and reward/penalty slips,
  // plus company-wide read-only baseline access for core navigation & dropdowns;
  // destructive timesheet deletion and non-payroll writes remain outside HR.
  HR: (key) =>
    HR_BASELINE_READ_PERMISSION_SET.has(key) ||
    (key.startsWith("timesheet:") && key !== "timesheet:delete") ||
    key === "payroll:read" ||
    key === "payroll:create" ||
    key === "payroll:update" ||
    key.startsWith("payroll-adjustment:") ||
    key.startsWith("payslip:"),
};

async function main() {
  console.log("🌱 Seeding Nexus ECM...");

  // 1. Permissions
  const permissionDefs = buildPermissionKeys();
  await prisma.permission.createMany({
    data: permissionDefs.map((p) => ({
      key: p.key,
      module: p.module,
      ...(p.description ? { description: p.description } : {}),
    })),
    skipDuplicates: true,
  });
  for (const [key, description] of Object.entries(PERMISSION_DESCRIPTIONS)) {
    await prisma.permission.updateMany({
      where: { key },
      data: { description },
    });
  }
  // Keep the persisted catalog aligned with the current module/action map.
  // Deleting obsolete permissions also removes their role links by cascade.
  await prisma.permission.deleteMany({
    where: { key: { notIn: permissionDefs.map((permission) => permission.key) } },
  });
  const permissions = await prisma.permission.findMany();
  console.log(`  ✓ ${permissions.length} permissions`);

  await prisma.companySetting.upsert({
    where: { id: "default" },
      update: {},
    create: { id: "default" },
  });
  console.log("  ✓ company settings");

  await prisma.payrollSettings.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      probationRate: new Prisma.Decimal(80),
      probationAppliesToAllowances: true,
      fullTimeAllowedOffDays: 2,
      fullTimeAttendanceBonus: new Prisma.Decimal(0),
      fullTimeMinShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
      partTimeStandardHoursPerDay: new Prisma.Decimal(4),
      partTimeAttendanceBonus: new Prisma.Decimal(0),
      noWeekendOffCondition: true,
      approvedLeaveOnScheduledWeekendLosesBonus: true,
    },
  });
  console.log("  ✓ payroll settings");

  // 2. Roles + role-permission links
  for (const roleName of ['ADMIN', 'HR']) {
    const code = roleName.toLowerCase();
    const displayName = roleName === 'ADMIN' ? 'Quản trị viên' : 'Nhân sự';
    const role = await prisma.role.upsert({
      where: { code },
      update: { name: displayName, isSystem: true },
      create: {
        code,
        name: displayName,
        isSystem: true,
        description: roleName === 'ADMIN' ? 'Vai trò quản trị hệ thống' : 'Quản lý bảng công',
      },
    });

    const allowed = permissions.filter((p) =>
      ROLE_PERMISSIONS[roleName](p.key),
    );
    await prisma.rolePermission.createMany({
      data: allowed.map((p) => ({
        roleId: role.id,
        permissionId: p.id,
        scope: "ALL",
      })),
      skipDuplicates: true,
    });
    console.log(`  ✓ role ${roleName} (${allowed.length} permissions)`);
  }

  // Ensure template manager/employee roles exist and have properly scoped grants.
  const templateRoleDefinitions: Array<{
    code: "employee" | "manager";
    name: string;
    description: string;
    scopedGrant: { scope: "SELF" | "BRANCH"; keys: string[] };
    allKeys: string[];
  }> = [
    {
      code: "employee",
      name: "Nhân viên",
      description: "Vai trò mẫu cho nhân viên (chỉ xem dữ liệu cá nhân)",
      scopedGrant: {
        scope: "SELF",
        keys: [
          "employee:read",
          "attendance:read",
          "leave:read",
          "payroll-adjustment:read",
          "payslip:read",
          "task:read",
          "document:read",
        ],
      },
      allKeys: [
        "dashboard:read",
        "notification:read",
        "chat:read",
        "chat:create",
        "attendance:create",
        "leave:create",
        "task:update",
      ],
    },
    {
      code: "manager",
      name: "Quản lý",
      description: "Vai trò mẫu cho quản lý chi nhánh",
      scopedGrant: {
        scope: "BRANCH",
        keys: [
          "employee:read",
          "attendance:read",
          "attendance:review",
          "leave:read",
          "leave:approve",
          "project:read",
          "task:read",
          "document:read",
          "payroll-adjustment:read",
          "payroll-adjustment:create",
          "payroll-adjustment:update",
          "payroll-adjustment:review",
          "payroll-adjustment:approve",
          "payroll-adjustment:collect",
          "payslip:read",
          "payslip:confirm",
          "payslip:update",
        ],
      },
      allKeys: [
        "announcement:create",
        "attendance-correction:read",
        "attendance-policy:read",
        "attendance:face:enroll",
        "audit:read",
        "branch:read",
        "candidate:read",
        "chat:create",
        "chat:read",
        "dashboard:read",
        "integration:read",
        "notification:read",
        "payroll:read",
        "project:create",
        "project:delete",
        "project:update",
        "rbac:read",
        "settings:read",
        "task:create",
        "task:delete",
        "task:update",
        "user:read",
        "user:reset-password",
      ],
    },
  ];
  for (const template of templateRoleDefinitions) {
    const role = await prisma.role.upsert({
      where: { code: template.code },
      update: {},
      create: {
        code: template.code,
        name: template.name,
        isSystem: false,
        description: template.description,
      },
    });
    const scopedPermissions = permissions.filter((p) =>
      template.scopedGrant.keys.includes(p.key),
    );
    for (const permission of scopedPermissions) {
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: { roleId: role.id, permissionId: permission.id },
        },
        update: { scope: template.scopedGrant.scope },
        create: {
          roleId: role.id,
          permissionId: permission.id,
          scope: template.scopedGrant.scope,
        },
      });
    }
    const allPermissions = permissions.filter((p) =>
      template.allKeys.includes(p.key),
    );
    await prisma.rolePermission.createMany({
      data: allPermissions.map((p) => ({
        roleId: role.id,
        permissionId: p.id,
        scope: "ALL",
      })),
      skipDuplicates: true,
    });
    console.log(
      `  ✓ role ${template.code.toUpperCase()} (${scopedPermissions.length} ${template.scopedGrant.scope}, ${allPermissions.length} ALL)`,
    );
  }

  // 3. Store owner account (also visible in the employee directory)
  let adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@nexus.local";
  const adminUsername = (process.env.SEED_ADMIN_USERNAME ?? "admin").trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? "Admin123!";
  const accountWithAdminUsername = await prisma.user.findUnique({
    where: { username: adminUsername },
    select: { email: true },
  });
  // An existing installation may have created the store owner with a custom
  // email. Preserve that identity rather than failing on the unique username.
  if (accountWithAdminUsername) adminEmail = accountWithAdminUsername.email;
  const adminRole = await prisma.role.findUniqueOrThrow({
    where: { code: "admin" },
  });

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: { fullName: "Chủ cửa hàng" },
    create: {
      username: adminUsername,
      email: adminEmail,
      passwordHash: await argon2.hash(adminPassword),
      fullName: "Chủ cửa hàng",
      isActive: true,
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
    update: {},
    create: { userId: admin.id, roleId: adminRole.id },
  });
  const adminJoinDate = new Date();
  await prisma.employee.upsert({
    where: { userId: admin.id },
    update: { fullName: "Chủ cửa hàng", email: adminEmail, workStatus: "PERMANENT" },
    create: {
      userId: admin.id,
      employeeNo: process.env.SEED_ADMIN_EMPLOYEE_NO ?? "ADMIN-001",
      fullName: "Chủ cửa hàng",
      email: adminEmail,
      joinDate: adminJoinDate,
      officialDate: adminJoinDate,
      workStatus: "PERMANENT",
    },
  });
  console.log(`  ✓ store admin employee: ${adminEmail} / ${adminPassword}`);

  // 4. Core master data
  const defaultLeaveTypes = [
    { name: "Nghỉ phép năm", defaultQuota: 12, requiresDoc: false },
    { name: "Nghỉ việc riêng", defaultQuota: 0, requiresDoc: false },
    { name: "Nghỉ ốm", defaultQuota: 0, requiresDoc: true },
  ];
  for (const leaveType of defaultLeaveTypes) {
    await prisma.leaveType.upsert({
      where: { name: leaveType.name },
      update: {
        defaultQuota: leaveType.defaultQuota,
        requiresDoc: leaveType.requiresDoc,
      },
      create: leaveType,
    });
  }
  await prisma.workSchedule.createMany({
    data: [
      {
        name: "Hành chính 08:00–17:00",
        startTime: "08:00",
        endTime: "17:00",
      },
    ],
    skipDuplicates: true,
  });

  // Default reward/penalty reason templates (idempotent by (type, lower(btrim(label))); never overwrite user edits)
  const defaultRewardPenaltyReasons: Array<{
    type: RewardPenaltyType;
    label: string;
    sortOrder: number;
  }> = [
    // POINT_BONUS — Thưởng điểm
    { type: "POINT_BONUS", label: "Đạt mốc KPI doanh số tháng", sortOrder: 0 },
    { type: "POINT_BONUS", label: "Nhận đánh giá 5 sao từ khách hàng", sortOrder: 1 },
    { type: "POINT_BONUS", label: "Hoàn thành xuất sắc chiến dịch bán hàng", sortOrder: 2 },
    { type: "POINT_BONUS", label: "Hỗ trợ nhận ca / tăng ca đột xuất", sortOrder: 3 },
    // OTHER_BONUS — Thưởng khác
    { type: "OTHER_BONUS", label: "Thưởng sáng kiến cải tiến quy trình", sortOrder: 0 },
    { type: "OTHER_BONUS", label: "Thưởng giới thiệu nhân sự thành công", sortOrder: 1 },
    { type: "OTHER_BONUS", label: "Thưởng hỗ trợ chi nhánh khác", sortOrder: 2 },
    // WORK_PENALTY — Phạt công việc
    { type: "WORK_PENALTY", label: "Đi muộn / về sớm quá số lần quy định", sortOrder: 0 },
    { type: "WORK_PENALTY", label: "Không tuân thủ quy trình đón tiếp và phục vụ khách", sortOrder: 1 },
    { type: "WORK_PENALTY", label: "Quên chấm công không báo cáo đúng hạn", sortOrder: 2 },
    { type: "WORK_PENALTY", label: "Sai sót kiểm kê / vệ sinh khu vực làm việc", sortOrder: 3 },
    // DAMAGE_SHIP_COMPENSATION — Đền hàng/ship
    { type: "DAMAGE_SHIP_COMPENSATION", label: "Đền bù hàng hỏng / vỡ do thao tác sai", sortOrder: 0 },
    { type: "DAMAGE_SHIP_COMPENSATION", label: "Đền bù chi phí ship gửi nhầm / thiếu hàng", sortOrder: 1 },
    { type: "DAMAGE_SHIP_COMPENSATION", label: "Thất thoát hàng hóa khi kiểm kho", sortOrder: 2 },
    { type: "DAMAGE_SHIP_COMPENSATION", label: "Giao nhầm sản phẩm phát sinh chi phí đổi trả", sortOrder: 3 },
    // OTHER_DEDUCTION — Trừ khác
    { type: "OTHER_DEDUCTION", label: "Thu hồi tạm ứng / chi hộ cá nhân", sortOrder: 0 },
    { type: "OTHER_DEDUCTION", label: "Phí làm mất thẻ nhân viên / đồng phục", sortOrder: 1 },
    { type: "OTHER_DEDUCTION", label: "Trừ chi phí phát sinh theo thỏa thuận", sortOrder: 2 },
  ];
  const existingReasons = await prisma.rewardPenaltyReason.findMany({
    select: { type: true, label: true },
  });
  const existingReasonKeys = new Set(
    existingReasons.map((item) => `${item.type}:${item.label.trim().toLowerCase()}`),
  );
  let insertedReasonCount = 0;
  for (const reason of defaultRewardPenaltyReasons) {
    const trimmedLabel = reason.label.trim();
    const key = `${reason.type}:${trimmedLabel.toLowerCase()}`;
    if (existingReasonKeys.has(key)) continue;
    await prisma.rewardPenaltyReason.create({
      data: {
        type: reason.type,
        label: trimmedLabel,
        isActive: true,
        sortOrder: reason.sortOrder,
      },
    });
    existingReasonKeys.add(key);
    insertedReasonCount += 1;
  }
  console.log(
    `  ✓ reward/penalty reasons (${existingReasonKeys.size} total, ${insertedReasonCount} newly seeded)`,
  );

  // Safe, synthetic records are opt-in. They never include face profiles,
  // photos, real contact details, or a user account that can sign in.
  if (process.env.SEED_DEMO_DATA === "true") {
    const demoHanoiBranch = await prisma.branch.upsert({
      where: { code: "HN-DEMO" },
      update: {},
      create: {
        code: "HN-DEMO",
        name: "Chi nhánh Hà Nội (mẫu)",
        address: "Dữ liệu thử nghiệm",
        latitude: 21.0285,
        longitude: 105.8542,
        radiusMeters: 100,
      },
    });
    const demoHcmBranch = await prisma.branch.upsert({
      where: { code: "HCM-DEMO" },
      update: {},
      create: {
        code: "HCM-DEMO",
        name: "Chi nhánh TP.HCM (mẫu)",
        address: "Dữ liệu thử nghiệm",
        latitude: 10.7769,
        longitude: 106.7009,
        radiusMeters: 150,
      },
    });
    const demoEmployeeUser = await prisma.user.upsert({
      where: { email: "demo.employee@nexus.local" },
      update: { isActive: false },
      create: {
        username: "demo.employee",
        email: "demo.employee@nexus.local",
        passwordHash: await argon2.hash(`demo-disabled-${Date.now()}`),
        fullName: "Nhân viên demo 01",
        isActive: false,
      },
    });
    const demoEmployee = await prisma.employee.upsert({
      where: { employeeNo: "DEMO-001" },
      update: { userId: demoEmployeeUser.id, primaryBranchId: demoHanoiBranch.id },
      create: {
        userId: demoEmployeeUser.id,
        employeeNo: "DEMO-001",
        primaryBranchId: demoHanoiBranch.id,
        fullName: "Nhân viên thử nghiệm 01",
        joinDate: new Date("2026-01-01T00:00:00.000Z"),
        workStatus: "PERMANENT",
      },
    });
    const effectiveFrom = new Date("2026-01-01T00:00:00.000Z");
    await prisma.employeeBranchAssignment.upsert({
      where: {
        employeeId_branchId_effectiveFrom: {
          employeeId: demoEmployee.id,
          branchId: demoHanoiBranch.id,
          effectiveFrom,
        },
      },
      update: {},
      create: {
        employeeId: demoEmployee.id,
        branchId: demoHanoiBranch.id,
        effectiveFrom,
      },
    });
    const demoLocation = await prisma.branchLocation.upsert({
      where: { code: "HN-DEMO-MAIN" },
      update: { branchId: demoHanoiBranch.id, isActive: true },
      create: {
        branchId: demoHanoiBranch.id,
        code: "HN-DEMO-MAIN",
        name: "Điểm chấm công mẫu",
        address: "Dữ liệu thử nghiệm",
        latitude: 21.0285,
        longitude: 105.8542,
        radiusMeters: 100,
      },
    });
    const demoSchedule = await prisma.workSchedule.upsert({
      where: { name: "DEMO — Ca hành chính 08:00–17:00" },
      update: { startTime: "08:00", endTime: "17:00" },
      create: {
        name: "DEMO — Ca hành chính 08:00–17:00",
        startTime: "08:00",
        endTime: "17:00",
      },
    });
    await prisma.employeeWorkScheduleAssignment.upsert({
      where: {
        employeeId_workScheduleId_effectiveFrom: {
          employeeId: demoEmployee.id,
          workScheduleId: demoSchedule.id,
          effectiveFrom,
        },
      },
      update: {
        weekdays: [1, 2, 3, 4, 5],
        note: "Dữ liệu demo: ca ngày, không hỗ trợ qua đêm",
      },
      create: {
        employeeId: demoEmployee.id,
        workScheduleId: demoSchedule.id,
        effectiveFrom,
        weekdays: [1, 2, 3, 4, 5],
        note: "Dữ liệu demo: ca ngày, không hỗ trợ qua đêm",
      },
    });

    const demoSplitSchedule = await prisma.workSchedule.upsert({
      where: { name: "DEMO - Ca gay Sang Toi" },
      update: { startTime: "08:00", endTime: "13:00", secondStartTime: "17:00", secondEndTime: "22:00" },
      create: { name: "DEMO - Ca gay Sang Toi", startTime: "08:00", endTime: "13:00", secondStartTime: "17:00", secondEndTime: "22:00", displayOrder: 1 },
    });
    const demoSupportUser = await prisma.user.upsert({
      where: { email: "demo.support@nexus.local" },
      update: { isActive: false },
      create: { username: "demo.support", email: "demo.support@nexus.local", passwordHash: await argon2.hash(`demo-disabled-${Date.now()}`), fullName: "Nhân viên hỗ trợ demo", isActive: false },
    });
    const demoSupportEmployee = await prisma.employee.upsert({
      where: { employeeNo: "DEMO-002" },
      update: { userId: demoSupportUser.id, primaryBranchId: demoHcmBranch.id },
      create: { userId: demoSupportUser.id, employeeNo: "DEMO-002", fullName: "Nhân viên hỗ trợ demo", primaryBranchId: demoHcmBranch.id, joinDate: new Date("2026-01-01T00:00:00.000Z"), workStatus: "PERMANENT" },
    });
    await prisma.employeeBranchAssignment.upsert({
      where: { employeeId_branchId_effectiveFrom: { employeeId: demoSupportEmployee.id, branchId: demoHcmBranch.id, effectiveFrom } },
      update: {},
      create: { employeeId: demoSupportEmployee.id, branchId: demoHcmBranch.id, effectiveFrom },
    });
    const rosterMonth = await prisma.workRosterMonth.upsert({
      where: { monthStart: new Date("2026-12-01T00:00:00.000Z") },
      update: {},
      create: { monthStart: new Date("2026-12-01T00:00:00.000Z") },
    });
    const seedRosterDay = async (employeeId: string, date: string, schedule: { id: string; name: string; startTime: string; endTime: string; secondStartTime: string | null; secondEndTime: string | null }, branchIds: string[]) => {
      const segments = [
        { sequence: 1, startTime: schedule.startTime, endTime: schedule.endTime, branchId: branchIds[0] },
        ...(schedule.secondStartTime && schedule.secondEndTime ? [{ sequence: 2, startTime: schedule.secondStartTime, endTime: schedule.secondEndTime, branchId: branchIds[1] ?? branchIds[0] }] : []),
      ];
      return prisma.employeeDailySchedule.upsert({
        where: { employeeId_workDate: { employeeId, workDate: new Date(`${date}T00:00:00.000Z`) } },
        update: { rosterMonthId: rosterMonth.id, workScheduleId: schedule.id, scheduleName: schedule.name, source: "MANAGER_EDITED", segments: { deleteMany: {}, create: segments } },
        create: { rosterMonthId: rosterMonth.id, employeeId, workDate: new Date(`${date}T00:00:00.000Z`), workScheduleId: schedule.id, scheduleName: schedule.name, source: "MANAGER_EDITED", segments: { create: segments } },
      });
    };
    await seedRosterDay(demoEmployee.id, "2026-12-02", demoSplitSchedule, [demoHanoiBranch.id, demoHcmBranch.id]);
    await seedRosterDay(demoSupportEmployee.id, "2026-12-02", demoSchedule, [demoHcmBranch.id]);
    await seedRosterDay(demoEmployee.id, "2026-12-03", demoSchedule, [demoHanoiBranch.id]);
    console.log("  ✓ demo roster (December 2026: split shift across Hanoi + HCMC, support employee, published month)");

    const workday = (value: string) => new Date(`${value}T00:00:00.000Z`);
    const at = (value: string) => new Date(`${value}:00.000Z`);
    const demoDays = [
      {
        date: "2026-11-17",
        inAt: "2026-11-17T01:05",
        outAt: "2026-11-17T10:20",
        status: "PRESENT" as const,
      },
      {
        date: "2026-11-18",
        inAt: "2026-11-18T01:30",
        outAt: "2026-11-18T10:05",
        status: "LATE" as const,
      },
      {
        date: "2026-11-19",
        inAt: "2026-11-19T01:00",
        outAt: null,
        status: "PRESENT" as const,
      },
      {
        date: "2026-11-20",
        inAt: "2026-11-20T01:05",
        outAt: "2026-11-20T10:45",
        status: "PRESENT" as const,
      },
    ];
    const attendanceIds = new Map<string, string>();
    for (const day of demoDays) {
      const attendance = await prisma.attendance.upsert({
        where: {
          employeeId_workDate: {
            employeeId: demoEmployee.id,
            workDate: workday(day.date),
          },
        },
        update: {
          checkInAt: at(day.inAt),
          checkOutAt: day.outAt ? at(day.outAt) : null,
          checkInLocationId: demoLocation.id,
          checkOutLocationId: day.outAt ? demoLocation.id : null,
          status: day.status,
          approvalStatus: "APPROVED",
          geofenceReason: "DEMO_DATA",
        },
        create: {
          employeeId: demoEmployee.id,
          workDate: workday(day.date),
          checkInAt: at(day.inAt),
          checkOutAt: day.outAt ? at(day.outAt) : null,
          checkInLocationId: demoLocation.id,
          checkOutLocationId: day.outAt ? demoLocation.id : null,
          status: day.status,
          approvalStatus: "APPROVED",
          geofenceReason: "DEMO_DATA",
        },
      });
      attendanceIds.set(day.date, attendance.id);
      await prisma.attendanceSession.upsert({
        where: {
          attendanceId_sequence: { attendanceId: attendance.id, sequence: 1 },
        },
        update: {
          checkInAt: at(day.inAt),
          checkOutAt: day.outAt ? at(day.outAt) : null,
          checkInLocationId: demoLocation.id,
          checkOutLocationId: day.outAt ? demoLocation.id : null,
        },
        create: {
          attendanceId: attendance.id,
          sequence: 1,
          checkInAt: at(day.inAt),
          checkOutAt: day.outAt ? at(day.outAt) : null,
          checkInLocationId: demoLocation.id,
          checkOutLocationId: day.outAt ? demoLocation.id : null,
        },
      });
    }
    const missingDate = workday("2026-11-19");
    const correction = await prisma.attendanceCorrectionRequest.findFirst({
      where: {
        employeeId: demoEmployee.id,
        workDate: missingDate,
        status: "PENDING",
      },
    });
    if (!correction)
      await prisma.attendanceCorrectionRequest.create({
        data: {
          employeeId: demoEmployee.id,
          attendanceId: attendanceIds.get("2026-11-19"),
          workDate: missingDate,
          proposedCheckOut: at("2026-11-19T10:00"),
          reason: "DEMO: quên chấm ra cuối ca",
        },
      });

    const periodStart = workday("2026-10-26");
    const periodEnd = workday("2026-11-25");
    const demoPeriod = await prisma.timesheetPeriod.upsert({
      where: {
        startDate_endDate: { startDate: periodStart, endDate: periodEnd },
      },
      update: { status: "DRAFT" },
      create: { startDate: periodStart, endDate: periodEnd, status: "DRAFT" },
    });
    const entries = [
      {
        date: "2026-11-17",
        worked: 555,
        rounded: 555,
        late: 0,
        early: 0,
        missing: false,
        overtime: 20,
        approvedOvertime: 0,
      },
      {
        date: "2026-11-18",
        worked: 515,
        rounded: 510,
        late: 15,
        early: 40,
        missing: false,
        overtime: 0,
        approvedOvertime: 0,
      },
      {
        date: "2026-11-19",
        worked: 0,
        rounded: 0,
        late: 0,
        early: 0,
        missing: true,
        overtime: 0,
        approvedOvertime: 0,
      },
      {
        date: "2026-11-20",
        worked: 580,
        rounded: 585,
        late: 0,
        early: 0,
        missing: false,
        overtime: 45,
        approvedOvertime: 45,
      },
    ];
    for (const entry of entries)
      await prisma.timesheetEntry.upsert({
        where: {
          periodId_employeeId_workDate: {
            periodId: demoPeriod.id,
            employeeId: demoEmployee.id,
            workDate: workday(entry.date),
          },
        },
        update: {
          attendanceId: attendanceIds.get(entry.date),
          scheduledMinutes: 540,
          workedMinutes: entry.worked,
          roundedWorkMinutes: entry.rounded,
          workUnits: new Prisma.Decimal(entry.rounded)
            .div(540)
            .toDecimalPlaces(4),
          lateMinutes: entry.late,
          earlyLeaveMinutes: entry.early,
          latePenalty: new Prisma.Decimal(entry.late).mul(1000),
          missingPunch: entry.missing,
          missingPunchPenalty: entry.missing
            ? new Prisma.Decimal(50000)
            : new Prisma.Decimal(0),
          overtimeMinutes: entry.overtime,
          overtimeApprovedMinutes: entry.approvedOvertime,
          sourceSnapshot: { demo: true, schedule: demoSchedule.name },
        },
        create: {
          periodId: demoPeriod.id,
          employeeId: demoEmployee.id,
          workDate: workday(entry.date),
          attendanceId: attendanceIds.get(entry.date),
          scheduledMinutes: 540,
          workedMinutes: entry.worked,
          roundedWorkMinutes: entry.rounded,
          workUnits: new Prisma.Decimal(entry.rounded)
            .div(540)
            .toDecimalPlaces(4),
          lateMinutes: entry.late,
          earlyLeaveMinutes: entry.early,
          latePenalty: new Prisma.Decimal(entry.late).mul(1000),
          missingPunch: entry.missing,
          missingPunchPenalty: entry.missing
            ? new Prisma.Decimal(50000)
            : new Prisma.Decimal(0),
          overtimeMinutes: entry.overtime,
          overtimeApprovedMinutes: entry.approvedOvertime,
          sourceSnapshot: { demo: true, schedule: demoSchedule.name },
        },
      });
    await prisma.integrationKpiField.upsert({
      where: { key: "sales_target" },
      update: {
        label: "Doanh số mục tiêu",
        fieldType: "NUMBER",
        required: false,
        isActive: true,
        sortOrder: 1,
      },
      create: {
        key: "sales_target",
        label: "Doanh số mục tiêu",
        fieldType: "NUMBER",
        required: false,
        isActive: true,
        sortOrder: 1,
      },
    });
    await prisma.integrationKpiField.upsert({
      where: { key: "customer_count" },
      update: {
        label: "Số khách phục vụ",
        fieldType: "NUMBER",
        required: true,
        isActive: true,
        sortOrder: 2,
      },
      create: {
        key: "customer_count",
        label: "Số khách phục vụ",
        fieldType: "NUMBER",
        required: true,
        isActive: true,
        sortOrder: 2,
      },
    });
    console.log(
      "  safe demo data (2 branches, 1 employee, shift assignment, 4 attendances, missing punch, approved OT, timesheet draft, KPI fields; no biometric data or login account)",
    );
  }
  console.log("  ✓ master data (leave types, work schedule)");

  console.log("✅ Seed complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
