"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCopy } from "@/components/LocaleProvider";
import { SCHOOL_POLICY_COPY } from "@/components/admin/school-policy-copy";
import { STUDENT_SHARE_SCOPES, type SchoolSharePolicy, type StudentShareScope } from "@/lib/share-control";

/** The three school share policy fields, inside the /admin/schools edit dialog. */
export function SchoolSharePolicyFields({
  value,
  onChange,
}: {
  value: SchoolSharePolicy;
  onChange: (next: SchoolSharePolicy) => void;
}) {
  const copy = useCopy(SCHOOL_POLICY_COPY);
  return (
    <fieldset className="space-y-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{copy.heading}</legend>
      <div className="space-y-1">
        <Label htmlFor="policy-scope">{copy.scopeLabel}</Label>
        <select
          id="policy-scope"
          value={value.studentShareScope}
          onChange={(e) => onChange({ ...value, studentShareScope: e.target.value as StudentShareScope })}
          className="h-8 w-full rounded-md border bg-background px-2 text-sm"
        >
          {STUDENT_SHARE_SCOPES.map((s) => (
            <option key={s} value={s}>
              {copy.scopes[s]}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">{copy.scopeHelp}</p>
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Switch
            id="policy-colleagues"
            checked={value.allowColleagueShare}
            onCheckedChange={(on) => onChange({ ...value, allowColleagueShare: on })}
          />
          <Label htmlFor="policy-colleagues">{copy.colleaguesLabel}</Label>
        </div>
        <p className="text-xs text-muted-foreground">{copy.colleaguesHelp}</p>
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Switch
            id="policy-logging"
            checked={value.allowCustomLogging}
            onCheckedChange={(on) => onChange({ ...value, allowCustomLogging: on })}
          />
          <Label htmlFor="policy-logging">{copy.loggingLabel}</Label>
        </div>
        <p className="text-xs text-muted-foreground">{copy.loggingHelp}</p>
      </div>
    </fieldset>
  );
}
