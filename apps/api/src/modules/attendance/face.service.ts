import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service";
import { StorageService } from "../../core/storage/storage.service";
import { CryptoService } from "../../core/crypto/crypto.service";
import { AuditService, AuditContext } from "../../core/audit/audit.service";
import { EnrollFaceDto } from "./dto/face.dto";
import { ArcFaceService } from "./arcface.service";
import {
  ARCFACE_EMBEDDING_DIM,
  bufferToEmbedding,
  computeCentroid,
  embeddingDistance,
  embeddingToBuffer,
  meanMinDistance,
} from "./embedding.util";

const MAX_PROFILES_PER_EMPLOYEE = 15;

@Injectable()
export class FaceService implements OnModuleInit {
  private readonly logger = new Logger(FaceService.name);
  private readonly fallbackMatchThreshold = 0.55;
  private readonly fallbackDuplicateThreshold = 0.43;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    @Optional() private readonly arcface?: ArcFaceService,
  ) {}

  onModuleInit() {
    if (!this.arcface || process.env.NODE_ENV === "test") return;
    setTimeout(() => {
      void this.migrateLegacyProfilesFromStoredPhotos().catch((err: unknown) => {
        this.logger.warn(
          `Background ArcFace profile migration skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, 1500).unref?.();
  }

  /** Decrypt all stored embeddings for one employee into number arrays. */
  async loadEmbeddings(employeeId: string): Promise<number[][]> {
    const profiles = await this.prisma.faceProfile.findMany({
      where: { employeeId },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    });
    const decoded = profiles.map((p) =>
      bufferToEmbedding(this.crypto.decrypt(Buffer.from(p.embedding))),
    );
    if (this.arcface) {
      const arcfaceOnly = decoded.filter(
        (emb) => emb.length === ARCFACE_EMBEDDING_DIM,
      );
      if (arcfaceOnly.length > 0) return arcfaceOnly;
    }
    return decoded;
  }

  private filterConsistentEmbeddings(embeddings: number[][]): number[][] {
    if (embeddings.length <= 2) return embeddings;
    const centroid = computeCentroid(embeddings);
    if (!centroid) return embeddings;
    const maxIntraDist =
      centroid.length === ARCFACE_EMBEDDING_DIM ? 0.45 : 0.35;
    const filtered = embeddings.filter(
      (emb) => embeddingDistance(emb, centroid) <= maxIntraDist,
    );
    if (filtered.length >= 2) return filtered;
    throw new BadRequestException(
      "Các khung hình khuôn mặt không đồng nhất (do rung mạnh hoặc có người khác lọt vào khung). Hãy giữ yên khuôn mặt và thử lại.",
    );
  }

  private async resolveEnrollmentEmbeddings(
    dto: EnrollFaceDto,
  ): Promise<number[][]> {
    const rawImages = dto.sampleImages?.length
      ? dto.sampleImages
      : dto.sampleImage && (!dto.embeddings || !dto.embeddings.length || Boolean(this.arcface))
        ? [dto.sampleImage]
        : [];

    if (this.arcface && rawImages.length > 0) {
      const extracted: number[][] = [];
      let lastError: unknown = null;
      for (const img of rawImages) {
        try {
          const res = await this.arcface.extractFromImage(img, {
            strictSingleForegroundFace: true,
            minScore: 0.5,
          });
          extracted.push(res.embedding);
        } catch (err) {
          lastError = err;
        }
      }
      const minRequired = rawImages.length >= 3 ? 2 : 1;
      if (extracted.length < minRequired) {
        if (lastError instanceof BadRequestException) throw lastError;
        throw new BadRequestException(
          "Không nhận diện đủ mẫu khuôn mặt rõ nét từ ảnh chụp. Hãy giữ yên điện thoại ở nơi đủ ánh sáng rồi thử lại.",
        );
      }
      return this.filterConsistentEmbeddings(extracted);
    }

    if (dto.embeddings?.length) {
      return this.filterConsistentEmbeddings(dto.embeddings);
    }

    throw new BadRequestException(
      "Thiếu ảnh hoặc dữ liệu đặc trưng khuôn mặt để đăng ký.",
    );
  }

  async enroll(dto: EnrollFaceDto, ctx: AuditContext) {
    const thresholds = await this.faceThresholds();
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException("Không tìm thấy nhân viên");

    const probeEmbeddings = await this.resolveEnrollmentEmbeddings(dto);
    const probeDim = probeEmbeddings[0].length;

    const existingProfiles = await this.prisma.faceProfile.findMany({
      where: { employeeId: dto.employeeId },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        embedding: true,
        isPrimary: true,
        sampleImageUrl: true,
      },
    });

    const existingDecoded = existingProfiles.map((p) => ({
      ...p,
      vector: p.embedding
        ? bufferToEmbedding(this.crypto.decrypt(Buffer.from(p.embedding)))
        : [],
    }));
    const existingCompatible = existingDecoded.filter(
      (p) => p.vector.length === probeDim,
    );
    const isAppendMode = Boolean(dto.append) && existingCompatible.length > 0;

    // A registered compatible face can only be replaced after a manager explicitly
    // purges it, UNLESS `append: true` is used to add glasses / lighting variants.
    if (!dto.append && existingCompatible.length > 0) {
      throw new ConflictException(
        "Nhân viên này đã có dữ liệu khuôn mặt; quản lý cần xóa khuôn mặt cũ trước khi đăng ký lại",
      );
    }

    if (isAppendMode) {
      const selfDist = meanMinDistance(
        probeEmbeddings,
        existingCompatible.map((p) => p.vector),
      );
      if (selfDist > thresholds.match + 0.08) {
        throw new BadRequestException(
          "Mẫu bổ sung không khớp với khuôn mặt hiện tại của nhân viên. Nếu muốn đổi lại từ đầu, quản lý cần xóa khuôn mặt cũ trước.",
        );
      }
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
      if (decrypted.length !== probeDim) continue;
      const existing = candidatesByEmployee.get(o.employeeId);
      if (existing) {
        existing.embeddings.push(decrypted);
      } else {
        candidatesByEmployee.set(o.employeeId, {
          embeddings: [decrypted],
          employee: (
            o as { employee?: { employeeNo: string; fullName: string } | null }
          ).employee,
        });
      }
    }

    let closestMatch: {
      employeeId: string;
      distance: number;
      employee?: { employeeNo: string; fullName: string } | null;
    } | null = null;
    for (const [candidateId, candidate] of candidatesByEmployee) {
      const dist = meanMinDistance(probeEmbeddings, candidate.embeddings);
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

    const primaryImageInput = dto.sampleImage ?? dto.sampleImages?.[0];
    const existingPrimarySampleKey = existingCompatible.find((p) =>
      Boolean(p.sampleImageUrl),
    )?.sampleImageUrl;
    const hasReadableExistingSample =
      isAppendMode && existingPrimarySampleKey
        ? typeof this.storage?.objectExists === "function"
          ? await this.storage.objectExists(existingPrimarySampleKey)
          : true
        : false;

    let sampleImageUrl: string | undefined;
    if (primaryImageInput && !hasReadableExistingSample) {
      sampleImageUrl = await this.storage.putBase64Image(
        `employees/${dto.employeeId}/face`,
        primaryImageInput,
      );
    }

    const idsToDelete: string[] = [];
    const sampleKeysToRemove: string[] = [];

    if (!isAppendMode) {
      for (const old of existingProfiles) {
        if (old.id) idsToDelete.push(old.id);
        if (old.sampleImageUrl) sampleKeysToRemove.push(old.sampleImageUrl);
      }
    } else {
      // Remove any stale legacy-dim rows and cap total templates per employee.
      for (const old of existingDecoded) {
        if (old.vector.length !== probeDim && old.id) {
          idsToDelete.push(old.id);
          if (old.sampleImageUrl) sampleKeysToRemove.push(old.sampleImageUrl);
        }
      }
      const overflow =
        existingCompatible.length +
        probeEmbeddings.length -
        MAX_PROFILES_PER_EMPLOYEE;
      if (overflow > 0) {
        const nonPrimary = existingCompatible.filter(
          (p) => !p.isPrimary && !p.sampleImageUrl && p.id,
        );
        for (const old of nonPrimary.slice(0, overflow)) {
          if (old.id) idsToDelete.push(old.id);
        }
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (idsToDelete.length > 0 && typeof tx.faceProfile?.deleteMany === "function") {
        await tx.faceProfile.deleteMany({
          where: { id: { in: idsToDelete } },
        });
      }
      const hasExistingPrimary =
        isAppendMode && existingCompatible.some((p) => p.isPrimary);
      return Promise.all(
        probeEmbeddings.map((emb, i) =>
          tx.faceProfile.create({
            data: {
              employeeId: dto.employeeId,
              embedding: this.crypto.encrypt(embeddingToBuffer(emb)),
              quality: 1,
              isPrimary: !hasExistingPrimary && i === 0,
              sampleImageUrl: i === 0 ? sampleImageUrl : undefined,
            },
          }),
        ),
      );
    });

    await Promise.all(
      sampleKeysToRemove.map((key) => this.storage.remove(key)),
    );

    await this.audit.record({
      action: isAppendMode ? "UPDATE" : "CREATE",
      entity: "FaceProfile",
      entityId: employee.id,
      before: { employeeId: employee.id, count: existingProfiles.length },
      after: {
        employeeId: employee.id,
        added: created.length,
        append: isAppendMode,
      },
      ctx,
    });
    return {
      employeeId: employee.id,
      enrolled: created.length,
      replaced: isAppendMode ? 0 : existingProfiles.length,
      ...(isAppendMode ? { appended: true } : {}),
    };
  }

  private async signIfExists(
    key: string | null | undefined,
    expirySeconds = 3600,
  ): Promise<string | null> {
    if (!key) return null;
    if (
      /^(https?:|data:|signed:)/i.test(key) ||
      typeof this.storage?.presignedDownload !== "function"
    ) {
      return key;
    }
    if (typeof this.storage.objectExists === "function") {
      const exists = await this.storage.objectExists(key);
      if (!exists) return null;
    }
    return this.storage.presignedDownload(key, expirySeconds);
  }

  async status(employeeId: string) {
    const profiles = await this.prisma.faceProfile.findMany({
      where: { employeeId },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      select: { sampleImageUrl: true, createdAt: true },
    });
    const rawSampleKey =
      profiles.find((p) => Boolean(p.sampleImageUrl))?.sampleImageUrl ?? null;

    let sampleImageUrl = await this.signIfExists(rawSampleKey, 3600);

    // Fallback to latest readable check-in photo when an older sample file is missing.
    if (
      !sampleImageUrl &&
      profiles.length > 0 &&
      typeof this.prisma.attendance?.findFirst === "function"
    ) {
      const latestCheckIn = await this.prisma.attendance.findFirst({
        where: { employeeId, checkInPhotoUrl: { not: null } },
        orderBy: { workDate: "desc" },
        select: { checkInPhotoUrl: true },
      });
      sampleImageUrl = await this.signIfExists(
        latestCheckIn?.checkInPhotoUrl,
        3600,
      );
    }

    return {
      employeeId,
      enrolled: profiles.length > 0,
      profiles: profiles.length,
      sampleImageUrl,
      enrolledAt: profiles[0]?.createdAt ?? null,
    };
  }

  /**
   * Automatically upgrades legacy 128-d face profiles to 512-d ArcFace using
   * stored face samples / avatars / recent check-in photos in MinIO, and repairs
   * broken legacy `sampleImageUrl` references.
   */
  async migrateLegacyProfilesFromStoredPhotos(): Promise<{
    migrated: number;
    repairedSamples: number;
    clearedUnrecoverable: number;
  }> {
    if (!this.arcface) {
      return { migrated: 0, repairedSamples: 0, clearedUnrecoverable: 0 };
    }
    const employees = await this.prisma.employee.findMany({
      where: {
        deletedAt: null,
        faceProfiles: { some: {} },
      },
      select: {
        id: true,
        employeeNo: true,
        photoUrl: true,
        user: {
          select: {
            avatarPortraitUrl: true,
            avatarUrl: true,
          },
        },
        faceProfiles: {
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            embedding: true,
            isPrimary: true,
            sampleImageUrl: true,
          },
        },
        attendances: {
          where: {
            OR: [
              { checkInPhotoUrl: { not: null } },
              { checkOutPhotoUrl: { not: null } },
            ],
          },
          orderBy: { workDate: "desc" },
          take: 3,
          select: {
            checkInPhotoUrl: true,
            checkOutPhotoUrl: true,
          },
        },
      },
    });

    let migrated = 0;
    let repairedSamples = 0;
    let clearedUnrecoverable = 0;

    for (const emp of employees) {
      const decoded = emp.faceProfiles.map((fp) => ({
        ...fp,
        dim: bufferToEmbedding(
          this.crypto.decrypt(Buffer.from(fp.embedding)),
        ).length,
      }));
      const hasArcFace = decoded.some((fp) => fp.dim === ARCFACE_EMBEDDING_DIM);
      const primarySampleKey =
        emp.faceProfiles.find((fp) => Boolean(fp.sampleImageUrl))
          ?.sampleImageUrl ?? null;
      const sampleExists = primarySampleKey
        ? await this.storage.objectExists(primarySampleKey)
        : false;

      if (hasArcFace && sampleExists) continue;

      const candidateKeys = [
        ...new Set(
          [
            primarySampleKey,
            emp.photoUrl,
            emp.user?.avatarPortraitUrl,
            emp.user?.avatarUrl,
            ...emp.attendances.flatMap((a) => [
              a.checkInPhotoUrl,
              a.checkOutPhotoUrl,
            ]),
          ].filter((k): k is string => Boolean(k)),
        ),
      ];

      if (hasArcFace && !sampleExists) {
        // Repair broken sampleImageUrl for an already-512d profile
        for (const key of candidateKeys) {
          const buf = await this.storage.tryGetObjectBuffer(key);
          if (!buf) continue;
          const savedKey = await this.storage.putObject(
            `employees/${emp.id}/face`,
            "sample.jpg",
            buf,
            "image/jpeg",
          );
          const targetId = emp.faceProfiles[0]?.id;
          if (targetId) {
            await this.prisma.faceProfile.update({
              where: { id: targetId },
              data: { sampleImageUrl: savedKey, isPrimary: true },
            });
            repairedSamples++;
          }
          break;
        }
        continue;
      }

      // Legacy 128-d -> extract 512-d ArcFace from up to 3 readable photos
      const newEmbeddings: number[][] = [];
      let firstValidBuffer: Buffer | null = null;
      for (const key of candidateKeys) {
        if (newEmbeddings.length >= 3) break;
        const buf = await this.storage.tryGetObjectBuffer(key);
        if (!buf) continue;
        try {
          const res = await this.arcface.extractFromImage(buf, {
            minScore: 0.48,
          });
          if (
            newEmbeddings.length === 0 ||
            embeddingDistance(res.embedding, newEmbeddings[0]) <= 0.45
          ) {
            newEmbeddings.push(res.embedding);
            if (!firstValidBuffer) firstValidBuffer = buf;
          }
        } catch {
          // Try next stored photo
        }
      }

      if (newEmbeddings.length > 0) {
        let nextSampleKey = sampleExists ? primarySampleKey : null;
        if (!nextSampleKey && firstValidBuffer) {
          nextSampleKey = await this.storage.putObject(
            `employees/${emp.id}/face`,
            "sample.jpg",
            firstValidBuffer,
            "image/jpeg",
          );
          repairedSamples++;
        }
        await this.prisma.$transaction(async (tx) => {
          await tx.faceProfile.deleteMany({ where: { employeeId: emp.id } });
          for (let i = 0; i < newEmbeddings.length; i++) {
            await tx.faceProfile.create({
              data: {
                employeeId: emp.id,
                embedding: this.crypto.encrypt(
                  embeddingToBuffer(newEmbeddings[i]),
                ),
                quality: 1,
                isPrimary: i === 0,
                sampleImageUrl: i === 0 ? nextSampleKey ?? undefined : undefined,
              },
            });
          }
        });
        migrated++;
        this.logger.log(
          `Migrated face profile for ${emp.employeeNo} to 512-d ArcFace (${newEmbeddings.length} templates)`,
        );
      } else {
        // No readable photos exist in storage to convert; clear legacy 128-d rows
        // so the employee is smoothly prompted to re-enroll on next check-in.
        await this.prisma.faceProfile.deleteMany({
          where: { employeeId: emp.id },
        });
        clearedUnrecoverable++;
        this.logger.warn(
          `Cleared unrecoverable legacy 128-d profile for ${emp.employeeNo} (no readable photos in storage)`,
        );
      }
    }

    if (migrated || repairedSamples || clearedUnrecoverable) {
      this.logger.log(
        `ArcFace migration summary: migrated=${migrated}, repairedSamples=${repairedSamples}, clearedUnrecoverable=${clearedUnrecoverable}`,
      );
    }
    return { migrated, repairedSamples, clearedUnrecoverable };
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
