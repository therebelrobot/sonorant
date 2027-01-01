import { useEffect, useRef, useState, type ReactNode } from "react";

import { BrandMark } from "./components/BrandMark";
import { Home } from "./pages/Home";
import { Guide } from "./pages/Guide";
import { Visualizations } from "./pages/Visualizations";
import { Packages } from "./pages/Packages";

export interface Route {
  path: string;
  label: string;
  element: ReactNode;
}

export const ROUTES: Route[] = [
  { path: "/", label: "Home", element: <Home /> },
  { path: "/guide", label: "Developer guide", element: <Guide /> },
  { path: "/visualizations", label: "Visualizations", element: <Visualizations /> },
  { path: "/packages", label: "Packages", element: <Packages /> },
];

/** Hash routing keeps deep links working on GitHub Pages without a 404 shim. */
function currentPath(): string {
  const hash = window.location.hash.replace(/^#/, "");
  return hash === "" ? "/" : hash;
}

export function Link({
  to,
  children,
  current = false,
  onNavigate,
}: {
  to: string;
  children: ReactNode;
  current?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <a
      className={current ? "site-nav__link site-nav__link--current" : "site-nav__link"}
      href={`#${to}`}
      aria-current={current ? "page" : undefined}
      onClick={onNavigate}
    >
      {children}
    </a>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("sonorant-docs-theme", theme);
    } catch {
      /* storage may be unavailable; the toggle still works for this page. */
    }
  }, [theme]);
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-pressed={theme === "dark"}
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
    >
      {theme === "dark" ? "Light" : "Dark"}
      <span className="theme-toggle__suffix"> theme</span>
    </button>
  );
}

export function App() {
  const [path, setPath] = useState<string>(currentPath);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onHash = () => {
      setPath(currentPath());
      setMenuOpen(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    navRef.current?.querySelector<HTMLAnchorElement>("a")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const page = (ROUTES.find((r) => r.path === path) ?? ROUTES[0]) as Route;

  return (
    <div className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <a className="brand" href="#/">
          <BrandMark className="brand__mark" />
          <span className="brand__word">Sonorant</span>
        </a>
        <nav
          ref={navRef}
          id="site-nav"
          className={menuOpen ? "site-nav site-nav--open" : "site-nav"}
          aria-label="Primary"
        >
          {ROUTES.map((r) => (
            <Link
              key={r.path}
              to={r.path}
              current={r.path === page.path}
              onNavigate={() => setMenuOpen(false)}
            >
              {r.label}
            </Link>
          ))}
        </nav>
        <ThemeToggle />
        <button
          ref={menuButtonRef}
          type="button"
          className="menu-button"
          aria-controls="site-nav"
          aria-expanded={menuOpen}
          aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span className="menu-button__bars" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
      </header>
      <main id="main" className="site-main">
        {page.element}
      </main>
      <footer className="site-footer">
        <p>
          Sonorant is public domain (<a href="https://unlicense.org">Unlicense</a>). It has no
          backend, makes no network requests, and stores nothing on a server.
        </p>
        <nav className="site-footer__links" aria-label="Documentation">
          <a href="#/guide">Developer guide</a>
          <a href="#/visualizations">Visualizations</a>
          <a href="#/packages">Packages</a>
        </nav>
      </footer>
    </div>
  );
}
