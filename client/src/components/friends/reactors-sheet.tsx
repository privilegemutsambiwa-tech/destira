// Who reacted to a post, friends first.
import { Link } from "wouter";
import { VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { ListSkeleton } from "@/components/ui-vf/skeletons";
import { useReactors } from "@/hooks/use-friends";
import { REACTIONS } from "@shared/friends-feed";
import { PersonName } from "./bits";

export function ReactorsSheet({ postId, open, onOpenChange }: { postId: number; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data, isError, refetch } = useReactors(postId, open);
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="Who reacted" data-testid="sheet-reactors">
      {isError ? <VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton> : !data ? <ListSkeleton /> : (
        <ul>
          {data.map(({ person, kind }) => (
            <li key={person.userId}>
              <Link href={`/friends/u/${person.userId}`} className="flex items-center gap-3 py-2.5" data-testid={`reactor-${person.userId}`}>
                <VfAvatar size={40} src={person.photoUrl} name={person.name} seed={person.userId} />
                <PersonName person={person} className="flex-1 text-[15px] text-vf-text" />
                <span className="text-[13.5px] text-vf-muted">{REACTIONS.find((r) => r.value === kind)?.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </VfSheet>
  );
}
