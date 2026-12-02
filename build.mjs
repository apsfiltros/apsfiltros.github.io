#!/usr/bin/env node
// Generates every page of the site from the sources in src/ and lang/*.json.
// No dependencies.
//
//   node build.mjs           write the generated files
//   node build.mjs --check   write nothing; exit 1 if any generated file is
//                            out of date or a translation is missing (CI)
//   node build.mjs --list    print the generated files' paths, one per line
//                            (CI commits exactly these)
//
// Generated (never edit by hand): index.html, {en,es,fr,vi,zh}/index.html,
// 404.html, sitemap.xml, llms.txt.
//
// Template syntax in src/*.html:
//   data-i18n="key"   replace the element's text with that translation
//   {{t:key}}         a translation, e.g. inside an attribute
//   {{site:key}}      a value from src/site.json (contact details etc.)
//   {{gallery:name}}  the photo gallery listed under that name in src/galleries.json
//   {{NAME}}          a value computed here (canonical URL, hreflang links...)

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SITE = "https://www.apsfiltros.com.br";
const CHECK = process.argv.includes("--check");
const LIST = process.argv.includes("--list");

const LANGS = [
  { code: "pt-BR", path: "", ogLocale: "pt_BR", file: "pt-BR.json", label: "Português" },
  { code: "en", path: "en/", ogLocale: "en_US", file: "en.json", label: "English" },
  { code: "es", path: "es/", ogLocale: "es_ES", file: "es.json", label: "Español" },
  { code: "fr", path: "fr/", ogLocale: "fr_FR", file: "fr.json", label: "Français" },
  { code: "vi", path: "vi/", ogLocale: "vi_VN", file: "vi.json", label: "Tiếng Việt" },
  // Simplified Chinese script, so browsers don't fall back to Japanese glyphs.
  { code: "zh-Hans", path: "zh/", ogLocale: "zh_CN", file: "zh.json", label: "中文" },
];

const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const errors = [];

// Text between tags only needs & < > escaped.
function escapeText(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// {{t:...}} and {{site:...}} can land inside attribute values (content="...",
// aria-label="..."), where an unescaped quote would end the attribute early.
function escapeHtml(str) {
  return escapeText(str).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function getNested(obj, path) {
  return path.split(".").reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

function flattenKeys(obj, prefix = "") {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? flattenKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`]
  );
}

const shortHash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 10);
// Same function in optimize-images.mjs, which records these for img/original/
const fingerprint = (bytes) => "sha256-" + createHash("sha256").update(bytes).digest("hex");

// --------------------------------------------------------------------------
// Inputs
// --------------------------------------------------------------------------

const site = JSON.parse(read("src/site.json"));
site.phone.url = `tel:${site.phone.e164}`;
site.whatsapp.url = `https://wa.me/${site.whatsapp.e164.replace(/^\+/, "")}`;

const galleries = JSON.parse(read("src/galleries.json"));

const dicts = Object.fromEntries(LANGS.map((l) => [l.code, JSON.parse(read(`lang/${l.file}`))]));

// Every language must have exactly the same keys as Portuguese.
const referenceKeys = new Set(flattenKeys(dicts["pt-BR"]));
for (const lang of LANGS.slice(1)) {
  const keys = new Set(flattenKeys(dicts[lang.code]));
  for (const k of referenceKeys) if (!keys.has(k)) errors.push(`lang/${lang.file}: missing key "${k}"`);
  for (const k of keys) if (!referenceKeys.has(k)) errors.push(`lang/${lang.file}: unexpected key "${k}" (not in pt-BR.json)`);
}

const computed = {
  YEAR: String(new Date().getUTCFullYear()),
  CSS_VERSION: shortHash(read("style.css")),
  JS_VERSION: shortHash(read("main.js")),
};

// --------------------------------------------------------------------------
// Galleries
// --------------------------------------------------------------------------

// Width/height straight from the JPEG header (the SOFn marker), so <img> tags
// carry real dimensions without an image library.
function jpegSize(rel) {
  const buf = readFileSync(join(ROOT, rel));
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    const isSOF = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSOF) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error(`${rel}: no JPEG size found`);
}

// Every product photo is in exactly one of these states, worked out from
// img/original/, the fingerprints optimize-images.mjs records next to them,
// and src/galleries.json. Only OK builds.
//
//   NEW       in img/original/ but never optimized    → npm run optimize-images
//   STALE     original replaced since it was optimized → npm run optimize-images
//   UNLISTED  optimized, but in no gallery             → list it in src/galleries.json, or delete it
//   MISSING   in a gallery, but no original            → add img/original/<name>.jpg
//   OK
const FINGERPRINTS = "img/original/fingerprints.json";

function photoStates() {
  const originalsDir = join(ROOT, "img", "original");
  const originals = readdirSync(originalsDir).filter((f) => /\.jpe?g$/i.test(f));
  const fingerprints = existsSync(join(ROOT, FINGERPRINTS)) ? JSON.parse(read(FINGERPRINTS)) : {};
  const listed = new Set(Object.values(galleries).flat());
  const nameOf = (file) => file.replace(/\.jpe?g$/i, "");

  const states = originals.map((file) => {
    const name = nameOf(file);
    const recorded = fingerprints[file];
    const state = !recorded
      ? "NEW"
      : recorded !== fingerprint(readFileSync(join(originalsDir, file)))
        ? "STALE"
        : !listed.has(name)
          ? "UNLISTED"
          : "OK";
    return { name, file, state };
  });
  const haveOriginal = new Set(states.map((p) => p.name));
  for (const name of listed) if (!haveOriginal.has(name)) states.push({ name, file: `${name}.jpg`, state: "MISSING" });
  return states;
}

const PHOTO_FIX = {
  NEW: (p) => `img/original/${p.file}: not optimized yet — run npm run optimize-images`,
  STALE: (p) => `img/original/${p.file}: changed since it was optimized, the site still shows the old one — run npm run optimize-images`,
  UNLISTED: (p) => `img/original/${p.file}: in no gallery — add "${p.name}" to src/galleries.json, or delete the photo`,
  MISSING: (p) => `src/galleries.json lists "${p.name}", but there's no img/original/${p.file}`,
};

for (const photo of photoStates()) {
  if (photo.state !== "OK") errors.push(PHOTO_FIX[photo.state](photo));
}

// Each photo needs four files from optimize-images.mjs: <name>_small.{jpg,webp}
// (gallery) and <name>.{jpg,webp} (lightbox).
function renderGallery(name, dict, sourceName) {
  const photos = galleries[name];
  if (!photos) {
    errors.push(`${sourceName}: unknown gallery "${name}" (see src/galleries.json)`);
    return "";
  }
  return photos.map((photo) => {
    for (const f of [`${photo}_small.jpg`, `${photo}_small.webp`, `${photo}.jpg`, `${photo}.webp`]) {
      if (!existsSync(join(ROOT, "img", f))) errors.push(`img/${f} is missing — run npm run optimize-images`);
    }
    const alt = getNested(dict, `gallery.${photo}`);
    if (typeof alt !== "string") errors.push(`${sourceName}: missing translation "gallery.${photo}"`);
    if (!existsSync(join(ROOT, "img", `${photo}_small.jpg`))) return "";
    const { width, height } = jpegSize(`img/${photo}_small.jpg`);
    return `          <figure class="gallery-item">
            <button type="button" class="gallery-trigger" aria-haspopup="dialog">
              <picture>
                <source srcset="/img/${photo}_small.webp" type="image/webp">
                <img src="/img/${photo}_small.jpg" alt="${escapeHtml(alt ?? "")}" width="${width}" height="${height}" loading="lazy" decoding="async" data-full="/img/${photo}.jpg" data-full-webp="/img/${photo}.webp">
              </picture>
            </button>
          </figure>`;
  }).join("\n");
}

// --------------------------------------------------------------------------
// Rendering
// --------------------------------------------------------------------------

function render(source, sourceName, dict, perPage = {}) {
  let html = source.replace(/\{\{gallery:([a-z0-9_-]+)\}\}/g, (_m, name) => renderGallery(name, dict, sourceName));

  // Text content of every data-i18n="key" element (leaf elements only — no
  // nested tags inside a data-i18n target).
  html = html.replace(
    /(<([a-z0-9]+)\b[^>]*\bdata-i18n="([a-zA-Z0-9_.]+)"[^>]*>)([\s\S]*?)(<\/\2>)/g,
    (match, openTag, _tagName, key, _oldContent, closeTag) => {
      const value = getNested(dict, key);
      if (typeof value !== "string") {
        errors.push(`${sourceName}: missing translation "${key}"`);
        return match;
      }
      return openTag.replace(/\s+data-i18n="[^"]*"/, "") + escapeText(value) + closeTag;
    }
  );

  html = html.replace(/\{\{t:([a-zA-Z0-9_.]+)\}\}/g, (match, key) => {
    const value = getNested(dict, key);
    if (typeof value !== "string") {
      errors.push(`${sourceName}: missing translation "${key}"`);
      return match;
    }
    return escapeHtml(value);
  });

  html = html.replace(/\{\{site:([a-zA-Z0-9_.]+)\}\}/g, (match, key) => {
    const value = getNested(site, key);
    if (value == null || typeof value === "object") {
      errors.push(`${sourceName}: unknown site value "${key}" (see src/site.json)`);
      return match;
    }
    return escapeHtml(value);
  });

  // Computed values are inserted as-is: they are either plain text built
  // here or already-escaped markup.
  const values = { ...computed, ...perPage };
  html = html.replace(/\{\{([A-Z_]+)\}\}/g, (match, name) => {
    if (!(name in values)) {
      errors.push(`${sourceName}: unknown placeholder "${match}"`);
      return match;
    }
    return values[name];
  });

  return html;
}

function buildHreflangLinks() {
  const links = LANGS.map((l) => `  <link rel="alternate" hreflang="${l.code}" href="${SITE}/${l.path}">`);
  links.push(`  <link rel="alternate" hreflang="x-default" href="${SITE}/">`);
  return links.join("\n");
}

const GLOBE_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 0 20M12 2a15.3 15.3 0 0 0 0 20"/></svg>';

// Native language names (not flags — flags stand for countries, and Windows
// renders flag emojis as plain letters like "BR"). Each link declares its own
// language so screen readers pronounce it correctly.
function buildLangSwitcher(currentCode, languageLabel) {
  const current = LANGS.find((l) => l.code === currentCode);
  const items = LANGS.map((l) => {
    const attrs = l.code === currentCode ? ' aria-current="page" class="current"' : "";
    return `              <li><a href="/${l.path}" lang="${l.code}" hreflang="${l.code}"${attrs}>${l.label}</a></li>`;
  }).join("\n");

  return `        <li class="lang-switcher">
          <details>
            <summary>${GLOBE_ICON}<span class="sr-only">${escapeHtml(languageLabel)}: </span>${current.label}</summary>
            <ul>
${items}
            </ul>
          </details>
        </li>`;
}

function buildJsonLd(dict) {
  const data = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: site.legalName,
    alternateName: site.brandName,
    description: dict.meta.description,
    foundingDate: String(site.foundingYear),
    url: `${SITE}/`,
    logo: `${SITE}/img/icon-512.png`,
    image: `${SITE}/img/og-image.jpg`,
    telephone: site.phone.e164,
    email: site.email,
    address: {
      "@type": "PostalAddress",
      streetAddress: site.address.street,
      addressLocality: site.address.city,
      addressRegion: site.address.region,
      postalCode: site.address.postalCode,
      addressCountry: site.address.country,
    },
    contactPoint: {
      "@type": "ContactPoint",
      name: "WhatsApp",
      contactType: "customer service",
      telephone: site.whatsapp.e164,
      url: site.whatsapp.url,
    },
  };
  // "<" escaped so no value can ever close the <script> element early.
  const json = JSON.stringify(data, null, 2).replace(/</g, "\\u003c");
  return `  <script type="application/ld+json">\n${json.replace(/^/gm, "  ")}\n  </script>`;
}

// --------------------------------------------------------------------------
// sitemap.xml — lastmod only moves when a page's HTML actually changed, so
// search engines can trust it (it used to change on every build).
// --------------------------------------------------------------------------

function previousLastmods() {
  if (!existsSync(join(ROOT, "sitemap.xml"))) return {};
  const xml = read("sitemap.xml");
  return Object.fromEntries([...xml.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1], m[2]]));
}

function buildSitemap(lastmods) {
  const alternates = LANGS.map((l) => `      <xhtml:link rel="alternate" hreflang="${l.code}" href="${SITE}/${l.path}"/>`).join("\n");
  const xdefault = `      <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}/"/>`;
  const urls = LANGS.map(
    (l) => `  <url>
    <loc>${SITE}/${l.path}</loc>
    <lastmod>${lastmods[l.code]}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>${l.code === "pt-BR" ? "1.0" : "0.8"}</priority>
${alternates}
${xdefault}
  </url>`
  ).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;
}

// --------------------------------------------------------------------------
// llms.txt — a plain-text summary for AI assistants, generated from the same
// content as the pages so it can't drift out of date.
// --------------------------------------------------------------------------

const PRODUCTS = [
  ["agricola", "agricola.disleite"],
  ["agricola", "agricola.camisas"],
  ["industrial", "industrial.resinas"],
  ["industrial", "industrial.membranas"],
  ["fitas", "fitas"],
];

function productLines(dict, base) {
  return PRODUCTS.map(([section, key]) => {
    const p = getNested(dict, key);
    return `- [${p.title}](${base}#${section}): ${p.desc}`;
  }).join("\n");
}

function buildLlmsTxt() {
  const pt = dicts["pt-BR"];
  const en = dicts.en;
  const a = site.address;
  return `# ${site.brandName}

> ${pt.meta.og_description}

${pt.empresa.text}

## Produtos

${productLines(pt, `${SITE}/`)}

## Contato

- Email: ${site.email}
- Telefone: ${site.phone.display}
- WhatsApp: ${site.whatsapp.display} (${site.whatsapp.url})
- Endereço: ${site.legalName}, ${a.street}, CEP ${a.postalCode}, ${a.city}, ${a.region}, ${a.countryName}

## Idiomas / Languages

${LANGS.map((l) => `- [${l.label}](${SITE}/${l.path})`).join("\n")}

## English summary

> ${en.meta.og_description}

${en.empresa.text}

${productLines(en, `${SITE}/en/`)}
`;
}

// --------------------------------------------------------------------------
// Build
// --------------------------------------------------------------------------

const outputs = [];
const today = new Date().toISOString().slice(0, 10);
const prevLastmods = previousLastmods();
const lastmods = {};
const template = read("src/template.html");

for (const lang of LANGS) {
  const dict = dicts[lang.code];
  const langRoot = "/" + lang.path;
  const html = render(template, `src/template.html [${lang.code}]`, dict, {
    HTML_LANG: lang.code,
    CANONICAL_URL: `${SITE}${langRoot}`,
    OG_LOCALE: lang.ogLocale,
    LANG_ROOT: langRoot,
    HREFLANG_LINKS: buildHreflangLinks(),
    LANG_SWITCHER: buildLangSwitcher(lang.code, dict.ui.language),
    JSON_LD: buildJsonLd(dict),
  });
  const file = `${lang.path}index.html`;
  const unchanged = existsSync(join(ROOT, file)) && read(file) === html;
  lastmods[lang.code] = (unchanged && prevLastmods[`${SITE}/${lang.path}`]) || today;
  outputs.push({ file, content: html });
}

outputs.push({ file: "404.html", content: render(read("src/404.html"), "src/404.html", dicts["pt-BR"]) });
outputs.push({ file: "sitemap.xml", content: buildSitemap(lastmods) });
outputs.push({ file: "llms.txt", content: buildLlmsTxt() });

for (const { file, content } of outputs) {
  const leftover = content.match(/\{\{[^}]*\}\}|data-i18n=/);
  if (leftover) errors.push(`${file}: unreplaced "${leftover[0]}"`);
}

if (errors.length) {
  console.error(`Build failed:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}

if (LIST) {
  console.log(outputs.map((o) => o.file).join("\n"));
} else if (CHECK) {
  const stale = outputs.filter(({ file, content }) => !existsSync(join(ROOT, file)) || read(file) !== content);
  if (stale.length) {
    console.error(`Out of date — run \`node build.mjs\` and commit:\n  ${stale.map((o) => o.file).join("\n  ")}`);
    process.exit(1);
  }
  console.log("All generated files are up to date.");
} else {
  for (const { file, content } of outputs) {
    mkdirSync(dirname(join(ROOT, file)), { recursive: true });
    writeFileSync(join(ROOT, file), content);
    console.log(`built ${file}`);
  }
}
