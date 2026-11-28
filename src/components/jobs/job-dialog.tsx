"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { myProjectRole, notifyProjectsChanged, useProjectFolders } from "@/hooks/use-project-folders";
import { useAuth } from "@/hooks/use-auth";
import { getProjectFolderKey } from "@/lib/folders";
import {
  JOB_STAGES,
  JOB_STAGE_SHORT,
  JOB_TYPES,
  JOB_TYPE_META,
  type JobStage,
  type JobType,
} from "@/lib/jobs";
import { cn } from "@/lib/utils";
import type { ApiProject } from "@/types/domain";

// ─── Ажил нэмэх / засах цонх ─────────────────────────────────────────────────
// Заавал: зөвхөн нэр. Шат, захиалагч, хугацаа, төрөл — бүгд сонголттой,
// дараа нь нөхөж болно. "Дахин нэмэх" нь цонхыг хаалгүйгээр дараагийн ажлыг
// бичүүлнэ (шат, захиалагч, төрөл хэвээр үлдэнэ — олон ажлыг дараалан оруулахад).
//   create — самбараас: шинэ төсөл эсвэл байгаа төсөлд холбоно
//   attach — төслийн хуудаснаас: тухайн төсөлд ажлын мэдээлэл нэмнэ
//   edit   — байгаа ажлын мэдээллийг засна

export type JobDialogMode =
  | { kind: "create"; stage?: JobStage; name?: string }
  | { kind: "attach"; project: ApiProject }
  | { kind: "edit"; project: ApiProject; canRemove: boolean };

function toDateInput(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function JobDialog({
  open,
  onOpenChange,
  mode,
  clientSuggestions = [],
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: JobDialogMode;
  clientSuggestions?: string[];
  onSaved?: () => void;
}) {
  const initial = mode.kind === "create" ? null : mode.project;
  const [name, setName] = useState(mode.kind === "create" ? (mode.name ?? "") : (initial?.name ?? ""));
  const [stage, setStage] = useState<JobStage>(mode.kind === "create" ? (mode.stage ?? "ORDER") : "ORDER");
  const [client, setClient] = useState(initial?.jobClient ?? "");
  const [dueDate, setDueDate] = useState(toDateInput(initial?.jobDueDate));
  const [type, setType] = useState<JobType | null>((initial?.jobType as JobType | null) ?? null);
  const [target, setTarget] = useState<string>(""); // "" = шинэ төсөл
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const nameRef = useRef<HTMLInputElement>(null);
  const { projects } = useProjectFolders();
  const { user } = useAuth();

  // Холбож болох төслүүд: хогийн саванд биш, Компанийн сан биш, ажилгүй, би засаж чадах
  const attachable =
    mode.kind === "create"
      ? projects.filter((p) => {
          const key = getProjectFolderKey(p);
          const role = myProjectRole(p, user);
          return (
            key !== "TRASH" &&
            key !== "REFERENCE" &&
            !p.jobStage &&
            (role === "OWNER" || role === "EDITOR")
          );
        })
      : [];

  async function save(again: boolean) {
    const trimmed = name.trim();
    if (mode.kind !== "edit" && !trimmed && !target) {
      toast.error("Ажлын нэрээ бичнэ үү.");
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const payload = { name: trimmed, client, type, dueDate };
      const res =
        mode.kind === "edit"
          ? await fetch(`/api/projects/${mode.project.id}/job`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            })
          : await fetch("/api/jobs", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ...payload,
                stage,
                projectId: mode.kind === "attach" ? mode.project.id : target || undefined,
              }),
            });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? "Хадгалж чадсангүй.");
      }
      // Нэр өөрчлөгдсөн бол төслийн нэрийг ч шинэчилнэ (edit үед тусдаа)
      if (mode.kind === "edit" && trimmed && trimmed !== mode.project.name) {
        const renamed = await fetch(`/api/projects/${mode.project.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmed }),
        });
        if (!renamed.ok) {
          // Ажлын мэдээлэл хадгалагдсан, зөвхөн нэр нь (эзний эрх шаардана) солигдсонгүй
          toast.warning("Ажлын мэдээлэл хадгалагдлаа. Нэрийг зөвхөн төслийн эзэн солино.");
          notifyProjectsChanged();
          onSaved?.();
          onOpenChange(false);
          return;
        }
      }
      notifyProjectsChanged();
      onSaved?.();
      if (again) {
        // Цонх нээлттэй үлдэнэ: зөвхөн нэр (ба холбосон төсөл) цэвэрлэгдэнэ
        toast.success(`“${trimmed || "Ажил"}” нэмэгдлээ`);
        setAdded((n) => n + 1);
        setName("");
        setTarget("");
        nameRef.current?.focus();
      } else {
        toast.success(mode.kind === "edit" ? "Хадгалагдлаа" : "Ажил нэмэгдлээ");
        onOpenChange(false);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Хадгалж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (mode.kind !== "edit") return;
    if (!window.confirm("Ажлын мэдээллийг арилгах уу? Төсөл, файлууд хэвээр үлдэнэ.")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${mode.project.id}/job`, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? "Арилгаж чадсангүй.");
      }
      toast.success("Ажлын мэдээлэл арилгагдлаа");
      notifyProjectsChanged();
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Арилгаж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode.kind === "edit" ? "Ажлын мэдээлэл" : mode.kind === "attach" ? "Ажлын мэдээлэл нэмэх" : "Шинэ ажил";
  const description =
    mode.kind === "edit"
      ? "Шатыг самбар дээр эсвэл төслийн мөрөн дээр сольно."
      : "Зөвхөн нэр заавал. Бусдыг нь дараа нь нөхөж болно.";
  const showName = mode.kind !== "create" || !target;
  const optional = <span className="font-normal text-muted-foreground">(заавал биш)</span>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-sans text-lg">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <form
          id="job-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save(false);
          }}
        >
          {showName && (
            <div>
              <Label htmlFor="job-name">Ажлын нэр</Label>
              <Input
                id="job-name"
                ref={nameRef}
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Жишээ: Баянзүрх 26-р хороо, газар өмчлөл"
                className="mt-1.5"
              />
            </div>
          )}

          {mode.kind !== "edit" && (
            <div>
              <Label>Аль шатанд нэмэх вэ?</Label>
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Шат">
                {JOB_STAGES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={stage === s}
                    onClick={() => setStage(s)}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-medium transition",
                      stage === s
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {JOB_STAGE_SHORT[s]}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
            <div>
              <Label htmlFor="job-client">Захиалагч {optional}</Label>
              <Input
                id="job-client"
                list="job-client-list"
                value={client}
                onChange={(e) => setClient(e.target.value)}
                placeholder="Байгууллага эсвэл хүний нэр"
                className="mt-1.5"
              />
              {/* Өмнө бичсэн захиалагчдаас санал болгоно — дахин бичихгүй */}
              <datalist id="job-client-list">
                {clientSuggestions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <Label htmlFor="job-due">Дуусгах хугацаа</Label>
              <Input
                id="job-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1.5"
              />
            </div>
          </div>

          <div>
            <Label>Ажлын төрөл {optional}</Label>
            <div className="mt-1.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Ажлын төрөл">
              {JOB_TYPES.map((t) => {
                const selected = type === t;
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    // Дахин дарвал сонголтоо болино
                    onClick={() => setType(selected ? null : t)}
                    className={cn(
                      "relative rounded-lg border px-3 py-2 text-left transition",
                      selected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border hover:border-foreground/30",
                    )}
                  >
                    <span className="block text-[13px] font-medium text-foreground">
                      {JOB_TYPE_META[t].label}
                    </span>
                    <span className="block text-[11.5px] leading-snug text-muted-foreground">
                      {JOB_TYPE_META[t].hint}
                    </span>
                    {selected && <Check className="absolute right-2 top-2 size-3.5 text-primary" />}
                  </button>
                );
              })}
            </div>
          </div>

          {mode.kind === "create" && attachable.length > 0 && (
            <div>
              <Label htmlFor="job-target">Файлууд хаана хадгалагдах вэ?</Label>
              <select
                id="job-target"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="mt-1.5 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Шинэ төсөл үүсгэнэ</option>
                {attachable.map((p) => (
                  <option key={p.id} value={p.id}>
                    Байгаа төсөл: {p.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                Ажил бүр өөрийн төсөлтэй. Аль хэдийн үүсгэсэн төсөл байвал түүнийг сонгоно уу.
              </p>
            </div>
          )}
        </form>

        <DialogFooter className="gap-2 sm:items-center sm:justify-between">
          {mode.kind === "edit" && mode.canRemove ? (
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => void remove()}
            >
              Ажлын мэдээлэл арилгах
            </Button>
          ) : added > 0 ? (
            <span className="text-xs text-muted-foreground" aria-live="polite">
              Энэ удаад {added} ажил нэмэгдлээ
            </span>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
              {added > 0 ? "Хаах" : "Болих"}
            </Button>
            {mode.kind === "create" && (
              <Button variant="outline" type="button" disabled={busy} onClick={() => void save(true)}>
                Нэмээд дахин нэмэх
              </Button>
            )}
            <Button type="submit" form="job-form" className="bg-primary text-primary-foreground" disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {mode.kind === "edit" ? "Хадгалах" : "Нэмэх"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
