import { jsonError, requireUser, withApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { getAppOrigin, notifyUserApproved } from "@/lib/notify";
import { DELETED_USER_EMAIL, deleteUserAccount, deletionPreview } from "@/lib/delete-user";

type Params = Promise<{ userId: string }>;

const GLOBAL_ROLES = ["ADMIN", "ENGINEER"] as const;

// PATCH /api/users/[userId]  { role?, isActive?, isApproved? } — зөвхөн ADMIN.
// Өөрийгөө өөрчлөхийг хориглоно — сүүлийн админ өөрийгөө түгжихээс сэргийлнэ.
export const PATCH = withApiError(async function PATCH(req: Request, context: { params: Params }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  if (user.role !== "ADMIN") {
    return jsonError("Зөвхөн админ хэрэглэгчдийг удирдана.", 403);
  }

  const { userId } = await context.params;
  if (userId === user.id) {
    return jsonError("Өөрийн эрхийг эндээс өөрчлөх боломжгүй.", 400);
  }

  const body = await req.json().catch(() => ({}));
  const role = GLOBAL_ROLES.includes(body.role) ? body.role : undefined;
  const isActive = typeof body.isActive === "boolean" ? body.isActive : undefined;
  const isApproved = typeof body.isApproved === "boolean" ? body.isApproved : undefined;
  if (role === undefined && isActive === undefined && isApproved === undefined) {
    return jsonError("Өөрчлөх зүйл алга.", 400);
  }

  const before = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, isApproved: true, lastLoginAt: true },
  });
  if (!before) return jsonError("Хэрэглэгч олдсонгүй.", 404);

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(role !== undefined ? { role } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      // Зөвшөөрөхөд хаалттай байсан бол нээнэ
      ...(isApproved !== undefined ? { isApproved, ...(isApproved ? { isActive: true } : {}) } : {}),
    },
    select: { id: true, email: true, role: true, isActive: true, isApproved: true },
  });

  // Шинэ хүнийг зөвшөөрвөл (эсвэл хуучин дүрмээр хүлээж байсныг идэвхжүүлбэл)
  // "бүрэн эрхтэй боллоо" гэж мэдэгдэнэ
  if (
    (isApproved === true && !before.isApproved) ||
    (isActive === true && !before.isActive && !before.lastLoginAt)
  ) {
    notifyUserApproved({ origin: getAppOrigin(req), user: updated });
  }

  return NextResponse.json({ user: updated });
});

// Устгах боломжтой эсэх — зөвхөн админ, хаагдсан хэрэглэгч, өөрийгөө биш
async function checkDeletable(userId: string, adminId: string) {
  if (userId === adminId) return { error: "Өөрийгөө устгах боломжгүй.", status: 400 };
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, isActive: true },
  });
  if (!target || target.email === DELETED_USER_EMAIL) return { error: "Хэрэглэгч олдсонгүй.", status: 404 };
  if (target.isActive) {
    return { error: "Эхлээд хэрэглэгчийг “Хаах” дарж хаана уу. Дараа нь устгах боломжтой болно.", status: 400 };
  }
  return null;
}

// GET /api/users/[userId] — устгахын өмнөх тойм (юу устах, юу үлдэх)
export const GET = withApiError(async function GET(_req: Request, context: { params: Params }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  if (user.role !== "ADMIN") return jsonError("Зөвхөн админ хэрэглэгчдийг удирдана.", 403);
  const { userId } = await context.params;
  const problem = await checkDeletable(userId, user.id);
  if (problem) return jsonError(problem.error, problem.status);
  return NextResponse.json({ preview: await deletionPreview(userId) });
});

// DELETE /api/users/[userId] — хаагдсан хэрэглэгчийг бүр мөсөн устгана
export const DELETE = withApiError(async function DELETE(_req: Request, context: { params: Params }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  if (user.role !== "ADMIN") return jsonError("Зөвхөн админ хэрэглэгчдийг удирдана.", 403);
  const { userId } = await context.params;
  const problem = await checkDeletable(userId, user.id);
  if (problem) return jsonError(problem.error, problem.status);

  const result = await deleteUserAccount({ userId, adminId: user.id });
  if (!result) return jsonError("Хэрэглэгч олдсонгүй.", 404);
  return NextResponse.json({ ok: true, ...result });
});
