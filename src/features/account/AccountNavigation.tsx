import { Link } from "@tanstack/react-router";
import { accountSettingsPath } from "@/features/auth/auth-return";

const accountPages = [
  { to: "/account", label: "Orders" },
  { to: accountSettingsPath, label: "Settings" },
] as const;

export function AccountNavigation() {
  return (
    <nav aria-label="Account pages" className="mt-4 flex gap-4 border-b border-line">
      {accountPages.map(({ to, label }) => (
        <Link
          key={to}
          to={to}
          activeOptions={{ exact: true }}
          className="inline-flex min-h-11 items-center border-b-2 border-transparent px-1 text-sm aria-[current=page]:border-burgundy aria-[current=page]:font-semibold"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
