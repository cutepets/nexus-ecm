import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service";
import { StorageService } from "../../core/storage/storage.service";
import { CryptoService } from "../../core/crypto/crypto.service";
import { AuditService, AuditContext } from "../../core/audit/audit.service";
import { EnrollFaceDto } from "./dto/face.dto";
import {
  bufferToEmbedding,
  embeddingToBuffer,
  meanMinDistance,
} from "./embedding.util";

@Injectable()
export class FaceService {
  private readonly fallbackMatchThreshold = 0.55;
  private readonly fallbackDuplicateThreshold = 0.43;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  /** Decrypt all stored embeddings for one employee into number arrays. */
  async loadEmbeddings(employeeId: string): Promise<number[][]> {
    const profiles = await this.prisma.faceProfile.findMany({
      where: { employeeId },
    });
    return profiles.map((p) =>
      bufferToEmbedding(this.crypto.decrypt(Buffer.from(p.embedding))),
    );
  }

  async enroll(dto: EnrollFaceDto, ctx: AuditContext) {
    const thresholds = await this.faceThresholds();
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException("Không tìm thấy nhân viên");

    // A registered face can only be replaced after a manager explicitly
    // purges it. This prevents self-service enrollment from silently changing
    // an employee's biometric identity.
    const existingProfiles = await this.prisma.faceProfile.findMany({
      where: { employeeId: dto.employeeId },
      select: { sampleImageUrl: true },
    });
    if (existingProfiles.length) {
      throw new ConflictException(
        "Nhân viên này đã có dữ liệu khuôn mặt; quản lý cần xóa khuôn mặt cũ trước khi đăng ký lại",
      );
    }

    // Deduplicate against active employees only (exclude soft-deleted and offboarded records).
    const others = await this.prisma.faceProfile.findMany({
      where: {
        employeeId: { not: dto.employeeId },
        employee: {
          deletedAt: null,
          workStatus: { notIn: ["INACTIVE", "ABANDONED"] },
        },
      },
      select: {
        employeeId: true,
        embedding: true,
        employee: {
          select: {
            employeeNo: true,
            fullName: true,
          },
        },
      },
    });
    const candidatesByEmployee = new Map<
      string,
      {
        embeddings: number[][];
        employee?: { employeeNo: string; fullName: string } | null;
      }
    >();
    for (const o of others) {
      const decrypted = bufferToEmbedding(
        this.crypto.decrypt(Buffer.from(o.embedding)),
      );
      const existing = candidatesByEmployee.get(o.employeeId);
      if (existing) {
        existing.embeddings.push(decrypted);
      } else {
        candidatesByEmployee.set(o.employeeId, {
          embeddings: [decrypted],
          employee: (o as { employee?: { employeeNo: string; fullName: string } | null }).employee,
        });
      }
    }

    let closestMatch: {
      employeeId: string;
      distance: number;
      employee?: { employeeNo: string; fullName: string } | null;
    } | null = null;
    for (const [candidateId, candidate] of candidatesByEmployee) {
      const dist = meanMinDistance(dto.embeddings, candidate.embeddings);
      if (
        dist < thresholds.duplicate &&
        (!closestMatch || dist < closestMatch.distance)
      ) {
        closestMatch = {
          employeeId: candidateId,
          distance: dist,
          employee: candidate.employee,
        };
      }
    }

    if (closestMatch) {
      const matchedEmployee =
        closestMatch.employee ??
        (await this.prisma.employee.findFirst({
          where: { id: closestMatch.employeeId },
          select: { employeeNo: true, fullName: true },
        }));
      const matchedLabel = matchedEmployee
        ? matchedEmployee.employeeNo
          ? `${matchedEmployee.fullName} (${matchedEmployee.employeeNo})`
          : matchedEmployee.fullName
        : null;
      const message = matchedLabel
        ? `Khuôn mặt này đã được đăng ký cho nhân viên ${matchedLabel}`
        : "Khuôn mặt này đã được đăng ký cho một nhân viên khác";
      throw new ConflictException({
        statusCode: 409,
        error: "Conflict",
        code: "FACE_ALREADY_ENROLLED_OTHER",
        message,
        matchedEmployee: matchedEmployee
          ? {
              id: closestMatch.employeeId,
              employeeNo: matchedEmployee.employeeNo,
              fullName: matchedEmployee.fullName,
            }
          : undefined,
      });
    }

    let sampleImageUrl: string | undefined;
    if (dto.sampleImage) {
      sampleImageUrl = await this.storage.putBase64Image(
        `employees/${dto.employeeId}/face`,
        dto.sampleImage,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      return Promise.all(
        dto.embeddings.map((emb, i) =>
          tx.faceProfile.create({
            data: {
              employeeId: dto.employeeId,
              embedding: this.crypto.encrypt(embeddingToBuffer(emb)),
              quality: 1,
              isPrimary: i === 0,
              sampleImageUrl: i === 0 ? sampleImageUrl : undefined,
            },
          }),
        ),
      );
    });

    await Promise.all(
      existingProfiles
        .flatMap((profile) => (profile.sampleImageUrl ? [profile.sampleImageUrl] : []))
        .map((key) => this.storage.remove(key)),
    );

    await this.audit.record({
      action: "CREATE",
      entity: "FaceProfile",
      entityId: employee.id,
      before: { employeeId: employee.id, count: existingProfiles.length },
      after: { employeeId: employee.id, count: created.length },
      ctx,
    });
    return {
      employeeId: employee.id,
      enrolled: created.length,
      replaced: existingProfiles.length,
    };
  }

  async status(employeeId: string) {
    const profiles = await this.prisma.faceProfile.findMany({
      where: { employeeId },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      select: { sampleImageUrl: true, createdAt: true },
    });
    const rawSampleKey =
      profiles.find((p) => Boolean(p.sampleImageUrl))?.sampleImageUrl ?? null;
    const sampleImageUrl = rawSampleKey
      ? /^(https?:|data:|signed:)/i.test(rawSampleKey) ||
        typeof this.storage?.presignedDownload !== "function"
        ? rawSampleKey
        : await this.storage.presignedDownload(rawSampleKey, 3600)
      : null;
    return {
      employeeId,
      enrolled: profiles.length > 0,
      profiles: profiles.length,
      sampleImageUrl,
      enrolledAt: profiles[0]?.createdAt ?? null,
    };
  }

  private async faceThresholds() {
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: "default" },
      select: { faceMatchThreshold: true, faceDuplicateThreshold: true },
    });
    return {
      match: setting?.faceMatchThreshold ?? this.fallbackMatchThreshold,
      duplicate:
        setting?.faceDuplicateThreshold ?? this.fallbackDuplicateThreshold,
    };
  }

  /**
   * Privacy export is intentionally restricted to the store ADMIN. It returns
   * encrypted-at-rest embeddings (never decrypted templates) plus temporary
   * links to the employee's stored sample/audit images.
   */
  async exportPersonalData(employeeId: string, ctx: AuditContext) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true, employeeNo: true, fullName: true },
    });
    if (!employee) throw new NotFoundException("Không tìm thấy nhân viên");
    const [profiles, attendance, sessions, correctionRequests] =
      await Promise.all([
        this.prisma.faceProfile.findMany({
          where: { employeeId },
          select: {
            id: true,
            embedding: true,
            quality: true,
            isPrimary: true,
            sampleImageUrl: true,
            createdAt: true,
          },
        }),
        this.prisma.attendance.findMany({
          where: { employeeId },
          select: {
            id: true,
            workDate: true,
            checkInPhotoUrl: true,
            checkOutPhotoUrl: true,
            createdAt: true,
          },
        }),
        this.prisma.attendanceSession.findMany({
          where: { attendance: { employeeId } },
          select: {
            id: true,
            sequence: true,
            checkInPhotoUrl: true,
            checkOutPhotoUrl: true,
            createdAt: true,
          },
        }),
        this.prisma.attendanceCorrectionRequest.findMany({
          where: { employeeId },
          select: {
            id: true,
            workDate: true,
            evidencePhotoUrl: true,
            createdAt: true,
          },
        }),
      ]);
    const link = async (key: string | null) =>
      key ? this.storage.presignedDownload(key, 300) : null;
    const result = {
      generatedAt: new Date().toISOString(),
      employee,
      faceProfiles: await Promise.all(
        profiles.map(async (profile) => ({
          id: profile.id,
          encryptedEmbeddingBase64: Buffer.from(profile.embedding).toString(
            "base64",
          ),
          quality: profile.quality,
          isPrimary: profile.isPrimary,
          createdAt: profile.createdAt,
          sampleImageDownloadUrl: await link(profile.sampleImageUrl),
        })),
      ),
      attendanceAuditImages: await Promise.all(
        attendance
          .flatMap((record) => [
            {
              recordId: record.id,
              workDate: record.workDate,
              type: "CHECK_IN",
              key: record.checkInPhotoUrl,
              createdAt: record.createdAt,
            },
            {
              recordId: record.id,
              workDate: record.workDate,
              type: "CHECK_OUT",
              key: record.checkOutPhotoUrl,
              createdAt: record.createdAt,
            },
          ])
          .filter((item) => item.key)
          .map(async (item) => ({
            recordId: item.recordId,
            workDate: item.workDate,
            type: item.type,
            createdAt: item.createdAt,
            downloadUrl: await link(item.key),
          })),
      ),
      sessionAuditImages: await Promise.all(
        sessions
          .flatMap((session) => [
            {
              sessionId: session.id,
              sequence: session.sequence,
              type: "CHECK_IN",
              key: session.checkInPhotoUrl,
              createdAt: session.createdAt,
            },
            {
              sessionId: session.id,
              sequence: session.sequence,
              type: "CHECK_OUT",
              key: session.checkOutPhotoUrl,
              createdAt: session.createdAt,
            },
          ])
          .filter((item) => item.key)
          .map(async (item) => ({
            sessionId: item.sessionId,
            sequence: item.sequence,
            type: item.type,
            createdAt: item.createdAt,
            downloadUrl: await link(item.key),
          })),
      ),
      correctionEvidenceImages: await Promise.all(
        correctionRequests
          .filter((request) => request.evidencePhotoUrl)
          .map(async (request) => ({
            requestId: request.id,
            workDate: request.workDate,
            type: "CORRECTION_EVIDENCE",
            createdAt: request.createdAt,
            downloadUrl: await link(request.evidencePhotoUrl),
          })),
      ),
    };
    await this.audit.record({
      action: "EXPORT",
      entity: "BiometricPrivacyExport",
      entityId: employeeId,
      after: {
        profileCount: profiles.length,
        attendanceImageCount: result.attendanceAuditImages.length,
        sessionImageCount: result.sessionAuditImages.length,
        correctionEvidenceImageCount: result.correctionEvidenceImages.length,
      },
      ctx,
    });
    return result;
  }

  /** Purge all face data for an employee (privacy / data-deletion path). */
  async purge(employeeId: string, ctx: AuditContext) {
    const profiles = await this.prisma.faceProfile.findMany({
      where: { employeeId },
    });
    if (!profiles.length)
      throw new BadRequestException(
        "Nhân viên chưa có dữ liệu khuôn mặt để xóa",
      );

    await Promise.all(
      profiles
        .filter((p) => p.sampleImageUrl)
        .map((p) => this.storage.remove(p.sampleImageUrl!)),
    );
    await this.prisma.faceProfile.deleteMany({ where: { employeeId } });
    await this.audit.record({
      action: "DELETE",
      entity: "FaceProfile",
      entityId: employeeId,
      ctx,
    });
    return { success: true, deleted: profiles.length };
  }

  /** Processes an approved employee privacy request without deleting attendance facts. */
  async purgePersonalData(employeeId: string, ctx: AuditContext) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException("Không tìm thấy nhân viên");
    const [profiles, attendance, sessions, correctionRequests] =
      await Promise.all([
        this.prisma.faceProfile.findMany({
          where: { employeeId },
          select: { sampleImageUrl: true },
        }),
        this.prisma.attendance.findMany({
          where: { employeeId },
          select: { id: true, checkInPhotoUrl: true, checkOutPhotoUrl: true },
        }),
        this.prisma.attendanceSession.findMany({
          where: { attendance: { employeeId } },
          select: { id: true, checkInPhotoUrl: true, checkOutPhotoUrl: true },
        }),
        this.prisma.attendanceCorrectionRequest.findMany({
          where: { employeeId },
          select: { id: true, evidencePhotoUrl: true },
        }),
      ]);
    const keys = [
      ...profiles.map((item) => item.sampleImageUrl),
      ...attendance.flatMap((item) => [
        item.checkInPhotoUrl,
        item.checkOutPhotoUrl,
      ]),
      ...sessions.flatMap((item) => [
        item.checkInPhotoUrl,
        item.checkOutPhotoUrl,
      ]),
      ...correctionRequests.map((item) => item.evidencePhotoUrl),
    ].filter((key): key is string => Boolean(key));
    await Promise.all(keys.map((key) => this.storage.remove(key)));
    await this.prisma.$transaction([
      this.prisma.faceProfile.deleteMany({ where: { employeeId } }),
      this.prisma.attendance.updateMany({
        where: { employeeId },
        data: { checkInPhotoUrl: null, checkOutPhotoUrl: null },
      }),
      this.prisma.attendanceSession.updateMany({
        where: { attendance: { employeeId } },
        data: { checkInPhotoUrl: null, checkOutPhotoUrl: null },
      }),
      this.prisma.attendanceCorrectionRequest.updateMany({
        where: { employeeId },
        data: { evidencePhotoUrl: null },
      }),
    ]);
    await this.audit.record({
      action: "DELETE",
      entity: "BiometricPrivacyData",
      entityId: employeeId,
      after: {
        embeddingsDeleted: profiles.length,
        auditImagesDeleted: keys.length,
        attendanceFactsRetained: true,
      },
      ctx,
    });
    return {
      success: true,
      embeddingsDeleted: profiles.length,
      auditImagesDeleted: keys.length,
      attendanceFactsRetained: true,
    };
  }
}
