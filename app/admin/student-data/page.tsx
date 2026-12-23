"use client";

import { useEffect, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import StudentDataBrowser from "@/components/student-data/StudentDataBrowser";
import { STUDENT_DATA_CATALOG, type StudentDataSubject } from "@/lib/student-data";
import { basePath, cn } from "@/lib/utils";
import { sortSchoolsByPinyin } from "@/lib/school-sort";

interface SchoolRow {
  id: string;
  name: string;
}

interface ClassRow {
  id: string;
  name: string;
  academicYear: string;
}

/**
 * 後台 › 學生數據: the teacher 查看學生數據 viewer, over every school.
 *
 * It calls the same teacher endpoints; for admins they skip the subject and
 * class checks and honour `?schoolId=` / `?classId=` instead (see
 * lib/teacher-data-access.ts). The CSV links go to the admin-only
 * /api/admin/student-data/export with the same filters.
 */
export default function AdminStudentDataPage() {
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [classId, setClassId] = useState("");
  const [subjectEntry, setSubjectEntry] = useState<StudentDataSubject>(STUDENT_DATA_CATALOG[0]);
  const [viewKey, setViewKey] = useState(STUDENT_DATA_CATALOG[0].views[0].key);

  useEffect(() => {
    fetch(`${basePath}/api/admin/schools`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setSchools)
      .catch(() => setSchools([]));
  }, []);

  // Classes only make sense within one school.
  useEffect(() => {
    if (!schoolId) {
      setClasses([]);
      return;
    }
    let cancelled = false;
    fetch(`${basePath}/api/admin/classes?school=${encodeURIComponent(schoolId)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: ClassRow[]) => {
        if (!cancelled) setClasses(rows);
      })
      .catch(() => {
        if (!cancelled) setClasses([]);
      });
    return () => {
      cancelled = true;
    };
  }, [schoolId]);

  const view = subjectEntry.views.find((v) => v.key === viewKey) ?? subjectEntry.views[0];
  const classLabel = (c: ClassRow) => `${c.name}（${c.academicYear}）`;

  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">學生數據</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          查看所有學校學生的對話記錄、作文稿、閱讀記錄與播客，並可按目前篩選下載 CSV。僅供查看，無法修改。
        </p>
      </div>

      <div className="space-y-3 rounded-lg border bg-background p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Select
            value={schoolId}
            onValueChange={(v) => {
              setSchoolId((v as string) ?? "");
              setClassId("");
            }}
          >
            <SelectTrigger className="h-9 w-56">
              <SelectValue placeholder="全部學校">
                {(v) => (!v ? "全部學校" : (schools.find((s) => s.id === v)?.name ?? "全部學校"))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">全部學校</SelectItem>
              {sortSchoolsByPinyin(schools).map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={classId}
            onValueChange={(v) => setClassId((v as string) ?? "")}
            disabled={!schoolId}
          >
            <SelectTrigger className="h-9 w-56" title={schoolId ? undefined : "請先選擇學校"}>
              <SelectValue placeholder="全部班級">
                {(v) => {
                  const row = classes.find((c) => c.id === v);
                  return row ? classLabel(row) : "全部班級";
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">全部班級</SelectItem>
              {classes.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {classLabel(c)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!schoolId && (
            <span className="text-xs text-muted-foreground">選擇學校後可按班級篩選</span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {STUDENT_DATA_CATALOG.map((entry) => {
            const active = entry.subject === subjectEntry.subject;
            return (
              <button
                key={entry.subject}
                type="button"
                onClick={() => {
                  setSubjectEntry(entry);
                  setViewKey(entry.views[0].key);
                }}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
                  active ? "bg-background" : "text-muted-foreground hover:bg-muted",
                )}
                style={
                  active
                    ? { borderColor: entry.accent, color: entry.accent, backgroundColor: `${entry.accent}14` }
                    : undefined
                }
              >
                {entry.label["zh-Hant"]}
              </button>
            );
          })}
        </div>

        {subjectEntry.views.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {subjectEntry.views.map((option) => {
              const active = option.key === view.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setViewKey(option.key)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-foreground bg-foreground text-background"
                      : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {option.label["zh-Hant"]}
                </button>
              );
            })}
          </div>
        )}

        <p className="text-xs text-muted-foreground">{view.description["zh-Hant"]}</p>
      </div>

      {/* The browser's three panes scroll on their own, so it needs a bounded height. */}
      <div className="flex h-[70vh] min-h-[480px] flex-col">
        <StudentDataBrowser
          key={view.key}
          view={view}
          accent={subjectEntry.accent}
          schoolId={schoolId}
          classId={classId}
          allowExport
        />
      </div>
    </div>
  );
}
