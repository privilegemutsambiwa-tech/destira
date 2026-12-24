// The frame of every Friends screen: the shell, one column, and the welcome
// for someone looking in from Love who hasn't turned Friends on yet.
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LayoutShell } from "@/components/layout-shell";
import { VfButton } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { useProfile, useUpdateProfile } from "@/hooks/use-profiles";
import { useToast } from "@/hooks/use-toast";
import { wantsFriends } from "@shared/friends";

export function TurnOn({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateProfile();
  const turnOn = async () => {
    try {
      await update.mutateAsync({ userId, data: { lookingFor: "both" } as any });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/friends") });
    } catch (e: any) {
      toast({ title: e?.message || "Couldn't turn on Friends. Try again." });
    }
  };
  return (
    <div className="mt-10" data-testid="friends-off">
      <h1 className="vf-h1 text-vf-text text-balance">The other side of Destira</h1>
      <p className="vf-body text-vf-muted mt-3">
        A question to argue about every day, people nearby to laugh with, and plans you can actually join. Never romantic, and free.
      </p>
      <ul className="mt-6 border-y border-vf-line divide-y divide-vf-line text-[15px] text-vf-text">
        <li className="py-3.5">Your dating side stays exactly as it is</li>
        <li className="py-3.5">People here see your photo, first name and area</li>
        <li className="py-3.5">Turn it off any time in Settings</li>
      </ul>
      <VfButton size="lg" fullWidth className="mt-6" loading={update.isPending} onClick={turnOn} data-testid="button-friends-on">Turn on Friends</VfButton>
    </div>
  );
}

export function FriendsShell({ title, hideTitle = false, testId, children }: { /** Left out when the page has its own heading. */ title?: string; hideTitle?: boolean; testId: string; children: (userId: string) => ReactNode }) {
  const { data: profile } = useProfile();
  const on = !!profile && wantsFriends((profile as any).lookingFor);
  return (
    <LayoutShell>
      <div className="max-w-[560px] mx-auto pb-6" data-testid={testId}>
        {!profile ? <CardsSkeleton /> : !on ? <TurnOn userId={profile.userId} /> : (
          <>
            {title && <h1 className={hideTitle ? "sr-only" : "vf-h1 text-vf-text mb-5"}>{title}</h1>}
            {children(profile.userId)}
          </>
        )}
      </div>
    </LayoutShell>
  );
}
