import { cn } from "../../lib/utils";
import { me } from "./me";

const DOOR = "V65A11 11 0 0 0";

/** Maloka's mark: one roof with two doors, which also read as an m and as eyes. Takes the color of the text. */
export function Logo({ className, busy = false }: { className?: string; busy?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      className={cn("maloka-logo size-6 shrink-0", busy && "busy", className)}
      fill="currentColor"
    >
      <path
        d={`M50 14C57 14 61.5 18 65 25C71 38 82 53 95 68C102 76.5 98 87 88 87H81.5Q77 87 77 82.5${DOOR} 55 65V82Q55 87 50 87Q45 87 45 82${DOOR} 23 65V82.5Q23 87 18.5 87H12C2 87-2 76.5 5 68C18 53 29 38 35 25C38.5 18 43 14 50 14Z`}
      />
      <g className="lids">
        <rect x="22" y="53" width="24" height="34" />
        <rect x="54" y="53" width="24" height="34" />
      </g>
    </svg>
  );
}

/** The company's own logo, if it has one. On a light ground in the dark, where many would not be seen. */
export const CompanyLogo = ({ className }: { className?: string }) =>
  me.company.logo ? (
    <img
      src={me.company.logo}
      alt={me.company.name ? "" : me.product}
      className={cn(
        "w-auto shrink-0 rounded-md object-contain dark:bg-white dark:p-0.5",
        className,
      )}
    />
  ) : null;
