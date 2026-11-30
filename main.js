/* ==========================================================================
   APS Filtros - Main JS
   Zero dependencies, vanilla ES6+
   ========================================================================== */

(function () {
  "use strict";

  // ==========================================================================
  // Element references
  // ==========================================================================

  const skipLink = document.querySelector(".skip-link");
  const siteHeader = document.getElementById("site-header");
  const mainEl = document.querySelector("main");
  const siteFooter = document.querySelector(".site-footer");
  const navToggle = document.getElementById("nav-toggle");
  const navMenu = document.getElementById("nav-menu");
  const backToTop = document.getElementById("back-to-top");

  const lightbox = document.getElementById("lightbox");
  const lightboxContent = lightbox ? lightbox.querySelector(".lightbox-content") : null;
  const lightboxClose = document.getElementById("lightbox-close");
  const lightboxPrev = document.getElementById("lightbox-prev");
  const lightboxNext = document.getElementById("lightbox-next");

  // Elements to remove from focus/tab order while the lightbox is open —
  // everything on the page except the lightbox itself.
  const backgroundRegions = [skipLink, siteHeader, mainEl, siteFooter].filter(Boolean);

  // ==========================================================================
  // Layers: mobile menu, language menu, lightbox
  // ==========================================================================
  //
  // Which of them are open lives in exactly one place, `openLayers`, and only
  // openLayer() / closeLayer() change it. The possible states:
  //
  //   none ──▶ menu ──▶ menu + lang      (on phones the language menu
  //     │                                 sits inside the mobile menu)
  //     ├──▶ lang
  //     └──▶ lightbox                    (modal: closes the others first)
  //
  // Escape always closes the top layer only, and closing a layer closes any
  // layer opened on top of it. Each layer's show()/hide() is the one place
  // that updates the DOM for it.

  const openLayers = [];

  function openLayer(layer) {
    if (openLayers.includes(layer)) return;
    if (layer.modal) closeAllLayers();
    openLayers.push(layer);
    layer.show();
    updateBackToTopState();
  }

  // restoreFocus: move focus back to the control that opened the layer, if
  // focus was inside the layer (otherwise it'd be left on something hidden).
  function closeLayer(layer, { restoreFocus = false } = {}) {
    const i = openLayers.indexOf(layer);
    if (i === -1) return;
    const closing = openLayers.splice(i).reverse();
    closing.forEach((l) => l.hide(restoreFocus && l === layer));
    updateBackToTopState();
  }

  function closeAllLayers() {
    if (openLayers.length) closeLayer(openLayers[0]);
  }

  const isModalOpen = () => openLayers.some((l) => l.modal);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openLayers.length) {
      closeLayer(openLayers[openLayers.length - 1], { restoreFocus: true });
    }
  });

  // ==========================================================================
  // Mobile Navigation
  // ==========================================================================

  if (navToggle && navMenu) {
    // aria-expanded and .open always change together, here and only here
    function setMenuOpen(isOpen) {
      navToggle.setAttribute("aria-expanded", String(isOpen));
      navMenu.classList.toggle("open", isOpen);
    }

    const menuLayer = {
      name: "menu",
      show: () => setMenuOpen(true),
      hide(restoreFocus) {
        const focusWasInMenu = navMenu.contains(document.activeElement);
        setMenuOpen(false);
        if (restoreFocus && focusWasInMenu) navToggle.focus();
      },
    };

    navToggle.addEventListener("click", () => {
      if (openLayers.includes(menuLayer)) closeLayer(menuLayer);
      else openLayer(menuLayer);
    });

    // Close menu when a link is clicked
    navMenu.addEventListener("click", (e) => {
      if (e.target.closest("a")) closeLayer(menuLayer);
    });

    // Widening the window past the hamburger breakpoint hides the toggle;
    // a menu left open would reappear on its own when it narrows again.
    const mobileNav = window.matchMedia("(max-width: 940px)");
    mobileNav.addEventListener("change", () => {
      if (!mobileNav.matches) closeLayer(menuLayer);
    });
  }

  // ==========================================================================
  // Language switcher (<details>) — close on outside click and Escape
  // ==========================================================================

  const langSwitcher = document.querySelector(".lang-switcher details");

  if (langSwitcher) {
    const langSummary = langSwitcher.querySelector("summary");

    const langLayer = {
      name: "lang",
      show: () => (langSwitcher.open = true),
      hide(restoreFocus) {
        const focusWasInside = langSwitcher.contains(document.activeElement);
        langSwitcher.open = false;
        if (restoreFocus && focusWasInside) langSummary.focus();
      },
    };

    // Opening and closing goes through openLayer()/closeLayer() only, not
    // the browser's own <details> toggling: its "toggle" event arrives a
    // moment later, by which time another click may already have changed
    // things, and it would reopen the menu on top of them.
    langSummary.addEventListener("click", (e) => {
      e.preventDefault();
      if (openLayers.includes(langLayer)) closeLayer(langLayer);
      else openLayer(langLayer);
    });

    // The browser can still open it by itself (find-in-page expands
    // <details>). Read the state as it is now, not as the event remembers.
    langSwitcher.addEventListener("toggle", () => {
      if (langSwitcher.open) openLayer(langLayer);
      else closeLayer(langLayer);
    });

    document.addEventListener("click", (e) => {
      if (!langSwitcher.contains(e.target)) closeLayer(langLayer);
    });
  }

  // ==========================================================================
  // Active nav link on scroll (IntersectionObserver — no forced layout reads)
  // ==========================================================================
  //
  //   scrolled to the top ────────┐
  //   sections crossing the band ─┼──▶ activeSectionId() ──▶ a.active
  //   scrolled to the bottom ─────┘
  //
  // One rule, one writer. The band is a thin strip ~40% down the viewport;
  // the section in it is the one being read. On a tall screen the first and
  // last sections can't always reach it (the hero and the footer are
  // short), so at the very top and bottom they win instead, and stop
  // winning as soon as you scroll away (the old one-way patch for the last
  // one didn't).

  const sections = Array.from(document.querySelectorAll(".section[id]"));
  const navLinks = document.querySelectorAll(".nav-menu a[href^='#']");

  if (sections.length && navLinks.length && "IntersectionObserver" in window) {
    const inBand = new Set();
    const firstSection = sections[0];
    const lastSection = sections[sections.length - 1];
    let activeId = null;

    function activeSectionId() {
      if (window.scrollY <= 2) return firstSection.id;
      if (lastSection.getBoundingClientRect().bottom <= window.innerHeight + 2) return lastSection.id;
      // Two sections can share the band at a boundary: take the lower one,
      // whose top has crossed it. None (between sections): keep the last one.
      const current = sections.filter((s) => inBand.has(s)).pop();
      return current ? current.id : activeId;
    }

    function updateActiveLink() {
      const id = activeSectionId();
      if (id === activeId) return;
      activeId = id;
      navLinks.forEach((link) => {
        link.classList.toggle("active", link.getAttribute("href") === "#" + id);
      });
    }

    const sectionObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) inBand.add(entry.target);
          else inBand.delete(entry.target);
        });
        updateActiveLink();
      },
      { rootMargin: "-40% 0px -55% 0px" }
    );

    sections.forEach((section) => sectionObserver.observe(section));

    // Only the top/bottom inputs need scroll events: scrollY plus one
    // getBoundingClientRect call on a single element.
    window.addEventListener("scroll", updateActiveLink, { passive: true });
    updateActiveLink();
  }

  // ==========================================================================
  // Back to Top Button
  // ==========================================================================

  function updateBackToTopState() {
    if (!backToTop) return;
    const isVisible = window.scrollY > 400;
    backToTop.classList.toggle("visible", isVisible);
    // Out of the tab order both when scrolled-out-of-view and while the
    // lightbox is open (it's part of the inert background then too).
    backToTop.inert = !isVisible || isModalOpen();
  }

  if (backToTop) {
    window.addEventListener("scroll", updateBackToTopState, { passive: true });
    updateBackToTopState();

    backToTop.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  // ==========================================================================
  // Lightbox
  // ==========================================================================
  //
  //            open                      fade-out done
  //   closed ────────▶ open ──close──▶ closing ────────▶ closed
  //                     ▲                 │
  //                     └──── open ───────┘   (reopened mid-fade)
  //
  // `phase` is the only record of where it is. Keys, swipes and backdrop
  // clicks act only in "open"; everything the page does around the lightbox
  // (inert background, scroll lock, focus) changes on the way into "open"
  // and the way out of it, never in between.

  if (lightbox && lightboxContent && lightboxClose && lightboxPrev && lightboxNext) {
    // Created here rather than in the markup: an <img> needs a non-empty src
    // to be valid HTML, and there's nothing to show until a photo is opened.
    // A <picture> lets the browser take the WebP (about half the size) and
    // fall back to the JPEG on its own.
    const lightboxPicture = document.createElement("picture");
    const lightboxWebp = document.createElement("source");
    lightboxWebp.type = "image/webp";
    const lightboxImg = document.createElement("img");
    lightboxPicture.append(lightboxWebp, lightboxImg);
    lightboxContent.appendChild(lightboxPicture);

    const lightboxCounter = lightbox.querySelector(".lightbox-counter");
    const counterTemplate = lightbox.getAttribute("data-counter") || "{n} / {total}";

    let phase = "closed"; // "closed" | "open" | "closing"
    let fadeOutTimer = null;
    let currentGallery = [];
    let currentIndex = 0;
    let lastFocusedTrigger = null;

    const hasMultiple = () => currentGallery.length > 1;

    // Each gallery photo is a real <button>, so it's reachable and
    // activatable by keyboard, not just by mouse click.
    const galleryTriggers = document.querySelectorAll(".gallery-trigger");

    galleryTriggers.forEach((trigger) => {
      trigger.addEventListener("click", () => {
        const img = trigger.querySelector("img");
        const gallery = trigger.closest(".gallery");
        const galleryImages = Array.from(gallery.querySelectorAll(".gallery-trigger img"));
        currentGallery = galleryImages;
        currentIndex = galleryImages.indexOf(img);
        lastFocusedTrigger = trigger;
        openLayer(lightboxLayer);
      });
    });

    function setBackgroundInert(isInert) {
      backgroundRegions.forEach((el) => {
        el.inert = isInert;
      });
    }

    // How long the CSS opacity transition takes (near 0 with reduced motion)
    function fadeDuration() {
      return parseFloat(getComputedStyle(lightbox).transitionDuration) * 1000 || 0;
    }

    const lightboxLayer = {
      name: "lightbox",
      modal: true,

      show() {
        clearTimeout(fadeOutTimer);
        phase = "open";
        updateLightboxImage();
        lightboxPrev.style.display = hasMultiple() ? "" : "none";
        lightboxNext.style.display = hasMultiple() ? "" : "none";
        lightbox.hidden = false;
        // Next frame, so the fade starts from transparent — unless it was
        // closed again within that frame.
        requestAnimationFrame(() => {
          if (phase === "open") lightbox.classList.add("is-open");
        });
        document.body.style.overflow = "hidden";
        setBackgroundInert(true);
        lightboxClose.focus();
      },

      hide() {
        phase = "closing";
        lightbox.classList.remove("is-open");
        document.body.style.overflow = "";
        setBackgroundInert(false);
        if (lastFocusedTrigger) {
          lastFocusedTrigger.focus();
          lastFocusedTrigger = null;
        }
        // Stay displayed until the fade-out has played, then really hide
        fadeOutTimer = setTimeout(() => {
          if (phase !== "closing") return;
          phase = "closed";
          lightbox.hidden = true;
          lightboxWebp.removeAttribute("srcset");
          lightboxImg.removeAttribute("src");
        }, fadeDuration());
      },
    };

    const closeLightbox = () => closeLayer(lightboxLayer);

    function showPrev() {
      currentIndex = (currentIndex - 1 + currentGallery.length) % currentGallery.length;
      updateLightboxImage();
    }

    function showNext() {
      currentIndex = (currentIndex + 1) % currentGallery.length;
      updateLightboxImage();
    }

    function updateLightboxImage() {
      const img = currentGallery[currentIndex];
      const webp = img.getAttribute("data-full-webp");
      if (webp) lightboxWebp.srcset = webp;
      else lightboxWebp.removeAttribute("srcset");
      lightboxImg.src = img.getAttribute("data-full") || img.src;
      lightboxImg.alt = img.alt;
      if (lightboxCounter) {
        lightboxCounter.textContent = hasMultiple()
          ? counterTemplate.replace("{n}", currentIndex + 1).replace("{total}", currentGallery.length)
          : "";
      }
    }

    lightboxClose.addEventListener("click", closeLightbox);
    lightboxPrev.addEventListener("click", showPrev);
    lightboxNext.addEventListener("click", showNext);

    // One record per pointer press: where it started and whether it turned
    // into a swipe. A click closes the lightbox only if the whole press was
    // a tap on the backdrop — a swipe that starts on the photo and ends on
    // the backdrop also produces a click there, and must not close it.
    let press = null;
    const isBackdrop = (el) => el === lightbox || el === lightboxContent;

    lightbox.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary) return;
      press = { x: e.clientX, onBackdrop: isBackdrop(e.target), touch: e.pointerType !== "mouse", swiped: false };
    });

    // Swipe left/right on touch screens. Ignored while pinch-zoomed, so
    // panning around a zoomed photo doesn't change it.
    lightbox.addEventListener("pointerup", (e) => {
      if (!press || !press.touch || phase !== "open") return;
      const dx = e.clientX - press.x;
      const zoomed = window.visualViewport && window.visualViewport.scale > 1.01;
      if (zoomed || Math.abs(dx) < 50 || !hasMultiple()) return;
      press.swiped = true;
      if (dx < 0) showNext();
      else showPrev();
    });

    lightbox.addEventListener("pointercancel", () => {
      press = null;
    });

    lightbox.addEventListener("click", (e) => {
      const p = press;
      press = null;
      if (phase !== "open" || !isBackdrop(e.target)) return;
      if (p && (p.swiped || !p.onBackdrop)) return;
      closeLightbox();
    });

    // Keyboard navigation (Escape is handled with the other layers above).
    // The inert background keeps Tab from moving focus INTO the rest of the
    // page, but it doesn't wrap focus back to the start when Tab is pressed
    // past the last lightbox control (it just runs out of focusable
    // elements) — that part still needs handling explicitly.
    document.addEventListener("keydown", (e) => {
      if (phase !== "open") return;

      switch (e.key) {
        case "ArrowLeft":
          showPrev();
          break;
        case "ArrowRight":
          showNext();
          break;
        case "Tab": {
          const focusable = hasMultiple() ? [lightboxClose, lightboxPrev, lightboxNext] : [lightboxClose];
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
          break;
        }
      }
    });
  }

  // ==========================================================================
  // Scroll Animations (fade-in on scroll)
  // ==========================================================================

  const animateElements = document.querySelectorAll(
    ".product-card, .gallery-item, .text-block, .contact-layout, .section-subtitle"
  );

  animateElements.forEach((el) => {
    el.classList.add("fade-in");
    if (el.classList.contains("gallery-item")) {
      const gallery = el.closest(".gallery");
      const items = Array.from(gallery.querySelectorAll(".gallery-item"));
      el.style.setProperty("--item-index", items.indexOf(el));
    }
  });

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Reveal everything immediately if the browser can't run the reveal
  // animation at all (no IntersectionObserver) or the user asked for
  // reduced motion — content must never depend on JS to become visible.
  if (!prefersReducedMotion && "IntersectionObserver" in window) {
    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("visible");
            revealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: "0px 0px -50px 0px" }
    );

    animateElements.forEach((el) => revealObserver.observe(el));
  } else {
    animateElements.forEach((el) => el.classList.add("visible"));
  }
})();
