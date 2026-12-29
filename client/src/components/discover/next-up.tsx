// Discover: a peek at who's next, never a way to get to them. Tapping one
// only says to decide on the person in front first.

import { sized } from "@/lib/photo-url";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import { avatarColor } from "@/lib/avatar-color";
import { useT } from "@/lib/i18n";
import { CrownPlaque, useCrownIds } from "@/components/crown-badge";

export function NextUp({ upcoming, currentName }: { upcoming: any[]; currentName: string | null | undefined }) {
  const { toast } = useToast();
  const { t } = useT();
  const crownIds = useCrownIds();
  const who = (currentName || "").split(/\s+/)[0] || t("common.thisPerson");
  return (
      <section className="mb-10" data-testid="next-up">
        <div className="flex items-baseline justify-between gap-3 mb-3">
          <div className="vf-label text-vf-faint">{t("next.label")}</div>
          <div className="text-[12px] text-vf-faint" data-testid="text-next-up-hint">
            {t("next.hint", { name: who })}
          </div>
        </div>
        <div className="flex gap-3">
          {upcoming.map((p: any) => {
            const handleTap = () => {
              haptic.pass();
              toast({
                title: t("next.toast", { name: who }),
                description: t("next.toastBody"),
              });
            };
            const crown = crownIds.has(p.userId);
            return (
              <button
                key={p.userId}
                type="button"
                onClick={handleTap}
                className={`relative w-[104px] h-[138px] rounded-[16px] overflow-hidden shrink-0 text-left ${
                  crown ? "vf-crown vf-crown-frame" : "border border-vf-line bg-vf-surface2"
                }`}
                data-crown={crown || undefined}
                aria-label={t("next.isNext", { name: p.displayName || t("common.ThisPerson") })}
                data-testid={`card-upcoming-${p.userId}`}
              >
                {/* The initial sits behind the photo, so a photo that fails to load leaves it showing. */}
                <div className="absolute inset-0 flex items-center justify-center" style={{ background: crown ? "radial-gradient(circle at 50% 35%, #2A2016, #0D0A08 75%)" : avatarColor(p.userId) }}>
                  <span className={`font-display text-4xl ${crown ? "vf-crown-name" : "text-white/90"}`}>{p.displayName?.[0] || "?"}</span>
                </div>
                {p.coverPhotoUrl && (
                  <img src={sized(p.coverPhotoUrl, 480)} alt="" className="absolute inset-0 w-full h-full object-cover" />
                )}
                <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-vf-scrim to-transparent pointer-events-none" />
                {crown && (
                  <span className="absolute top-1.5 left-1.5">
                    <CrownPlaque small label="Crown" />
                  </span>
                )}
                <div className={`absolute left-2.5 right-2.5 bottom-2 font-display text-[16px] leading-none truncate ${crown ? "vf-crown-name" : ""}`} style={crown ? undefined : { color: "#F5F0EA" }}>
                  {(p.displayName || "").split(/\s+/)[0]}{p.age ? `, ${p.age}` : ""}
                </div>
              </button>
            );
          })}
        </div>
      </section>
  );
}
