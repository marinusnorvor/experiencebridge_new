"use client";

import { useCallback, useState, type FormEvent } from "react";
import type { UserSelf } from "@experiencebridge/api-client";
import { toast } from "sonner";
import { useAuth } from "@/components/layouts/auth-provider";
import { usePortalApi } from "@/lib/api/portal-api";
import { requireData, usePortalResource } from "@/lib/api/use-portal-resource";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/primitives";

/** Change your own display name, in any workspace. */
export function DisplayNameDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  // Loaded on opening: the signed-in user held in memory can be older than the saved record.
  const { data, error, reload } = usePortalResource(useCallback(async (api) => requireData(await api.getMe()), []), open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Change your name" description="People you work with on ExperienceBridge see this name.">
      {error ? (
        <div role="alert" className="space-y-3 text-sm text-danger-text">
          <p>We couldn&apos;t load your account.</p>
          <Button variant="secondary" size="sm" onClick={() => void reload().catch(() => {})}>Try again</Button>
        </div>
      ) : data ? <NameForm key={data.row_version} me={data} reload={reload} onDone={() => onOpenChange(false)} /> : <div role="status" aria-label="Loading"><Skeleton className="h-11" /></div>}
    </Dialog>
  );
}

function NameForm({ me, reload, onDone }: { me: UserSelf; reload: () => Promise<unknown>; onDone: () => void }) {
  const { refresh } = useAuth();
  const { getApi } = usePortalApi();
  const [name, setName] = useState(me.display_name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) { setError("Use at least 2 characters."); return; }
    setBusy(true); setError("");
    try {
      const result = await (await getApi()).updateAccount({ display_name: name }, me.row_version);
      if (result.status === 412) {
        toast.error("Your account changed in another tab. Check your name, then save again.");
        await reload();
        return;
      }
      if (result.error) { setError(result.error); return; }
      await refresh();
      toast.success("Name changed");
      onDone();
    } catch {
      setError("Your changes didn't save. Try again.");
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Field label="Display name" error={error}>
        {(props) => <Input {...props} value={name} maxLength={160} autoComplete="name" onChange={(e) => setName(e.target.value)} />}
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={name.trim() === me.display_name}>Save name</Button>
      </div>
    </form>
  );
}
