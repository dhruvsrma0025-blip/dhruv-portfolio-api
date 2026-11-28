import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import fallbackPortfolio from "../data/portfolio";
import { api } from "../lib/api";
import { subscribePortfolioUpdates } from "../lib/sync";

const PortfolioContext = createContext(null);

function setMeta(selector, attribute, value) {
  let element = document.head.querySelector(selector);
  if (!element) {
    element = document.createElement("meta");
    const nameMatch = selector.match(/\[name="([^"]+)"\]/);
    const propertyMatch = selector.match(/\[property="([^"]+)"\]/);
    if (nameMatch) element.setAttribute("name", nameMatch[1]);
    if (propertyMatch) element.setAttribute("property", propertyMatch[1]);
    document.head.appendChild(element);
  }
  element.setAttribute(attribute, value || "");
}

function applySeo(data) {
  const profile = data?.profile || fallbackPortfolio.profile;
  const settings = data?.settings || fallbackPortfolio.settings;
  const title = settings.seoTitle || `${profile.name} — ${profile.role}`;
  const description = settings.seoDescription || "";

  document.title = title;
  setMeta('meta[name="description"]', "content", description);
  setMeta('meta[property="og:title"]', "content", title);
  setMeta('meta[property="og:description"]', "content", description);
  setMeta('meta[name="twitter:title"]', "content", title);
  setMeta('meta[name="twitter:description"]', "content", description);

  if (profile.siteUrl) {
    let canonical = document.head.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    canonical.setAttribute("href", profile.siteUrl);
    setMeta('meta[property="og:url"]', "content", profile.siteUrl);
  }

  document.documentElement.dataset.theme = settings.theme || "crimson";
}

export function PortfolioProvider({ children }) {
  const [data, setData] = useState(fallbackPortfolio);
  const [status, setStatus] = useState("loading");

  const refresh = useCallback(async () => {
    try {
      const next = await api.get("/portfolio");
      if (next?.profile && next?.settings) {
        setData(next);
        setStatus("live");
      }
    } catch {
      setStatus((current) => (current === "live" ? current : "fallback"));
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .get("/portfolio")
      .then((next) => {
        if (!active) return;
        if (next?.profile && next?.settings) {
          setData(next);
          setStatus("live");
        }
      })
      .catch(() => {
        if (active) setStatus("fallback");
      });

    const unsubscribe = subscribePortfolioUpdates(() => {
      if (active) refresh();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [refresh]);

  useEffect(() => {
    applySeo(data);
  }, [data]);

  const value = useMemo(
    () => ({ ...data, status, refresh }),
    [data, status, refresh],
  );

  return (
    <PortfolioContext.Provider value={value}>
      {children}
    </PortfolioContext.Provider>
  );
}

export function usePortfolio() {
  const context = useContext(PortfolioContext);
  if (!context) {
    throw new Error("usePortfolio must be used inside PortfolioProvider");
  }
  return context;
}
