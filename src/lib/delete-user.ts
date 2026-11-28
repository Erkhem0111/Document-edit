import { prisma } from "@/lib/prisma";
import { deleteFromR2 } from "@/lib/r2";

// ─── Хэрэглэгчийг бүр мөсөн устгах (зөвхөн админ, хаагдсан хэрэглэгч) ───────
// • Түүний "Миний файлууд" (хувийн орчин) файлтайгаа бүр мөсөн устана (R2 ч).
// • Бусад төсөлд оруулсан файл, хувилбар, сэтгэгдэл, даалгавар, үйлдлийн бүртгэл
//   нь "Устгагдсан хэрэглэгч" нэрээр үлдэнэ — бусдын ажил, яриа эвдрэхгүй.
// • Ганцаараа эзэмшдэг хамтын төслүүд нь устгаж буй админд шилжинэ (эзэнгүй үлдэхгүй).
// • Түүний түгжсэн файлуудын түгжээ тайлагдана.
// Бүгд нэг transaction-д — дундаас тасарвал юу ч өөрчлөгдөхгүй.

export const DELETED_USER_EMAIL = "deleted-user@terralines.invalid";
const DELETED_USER_NAME = "Устгагдсан хэрэглэгч";

export async function deletionPreview(userId: string) {
  const [privateFiles, soleOwned, keptFiles, keptComments, openTasks] = await Promise.all([
    prisma.projectFile.count({
      where: { project: { visibility: "PRIVATE", members: { some: { userId, role: "OWNER" } } } },
    }),
    soleOwnedProjects(userId),
    prisma.projectFile.count({ where: { uploaderId: userId, project: { visibility: { not: "PRIVATE" } } } }),
    prisma.comment.count({ where: { userId } }),
    prisma.task.count({ where: { assigneeId: userId, status: { not: "DONE" } } }),
  ]);
  return { privateFiles, transferredProjects: soleOwned.length, keptFiles, keptComments, openTasks };
}

// Энэ хэрэглэгч ганц эзэмшигч нь болсон хамтын (хувийн биш) төслүүд
async function soleOwnedProjects(userId: string) {
  const owned = await prisma.project.findMany({
    where: { visibility: { not: "PRIVATE" }, members: { some: { userId, role: "OWNER" } } },
    select: { id: true, members: { where: { role: "OWNER" }, select: { userId: true } } },
  });
  return owned.filter((p) => p.members.every((m) => m.userId === userId)).map((p) => p.id);
}

export async function deleteUserAccount({ userId, adminId }: { userId: string; adminId: string }) {
  const result = await prisma.$transaction(
    async (tx) => {
      const target = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
      if (!target) return null;

      const ghost = await tx.user.upsert({
        where: { email: DELETED_USER_EMAIL },
        update: {},
        create: {
          email: DELETED_USER_EMAIL,
          nickname: DELETED_USER_NAME,
          // Нэвтрэх боломжгүй: идэвхгүй, нууц үгийн hash биш утга
          passwordHash: "!",
          isActive: false,
          isApproved: false,
        },
        select: { id: true },
      });

      // 1) Хувийн орчин — R2 түлхүүрүүдийг цуглуулаад төслийг (каскадаар файлтай нь) устгана
      const privateProjects = await tx.project.findMany({
        where: { visibility: "PRIVATE", members: { some: { userId, role: "OWNER" } } },
        select: { id: true },
      });
      const privateIds = privateProjects.map((p) => p.id);
      const keys = privateIds.length
        ? (
            await tx.fileVersion.findMany({
              where: { file: { projectId: { in: privateIds } } },
              select: { objectKey: true },
            })
          ).map((v) => v.objectKey)
        : [];
      const deletedFiles = privateIds.length
        ? await tx.projectFile.count({ where: { projectId: { in: privateIds } } })
        : 0;
      if (privateIds.length) await tx.project.deleteMany({ where: { id: { in: privateIds } } });

      // 2) Ганцаараа эзэмшдэг хамтын төслүүд → устгаж буй админ эзэмшигч болно
      const owned = await tx.project.findMany({
        where: { visibility: { not: "PRIVATE" }, members: { some: { userId, role: "OWNER" } } },
        select: { id: true, members: { where: { role: "OWNER" }, select: { userId: true } } },
      });
      const sole = owned.filter((p) => p.members.every((m) => m.userId === userId)).map((p) => p.id);
      for (const projectId of sole) {
        await tx.projectMember.upsert({
          where: { projectId_userId: { projectId, userId: adminId } },
          create: { projectId, userId: adminId, role: "OWNER" },
          update: { role: "OWNER" },
        });
      }

      // 3) Үлдэх агуулгыг "Устгагдсан хэрэглэгч" рүү шилжүүлнэ
      await tx.projectFile.updateMany({ where: { uploaderId: userId }, data: { uploaderId: ghost.id } });
      await tx.projectFile.updateMany({
        where: { lockedById: userId },
        data: { isLocked: false, lockedById: null, lockedAt: null },
      });
      await tx.fileVersion.updateMany({ where: { uploadedById: userId }, data: { uploadedById: ghost.id } });
      await tx.fileActivity.updateMany({ where: { userId }, data: { userId: ghost.id } });
      await tx.comment.updateMany({ where: { userId }, data: { userId: ghost.id } });
      await tx.task.updateMany({ where: { assigneeId: userId }, data: { assigneeId: ghost.id } });
      await tx.task.updateMany({ where: { creatorId: userId }, data: { creatorId: ghost.id } });

      // 4) Хэрэглэгч (гишүүнчлэл, түүнд ирсэн мэдэгдэл каскадаар устана)
      await tx.user.delete({ where: { id: userId } });

      return { keys, deletedFiles, transferredProjects: sole.length, email: target.email };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  if (!result) return null;

  // R2 цэвэрлэгээ — DB аль хэдийн шинэчлэгдсэн; R2 алдаа устгалтыг буцаахгүй
  await Promise.allSettled([
    ...result.keys.map((key) => deleteFromR2(key)),
    prisma.rateLimit.deleteMany({ where: { key: `login:email:${result.email}` } }),
  ]);
  return { deletedFiles: result.deletedFiles, transferredProjects: result.transferredProjects };
}
