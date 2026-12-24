// Public, signed-out pages the app stores and the law ask for:
//   /terms           the agreement members make with us
//   /refunds         cancelling and refunds (part of the terms)
//   /rules           what isn't allowed, and rules for event hosts
//   /privacy         the privacy policy (Google Play: "Privacy policy URL")
//   /delete-account  how to delete your account and what happens (Google
//                    Play: "Delete account URL", required for apps with accounts)
// Written to match what the code does — keep them in step when it changes
// (server/account-data.ts, server/meta-capi.ts, the services in render.yaml).
// After a change members should agree to again, raise LEGAL_VERSION in
// shared/legal.ts. The laws they answer to: Cyber and Data Protection Act
// [Chapter 12:07] and SI 155 of 2024; Consumer Protection Act [Chapter 14:44].
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { DestiraLockup } from "@/components/brand/logo";
import { COOLING_OFF_DAYS, LEGAL_UPDATED, OPERATOR, REFUND_WITHIN_DAYS } from "@shared/legal";
import { DEPOSIT_FREE_CANCEL_HOURS } from "@shared/event-deposits";
import { HOST_PAYOUT_DAYS, REFUND_PROMISE_HOURS, TICKET_FEE_PERCENT } from "@shared/event-tickets";

// Typeset like a good book (brief 7.19): a 640 px measure, serif headings,
// "last updated" in mono, a plain-language summary at the top, and on
// desktop a sticky contents list built from the page's own headings.
const H2 = "font-display font-normal text-[26px] leading-tight text-vf-text mt-12 mb-3 scroll-mt-6";
const P = "text-[15px] leading-[1.7] text-vf-muted mb-4";
const LI = "text-[15px] leading-[1.7] text-vf-muted";

function slug(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function Shell({ title, updated, summary, children }: { title: string; updated: string; summary?: string[]; children: React.ReactNode }) {
  const [, setLocation] = useLocation();
  const body = useRef<HTMLDivElement>(null);
  const [toc, setToc] = useState<{ id: string; text: string }[]>([]);

  useEffect(() => {
    const hs = Array.from(body.current?.querySelectorAll("h2") ?? []);
    setToc(hs.map((h) => {
      const text = h.textContent ?? "";
      if (!h.id) h.id = slug(text);
      return { id: h.id, text };
    }));
  }, []);

  return (
    <div className="min-h-dvh bg-vf-ink text-vf-text">
      <div className="max-w-[1040px] mx-auto px-5 sm:px-8 py-8 lg:grid lg:grid-cols-[220px_minmax(0,640px)] lg:gap-16">
        <div className="lg:col-span-2">
          <button onClick={() => setLocation("/")} className="text-vf-text" aria-label="Destira home">
            <DestiraLockup orientation="horizontal" size={28} />
          </button>
        </div>
        {toc.length > 2 ? (
          <nav className="hidden lg:block" aria-label="On this page">
            <div className="sticky top-8 mt-[124px]">
              <div className="vf-label text-vf-faint mb-3">On this page</div>
              <ul className="space-y-2 border-l border-vf-line">
                {toc.map((t) => (
                  <li key={t.id}>
                    <a href={`#${t.id}`} className="block pl-4 -ml-px border-l border-transparent hover:border-vf-ember text-[14px] text-vf-muted hover:text-vf-text transition-colors">
                      {t.text}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        ) : <div className="hidden lg:block" />}
        <article className="max-w-[640px]">
          <h1 className="font-display font-normal text-[clamp(34px,6vw,48px)] leading-[1.05] tracking-[-0.02em] mt-10">{title}</h1>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-vf-faint mt-3">Last updated {updated}</p>
          {summary && (
            <aside className="mt-7 rounded-[18px] border border-vf-line bg-vf-surface p-5" data-testid="legal-summary">
              <div className="vf-label text-vf-faint">In plain words</div>
              <ul className="mt-3 space-y-2">
                {summary.map((line) => (
                  <li key={line} className="flex gap-2.5 text-[15px] leading-[1.55] text-vf-text">
                    <span className="mt-[9px] w-1.5 h-1.5 rounded-full bg-vf-ember shrink-0" aria-hidden="true" />
                    {line}
                  </li>
                ))}
              </ul>
            </aside>
          )}
          <div className="mt-6" ref={body}>{children}</div>
          <p className={`${P} mt-12`}>
            Questions: <span className="text-vf-text select-all">support@destira.date</span>
          </p>
        </article>
      </div>
    </div>
  );
}

const A = "text-vf-ember underline underline-offset-2";
const B = ({ children }: { children: React.ReactNode }) => <b className="text-vf-text font-medium">{children}</b>;
const Ul = ({ children }: { children: React.ReactNode }) => <ul className="list-disc pl-5 mb-4 space-y-1.5">{children}</ul>;

/** Who runs Destira, with whatever is filled in (shared/legal.ts). */
function WhoWeAre() {
  const o = OPERATOR;
  const lines: [string, string | null][] = [
    ["Business", o.legalName ? `${o.legalName}, trading as ${o.tradingName}` : o.tradingName],
    ["Registration number", o.registrationNumber],
    ["Office bearers", o.officeBearers],
    ["Address", o.address ?? o.city],
    ["Phone", o.phone],
    ["Email", o.email],
    ["Data protection officer", o.dataProtectionOfficer],
    ["POTRAZ data controller licence", o.potrazLicence],
  ];
  return (
    <Ul>
      {lines.filter(([, v]) => v).map(([k, v]) => <li key={k} className={LI}><B>{k}:</B> {v}</li>)}
    </Ul>
  );
}

export function Terms() {
  return (
    <Shell
      title="Terms of use"
      updated={LEGAL_UPDATED}
      summary={[
        "Destira is for adults, 18 and over.",
        "Be yourself, be kind, and never ask anyone for money.",
        "Your twin is an AI. It can get things wrong.",
        `Plans never renew on their own, and you can cancel a purchase within ${COOLING_OFF_DAYS} days.`,
      ]}
    >
      <p className={P}>
        These terms are the agreement between you and Destira. The <a href="/refunds" className={A}>refund policy</a> and
        the <a href="/rules" className={A}>community rules</a> are part of them, and
        the <a href="/privacy" className={A}>privacy policy</a> explains what happens to your details. If you don't agree, please don't use Destira.
      </p>

      <h2 className={H2}>Who we are</h2>
      <WhoWeAre />

      <h2 className={H2}>Who can join</h2>
      <Ul>
        <li className={LI}>You must be 18 or older, and the date of birth you give must be true.</li>
        <li className={LI}>One person, one account, with your own photos and your own name.</li>
        <li className={LI}>Keep your sign-in details to yourself, and tell us quickly if someone else gets in.</li>
      </Ul>

      <h2 className={H2}>Your AI twin</h2>
      <Ul>
        <li className={LI}>A twin is a computer program that answers from what its person has told it. It isn't that person, and nothing it says is a promise from them.</li>
        <li className={LI}>It can be wrong. Check anything that matters with the person themselves.</li>
        <li className={LI}>You choose what your twin may talk about, and you can change that at any time.</li>
        <li className={LI}>Don't try to trick a twin into revealing what its person has kept private.</li>
      </Ul>

      <h2 className={H2}>What you post</h2>
      <p className={P}>
        What you write and upload stays yours. You allow us to store it, show it to the members it's meant for, and use it to
        run Destira, including to build your twin. That ends when you delete it or your account, apart from the few records
        listed on the <a href="/delete-account" className={A}>delete account page</a>. Only post what you have the right to share.
      </p>

      <h2 className={H2}>Paying for things</h2>
      <Ul>
        <li className={LI}>Prices are in US dollars, and you see the full amount before you pay. A bank or mobile-money service may add its own charge or tax.</li>
        <li className={LI}>A plan lasts for the time you paid for, then ends. Nothing renews on its own.</li>
        <li className={LI}>You can cancel a purchase within {COOLING_OFF_DAYS} days. See the <a href="/refunds" className={A}>refund policy</a>.</li>
        <li className={LI}>Destira credit can only be spent on Destira. It isn't a bank or mobile-money account, and it earns no interest.</li>
      </Ul>

      <h2 className={H2}>Events and meeting people</h2>
      <Ul>
        <li className={LI}>Many events are hosted by members. The host is responsible for the event, the venue, and any permission it needs. When you buy a ticket, we take the payment for the host and keep {TICKET_FEE_PERCENT}%.</li>
        <li className={LI}>We don't carry out criminal record checks. A verified mark means a selfie matched the profile photos, and nothing more.</li>
        <li className={LI}>Meet in a public place the first time, tell someone where you're going, and leave if anything feels wrong.</li>
      </Ul>

      <h2 className={H2}>Warnings, holds and bans</h2>
      <p className={P}>
        If the rules are broken we may remove what was posted, or hold or close an account. Some holds start automatically
        when something looks like a scam or a banned member returning. A person on our team reviews it. If you think we got it wrong, write
        to {OPERATOR.email} and someone will look again and tell you why. If we close your account for breaking the rules, we don't
        refund time you have left on a plan, unless the law says we must.
      </p>

      <h2 className={H2}>What we're responsible for</h2>
      <p className={P}>
        We run Destira with reasonable care, but we can't promise that it will never be down, that you will meet someone, or that
        every member is who they say they are. We aren't responsible for what other members do, or for losses we couldn't
        reasonably have expected. Nothing here takes away a right the law gives you, or limits responsibility that the law
        doesn't allow us to limit.
      </p>

      <h2 className={H2}>If something goes wrong</h2>
      <p className={P}>
        Write to {OPERATOR.email} first. We'll answer within 7 days and try to put it right. You can also take a complaint about a
        purchase to Zimbabwe's Consumer Protection Commission, and one about your personal details to POTRAZ, the data protection
        authority. The law of Zimbabwe applies to these terms, and its courts can decide a dispute.
      </p>

      <h2 className={H2}>Changes</h2>
      <p className={P}>
        If we change something that matters, we'll ask you to agree again the next time you open Destira. You can leave at any time
        by <a href="/delete-account" className={A}>deleting your account</a>.
      </p>
    </Shell>
  );
}

export function RefundPolicy() {
  return (
    <Shell
      title="Cancelling and refunds"
      updated={LEGAL_UPDATED}
      summary={[
        `Changed your mind? You have ${COOLING_OFF_DAYS} days to cancel and get your money back.`,
        "If an event is called off, you get the full ticket price back.",
        "Plans never renew on their own.",
      ]}
    >
      <h2 className={H2}>Changing your mind</h2>
      <p className={P}>
        You can cancel anything you buy on Destira within {COOLING_OFF_DAYS} days of paying, without giving a reason. We refund the
        full price within {REFUND_WITHIN_DAYS} days of you cancelling, to the number or card you paid with. Whatever you bought stops when you cancel.
      </p>

      <h2 className={H2}>How to ask</h2>
      <p className={P}>
        In the app, open Settings, then Contact us, or email <span className="text-vf-text select-all">{OPERATOR.email}</span> from the
        address on your account. Tell us what you bought and the day you paid. If you're deleting your account, ask for the refund first.
      </p>

      <h2 className={H2}>Plans</h2>
      <p className={P}>
        After {COOLING_OFF_DAYS} days a plan runs until the time you paid for ends, and we don't refund part of it. If Destira wasn't
        working as it should, tell us and we'll put it right or refund you fairly.
      </p>

      <h2 className={H2}>Event tickets</h2>
      <Ul>
        <li className={LI}><B>If the event is called off:</B> you get the full price back within {REFUND_PROMISE_HOURS} hours, or straight away as Destira credit if you prefer.</li>
        <li className={LI}><B>If you can't go:</B> the {COOLING_OFF_DAYS} days above apply. After that, a ticket isn't refunded because plans changed.</li>
        <li className={LI}><B>If the event wasn't what was promised:</B> tell us within 7 days after it. Hosts are paid up to {HOST_PAYOUT_DAYS} days after an event, so the sooner the better.</li>
      </Ul>

      <h2 className={H2}>Show-up deposits</h2>
      <p className={P}>
        A deposit comes back to you as Destira credit when you're checked in at the door, or if you give up your seat at
        least {DEPOSIT_FREE_CANCEL_HOURS} hours before the start. You can ask for it in your mobile-money account instead. If you don't come, it goes to the host, less our fee.
      </p>

      <h2 className={H2}>Destira credit</h2>
      <p className={P}>
        If credit came from money you paid, you can ask us to send what's left to the number or card you paid with. Credit given as a gift can't be paid out.
      </p>

      <h2 className={H2}>Your other rights</h2>
      <p className={P}>These are on top of the rights you have under Zimbabwe's Consumer Protection Act. They never replace them.</p>
    </Shell>
  );
}

export function CommunityRules() {
  return (
    <Shell
      title="Community rules"
      updated={LEGAL_UPDATED}
      summary={[
        "Adults only. No exceptions.",
        "Never ask anyone for money.",
        "Never share someone's private pictures or messages to hurt them.",
        "Report anything that feels wrong. A person reads every report.",
      ]}
    >
      <p className={P}>These apply everywhere on Destira: profiles, chats, twins, rooms, Friends, stories and events. Some of these are also crimes in Zimbabwe.</p>

      <h2 className={H2}>Never allowed</h2>
      <Ul>
        <li className={LI}><B>Anyone under 18,</B> and any sexual content or talk involving a child. We remove it and report it to the authorities.</li>
        <li className={LI}><B>Threats, stalking and harassment,</B> or carrying on after someone has said no.</li>
        <li className={LI}><B>Private or intimate pictures of someone</B> shared without their permission, or threatening to share them.</li>
        <li className={LI}><B>Asking for money,</B> airtime or gift cards, investment offers, and any kind of scam.</li>
        <li className={LI}><B>Pretending to be someone else,</B> using someone else's photos, or lying about your age.</li>
        <li className={LI}><B>Hate</B> aimed at someone's race, tribe, religion, sex, disability or where they come from.</li>
        <li className={LI}><B>Lies about a real person</B> meant to hurt them, and calls for violence.</li>
        <li className={LI}><B>Buying or selling sex,</B> drugs, weapons, or anything else that's against the law.</li>
        <li className={LI}><B>Nude or sexual pictures</B> on profiles, in stories, rooms or events.</li>
        <li className={LI}><B>Bots, scraping, spam,</B> and trying to break into Destira or other people's accounts.</li>
      </Ul>

      <h2 className={H2}>If you see something</h2>
      <p className={P}>
        Tap Report on the person or the message. They aren't told who reported them. If someone is in danger, call the police
        first. To ask us to take down a picture of you, or if you don't have an account,
        email {OPERATOR.email} with "Take down" in the subject.
      </p>

      <h2 className={H2}>If you host an event</h2>
      <Ul>
        <li className={LI}>Describe it honestly: the place, the time, the price and what's included.</li>
        <li className={LI}>Get the venue's permission and any licence the event needs. Music, performers, alcohol, food and large or public gatherings can each need one.</li>
        <li className={LI}>Keep it for adults, keep it safe, and don't take more people than the place can hold.</li>
        <li className={LI}>Use guests' details only for the event. Don't pass them on or add people to lists.</li>
        <li className={LI}>If you call it off, do it in the app straight away, so that everyone is told and refunded.</li>
        <li className={LI}>What you earn is your own income, and any tax on it is yours to pay.</li>
      </Ul>
    </Shell>
  );
}

export function PrivacyPolicy() {
  return (
    <Shell
      title="Privacy policy"
      updated={LEGAL_UPDATED}
      summary={[
        "We never sell your personal data.",
        "Your twin only shares what you allow.",
        "Other members never see where you are on a map.",
        "We only tell Meta that you joined or paid if you say yes.",
        "You can download your data or delete your account, any time.",
      ]}
    >
      <p className={P}>
        Destira is a dating and social app for adults (18 and over). This page explains what we collect, why, who
        helps us run the service, and the choices you have.
      </p>

      <h2 className={H2}>Who is responsible</h2>
      <p className={P}>Destira decides how your details are used, and answers for it under Zimbabwe's Cyber and Data Protection Act.</p>
      <WhoWeAre />

      <h2 className={H2}>What we collect</h2>
      <Ul>
        <li className={LI}><B>Account details:</B> email address, name, and a password (stored only as a one-way hash), or your Google account if you sign in with Google.</li>
        <li className={LI}><B>Your profile:</B> photos, date of birth (others see only your age), gender, who you want to meet, your city, prompts and your answers to the twin's questions.</li>
        <li className={LI}><B>Sensitive details, with your consent:</B> who you want to meet, and anything you choose to tell us or your twin about faith, health, politics, your background or your sex life.</li>
        <li className={LI}><B>What you do in the app:</B> likes, matches, messages, voice notes, conversations with AI twins, events, rooms, games, posts and stories.</li>
        <li className={LI}><B>A verification selfie, if you ask for the verified mark:</B> a person on our team compares it with your photos. We delete it once it has been reviewed.</li>
        <li className={LI}><B>Video dates:</B> who called whom, when, and how long the call lasted. We never record or store the video or sound.</li>
        <li className={LI}><B>Location, only if you turn it on:</B> used to tell you when someone worth meeting is at the same named place. You can switch it off at any time.</li>
        <li className={LI}><B>Payments:</B> what you bought, the amount, the result, and the last digits of the number. Your PIN and card number go to the payment provider, never to us.</li>
        <li className={LI}><B>Safety signals:</B> which phones and browsers your account uses, a fingerprint of each photo to spot copies, and messages that look like known scams. If something looks wrong, a person on our team checks it.</li>
        <li className={LI}><B>Device and usage:</B> a notification token if you allow notifications, when and roughly where you signed in from, which days you used the app, and how you first found Destira.</li>
      </Ul>
      <p className={P}>We need your email, name, date of birth and gender to give you an account. Everything else is up to you.</p>

      <h2 className={H2}>How we use it</h2>
      <Ul>
        <li className={LI}>To build your AI twin, which answers other members' questions about you, only on topics you have allowed.</li>
        <li className={LI}>To suggest people and events, send the notifications you asked for, and take payments.</li>
        <li className={LI}>To review reports, prevent scams and abuse, and keep members safe.</li>
        <li className={LI}>To understand, in totals, how many people join, stay and pay, so we can improve the app.</li>
      </Ul>
      <p className={P}>
        Computers choose the order in which you see people, and can put an account on hold when something looks unsafe. A person
        reviews every hold, and you can ask us to look again.
      </p>

      <h2 className={H2}>Your consent</h2>
      <p className={P}>
        We ask for your consent before you start using Destira, and keep a record of when you gave it. You can take it back at any time,
        free of charge: remove a detail from your profile, clear what your twin remembers in Settings, or delete your account.
        Destira can't suggest people without knowing who you want to meet, so taking that back means closing your account.
      </p>

      <h2 className={H2}>Who helps us run Destira</h2>
      <p className={P}>These companies handle data for us, to provide their service:</p>
      <Ul>
        <li className={LI}>Render: hosts the app.</li>
        <li className={LI}>Supabase: stores the database and photos (servers in Ireland) and handles Google sign-in.</li>
        <li className={LI}>Hive, running a DeepSeek model: writes your AI twin's replies. It receives the messages and profile details each reply needs.</li>
        <li className={LI}>Resend: sends our emails.</li>
        <li className={LI}>Paynow and NardoPay: take payments by mobile money and card.</li>
        <li className={LI}>Google (Firebase), and your browser's own notification service: deliver notifications.</li>
        <li className={LI}>LiveKit: carries the video and sound of video dates. It doesn't record them.</li>
      </Ul>

      <h2 className={H2}>Outside Zimbabwe</h2>
      <p className={P}>
        Most of these companies keep data on servers outside Zimbabwe, including in Ireland and the United States. By agreeing to this
        policy you agree to your details being sent there, which Destira needs in order to work. Some of these countries' laws protect personal data
        differently from Zimbabwe's.
      </p>

      <h2 className={H2}>Adverts and cookies</h2>
      <p className={P}>
        We use cookies to keep you signed in and to remember how you found us. We advertise Destira on Facebook and Instagram. If you say yes
        on our website, Meta's cookie notes your visit, and we tell Meta when you join or pay, with a scrambled form of your
        email, your internet address and your browser type, so that we know which adverts work. If you say no, none of that is sent. You can change your answer in
        Settings, under Your data. We never send Meta your profile, messages or matches.
      </p>

      <h2 className={H2}>What other members see</h2>
      <p className={P}>
        Other members see your profile and what your twin says about you. Your twin is told never to share topics you have
        kept private, and you can change what it may discuss at any time in the app. It's an AI and can make mistakes, so don't tell it anything you couldn't bear to have repeated.
      </p>

      <h2 className={H2}>When we share with others</h2>
      <p className={P}>
        We give details to the police, a court or a regulator only when the law requires it or someone is in danger, and only what's needed. We never sell your personal data.
      </p>

      <h2 className={H2}>Your rights</h2>
      <Ul>
        <li className={LI}><B>See it:</B> download a copy from Settings, then Your data. Ask us about anything that isn't in it.</li>
        <li className={LI}><B>Correct it:</B> edit your profile, or ask us.</li>
        <li className={LI}><B>Delete it:</B> see <a href="/delete-account" className={A}>how to delete your account</a>.</li>
        <li className={LI}><B>Object:</B> ask us to stop using your details in a particular way, or to have a person look at an automatic decision.</li>
        <li className={LI}><B>Complain:</B> to us at {OPERATOR.email}, or to POTRAZ, Zimbabwe's data protection authority.</li>
      </Ul>

      <h2 className={H2}>Keeping and deleting data</h2>
      <p className={P}>
        We keep your data while your account is open. When you delete your account, we delete almost everything straight away.
        The <a href="/delete-account" className={A}>delete account page</a> lists the few records we keep, and why.
      </p>

      <h2 className={H2}>Keeping it safe</h2>
      <p className={P}>
        Data is encrypted on its way to and from us, and only the team members who need it can open it. No service is perfectly safe. If a
        breach puts your details at risk, we'll tell POTRAZ within 24 hours of finding out, and tell you within 72 hours if the risk to you is high.
      </p>

      <h2 className={H2}>Children</h2>
      <p className={P}>Destira is only for people aged 18 and over. We remove accounts we find belong to anyone younger. If you know of one, please report it.</p>
    </Shell>
  );
}

export function DeleteAccountInfo() {
  const [, setLocation] = useLocation();
  return (
    <Shell
      title="Delete your Destira account"
      updated={LEGAL_UPDATED}
      summary={["You can do it yourself, in a minute.", "It's permanent: your profile, twin, chats and photos go straight away."]}
    >
      <p className={P}>You can delete your account yourself, at any time, from the app or the website.</p>
      <ol className="list-decimal pl-5 mb-6 space-y-1.5">
        <li className={LI}>Sign in at destira.date or in the Destira app.</li>
        <li className={LI}>Open Settings, then Privacy & safety, then Your data.</li>
        <li className={LI}>Tap Delete all data and type DELETE to confirm.</li>
      </ol>
      <button
        onClick={() => setLocation("/login")}
        className="h-12 px-7 rounded-full bg-vf-ember text-vf-ink font-semibold text-[15px] btn-press"
      >
        Sign in to delete it
      </button>

      <h2 className={H2}>Before you do</h2>
      <p className={P}>
        If we owe you a refund, or you have Destira credit from money you paid, ask for it first. Events you're hosting that haven't
        happened yet are called off, and ticket buyers are refunded.
      </p>

      <h2 className={H2}>What is deleted</h2>
      <p className={P}>
        Straight away: your profile, photos, answers, AI twin and its memory, matches, messages, voice notes, likes, posts, stories,
        room memberships, verification selfie, invite records and notification tokens. Your email, name and password are erased and
        you're signed out everywhere, so the account can never be signed in to again. You can sign up afresh with the same email later.
      </p>
      <h2 className={H2}>What is kept</h2>
      <Ul>
        <li className={LI}><B>An anonymous account number,</B> so that events, rooms and games other members still use keep working.</li>
        <li className={LI}><B>Payments, tickets, deposits and credit,</B> because tax law makes us keep records for six years. They hold a partly hidden phone number.</li>
        <li className={LI}><B>Reports, and what we did about them,</B> to keep other members safe and in case of a legal claim.</li>
        <li className={LI}><B>The dates on which you agreed to our terms,</B> as proof.</li>
        <li className={LI}><B>Backups,</B> which hold older copies until newer ones replace them.</li>
      </Ul>
      <h2 className={H2}>Can't sign in?</h2>
      <p className={P}>
        Email {OPERATOR.email} from the address on your account and ask us to delete it. We will confirm
        within 7 days.
      </p>
    </Shell>
  );
}
