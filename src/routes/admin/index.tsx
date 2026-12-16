import { createFileRoute, redirect } from "@tanstack/react-router";
import { allowedAdminSections } from "@/lib/admin-navigation";

export const Route = createFileRoute("/admin/")({
  beforeLoad: ({ context: { admin } }) => {
    const [first] = allowedAdminSections(admin);
    if (first) throw redirect({ to: first.to, replace: true });
  },
  component: () => <p>No admin sections are assigned to this account.</p>,
});
