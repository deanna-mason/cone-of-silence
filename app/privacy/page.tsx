import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy — Cone of Silence",
  description: "What Cone of Silence can and cannot see, and what stays on your device.",
};

// Every claim here is checked against the code. If you change what the app
// stores or what the server keeps, change this page in the same commit.

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="hairline border-t pt-5">
      <h2 className="font-display text-2xl tracking-[0.04em] text-ink">{title}</h2>
      <div className="mt-3 space-y-3 font-body text-ink-soft">{children}</div>
    </section>
  );
}

function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-8">
      <header className="hairline border bg-inset p-6">
        <p className="kicker text-sienna">Privacy</p>
        <h1 className="mt-2 font-display text-4xl tracking-[0.04em] text-ink">
          What we know, plainly.
        </h1>
        <p className="mt-4 font-body text-ink-soft">
          Cone of Silence is a small app run for friends. This page says what it does with your
          data, in plain words.
        </p>
      </header>

      <Section title="No accounts, no analytics">
        <p>
          There is nothing to sign up for. We run no analytics, no trackers and no advertising,
          and we set no cookies.
        </p>
      </Section>

      <Section title="Encrypted end to end">
        <p>
          Calls, screen shares and episode transfers are encrypted between the people in the
          room. The room key lives in the part of the link after the <code>#</code>, which your
          browser never sends to a server, so the server cannot read what you say, show or send.
        </p>
      </Section>

      <Section title="Nothing recorded on our server">
        <p>
          The server does not record or store audio, video, transcripts or uploads. Podcast
          recordings are made on your own device.
        </p>
      </Section>

      <Section title="What the server can see">
        <p>To connect a call, the server handles:</p>
        <List
          items={[
            "room IDs, and when people join and leave",
            "your IP address",
            "how much encrypted traffic it relays when a direct connection is not possible",
          ]}
        />
        <p>
          It also keeps a file of access tokens: each one as a hash (not the token itself) with
          its type, a label, the day it was made, and whether it has been revoked or used. It
          keeps no record of when a token is used, and no log of changes to tokens. (A
          studio pass is made the moment its invite is opened, so the pass&rsquo;s day is
          also the day the invite was used. No time of day is kept.)
        </p>
        <p>
          The server handles these to connect the call; the call relay keeps no log of them.
          The server&rsquo;s own system records who logs in to administer it. The companies that
          host the app may also keep standard request logs, as any web host does.
        </p>
      </Section>

      <Section title="What stays in your browser">
        <List
          items={[
            "your access tokens (host token, studio pass), and the studio room keys",
            "the studio name and your take label",
            "your DAY or NIGHT theme choice, and the ID of your most recent take",
            "for the current tab only: the room keys of the call you are in, your camera and microphone choice, and the admin secret if you use the admin page",
            "podcast takes, saved as files in a folder you choose on your device. The browser remembers that folder, nothing more",
          ]}
        />
        <p>
          The secret part of your room keys never leaves your browser. The room ID, your
          access tokens, and (on the admin page) the admin secret are sent only to connect you
          or to be checked. Clearing this site&rsquo;s data in your browser removes it; podcast takes in your folder stay
          until you delete them.
        </p>
      </Section>

      <Section title="Where it runs">
        <p>
          The website is hosted on Vercel. The signaling server and relay run on a DigitalOcean
          droplet.
        </p>
      </Section>

      <Section title="Contact">
        <p>Questions or concerns: ask Deanna.</p>
      </Section>
    </article>
  );
}
