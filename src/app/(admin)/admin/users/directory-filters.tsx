import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ROLES, type Role } from "@/lib/auth/session";
import { ACCOUNT_STATUSES, type AccountStatus } from "@/lib/users/status-change";

export type DirectoryFilter = {
  q?: string;
  role?: Role;
  status?: AccountStatus;
  page?: number;
};

type SearchParams = Record<string, string | string[] | undefined>;

/** Reads the directory filter from the URL; values it does not know count as "any". */
export function parseDirectoryFilter(params: SearchParams): DirectoryFilter {
  const text = (key: string) => (typeof params[key] === "string" ? params[key].trim() : "");
  const q = text("q");
  const role = ROLES.find((option) => option === text("role"));
  const status = ACCOUNT_STATUSES.find((option) => option === text("status"));
  const page = Number.parseInt(text("page"), 10);
  return {
    ...(q !== "" ? { q } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(Number.isFinite(page) && page > 1 ? { page } : {}),
  };
}

function directoryHref(filter: DirectoryFilter): string {
  const query = new URLSearchParams(
    Object.entries(filter).map(([key, value]) => [key, String(value)]),
  ).toString();
  return query === "" ? "/admin/users" : `/admin/users?${query}`;
}

const SELECT_CLASS =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 h-9 rounded-md border bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px]";

/** Search, role and status filters. A plain GET form, so a filtered list can be bookmarked. */
export function DirectoryFilters({ filter }: { filter: DirectoryFilter }) {
  const { q, role, status } = filter;
  const filtered = q !== undefined || role !== undefined || status !== undefined;
  return (
    <form
      key={`${q}|${role}|${status}`}
      action="/admin/users"
      role="search"
      aria-label="Directory"
      className="flex flex-wrap items-end gap-3"
    >
      <label className="flex min-w-56 flex-1 flex-col gap-1.5 text-xs font-medium">
        Search
        <Input name="q" type="search" defaultValue={q} placeholder="Name, email or USN" />
      </label>
      <label className="flex flex-col gap-1.5 text-xs font-medium">
        Role
        <select name="role" defaultValue={role ?? ""} className={SELECT_CLASS}>
          <option value="">Any role</option>
          {ROLES.map((option) => (
            <option key={option} value={option}>
              {option.replace("_", " ")}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-xs font-medium">
        Status
        <select name="status" defaultValue={status ?? ""} className={SELECT_CLASS}>
          <option value="">Any status</option>
          {ACCOUNT_STATUSES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" size="sm" className="h-9">
        Search
      </Button>
      {filtered ? (
        <Link
          href="/admin/users"
          className={buttonVariants({ variant: "ghost", size: "sm", className: "h-9" })}
        >
          Clear
        </Link>
      ) : null}
    </form>
  );
}

/** Previous and next links that keep the filter. Renders nothing when one page holds everyone. */
export function DirectoryPager({
  filter,
  page,
  pageCount,
}: {
  filter: DirectoryFilter;
  page: number;
  pageCount: number;
}) {
  if (pageCount <= 1) return null;
  const link = buttonVariants({ variant: "outline", size: "sm" });
  return (
    <nav aria-label="Directory pages" className="flex items-center justify-end gap-3 text-sm">
      {page > 1 ? (
        <Link href={directoryHref({ ...filter, page: page - 1 })} className={link}>
          Previous
        </Link>
      ) : null}
      <span className="text-muted-foreground">
        Page {page} of {pageCount}
      </span>
      {page < pageCount ? (
        <Link href={directoryHref({ ...filter, page: page + 1 })} className={link}>
          Next
        </Link>
      ) : null}
    </nav>
  );
}
