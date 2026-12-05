export type MailboxPolicy = "vit" | "personal";

/** Select policy from the saved Google mailbox address. */
export function mailboxPolicy(email: string): MailboxPolicy {
  return /^[^@\s]+@(?:vitstudent\.ac\.in|vit\.ac\.in)$/i.test(email.trim()) ? "vit" : "personal";
}
