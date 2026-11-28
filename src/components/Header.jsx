import { usePortfolio } from "../context/PortfolioContext";

const navLinks = [
  { label: "About", href: "#about" },
  { label: "Skills", href: "#skills" },
  { label: "Education", href: "#experience" },
  { label: "Projects", href: "#projects" },
  { label: "Contact", href: "#contact" },
];

export default function Header() {
  const { profile } = usePortfolio();

  return (
    <header className="fixed inset-x-0 top-0 z-40 flex items-center justify-between px-6 py-4 sm:px-10">
      <a
        href="#top"
        className="font-display text-xl tracking-tight text-(--color-canvas) mix-blend-difference"
      >
        {profile.name.toUpperCase()}
      </a>
      <nav className="hidden gap-7 sm:flex">
        {navLinks.map((link) => (
          <a
            key={link.href}
            href={link.href}
            className="font-body text-sm font-medium text-(--color-canvas) mix-blend-difference transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-(--color-canvas) focus-visible:outline-none"
          >
            {link.label}
          </a>
        ))}
      </nav>
    </header>
  );
}
