import { jsonError, requireUser, serializeJson, withApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { DELETED_USER_EMAIL } from "@/lib/delete-user";
import { NextResponse } from "next/server";

// GET /api/users — бүх хэрэглэгчийн жагсаалт (зөвхөн ADMIN)
export const GET = withApiError(async function GET() {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  if (user.role !== "ADMIN") {
    return jsonError("Зөвхөн админ хэрэглэгчдийг удирдана.", 403);
  }

  const users = await prisma.user.findMany({
    // "Устгагдсан хэрэглэгч" (системийн) бүртгэлийг жагсаалтад харуулахгүй
    where: { email: { not: DELETED_USER_EMAIL } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      email: true,
      nickname: true,
      avatarUrl: true,
      role: true,
      isActive: true,
      isApproved: true,
      lastLoginAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ users: serializeJson(users) });
});
