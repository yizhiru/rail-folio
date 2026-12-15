import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      {children}
    </svg>
  );
}

export function IconOverview() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3c2.2 3.4 3.2 6.4 3.2 9S14.2 17.6 12 21" />
      <path d="M3.6 9h16.8M3.6 15h16.8" />
    </Icon>
  );
}

export function IconAnalyze() {
  return (
    <Icon>
      <path d="M4 19V9M10 19V5M16 19v-7M22 19H2" strokeLinecap="round" />
    </Icon>
  );
}

export function IconTrips() {
  return (
    <Icon>
      <path d="M8 6h13M8 12h13M8 18h13" strokeLinecap="round" />
      <circle cx="4" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="4" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="4" cy="18" r="1.2" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function IconAdd() {
  return (
    <Icon>
      <path d="M12 4v16M4 12h16" strokeLinecap="round" />
    </Icon>
  );
}
export function IconSettings() {
  return (
    <Icon>
      <path d="M3 7h4m4 0h10M3 17h10m4 0h4" strokeLinecap="round" />
      <circle cx="9" cy="7" r="2.5" />
      <circle cx="15" cy="17" r="2.5" />
    </Icon>
  );
}
