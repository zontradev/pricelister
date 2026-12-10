/**
 * PRICELISTER OMNIVERSE INTERACTIVE CONTROLLER
 * Fixed Header Scroll Progress, Hover-Intent & Click Dropdowns,
 * Full-Screen Mobile Dialog, Sticky TOC Scroll-Spy & Filter,
 * FAQ Accordions, Copy Helpers, and GPU Minimal Reveals.
 */

(function () {
    'use strict';

    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function initHeaderEffects() {
        const header = document.getElementById('site-header');
        if (!header) return;
        const headerWrap = header.closest('.site-header-wrap');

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
        let lastMini = null;
        let lastDarkPhase = null;
        const heroEl = document.body.classList.contains('home-page')
            ? document.querySelector('.hero-brand-head')
            : null;

        const updateHeader = () => {
            ticking = false;
            const y = window.scrollY || window.pageYOffset || 0;
            const isScrolled = y > 10;
            const isMini = lastMini ? y > 14 : y > 28;

            if (isScrolled !== lastScrolled) {
                header.classList.toggle('is-scrolled', isScrolled);
                lastScrolled = isScrolled;
            }

            if (headerWrap && isMini !== lastMini) {
                headerWrap.classList.toggle('is-mini', isMini);
                lastMini = isMini;
            }

            if (heroEl) {
                const fadeDistance = Math.max(160, heroEl.offsetHeight - header.offsetHeight);
                const t = Math.min(1, Math.max(0, y / fadeDistance));
                const eased = t * t * (3 - 2 * t);

                header.style.setProperty('--header-eased', eased.toFixed(3));
                header.style.setProperty('--header-white-alpha', (0.84 * eased).toFixed(3));

                const br = Math.round(255 - (255 - 228) * eased);
                const bg = Math.round(255 - (255 - 228) * eased);
                const bb = Math.round(255 - (255 - 231) * eased);
                const ba = (0.1 + 0.72 * eased).toFixed(3);
                if (isMini && eased < 0.48) {
                    header.style.borderColor = 'rgba(255, 255, 255, 0.16)';
                } else if (isMini) {
                    header.style.borderColor = `rgba(17, 18, 22, ${(0.09 * eased).toFixed(3)})`;
                } else {
                    header.style.borderColor = 'transparent';
                    header.style.borderBottomColor = `rgba(${br}, ${bg}, ${bb}, ${ba})`;
                }

                const darkPhase = eased < 0.48;
                if (darkPhase !== lastDarkPhase) {
                    header.classList.toggle('header-dark-phase', darkPhase);
                    lastDarkPhase = darkPhase;
                }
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
        if (headerWrap) {
            window.requestAnimationFrame(() => headerWrap.classList.add('is-ready'));
        }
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
                try { closeBtn.focus({ preventScroll: true }); } catch (_) { closeBtn.focus(); }
            }
        }

        openBtn.addEventListener('click', () => setOpen(true));
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                setOpen(false);
                try { openBtn.focus({ preventScroll: true }); } catch (_) { }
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
                    if (entry.isIntersecting) setActive(entry.target.id);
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
                    if (li) li.style.display = (!q || text.includes(q)) ? '' : 'none';
                });
            });
        }
    }

    function initTabs() {
        const groups = document.querySelectorAll('[data-tab-group]');
        groups.forEach((group) => {
            const buttons = group.querySelectorAll('[data-tab-target]');
            const panels = group.querySelectorAll('[data-tab-panel]');
            if (!buttons.length || !panels.length) return;

            buttons.forEach((btn) => {
                btn.addEventListener('click', () => {
                    const target = btn.getAttribute('data-tab-target');
                    buttons.forEach((b) => {
                        const match = b === btn;
                        b.classList.toggle('active', match);
                        b.setAttribute('aria-selected', match ? 'true' : 'false');
                    });
                    panels.forEach((p) => {
                        p.classList.toggle('active', p.getAttribute('data-tab-panel') === target);
                    });
                });
            });
        });
    }

    function initMobileSkinStudio() {
        const frame = document.getElementById('mobile-skin-frame');
        const cards = document.querySelectorAll('[data-skin-id]');
        const modeBtns = document.querySelectorAll('[data-skin-mode]');
        const activeTitleEl = document.getElementById('mobile-skin-active-name');
        const activeTagEl = document.getElementById('mobile-skin-active-tag');
        if (!frame || !cards.length) return;

        const SKINS = {
            coal: {
                name: 'Dark Coal Matte',
                tag: '45% • Developer Choice',
                solidLight: '#22262B', onSolidLight: '#FFFFFF', containerLight: '#ECEEF1', contentLight: '#1E2226',
                solidDark: '#E6E8EB', onSolidDark: '#171A1D', containerDark: '#2C3138', contentDark: '#E2E5E9'
            },
            pharmacy: {
                name: 'Pharmacy Paste Green',
                tag: '12% • Professional',
                solidLight: '#2E7D5B', onSolidLight: '#FFFFFF', containerLight: '#E4F3EC', contentLight: '#2E7D5B',
                solidDark: '#2E7D5B', onSolidDark: '#FFFFFF', containerDark: '#1D352A', contentDark: '#81D4AC'
            },
            origin: {
                name: 'PriceLister Origin',
                tag: '11% • Classic Crimson',
                solidLight: '#C93B3B', onSolidLight: '#FFFFFF', containerLight: '#FCEAEA', contentLight: '#B83232',
                solidDark: '#C93B3B', onSolidDark: '#FFFFFF', containerDark: '#3B2022', contentDark: '#F29B9B'
            },
            teal: {
                name: 'Oceanic Teal',
                tag: '10% • Favorite Choice',
                solidLight: '#0F766E', onSolidLight: '#FFFFFF', containerLight: '#E2F5F2', contentLight: '#0F766E',
                solidDark: '#0F766E', onSolidDark: '#FFFFFF', containerDark: '#163532', contentDark: '#5EEAD4'
            },
            blue: {
                name: 'Electric Blue',
                tag: '8% • Tech & Gadgets',
                solidLight: '#1D63ED', onSolidLight: '#FFFFFF', containerLight: '#E6EEFE', contentLight: '#1A58D6',
                solidDark: '#1D63ED', onSolidDark: '#FFFFFF', containerDark: '#1B2B47', contentDark: '#78A9FF'
            },
            orange: {
                name: 'Glossy Orange',
                tag: '6% • Warm Retail',
                solidLight: '#E8611A', onSolidLight: '#FFFFFF', containerLight: '#FFEDE4', contentLight: '#D6510D',
                solidDark: '#E8611A', onSolidDark: '#FFFFFF', containerDark: '#3B2418', contentDark: '#FFA06B'
            },
            gold: {
                name: 'Commerce Gold',
                tag: '5% • High-Contrast',
                solidLight: '#F5B400', onSolidLight: '#1A1D21', containerLight: '#FEF6D8', contentLight: '#A66E00',
                solidDark: '#F5B400', onSolidDark: '#1A1D21', containerDark: '#382D12', contentDark: '#FFD54F'
            },
            plum: {
                name: 'Velvet Plum',
                tag: '3% • Boutique Studio',
                solidLight: '#6D28D9', onSolidLight: '#FFFFFF', containerLight: '#F1EAFF', contentLight: '#5B21B6',
                solidDark: '#6D28D9', onSolidDark: '#FFFFFF', containerDark: '#2A1D42', contentDark: '#C4B5FD'
            }
        };

        let currentId = 'coal';
        let isDark = false;

        function applySkin() {
            const s = SKINS[currentId] || SKINS.coal;
            frame.style.setProperty('--app-solid', isDark ? s.solidDark : s.solidLight);
            frame.style.setProperty('--app-on-solid', isDark ? s.onSolidDark : s.onSolidLight);
            frame.style.setProperty('--app-container', isDark ? s.containerDark : s.containerLight);
            frame.style.setProperty('--app-accent', isDark ? s.contentDark : s.contentLight);
            frame.style.setProperty('--app-surface', isDark ? '#121318' : '#F7F8FA');
            frame.style.setProperty('--app-card', isDark ? '#1B1D24' : '#FFFFFF');
            frame.style.setProperty('--app-ink', isDark ? '#F4F4F5' : '#111216');
            frame.style.setProperty('--app-muted', isDark ? '#A1A1AA' : '#64748B');
            frame.style.setProperty('--app-border', isDark ? 'rgba(255,255,255,0.1)' : '#E4E4E7');

            if (activeTitleEl) activeTitleEl.textContent = s.name;
            if (activeTagEl) activeTagEl.textContent = s.tag;
        }

        cards.forEach((card) => {
            card.addEventListener('click', () => {
                currentId = card.getAttribute('data-skin-id') || 'coal';
                cards.forEach((c) => c.classList.toggle('is-selected', c === card));
                applySkin();
            });
        });

        modeBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                isDark = btn.getAttribute('data-skin-mode') === 'dark';
                modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
                applySkin();
            });
        });

        applySkin();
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

    function initCopyrightYear() {
        document.querySelectorAll('.js-current-year').forEach((el) => {
            el.textContent = String(new Date().getFullYear());
        });
    }

    function initPlansAndMarketBuilder() {
        const planModeBtns = document.querySelectorAll('[data-plan-mode]');
        const planPanels = document.querySelectorAll('[data-plan-panel]');
        const billingBtns = document.querySelectorAll('[data-billing-cycle]');
        if (!planModeBtns.length && !billingBtns.length) return;

        let activeMode = (window.location.hash === '#market' || window.location.search.indexOf('mode=market') !== -1) ? 'market' : 'single';
        let billingCycle = 'monthly';
        let marketPkg = 'small';
        let marketPassSize = 5;

        const YEARLY_MULTIPLIER = 0.90;
        const PASS_SIZES = [5, 10, 15, 20, 25, 30, 50];
        const MARKET_PACKS = {
            small: {
                key: 'small',
                label: 'Small Business',
                badgeText: 'SMALL BUSINESS MARKET PASS',
                unitRetail: 9.99,
                membersPerStore: 5,
                recordsPerStore: 1000,
                barcodesPerStore: 500,
                storageGbPerStore: 10,
                monthlyBundle: {
                    5: 44.99,
                    10: 87.99,
                    15: 128.99,
                    20: 167.99,
                    25: 204.99,
                    30: 239.99,
                    50: 389.99
                }
            },
            large: {
                key: 'large',
                label: 'Large Business',
                badgeText: 'LARGE BUSINESS MARKET PASS',
                unitRetail: 39.99,
                membersPerStore: 20,
                recordsPerStore: 10000,
                barcodesPerStore: 10000,
                storageGbPerStore: 50,
                monthlyBundle: {
                    5: 179.99,
                    10: 349.99,
                    15: 509.99,
                    20: 663.99,
                    25: 809.99,
                    30: 959.99,
                    50: 1559.99
                }
            }
        };

        const SINGLE_NOTES = {
            monthly: {
                basic: 'Same low flat rate for 1 solo account',
                small: '1,000 flexible records/mo (e.g. 700 inv / 200 sku / 50+50 contacts)',
                large: '10,000 flexible records/mo • Barcodes separate (10k/mo)',
                max: '50+ Guaranteed • Adaptive up to ~90–120'
            },
            yearly: {
                basic: 'Billed $32.28/yr • Save 10% ($3.60/yr)',
                small: 'Billed $107.88/yr • Save 10% ($12.00/yr)',
                large: 'Billed $431.88/yr • Save 10% ($48.00/yr)',
                max: 'Billed $1,079.88/yr • Save 10% ($120.00/yr)'
            }
        };

        const fmtMoney = (n) => {
            const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
            return '$' + rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        };

        const fmtNum = (n) => n.toLocaleString('en-US');

        function renderPlanMode() {
            planModeBtns.forEach((btn) => {
                const match = btn.getAttribute('data-plan-mode') === activeMode;
                btn.classList.toggle('active', match);
                btn.setAttribute('aria-pressed', match ? 'true' : 'false');
            });
            planPanels.forEach((panel) => {
                panel.classList.toggle('active', panel.getAttribute('data-plan-panel') === activeMode);
            });
        }

        function renderSingleCards() {
            const isYearly = billingCycle === 'yearly';
            document.querySelectorAll('.pricing-amount[data-price-monthly]').forEach((el) => {
                const val = el.getAttribute(isYearly ? 'data-price-yearly' : 'data-price-monthly');
                if (val) el.textContent = val.startsWith('$') ? val : '$' + val;
            });
            document.querySelectorAll('[data-strike-for]').forEach((el) => {
                el.style.display = isYearly ? 'inline' : 'none';
            });
            Object.keys(SINGLE_NOTES.monthly).forEach((tierKey) => {
                const noteEl = document.querySelector(`[data-billing-note-for="${tierKey}"]`);
                if (noteEl) {
                    noteEl.textContent = SINGLE_NOTES[billingCycle][tierKey];
                }
            });
        }

        function computeMarketRate(packKey, size) {
            const cfg = MARKET_PACKS[packKey];
            const retailMo = Math.round((cfg.unitRetail * size + Number.EPSILON) * 100) / 100;
            const marketMo = cfg.monthlyBundle[size];
            const effectiveMo = billingCycle === 'yearly'
                ? Math.round((marketMo * YEARLY_MULTIPLIER + Number.EPSILON) * 100) / 100
                : marketMo;
            const annualBilled = Math.round((effectiveMo * 12 + Number.EPSILON) * 100) / 100;
            const monthlySaved = Math.max(0, retailMo - effectiveMo);
            const savePct = retailMo > 0 ? Math.round((monthlySaved / retailMo) * 100) : 0;
            return { cfg, size, retailMo, marketMo, effectiveMo, annualBilled, monthlySaved, savePct };
        }

        function renderMarketBuilder() {
            const isYearly = billingCycle === 'yearly';
            const data = computeMarketRate(marketPkg, marketPassSize);
            const { cfg, size, retailMo, effectiveMo, annualBilled, monthlySaved, savePct } = data;
            const perStoreRate = effectiveMo / size;

            document.querySelectorAll('[data-market-pkg]').forEach((btn) => {
                const match = btn.getAttribute('data-market-pkg') === marketPkg;
                btn.classList.toggle('active', match);
                btn.setAttribute('aria-pressed', match ? 'true' : 'false');
            });

            document.querySelectorAll('[data-pass-size]').forEach((pill) => {
                const match = Number(pill.getAttribute('data-pass-size')) === marketPassSize;
                pill.classList.toggle('active', match);
            });

            const selLabel = document.getElementById('market-selected-label');
            if (selLabel) selLabel.textContent = `${size} Store Passes Selected`;

            const badgeEl = document.getElementById('mq-pkg-badge');
            const saveBadgeEl = document.getElementById('mq-save-badge');
            const headEl = document.getElementById('mq-headline');
            const subEl = document.getElementById('mq-subline');
            const mathExprEl = document.getElementById('mq-math-expr');
            const mathDiscEl = document.getElementById('mq-math-discount');
            const priceEl = document.getElementById('mq-final-price');
            const periodEl = document.getElementById('mq-period-label');
            const strikeEl = document.getElementById('mq-retail-strike');
            const yearlyNoteEl = document.getElementById('mq-yearly-note');
            const kpiStoresEl = document.getElementById('mq-kpi-stores');
            const kpiMembersEl = document.getElementById('mq-kpi-members');
            const kpiQuotasEl = document.getElementById('mq-kpi-quotas');
            const kpiStorageEl = document.getElementById('mq-kpi-storage');
            const ctaEl = document.getElementById('mq-cta-mail');

            if (badgeEl) badgeEl.textContent = cfg.badgeText;
            if (saveBadgeEl) saveBadgeEl.textContent = `Save ${savePct}% vs Single-Store`;
            if (headEl) headEl.textContent = `${cfg.label} × ${size} Store Passes`;
            if (subEl) {
                subEl.textContent = `Provision ${size} isolated ${cfg.label} workspaces under unified Market Admin governance.`;
            }
            if (mathExprEl) {
                mathExprEl.textContent = `${fmtMoney(cfg.unitRetail)} × ${size} stores = ${fmtMoney(retailMo)}/mo`;
            }
            if (mathDiscEl) {
                mathDiscEl.textContent = `-${fmtMoney(monthlySaved)}/mo bundle`;
            }
            if (priceEl) {
                priceEl.textContent = fmtMoney(effectiveMo);
            }
            if (periodEl) {
                periodEl.textContent = isYearly ? '/mo (billed yearly)' : '/month';
            }
            if (strikeEl) {
                strikeEl.textContent = `${fmtMoney(retailMo)}/mo`;
            }
            if (yearlyNoteEl) {
                yearlyNoteEl.textContent = isYearly
                    ? `${fmtMoney(perStoreRate)}/store • Billed ${fmtMoney(annualBilled)}/yr (10% annual discount applied)`
                    : `${fmtMoney(perStoreRate)} per store/mo • Switch to Yearly to save 10%`;
            }

            if (kpiStoresEl) kpiStoresEl.textContent = `${size} Store Passes`;
            if (kpiMembersEl) {
                kpiMembersEl.textContent = `${fmtNum(size * cfg.membersPerStore)} Members Max`;
                const subLbl = kpiMembersEl.nextElementSibling;
                if (subLbl) subLbl.textContent = `${cfg.membersPerStore} seats per store workspace`;
            }
            if (kpiQuotasEl) {
                kpiQuotasEl.textContent = `${fmtNum(size * cfg.recordsPerStore)} Records / mo`;
                const subLbl = kpiQuotasEl.nextElementSibling;
                if (subLbl) subLbl.textContent = `${fmtNum(cfg.recordsPerStore)}/store (Inv, SKU, Contacts)`;
            }
            if (kpiStorageEl) {
                kpiStorageEl.textContent = `${fmtNum(size * cfg.barcodesPerStore)} Barcodes • ${fmtNum(size * cfg.storageGbPerStore)} GB`;
            }
            if (ctaEl) {
                const cycleText = isYearly ? 'Yearly' : 'Monthly';
                const subject = encodeURIComponent(`Market Plan Order - ${cfg.label} (${size} Stores, ${cycleText})`);
                const body = encodeURIComponent(
                    `Hello Price Lister Sales,\n\nI would like to set up a custom Market Plan:\n` +
                    `- Package Tier: ${cfg.label}\n` +
                    `- Store Pass Size: ${size} Stores\n` +
                    `- Billing Cycle: ${cycleText}\n` +
                    `- Quoted Price: ${fmtMoney(effectiveMo)}/month\n`
                );
                ctaEl.href = `mailto:support@pricelister.com?subject=${subject}&body=${body}`;
            }

            const matrixBody = document.getElementById('market-matrix-body');
            if (matrixBody) {
                matrixBody.innerHTML = PASS_SIZES.map((s) => {
                    const sm = computeMarketRate('small', s);
                    const lg = computeMarketRate('large', s);
                    const isRowActive = s === marketPassSize;
                    const rowBg = isRowActive ? 'background:#F4F4F5; font-weight:600;' : '';
                    return `<tr data-matrix-size="${s}" style="cursor:pointer; ${rowBg}">
                        <td><strong>${s} Stores</strong></td>
                        <td><span class="pricing-strike">${fmtMoney(sm.retailMo)}</span> &rarr; <strong>${fmtMoney(sm.effectiveMo)}/mo</strong></td>
                        <td><span class="pricing-strike">${fmtMoney(lg.retailMo)}</span> &rarr; <strong>${fmtMoney(lg.effectiveMo)}/mo</strong></td>
                        <td>${fmtNum(s * 5)} (Small) / ${fmtNum(s * 20)} (Large)</td>
                    </tr>`;
                }).join('');

                matrixBody.querySelectorAll('tr[data-matrix-size]').forEach((tr) => {
                    tr.addEventListener('click', () => {
                        marketPassSize = Number(tr.getAttribute('data-matrix-size')) || 5;
                        renderMarketBuilder();
                    });
                });
            }
        }

        function renderAllPricing() {
            billingBtns.forEach((btn) => {
                const match = btn.getAttribute('data-billing-cycle') === billingCycle;
                btn.classList.toggle('active', match);
                btn.setAttribute('aria-pressed', match ? 'true' : 'false');
            });
            renderPlanMode();
            renderSingleCards();
            renderMarketBuilder();
        }

        planModeBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                activeMode = btn.getAttribute('data-plan-mode') || 'single';
                renderPlanMode();
            });
        });

        billingBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                billingCycle = btn.getAttribute('data-billing-cycle') || 'monthly';
                renderAllPricing();
            });
        });

        document.querySelectorAll('[data-market-pkg]').forEach((btn) => {
            btn.addEventListener('click', () => {
                marketPkg = btn.getAttribute('data-market-pkg') || 'small';
                renderMarketBuilder();
            });
        });

        document.querySelectorAll('[data-pass-size]').forEach((pill) => {
            pill.addEventListener('click', () => {
                marketPassSize = Number(pill.getAttribute('data-pass-size')) || 5;
                renderMarketBuilder();
            });
        });

        document.querySelectorAll('[data-quick-preset]').forEach((chip) => {
            chip.addEventListener('click', () => {
                const raw = chip.getAttribute('data-quick-preset') || '';
                const parts = raw.split(':');
                if (parts.length === 2 && MARKET_PACKS[parts[0]]) {
                    marketPkg = parts[0];
                    marketPassSize = Number(parts[1]) || 5;
                    activeMode = 'market';
                    renderAllPricing();
                }
            });
        });

        document.querySelectorAll('[data-jump-market]').forEach((btn) => {
            btn.addEventListener('click', () => {
                activeMode = 'market';
                renderPlanMode();
                const sec = document.getElementById('plans-builder') || document.getElementById('main-content');
                if (sec) sec.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
            });
        });

        renderAllPricing();
    }

    document.addEventListener('DOMContentLoaded', () => {
        initHeaderEffects();
        initDropdowns();
        initMobileDrawer();
        initTabs();
        initMobileSkinStudio();
        initPlansAndMarketBuilder();
        initScrollReveal();
        initDocScrollSpyAndFilter();
        initFaqAccordions();
        initCopyrightYear();
    });
})();
