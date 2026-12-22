"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";

type Department = { id: string; code: string; name: string };

/**
 * Chooses which departments a department authority oversees. Their analytics,
 * reports and review inbox show only the chosen ones, and nothing until one
 * is chosen.
 */
export function DepartmentPicker({
  userId,
  name,
  departments,
  assigned,
}: {
  userId: string;
  name: string;
  departments: Department[];
  assigned: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>(assigned);
  // The list the admin started from; `assigned` can change under an open editor.
  const [previous, setPrevious] = useState<string[]>(assigned);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (departments.length === 0) {
    return <span className="text-muted-foreground text-xs">No departments to assign yet</span>;
  }

  if (!open) {
    const codes = departments.filter((department) => assigned.includes(department.id));
    return (
      <Button
        variant="outline"
        size="xs"
        aria-label={`Departments for ${name}`}
        onClick={() => {
          setSelected(assigned);
          setPrevious(assigned);
          setError(null);
          setOpen(true);
        }}
      >
        {codes.length === 0
          ? "Assign departments"
          : `Departments: ${codes.map((department) => department.code).join(", ")}`}
      </Button>
    );
  }

  async function save() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          departmentIds: selected,
          previousDepartmentIds: previous,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Update failed");
      setOpen(false);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Update failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <fieldset className="flex flex-wrap items-center justify-end gap-2">
      <legend className="sr-only">Departments for {name}</legend>
      {departments.map((department) => (
        <label key={department.id} className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={selected.includes(department.id)}
            disabled={pending}
            onChange={(event) =>
              setSelected((current) =>
                event.target.checked
                  ? [...current, department.id]
                  : current.filter((id) => id !== department.id),
              )
            }
          />
          <span title={department.name}>{department.code}</span>
        </label>
      ))}
      <Button size="xs" disabled={pending} onClick={save}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        Save
      </Button>
      <Button variant="ghost" size="xs" disabled={pending} onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {error ? <span className="text-destructive text-xs">{error}</span> : null}
    </fieldset>
  );
}
