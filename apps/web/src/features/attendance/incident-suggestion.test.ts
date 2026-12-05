import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ATTENDANCE_INCIDENT_LABELS,
  ATTENDANCE_INCIDENT_THRESHOLD,
  ATTENDANCE_INCIDENT_TYPES,
  buildIncidentPrefillReason,
  classifyAttendanceErrorToIncidentType,
  createMemoryIncidentStorage,
  extractBackendIncidentState,
  getEmployeeIncidentState,
  getEmployeeIncidentSuggestions,
  recordClientIncidentFailure,
  resetEmployeeIncidentCounters,
  syncBackendIncidentState,
  syncBackendIncidentStatus,
} from "./incident-suggestion";

describe("incident-suggestion — bộ đếm sự cố 3 lần & sinh dữ liệu điền sẵn", () => {
  it("chỉ gợi ý đơn duyệt từ lần lỗi thứ 3 (1 -> 2 -> 3) và giữ threshold = 3", () => {
    const storage = createMemoryIncidentStorage();
    const baseInput = {
      employeeId: "emp-1",
      exceptionType: "GPS_PERMISSION_DENIED" as const,
      appliesTo: "CHECK_IN" as const,
      workDate: "2026-12-05",
      occurredTime: "08:15",
      branchId: "branch-1",
      branchLocationId: "loc-1",
      branchName: "Nguyễn Khang",
      workScheduleId: "sched-1",
      workScheduleName: "Ca Sáng",
      detail: "Trình duyệt chặn quyền vị trí",
    };

    const first = recordClientIncidentFailure(
      { ...baseInput, attemptKey: "try-1" },
      storage,
    );
    assert.equal(first.failureCount, 1);
    assert.equal(first.threshold, ATTENDANCE_INCIDENT_THRESHOLD);
    assert.equal(first.remainingAttempts, 2);
    assert.equal(first.suggestApproval, false);
    assert.equal(first.prefill, null);

    // Chống đếm trùng với cùng attemptKey
    const firstDup = recordClientIncidentFailure(
      { ...baseInput, attemptKey: "try-1" },
      storage,
    );
    assert.equal(firstDup.failureCount, 1);
    assert.equal(firstDup.deduplicated, true);
    assert.equal(firstDup.suggestApproval, false);

    const second = recordClientIncidentFailure(
      { ...baseInput, attemptKey: "try-2" },
      storage,
    );
    assert.equal(second.failureCount, 2);
    assert.equal(second.remainingAttempts, 1);
    assert.equal(second.suggestApproval, false);
    assert.equal(second.prefill, null);

    const third = recordClientIncidentFailure(
      { ...baseInput, attemptKey: "try-3" },
      storage,
    );
    assert.equal(third.failureCount, 3);
    assert.equal(third.remainingAttempts, 0);
    assert.equal(third.suggestApproval, true);
    assert.ok(third.prefill);
    assert.equal(third.prefill.exceptionType, "GPS_PERMISSION_DENIED");
    assert.equal(third.prefill.workDate, "2026-12-05");
    assert.equal(third.prefill.appliesTo, "CHECK_IN");
    assert.equal(third.prefill.workScheduleId, "sched-1");
    assert.equal(third.prefill.branchId, "branch-1");
    assert.equal(third.prefill.branchLocationId, "loc-1");
    assert.equal(third.prefill.occurredTime, "08:15");
    assert.equal(third.prefill.failureCount, 3);
    assert.equal(third.prefill.threshold, 3);
    assert.match(third.prefill.reason, /05\/12\/2026/);
    assert.match(third.prefill.reason, /08:15/);
    assert.match(third.prefill.reason, /3 lần/);
    assert.match(third.prefill.reason, /Chưa cấp quyền GPS/);
  });

  it("tách độc lập theo employeeId + workDate + exceptionType", () => {
    const storage = createMemoryIncidentStorage();

    // emp-1 ngày 2026-12-05: 2 lần OUTSIDE_GEOFENCE + 1 lần FACE_UNRECOGNIZED => chưa đủ 3 cho loại nào
    recordClientIncidentFailure(
      {
        employeeId: "emp-1",
        exceptionType: "OUTSIDE_GEOFENCE",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        attemptKey: "a1",
      },
      storage,
    );
    recordClientIncidentFailure(
      {
        employeeId: "emp-1",
        exceptionType: "OUTSIDE_GEOFENCE",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        attemptKey: "a2",
      },
      storage,
    );
    recordClientIncidentFailure(
      {
        employeeId: "emp-1",
        exceptionType: "FACE_UNRECOGNIZED",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        attemptKey: "f1",
      },
      storage,
    );
    // Nhân viên khác hoặc ngày khác không làm tăng bộ đếm của emp-1 ngày 2026-12-05
    recordClientIncidentFailure(
      {
        employeeId: "emp-2",
        exceptionType: "OUTSIDE_GEOFENCE",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        attemptKey: "b1",
      },
      storage,
    );
    recordClientIncidentFailure(
      {
        employeeId: "emp-1",
        exceptionType: "OUTSIDE_GEOFENCE",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-06",
        attemptKey: "d1",
      },
      storage,
    );

    assert.equal(
      getEmployeeIncidentSuggestions("emp-1", "2026-12-05", storage).length,
      0,
    );
    assert.equal(
      getEmployeeIncidentState("emp-1", "OUTSIDE_GEOFENCE", "2026-12-05", storage)
        ?.failureCount,
      2,
    );
    assert.equal(
      getEmployeeIncidentState("emp-2", "OUTSIDE_GEOFENCE", "2026-12-05", storage)
        ?.failureCount,
      1,
    );

    // Lần 3 cho OUTSIDE_GEOFENCE của emp-1 ngày 2026-12-05 mới kích hoạt gợi ý
    const thirdGeo = recordClientIncidentFailure(
      {
        employeeId: "emp-1",
        exceptionType: "OUTSIDE_GEOFENCE",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        attemptKey: "a3",
        distanceMeters: 245,
        radiusMeters: 100,
      },
      storage,
    );
    assert.equal(thirdGeo.suggestApproval, true);
    assert.match(thirdGeo.prefill?.reason ?? "", /245m/);
    assert.match(thirdGeo.prefill?.reason ?? "", /100m/);

    const suggestions = getEmployeeIncidentSuggestions(
      "emp-1",
      "2026-12-05",
      storage,
    );
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].exceptionType, "OUTSIDE_GEOFENCE");
  });

  it("reset sạch bộ đếm của nhân viên trong ngày khi chấm công thành công (không ảnh hưởng nhân viên/ngày khác)", () => {
    const storage = createMemoryIncidentStorage();
    for (let i = 1; i <= 3; i += 1) {
      recordClientIncidentFailure(
        {
          employeeId: "emp-1",
          exceptionType: "CAMERA_PERMISSION_DENIED",
          appliesTo: "CHECK_IN",
          workDate: "2026-12-05",
          attemptKey: `cam-${i}`,
        },
        storage,
      );
      recordClientIncidentFailure(
        {
          employeeId: "emp-2",
          exceptionType: "CAMERA_PERMISSION_DENIED",
          appliesTo: "CHECK_IN",
          workDate: "2026-12-05",
          attemptKey: `cam-emp2-${i}`,
        },
        storage,
      );
    }

    assert.equal(
      getEmployeeIncidentSuggestions("emp-1", "2026-12-05", storage).length,
      1,
    );

    // Chấm công thành công cho emp-1 -> reset toàn bộ sự cố trong ngày của emp-1
    resetEmployeeIncidentCounters("emp-1", "2026-12-05", undefined, storage);

    assert.equal(
      getEmployeeIncidentSuggestions("emp-1", "2026-12-05", storage).length,
      0,
    );
    assert.equal(
      getEmployeeIncidentState(
        "emp-1",
        "CAMERA_PERMISSION_DENIED",
        "2026-12-05",
        storage,
      ),
      null,
    );
    // emp-2 vẫn còn nguyên
    assert.equal(
      getEmployeeIncidentSuggestions("emp-2", "2026-12-05", storage).length,
      1,
    );
  });

  it("sinh nhãn & lý do điền sẵn chuẩn cho đầy đủ 6 loại sự cố", () => {
    assert.equal(ATTENDANCE_INCIDENT_TYPES.length, 6);
    for (const exceptionType of ATTENDANCE_INCIDENT_TYPES) {
      const label = ATTENDANCE_INCIDENT_LABELS[exceptionType];
      assert.ok(label.length >= 5, `Nhãn quá ngắn cho ${exceptionType}`);

      const reasonIn = buildIncidentPrefillReason({
        exceptionType,
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        occurredTime: "08:30",
        failureCount: 3,
      });
      assert.match(reasonIn, /Chấm công vào ngày 05\/12\/2026 lúc 08:30/);
      assert.ok(reasonIn.includes(label));
      assert.ok(reasonIn.length >= 20 && reasonIn.length <= 1000);

      const reasonOut = buildIncidentPrefillReason({
        exceptionType,
        appliesTo: "CHECK_OUT",
        workDate: "2026-12-05",
        occurredTime: "17:45",
        failureCount: 3,
      });
      assert.match(reasonOut, /Chấm công ra ngày 05\/12\/2026 lúc 17:45/);
      assert.ok(reasonOut.includes(label));
    }
  });

  it("đọc & đồng bộ phản hồi backend (error.response.data.incident và GET /attendance/incidents/status)", () => {
    const storage = createMemoryIncidentStorage();
    const axiosError = {
      response: {
        data: {
          message: "Không nhận diện được khuôn mặt",
          incident: {
            incidentType: "FACE_UNRECOGNIZED",
            incidentLabel: "Lỗi nhận diện khuôn mặt",
            workDate: "2026-12-05",
            appliesTo: "CHECK_OUT",
            failureCount: 3,
            threshold: 3,
            remainingAttempts: 0,
            deduplicated: false,
            suggestApprovalRequest: true,
            lastFailedAt: "2026-12-05T10:30:00.000Z",
            prefill: {
              source: "ATTENDANCE",
              requestType: "FACE_UNRECOGNIZED",
              incidentType: "FACE_UNRECOGNIZED",
              incidentLabel: "Lỗi nhận diện khuôn mặt",
              workDate: "2026-12-05",
              appliesTo: "CHECK_OUT",
              workScheduleId: "sched-hc",
              workScheduleName: "Ca Hành Chính",
              branchId: "branch-nk",
              branchName: "Nguyễn Khang",
              branchLocationId: "loc-nk",
              branchLocationName: "Cửa hàng Nguyễn Khang",
              targetEmployeeId: "emp-1",
              proposedTime: "17:30",
              reason:
                "Chấm công ra ngày 05/12/2026 lúc 17:30 gặp sự cố 3 lần liên tiếp: Lỗi nhận diện khuôn mặt.",
            },
          },
        },
      },
    };

    const extracted = extractBackendIncidentState(axiosError);
    assert.ok(extracted);
    const synced = syncBackendIncidentState("emp-1", extracted, undefined, storage);
    assert.equal(synced.failureCount, 3);
    assert.equal(synced.suggestApproval, true);
    assert.equal(synced.prefill?.appliesTo, "CHECK_OUT");
    assert.equal(synced.prefill?.occurredTime, "17:30");
    assert.equal(synced.prefill?.targetEmployeeId, "emp-1");
    assert.equal(synced.prefill?.branchLocationId, "loc-nk");

    // Khi backend trả status rỗng (nhân viên đã chấm công thành công ở thiết bị khác) -> xóa bộ đếm local
    const afterReset = syncBackendIncidentStatus(
      "emp-1",
      {
        workDate: "2026-12-05",
        threshold: 3,
        items: [],
        suggestions: [],
        eligibleIncidentTypes: [],
      },
      storage,
    );
    assert.equal(afterReset.length, 0);
    assert.equal(
      getEmployeeIncidentSuggestions("emp-1", "2026-12-05", storage).length,
      0,
    );
  });

  it("phân loại thông báo lỗi sang đúng loại sự cố", () => {
    assert.equal(
      classifyAttendanceErrorToIncidentType("Quyền camera đang bị từ chối"),
      "CAMERA_PERMISSION_DENIED",
    );
    assert.equal(
      classifyAttendanceErrorToIncidentType("Quyền Vị trí đang bị từ chối"),
      "GPS_PERMISSION_DENIED",
    );
    assert.equal(
      classifyAttendanceErrorToIncidentType("Vị trí ngoài phạm vi điểm chấm công"),
      "OUTSIDE_GEOFENCE",
    );
    assert.equal(
      classifyAttendanceErrorToIncidentType("Không lấy được vị trí GPS"),
      "GPS_UNAVAILABLE",
    );
    assert.equal(
      classifyAttendanceErrorToIncidentType("Không nhận diện được khuôn mặt"),
      "FACE_UNRECOGNIZED",
    );
    assert.equal(
      classifyAttendanceErrorToIncidentType("Lỗi hệ thống không xác định"),
      "OTHER",
    );
  });

  it("ưu tiên dùng threshold động từ backend (fallback 3) khi đồng bộ sự cố", () => {
    const storage = createMemoryIncidentStorage();

    // Backend cấu hình threshold = 5: 3 lần lỗi chưa gợi ý mở đơn, còn 2 lần thử
    const syncedAt3 = syncBackendIncidentState(
      "emp-dyn",
      {
        incidentType: "GPS_UNAVAILABLE",
        workDate: "2026-12-05",
        appliesTo: "CHECK_IN",
        failureCount: 3,
        threshold: 5,
        remainingAttempts: 2,
        suggestApprovalRequest: false,
      },
      undefined,
      storage,
    );
    assert.equal(syncedAt3.threshold, 5);
    assert.equal(syncedAt3.remainingAttempts, 2);
    assert.equal(syncedAt3.suggestApproval, false);
    assert.equal(syncedAt3.prefill, null);
    assert.equal(
      getEmployeeIncidentSuggestions("emp-dyn", "2026-12-05", storage).length,
      0,
    );

    // Khi backend trả status với threshold = 2 và 2 lần lỗi -> gợi ý mở đơn với threshold = 2
    const syncedStatus = syncBackendIncidentStatus(
      "emp-dyn",
      {
        workDate: "2026-12-05",
        threshold: 2,
        items: [
          {
            incidentType: "OUTSIDE_GEOFENCE",
            workDate: "2026-12-05",
            appliesTo: "CHECK_IN",
            failureCount: 2,
            suggestApprovalRequest: true,
          },
        ],
        suggestions: [],
      },
      storage,
    );
    assert.equal(syncedStatus.length, 1);
    assert.equal(syncedStatus[0].threshold, 2);
    assert.equal(syncedStatus[0].remainingAttempts, 0);
    assert.equal(syncedStatus[0].suggestApproval, true);
    assert.equal(syncedStatus[0].prefill?.threshold, 2);

    // Lần ghi local tiếp theo kế thừa threshold vừa đồng bộ (2)
    const localAfterSync = recordClientIncidentFailure(
      {
        employeeId: "emp-dyn",
        exceptionType: "FACE_UNRECOGNIZED",
        appliesTo: "CHECK_IN",
        workDate: "2026-12-05",
        attemptKey: "dyn-1",
      },
      storage,
    );
    assert.equal(localAfterSync.threshold, 2);
    assert.equal(localAfterSync.remainingAttempts, 1);
    assert.equal(localAfterSync.suggestApproval, false);
  });
});
