import { notFound } from "next/navigation";
import InboxApp from "../inbox-app";

// Browser tests only (issue #12): the real app with a pretend student and no Google sign-in.
// The tests answer every /api call themselves (e2e/mock.ts), so this page never touches real data.
// Returns 404 unless the server was started with DELT_E2E=1, which production never sets.
export const dynamic = "force-dynamic";

export default async function E2E({ searchParams }: { searchParams: Promise<{ pilot?: string; mailbox?: string }> }) {
  if (process.env.DELT_E2E !== "1" || process.env.VERCEL) notFound();
  const { pilot, mailbox } = await searchParams;
  const campus = { id: "test-campus", email: "test.student2026@vitstudent.ac.in", linked: false };
  const club = { id: "test-club", email: "club@community.example", linked: true };
  const selected = mailbox === club.id ? club : campus;
  return (
    <InboxApp
      email={selected.email}
      mailboxId={pilot ? selected.id : undefined}
      mailboxes={pilot ? [campus, club] : undefined}
      mailboxPath="/e2e?pilot=1"
      linked={pilot === "1" && selected.linked}
      name="Test"
      signOutAction={async () => {
        "use server";
      }}
      signInAction={async () => {
        "use server";
      }}
    />
  );
}
