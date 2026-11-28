"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { format } from "date-fns";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { ListRowsSkeleton, PageSkeleton } from "@/components/skeletons";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ShieldCheck, Trash2 } from "lucide-react";

type AdminUser = {
  id: string;
  email: string;
  nickname?: string | null;
  role: "ADMIN" | "ENGINEER";
  isActive: boolean;
  isApproved: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
};

// Шууд бүртгүүлж нэвтэрсэн, админ хараахан шийдээгүй хэрэглэгч (хязгаартай эрхтэй)
function isPending(u: AdminUser) {
  // Хаагдсан хэрэглэгч "шинэ" биш — "Хаагдсан" гэж харагдаж, "Идэвхжүүлэх"
  // товчтой байна. (Өмнө нь хэзээ ч нэвтрээгүй хүнийг хаахад "Шинэ ·
  // зөвшөөрөөгүй" гэж харагддаг байв — хуучин зөвшөөрлийн системийн үлдэгдэл,
  // 20261016000000_add_user_approval migration тэдгээрийг аль хэдийн хөрвүүлсэн.)
  return u.isActive && !u.isApproved;
}

// Хэрэглэгчийн удирдлага — зөвхөн ADMIN. Эрх солих, идэвхгүй болгох.
export default function AdminUsersPage() {
  const { user: me, loading: authLoading } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      const data = (await res.json().catch(() => null)) as
        | { users?: AdminUser[]; message?: string }
        | null;
      if (!res.ok) throw new Error(data?.message ?? "Уншиж чадсангүй.");
      // Хүлээгдэж буй хүмүүсийг дээр нь гаргана
      const list = data?.users ?? [];
      setUsers([...list.filter(isPending), ...list.filter((u) => !isPending(u))]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Алдаа гарлаа.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (me?.role !== "ADMIN") return;
    queueMicrotask(() => {
      void load();
    });
  }, [me?.role, load]);

  async function patch(
    target: AdminUser,
    body: { role?: string; isActive?: boolean; isApproved?: boolean },
    successMsg: string,
  ) {
    setBusyId(target.id);
    try {
      const res = await fetch(`/api/users/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!res.ok) throw new Error(data?.message ?? "Өөрчилж чадсангүй.");
      toast.success(successMsg);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Алдаа гарлаа.");
    } finally {
      setBusyId(null);
    }
  }

  // Хаагдсан хэрэглэгчийг бүр мөсөн устгах — юу устаж, юу үлдэхийг эхлээд харуулна
  async function remove(target: AdminUser) {
    setBusyId(target.id);
    try {
      const pre = await fetch(`/api/users/${target.id}`);
      const preData = (await pre.json().catch(() => null)) as
        | {
            message?: string;
            preview?: {
              privateFiles: number;
              transferredProjects: number;
              keptFiles: number;
              keptComments: number;
              openTasks: number;
            };
          }
        | null;
      if (!pre.ok || !preData?.preview) throw new Error(preData?.message ?? "Устгах боломжгүй.");
      const p = preData.preview;
      const name = target.nickname || target.email;
      const lines = [
        `“${name}”-г бүр мөсөн устгах уу? БУЦААХ БОЛОМЖГҮЙ.`,
        "",
        `• Түүний “Миний файлууд” — ${p.privateFiles} файл бүр мөсөн устна.`,
        p.keptFiles + p.keptComments > 0
          ? `• Бусад төсөлд оруулсан ${p.keptFiles} файл, ${p.keptComments} сэтгэгдэл нь “Устгагдсан хэрэглэгч” нэрээр үлдэнэ.`
          : "",
        p.transferredProjects > 0
          ? `• Түүний ганцаараа эзэмшдэг ${p.transferredProjects} төсөл танд шилжинэ.`
          : "",
        p.openTasks > 0 ? `• Түүнд оноосон дуусаагүй ${p.openTasks} даалгаврыг өөр хүнд оноогоорой.` : "",
        "",
        "Тэр хүн дахин Google-ээр нэвтэрвэл шинэ (зөвшөөрөгдөөгүй) хэрэглэгч болж орно.",
      ].filter((l, i, all) => l !== "" || (all[i - 1] ?? "") !== "");
      if (!window.confirm(lines.join("\n"))) return;

      const res = await fetch(`/api/users/${target.id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(data?.message ?? "Устгаж чадсангүй.");
      toast.success(`${name} устгагдлаа`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Алдаа гарлаа.");
    } finally {
      setBusyId(null);
    }
  }

  if (authLoading) {
    return <PageSkeleton rows={5} />;
  }

  if (me?.role !== "ADMIN") {
    return (
      <div className="p-10">
        <p className="text-muted-foreground">
          Энэ хуудсыг зөвхөн ADMIN эрхтэй хэрэглэгч нээнэ.
        </p>
        <Link href="/dashboard" className="mt-4 inline-block text-teal underline">
          Нүүр рүү буцах
        </Link>
      </div>
    );
  }

  return (
    <div className="px-4 py-5 md:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 font-sans text-lg md:text-xl">
          <ShieldCheck className="h-5 w-5 text-teal" />
          Хэрэглэгчид
        </h1>
        <p className="text-xs text-muted-foreground">
          Шинэ хүн Google-ээр шууд бүртгүүлж нэвтэрнэ, гэхдээ зөвшөөрөх хүртэл зөвхөн өөрийн файлуудаа
          харна. Танай ажилтан бол “Зөвшөөрөх”, танихгүй хүн бол “Хаах” дарна.
        </p>
      </div>

      <div className="mt-5 overflow-hidden rounded-xl border border-border bg-card">
        <div className="hidden grid-cols-[1fr_130px_190px] border-b border-border bg-muted/40 px-5 py-3 sm:grid text-[10px] uppercase tracking-widest text-muted-foreground lg:grid-cols-[1fr_150px_130px_190px]">
          <span>Хэрэглэгч</span>
          <span className="hidden lg:block">Сүүлд нэвтэрсэн</span>
          <span>Эрх</span>
          <span>Төлөв</span>
        </div>

        {loading ? (
          <ListRowsSkeleton rows={5} />
        ) : (
          users.map((u) => {
            const isMe = u.id === me?.id;
            const busy = busyId === u.id;
            return (
              <div
                key={u.id}
                className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-border/60 px-3 py-3 text-sm sm:grid-cols-[1fr_130px_190px] sm:gap-0 sm:px-5 last:border-b-0 lg:grid-cols-[1fr_150px_130px_190px]"
              >
                <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-accent-foreground">
                    {(u.nickname || u.email).slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">
                      {u.nickname || u.email}
                      {isMe && (
                        <span className="ml-2 rounded-full bg-accent px-1.5 py-0.5 text-[9px]">
                          та
                        </span>
                      )}
                      {isPending(u) && (
                        <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] text-amber-800">
                          Шинэ · зөвшөөрөөгүй
                        </span>
                      )}
                      {!u.isActive && (
                        <span className="ml-2 rounded-full bg-destructive/10 px-1.5 py-0.5 text-[9px] text-destructive">
                          Хаагдсан
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {u.email}
                    </div>
                  </div>
                </div>
                <span className="hidden text-xs text-muted-foreground lg:block">
                  {u.lastLoginAt
                    ? format(new Date(u.lastLoginAt), "yyyy.MM.dd HH:mm")
                    : "—"}
                </span>
                <span className="pl-11 sm:pl-0">
                  <Select
                    value={u.role}
                    disabled={isMe || busy}
                    onValueChange={(v) =>
                      void patch(u, { role: v }, `${u.email} → ${v}`)
                    }
                  >
                    <SelectTrigger className="w-[6.75rem] sm:w-28">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ADMIN">Админ</SelectItem>
                      <SelectItem value="ENGINEER">Инженер</SelectItem>
                    </SelectContent>
                  </Select>
                </span>
                <span className="flex items-center justify-end gap-1.5 sm:justify-start">
                  {isPending(u) ? (
                    <>
                      <Button
                        size="sm"
                        disabled={busy}
                        className="bg-teal text-white"
                        onClick={() =>
                          void patch(u, { isApproved: true }, `${u.email} зөвшөөрөгдлөө`)
                        }
                      >
                        Зөвшөөрөх
                      </Button>
                      {u.isActive && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() =>
                            void patch(u, { isActive: false }, `${u.email} хаагдлаа`)
                          }
                        >
                          Хаах
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant={u.isActive ? "outline" : "default"}
                      disabled={isMe || busy}
                      className={
                        u.isActive
                          ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
                          : "bg-teal text-white"
                      }
                      onClick={() =>
                        void patch(
                          u,
                          { isActive: !u.isActive },
                          u.isActive ? `${u.email} хаагдлаа` : `${u.email} идэвхжлээ`,
                        )
                      }
                    >
                      {u.isActive ? "Хаах" : "Идэвхжүүлэх"}
                    </Button>
                  )}
                  {!u.isActive && !isMe && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      title="Бүр мөсөн устгах"
                      aria-label={`${u.nickname ?? u.email}-г бүр мөсөн устгах`}
                      className="size-8 shrink-0 p-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => void remove(u)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
