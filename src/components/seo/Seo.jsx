import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { buildSiteUrl, normalizeRoutePath } from "../../config/site.js";
import {
  getPublicRoute,
  notFoundSeo,
  panelSeo,
} from "../../data/contentRoutes.js";
import { buildContentSchemas, SEO_OG_IMAGE_ALT, SEO_OG_IMAGE_PATH } from "../../utils/seoSchemas.js";

function setMetaTag(attribute, value, content) {
  const selector = `meta[${attribute}="${value}"]`;
  let element = document.head.querySelector(selector);

  if (!content) {
    element?.remove();
    return;
  }

  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, value);
    document.head.appendChild(element);
  }

  element.setAttribute("content", content);
  element.dataset.fixokuSeo = "true";
}

function setCanonical(href) {
  let element = document.head.querySelector('link[rel="canonical"]');

  if (!href) {
    element?.remove();
    return;
  }

  if (!element) {
    element = document.createElement("link");
    element.setAttribute("rel", "canonical");
    document.head.appendChild(element);
  }

  element.setAttribute("href", href);
  element.dataset.fixokuSeo = "true";
}

function setSchemas(schemas) {
  document.head
    .querySelectorAll('script[type="application/ld+json"][data-fixoku-seo]')
    .forEach((element) => element.remove());

  schemas.forEach((schema) => {
    const element = document.createElement("script");
    element.type = "application/ld+json";
    element.dataset.fixokuSeo = "true";
    element.textContent = JSON.stringify(schema);
    document.head.appendChild(element);
  });
}

export function Seo({ route, pageType }) {
  useEffect(() => {
    const isIndexable = Boolean(route);
    const fallbackSeo = pageType === "panel" ? panelSeo : notFoundSeo;
    const title = route?.title ?? fallbackSeo.title;
    const description = route?.description ?? fallbackSeo.description;
    const canonical = isIndexable ? buildSiteUrl(route.path) : null;
    const robots = isIndexable ? route.robots : fallbackSeo.robots;

    document.documentElement.lang = "tr";
    document.title = title;

    setMetaTag("name", "description", description);
    setMetaTag("name", "robots", robots);
    setCanonical(canonical);

    setMetaTag("property", "og:title", isIndexable ? title : null);
    setMetaTag("property", "og:description", isIndexable ? description : null);
    setMetaTag("property", "og:url", canonical);
    setMetaTag("property", "og:type", isIndexable ? route.openGraphType : null);
    setMetaTag("property", "og:locale", isIndexable ? "tr_TR" : null);
    const ogImage = isIndexable ? buildSiteUrl(SEO_OG_IMAGE_PATH) : null;
    setMetaTag("property", "og:image", ogImage);
    setMetaTag("property", "og:image:width", ogImage ? "1200" : null);
    setMetaTag("property", "og:image:height", ogImage ? "630" : null);
    setMetaTag("property", "og:image:alt", ogImage ? SEO_OG_IMAGE_ALT : null);
    setMetaTag("property", "og:site_name", isIndexable ? "Fixoku Akademi" : null);
    setMetaTag("name", "twitter:card", isIndexable ? "summary_large_image" : null);
    setMetaTag("name", "twitter:image", ogImage);
    setMetaTag("name", "twitter:title", isIndexable ? title : null);
    setMetaTag("name", "twitter:description", isIndexable ? description : null);

    setSchemas(isIndexable ? buildContentSchemas(route) : []);
  }, [pageType, route]);

  return null;
}

export default function SeoRouteManager() {
  const location = useLocation();
  const normalizedPath = normalizeRoutePath(location.pathname);
  // A public page query must not leak indexable metadata when previewing draft Owner packages.
  const isOwnerPreviewUrl = normalizedPath === "/egitim-paketleri" && new URLSearchParams(location.search).get("onizleme") === "1";
  const route = isOwnerPreviewUrl ? null : getPublicRoute(normalizedPath);
  const accountRoute = /^\/(ogrenci-girisi|ogretmen-girisi|admin-girisi|owner-girisi|ogrenci-kayit|ogretmen-basvuru|sifremi-unuttum|sifre-sifirla|e-posta-dogrula|hesap)(?:\/|$)/u.test(location.pathname);
  const pageType = isOwnerPreviewUrl || location.pathname.startsWith("/panel") || location.pathname.startsWith("/giris") || accountRoute ? "panel" : route ? "public" : "not-found";

  return <Seo route={route} pageType={pageType} />;
}
