/**
 * PRICELISTER ECOSYSTEM INTERACTIVE CONTROLLER (pricelister-one.vercel.app)
 * Zero-Jump Fixed Header, rAF GPU Scroll Progress, Hover-Intent & Click Dropdowns,
 * Hardware-Accelerated Mobile Drawer, Topology Inspector, Tabs, TOC Scroll-Spy,
 * FAQ Accordions, Copy-to-Clipboard, and Smooth Minimal Scroll Reveal.
 */

(function () {
    'use strict';

    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function initHeaderEffects() {
        const header = document.getElementById('site-header');
        if (!header) return;

        // Mount GPU-composited 2px scroll reading progress hairline inside header
        let progressBar = header.querySelector('.header-scroll-bar');
        if (!progressBar) {
            const track = document.createElement('div');
            track.className = 'header-scroll-track';
            track.setAttribute('aria-hidden', 'true');
            progressBar = document.createElement('div');
            progressBar.className = 'header-scroll-bar';
            track.appendChild(progressBar);
            header.appendChild(track);
        }

        let ticking = false;
        let lastScrolled = null;

        const updateHeader = () => {
            ticking = false;
            const y = window.scrollY || window.pageYOffset || 0;
            const isScrolled = y > 10;

            if (isScrolled !== lastScrolled) {
                header.classList.toggle('is-scrolled', isScrolled);
                lastScrolled = isScrolled;
            }

            const docHeight = document.documentElement.scrollHeight - window.innerHeight;
            const ratio = docHeight > 0 ? Math.min(1, Math.max(0, y / docHeight)) : 0;
            progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
        };

        const requestUpdate = () => {
            if (!ticking) {
                ticking = true;
                window.requestAnimationFrame(updateHeader);
            }
        };

        updateHeader();
        window.addEventListener('scroll', requestUpdate, { passive: true });
        window.addEventListener('resize', requestUpdate, { passive: true });
    }

    function initDropdowns() {
        const dropdowns = document.querySelectorAll('.nav-dropdown');
        if (!dropdowns.length) return;

        const closeTimers = new WeakMap();

        function setDropdownState(dd, open) {
            const existingTimer = closeTimers.get(dd);
            if (existingTimer) {
                clearTimeout(existingTimer);
                closeTimers.delete(dd);
            }
            dd.classList.toggle('open', open);
            const btn = dd.querySelector('.nav-dropdown-trigger');
            if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        }

        function closeAll(except) {
            dropdowns.forEach((dd) => {
                if (dd !== except) setDropdownState(dd, false);
            });
        }

        dropdowns.forEach((dd) => {
            const btn = dd.querySelector('.nav-dropdown-trigger');
            if (!btn) return;

            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const isOpen = dd.classList.contains('open');
                closeAll(dd);
                setDropdownState(dd, !isOpen);
            });

            // Smooth hover-intent on pointer devices (avoids flicker across button-to-panel gap)
            dd.addEventListener('pointerenter', (e) => {
                if (e.pointerType !== 'mouse') return;
                closeAll(dd);
                setDropdownState(dd, true);
            });

            dd.addEventListener('pointerleave', (e) => {
                if (e.pointerType !== 'mouse') return;
                const timer = setTimeout(() => setDropdownState(dd, false), 140);
                closeTimers.set(dd, timer);
            });
        });

        document.addEventListener('click', () => closeAll(null));
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeAll(null);
        });
    }

    function initMobileDrawer() {
        const openBtn = document.getElementById('mobile-menu-open');
        const closeBtn = document.getElementById('mobile-menu-close');
        const drawer = document.getElementById('mobile-drawer');
        const backdrop = document.getElementById('mobile-drawer-backdrop');
        if (!openBtn || !drawer || !backdrop) return;

        function setOpen(state) {
            drawer.classList.toggle('open', state);
            backdrop.classList.toggle('open', state);
            drawer.setAttribute('aria-hidden', state ? 'false' : 'true');
            openBtn.setAttribute('aria-expanded', state ? 'true' : 'false');
            document.body.style.overflow = state ? 'hidden' : '';

            if (state && closeBtn) {
                try {
                    closeBtn.focus({ preventScroll: true });
                } catch (_) {
                    closeBtn.focus();
                }
            }
        }

        openBtn.addEventListener('click', () => setOpen(true));
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                setOpen(false);
                try { openBtn.focus({ preventScroll: true }); } catch (_) {}
            });
        }
        backdrop.addEventListener('click', () => setOpen(false));

        drawer.querySelectorAll('a').forEach((a) => {
            a.addEventListener('click', () => setOpen(false));
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && drawer.classList.contains('open')) {
                setOpen(false);
                try { openBtn.focus({ preventScroll: true }); } catch (_) { openBtn.focus(); }
            }
        });
    }

    function initTabs() {
        const tabContainers = document.querySelectorAll('[data-tab-group]');
        tabContainers.forEach((group) => {
            const buttons = group.querySelectorAll('[data-tab-target]');
            const panels = group.querySelectorAll('[data-tab-panel]');
            if (!buttons.length || !panels.length) return;

            buttons.forEach((btn) => {
                btn.addEventListener('click', () => {
                    const target = btn.getAttribute('data-tab-target');
                    buttons.forEach((b) => {
                        const isMatch = b === btn;
                        b.classList.toggle('active', isMatch);
                        b.setAttribute('aria-selected', isMatch ? 'true' : 'false');
                    });
                    panels.forEach((p) => {
                        p.classList.toggle('active', p.getAttribute('data-tab-panel') === target);
                    });
                });
            });
        });
    }

    function initTopologyInspector() {
        const nodes = document.querySelectorAll('[data-topo-node]');
        const inspector = document.querySelector('.topology-inspector');
        const titleEl = document.getElementById('topo-inspector-title');
        const badgeEl = document.getElementById('topo-inspector-badge');
        const descEl = document.getElementById('topo-inspector-desc');
        const specEl = document.getElementById('topo-inspector-spec');
        const linkEl = document.getElementById('topo-inspector-link');
        if (!nodes.length || !titleEl || !descEl) return;

        const NODE_DATA = {
            android: {
                title: 'PriceLister Android App',
                badge: 'Mobile • Available',
                badgeClass: 'status-badge badge-sage',
                desc: 'Fast, offline-capable mobile commerce app with instant camera barcode & QR scanning, 4-tier catalog pricing, customer & B2B invoicing, automated sales digests, and seamless cloud synchronization.',
                spec: 'Android 8.0+ • Google Sign-In • Offline-First + Cloud Sync',
                href: 'guide.html',
                linkText: 'Read Android Guide →'
            },
            console: {
                title: 'Web SaaS Console (pricelister.co)',
                badge: 'SaaS • Live',
                badgeClass: 'status-badge badge-sage',
                desc: 'High-density browser workstation featuring Relational Catalog Insights, Calculative Business Analytics, 300-row Bulk Catalog Grid, Automation Rules, Finance & EMI Ledger, Supplier Intelligence, and Public WhatsApp Storefront.',
                spec: 'pricelister.co • Role-Based Access • Red PDF Designer • Installable Web App',
                href: 'consoleguide.html',
                linkText: 'Read Console Guide →'
            },
            desktop: {
                title: 'Desktop Workstation (Win / macOS / Linux)',
                badge: 'Multi-Year Roadmap • Pre-Release',
                badgeClass: 'status-badge badge-amber',
                desc: 'Dedicated counter and warehouse terminal engineered for direct 80mm & 58mm thermal receipt printers, hardware barcode scanners, keyboard-first POS checkout, and resilient offline continuity.',
                spec: 'Windows • macOS • Linux • Hardware Print Bridge',
                href: 'desktopguide.html',
                linkText: 'Explore Desktop Guide →'
            },
            ios: {
                title: 'iOS Companion (Apple Ecosystem)',
                badge: 'Planned • Multi-Year Horizon',
                badgeClass: 'status-badge badge-neutral',
                desc: 'Upcoming native iPhone & iPad client connecting seamlessly to your existing Google-authenticated commercial workspace with full cross-platform catalog and billing continuity.',
                spec: 'iOS / iPadOS • Unified Ecosystem • AirPrint & Mobile POS',
                href: 'security.html#isolation',
                linkText: 'Explore Ecosystem Security →'
            }
        };

        let swapTimer = null;

        nodes.forEach((node) => {
            node.addEventListener('click', () => {
                const key = node.getAttribute('data-topo-node');
                const info = NODE_DATA[key];
                if (!info) return;

                nodes.forEach((n) => n.classList.toggle('is-selected', n === node));

                const applyContent = () => {
                    titleEl.textContent = info.title;
                    if (badgeEl) {
                        badgeEl.textContent = info.badge;
                        badgeEl.className = info.badgeClass;
                    }
                    descEl.textContent = info.desc;
                    if (specEl) specEl.textContent = info.spec;
                    if (linkEl) {
                        linkEl.href = info.href;
                        linkEl.textContent = info.linkText;
                    }
                    if (inspector) inspector.classList.remove('is-swapping');
                };

                if (inspector && !prefersReducedMotion) {
                    if (swapTimer) clearTimeout(swapTimer);
                    inspector.classList.add('is-swapping');
                    swapTimer = setTimeout(applyContent, 95);
                } else {
                    applyContent();
                }
            });
        });
    }

    function initScrollReveal() {
        const els = document.querySelectorAll('.reveal');
        if (!els.length) return;

        if (prefersReducedMotion || !('IntersectionObserver' in window)) {
            els.forEach((el) => el.classList.add('is-visible'));
            return;
        }

        const observer = new IntersectionObserver((entries, obs) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    obs.unobserve(entry.target);
                }
            });
        }, { threshold: 0.04, rootMargin: '0px 0px -10px 0px' });

        els.forEach((el) => observer.observe(el));
    }

    function initDocScrollSpyAndFilter() {
        const tocLinks = document.querySelectorAll('.toc-link[href^="#"]');
        const sections = Array.from(document.querySelectorAll('.doc-section-card[id]'));
        const filterInput = document.getElementById('toc-filter-input');

        if (tocLinks.length && sections.length && 'IntersectionObserver' in window) {
            const setActive = (id) => {
                tocLinks.forEach((link) => {
                    link.classList.toggle('active', link.getAttribute('href') === '#' + id);
                });
            };

            const spy = new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        setActive(entry.target.id);
                    }
                });
            }, { rootMargin: '-18% 0px -70% 0px', threshold: 0 });

            sections.forEach((sec) => spy.observe(sec));
        }

        if (filterInput) {
            filterInput.addEventListener('input', () => {
                const q = filterInput.value.trim().toLowerCase();
                tocLinks.forEach((link) => {
                    const text = link.textContent.toLowerCase();
                    const li = link.closest('li');
                    if (li) {
                        li.style.display = (!q || text.includes(q)) ? '' : 'none';
                    }
                });
            });
        }
    }

    function initFaqAccordions() {
        const triggers = document.querySelectorAll('.faq-trigger');
        triggers.forEach((btn) => {
            btn.addEventListener('click', () => {
                const item = btn.closest('.faq-item');
                if (!item) return;
                const isOpen = item.classList.contains('open');
                item.classList.toggle('open', !isOpen);
                btn.setAttribute('aria-expanded', !isOpen ? 'true' : 'false');
            });
        });
    }

    function initCopyButtons() {
        const buttons = document.querySelectorAll('[data-copy-target], [data-copy-text]');
        buttons.forEach((btn) => {
            btn.addEventListener('click', async () => {
                let text = btn.getAttribute('data-copy-text') || '';
                const targetSel = btn.getAttribute('data-copy-target');
                if (!text && targetSel) {
                    const targetEl = document.querySelector(targetSel);
                    if (targetEl) text = targetEl.textContent || '';
                }
                if (!text) return;

                const original = btn.textContent;
                try {
                    await navigator.clipboard.writeText(text.trim());
                    btn.textContent = 'Copied';
                } catch (_err) {
                    const ta = document.createElement('textarea');
                    ta.value = text.trim();
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    try { document.execCommand('copy'); btn.textContent = 'Copied'; } catch (e) {}
                    document.body.removeChild(ta);
                }
                setTimeout(() => { btn.textContent = original; }, 1600);
            });
        });
    }

    function initCopyrightYear() {
        document.querySelectorAll('.js-current-year').forEach((el) => {
            el.textContent = String(new Date().getFullYear());
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        initHeaderEffects();
        initDropdowns();
        initMobileDrawer();
        initTabs();
        initTopologyInspector();
        initScrollReveal();
        initDocScrollSpyAndFilter();
        initFaqAccordions();
        initCopyButtons();
        initCopyrightYear();
    });
})();
