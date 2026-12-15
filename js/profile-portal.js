/**
 * Price Lister Unified Profile & Subscription Portal
 * - Header Account button navigates directly to full-screen profile.html
 * - Full-screen profile.html renders Firebase Auth, Live Subscription Plan & Quotas,
 *   Community Profile settings, and the Web Console Portal link button.
 */
(function () {
    'use strict';

    const FIREBASE_CONFIG = {
        apiKey: 'AIzaSyCOOTpA3z0x1hnpWuGx5r8YJneS9LlquW4',
        authDomain: 'pricelister-service.firebaseapp.com',
        projectId: 'pricelister-service',
        storageBucket: 'pricelister-service.firebasestorage.app',
        messagingSenderId: '761541292596',
        appId: '1:761541292596:web:18f807948f5a057713d061',
        measurementId: 'G-7SQ9KE8V4Q'
    };

    const MAIN_SB_URL = 'https://chewglmfaggzmlguglpg.supabase.co';
    const MAIN_SB_KEY = 'sb_publishable_TRH_eIv-Pv4IUVUJ0-mRLg_uxOc7z5R';

    const COMM_SB_URL = 'https://awnceblflvzvztgrnoxf.supabase.co';
    const COMM_SB_KEY = 'sb_publishable_PRUzyIlwxPiq4kHLmUQQeQ_AaPfJLyt';

    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            if (document.querySelector(`script[src="${src}"]`)) return resolve();
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.onload = resolve;
            s.onerror = () => reject(new Error(`Failed to load ${src}`));
            document.head.appendChild(s);
        });
    }

    async function ensureSdks() {
        if (!window.firebase) {
            await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
            await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js');
        }
        if (!window.supabase || !window.supabase.createClient) {
            await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js');
        }
    }

    const portalState = {
        fbAuth: null,
        mainSb: null,
        commSb: null,
        user: null,
        workerId: null,
        subData: null,
        subError: null,
        commMember: null
    };

    function buildClients() {
        const fbApp = window.firebase.apps.length ? window.firebase.app() : window.firebase.initializeApp(FIREBASE_CONFIG);
        portalState.fbAuth = fbApp.auth();

        const tokenProvider = async () => {
            const u = portalState.fbAuth.currentUser;
            return u ? await u.getIdToken(false) : null;
        };

        portalState.mainSb = window.supabase.createClient(MAIN_SB_URL, MAIN_SB_KEY, { accessToken: tokenProvider });
        portalState.commSb = window.supabase.createClient(COMM_SB_URL, COMM_SB_KEY, { accessToken: tokenProvider });
    }

    const PILL_CACHE_KEY = 'pl_account_pill_cache_v1';

    function injectHeaderButton() {
        const ctaGroup = document.querySelector('.header-cta-group');
        const mobileBtn = document.getElementById('mobile-menu-open');
        if (ctaGroup && !document.getElementById('pl-profile-btn')) {
            let cached = null;
            try { cached = JSON.parse(localStorage.getItem(PILL_CACHE_KEY) || 'null'); } catch (_) {}
            const link = document.createElement('a');
            link.href = 'profile.html';
            link.id = 'pl-profile-btn';
            link.className = 'pl-profile-trigger';
            link.style.textDecoration = 'none';
            const initLabel = cached?.label || 'Account';
            const initAvatar = cached?.photoURL
                ? `<img src="${esc(cached.photoURL)}" alt="">`
                : esc(cached?.initial || 'U');
            link.innerHTML = `<span class="pl-profile-avatar" id="pl-avatar-slot">${initAvatar}</span><span class="pl-profile-label" id="pl-label-slot">${esc(initLabel)}</span>`;
            if (mobileBtn) ctaGroup.insertBefore(link, mobileBtn);
            else ctaGroup.appendChild(link);
        }
    }

    function updateHeaderButton() {
        const avatar = document.getElementById('pl-avatar-slot');
        const label = document.getElementById('pl-label-slot');
        if (!avatar || !label) return;
        const u = portalState.user;
        if (u && !u.isAnonymous) {
            const full = u.displayName || (u.email ? u.email.split('@')[0] : 'Account');
            const shortName = full.length > 14 ? full.slice(0, 14) + '…' : full;
            const initial = full.slice(0, 1).toUpperCase();
            if (label.textContent !== shortName) label.textContent = shortName;
            if (u.photoURL) {
                const existingImg = avatar.querySelector('img');
                if (!existingImg || existingImg.getAttribute('src') !== u.photoURL) {
                    avatar.innerHTML = `<img src="${esc(u.photoURL)}" alt="">`;
                }
            } else {
                avatar.textContent = initial;
            }
            try { localStorage.setItem(PILL_CACHE_KEY, JSON.stringify({ label: shortName, initial, photoURL: u.photoURL || '' })); } catch (_) {}
        } else {
            label.textContent = 'Account';
            avatar.textContent = 'U';
            try { localStorage.removeItem(PILL_CACHE_KEY); } catch (_) {}
        }
    }

    async function loadAccountData() {
        if (!portalState.user) return;
        const root = document.getElementById('pl-profile-page-root');
        if (root && !portalState.subData) {
            root.innerHTML = `
                <div class="pl-portal-card" style="padding:22px;">
                    <div class="pl-skel-line" style="height:22px;width:40%;"></div>
                    <div class="pl-skel-line" style="width:28%;"></div>
                </div>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px;margin-top:18px;">
                    <div class="pl-portal-card" style="padding:20px;">
                        <div class="pl-skel-line" style="height:18px;width:50%;"></div>
                        <div class="pl-skel-line" style="width:85%;"></div>
                        <div class="pl-skel-line" style="width:70%;"></div>
                    </div>
                    <div class="pl-portal-card" style="padding:20px;">
                        <div class="pl-skel-line" style="height:18px;width:45%;"></div>
                        <div class="pl-skel-line" style="width:90%;"></div>
                        <div class="pl-skel-line" style="width:65%;"></div>
                    </div>
                </div>
            `;
        }
        portalState.subError = null;
        try {
            const [{ data: sub, error: sErr }, { data: userRow }, { data: comm }] = await Promise.all([
                portalState.mainSb.rpc('rpc_get_subscription_overview', { p_platform: 'mobile' }),
                portalState.mainSb.from('users').select('worker_id').eq('uid', portalState.user.uid).maybeSingle(),
                portalState.commSb.rpc('rpc_ensure_community_member', {
                    p_display_name: portalState.user.displayName || null,
                    p_avatar_url: portalState.user.photoURL || null
                })
            ]);
            if (sErr) portalState.subError = sErr.message;
            else portalState.subData = sub;
            portalState.workerId = userRow?.worker_id || null;
            if (comm?.member) portalState.commMember = comm.member;
        } catch (err) {
            portalState.subError = err?.message || 'Unable to fetch subscription overview.';
        }
    }

    function fmtLimit(ent) {
        if (!ent) return '—';
        const v = ent.value || {};
        const used = ent.used ?? 0;
        if (!v.enabled) return 'Disabled';
        if (v.unlimited) return `${used} / Unlimited`;
        if (v.limit == null) return `${used} / —`;
        if (v.unit === 'bytes') {
            const mb = (n) => (Number(n || 0) / (1024 * 1024)).toFixed(1) + ' MB';
            return `${mb(used)} / ${mb(v.limit)}`;
        }
        return `${used} / ${v.limit}`;
    }

    function renderFullProfilePage() {
        const root = document.getElementById('pl-profile-page-root');
        if (!root) return;
        const u = portalState.user;

        if (!u || u.isAnonymous) {
            root.innerHTML = `
                <div class="pl-portal-card" style="max-width:520px;margin:24px auto;padding:26px;">
                    <h1 style="margin:0 0 6px;font-size:1.6rem;font-weight:800;">Account &amp; Profile</h1>
                    <p style="margin:0 0 18px;color:var(--ink-secondary);font-size:0.94rem;">
                        Sign in with your Price Lister Firebase account to access your live subscription plan, usage quotas, community profile, and the Web Console portal.
                    </p>
                    <button type="button" id="pl-google-login" class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:14px;">Continue with Google</button>
                    <div class="pl-field-group">
                        <label for="pl-login-email">Email</label>
                        <input id="pl-login-email" type="email" placeholder="you@store.com">
                    </div>
                    <div class="pl-field-group">
                        <label for="pl-login-pass">Password</label>
                        <input id="pl-login-pass" type="password" placeholder="Password">
                    </div>
                    <div style="display:flex;gap:10px;margin-top:8px;">
                        <button type="button" id="pl-email-login" class="btn btn-primary" style="flex:1;justify-content:center;">Sign In</button>
                        <button type="button" id="pl-email-reg" class="btn btn-glass" style="flex:1;justify-content:center;">Register</button>
                    </div>
                    <div id="pl-auth-err" style="margin-top:10px;color:var(--brand-crimson);font-size:0.84rem;font-weight:600;"></div>
                    <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border-hairline);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
                        <span style="font-size:0.85rem;color:var(--ink-muted);">Web SaaS Portal</span>
                        <a href="https://pricelister.co" target="_blank" rel="noopener noreferrer" class="btn btn-glass">Open Web Console (pricelister.co)</a>
                    </div>
                </div>
            `;

            const showErr = (m) => { const e = document.getElementById('pl-auth-err'); if (e) e.textContent = m; };
            document.getElementById('pl-google-login').addEventListener('click', async () => {
                try { await portalState.fbAuth.signInWithPopup(new window.firebase.auth.GoogleAuthProvider()); }
                catch (e) { showErr(e.message); }
            });
            document.getElementById('pl-email-login').addEventListener('click', async () => {
                try {
                    await portalState.fbAuth.signInWithEmailAndPassword(
                        document.getElementById('pl-login-email').value.trim(),
                        document.getElementById('pl-login-pass').value
                    );
                } catch (e) { showErr(e.message); }
            });
            document.getElementById('pl-email-reg').addEventListener('click', async () => {
                try {
                    await portalState.fbAuth.createUserWithEmailAndPassword(
                        document.getElementById('pl-login-email').value.trim(),
                        document.getElementById('pl-login-pass').value
                    );
                } catch (e) { showErr(e.message); }
            });
            return;
        }

        const s = portalState.subData;
        const ents = s?.entitlements || [];
        const findEnt = (k) => ents.find((e) => e.key === k);
        const m = portalState.commMember;

        root.innerHTML = `
            <div class="pl-portal-card" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;padding:22px;">
                <div style="display:flex;align-items:center;gap:14px;">
                    <span class="pl-profile-avatar" style="width:52px;height:52px;font-size:1.2rem;">
                        ${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="">` : esc((u.displayName || u.email || 'U').slice(0, 1).toUpperCase())}
                    </span>
                    <div>
                        <h1 style="margin:0;font-size:1.45rem;font-weight:800;">${esc(u.displayName || m?.display_name || 'Price Lister User')}</h1>
                        <div style="font-size:0.88rem;color:var(--ink-muted);">${esc(u.email || '')}</div>
                        <div style="font-family:var(--font-mono);font-size:0.75rem;color:var(--ink-muted);margin-top:2px;">Worker ID: ${esc(portalState.workerId || 'Pending Sync')}</div>
                    </div>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
                    <a href="https://pricelister.co" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-pill">
                        <span>Open Web Console Portal</span>
                    </a>
                    <button type="button" id="pl-signout-btn" class="btn btn-glass">Sign Out</button>
                </div>
            </div>

            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px;margin-top:18px;">
                <div class="pl-portal-card" style="padding:20px;">
                    <div style="margin-bottom:10px;">
                        <div style="font-size:0.78rem;color:var(--ink-muted);text-transform:uppercase;font-weight:700;">Active Subscription Plan</div>
                        <div style="font-size:1.45rem;font-weight:800;">${esc(s?.displayName || 'Loading...')}</div>
                    </div>
                    <div style="font-size:0.86rem;color:var(--ink-secondary);margin-bottom:8px;">
                        Status: <strong>${esc(s?.subscriptionStatus || (portalState.subError ? 'Unavailable' : 'Checking...'))}</strong>
                        ${s?.billingProvider && s.billingProvider !== 'free_default' ? ` • Purchased via: <strong>${esc(s.billingProvider)}</strong>` : ''}
                        ${s?.billingPeriodEnd ? ` • Renews: ${esc(new Date(s.billingPeriodEnd).toLocaleDateString())}` : ''}
                    </div>
                    ${portalState.subError ? `<p style="color:var(--brand-crimson);font-size:0.84rem;">${esc(portalState.subError)}</p>` : ''}
                    <div class="pl-quota-grid">
                        <div class="pl-quota-item"><strong>Products</strong><span class="pl-quota-val">${esc(fmtLimit(findEnt('products.max_count')))}</span></div>
                        <div class="pl-quota-item"><strong>Invoices</strong><span class="pl-quota-val">${esc(fmtLimit(findEnt('invoices.max_count')))}</span></div>
                        <div class="pl-quota-item"><strong>Members</strong><span class="pl-quota-val">${esc(fmtLimit(findEnt('members.max_count')))}</span></div>
                        <div class="pl-quota-item"><strong>Storage</strong><span class="pl-quota-val">${esc(fmtLimit(findEnt('storage.max_bytes')))}</span></div>
                    </div>
                    <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:10px;">
                        <a href="subscription.html" class="btn btn-primary">Compare &amp; Upgrade Plans</a>
                        <a href="https://pricelister.co" target="_blank" rel="noopener noreferrer" class="btn btn-glass">Launch pricelister.co</a>
                    </div>
                </div>

                <div class="pl-portal-card" style="padding:20px;">
                    <h2 style="margin:0 0 6px;font-size:1.15rem;font-weight:800;">Community Profile</h2>
                    <p style="margin:0 0 12px;font-size:0.85rem;color:var(--ink-muted);">
                        ${m ? `Role: <strong>${esc(m.role)}</strong> • Status: <strong>${esc(m.membership_status)}</strong>` : 'Syncing community membership...'}
                    </p>
                    ${m ? `
                    <form id="pl-profile-form">
                        <div class="pl-field-group">
                            <label for="pl-prof-name">Display Name</label>
                            <input id="pl-prof-name" type="text" maxlength="80" value="${esc(m.display_name || '')}">
                        </div>
                        <div class="pl-field-group">
                            <label for="pl-prof-bio">Bio</label>
                            <textarea id="pl-prof-bio" maxlength="300" rows="3">${esc(m.bio || '')}</textarea>
                        </div>
                        <label style="display:flex;align-items:center;gap:8px;font-size:0.85rem;margin-bottom:12px;">
                            <input id="pl-prof-public" type="checkbox" ${m.is_public_profile ? 'checked' : ''}>
                            Show my profile in the Community Member Directory
                        </label>
                        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                            <button type="submit" class="btn btn-primary">Save Profile</button>
                            <a href="community.html" class="btn btn-glass">Open Community</a>
                            <span id="pl-prof-msg" style="font-size:0.84rem;color:var(--tone-sage);"></span>
                        </div>
                    </form>` : ''}
                </div>
            </div>
        `;

        document.getElementById('pl-signout-btn')?.addEventListener('click', async () => {
            await portalState.fbAuth.signOut();
        });

        document.getElementById('pl-profile-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const { error } = await portalState.commSb.from('community_members').update({
                display_name: document.getElementById('pl-prof-name').value.trim(),
                bio: document.getElementById('pl-prof-bio').value.trim(),
                is_public_profile: document.getElementById('pl-prof-public').checked,
                updated_at: new Date().toISOString()
            }).eq('user_id', u.uid);
            const msgEl = document.getElementById('pl-prof-msg');
            if (msgEl) msgEl.textContent = error ? error.message : 'Saved!';
            if (!error) { await loadAccountData(); updateHeaderButton(); }
        });
    }

    function updateSubscriptionPageBanner() {
        const banner = document.getElementById('pl-sub-account-banner');
        if (!banner) return;
        const u = portalState.user;
        if (u && !u.isAnonymous) {
            const planLabel = portalState.subData?.displayName || 'Free';
            const statusLabel = portalState.subData?.subscriptionStatus || 'active';
            banner.innerHTML = `
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
                    <div>
                        <strong>Signed in as ${esc(u.displayName || u.email || 'Member')}</strong>
                        <span style="color:var(--ink-muted);font-size:0.88rem;margin-left:8px;">Current Plan: <strong>${esc(planLabel)}</strong> (${esc(statusLabel)})</span>
                    </div>
                    <a href="profile.html" class="btn btn-primary btn-pill">Open Full Profile &amp; Quotas</a>
                </div>
            `;
        } else {
            banner.innerHTML = `
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
                    <span style="color:var(--ink-secondary);font-size:0.9rem;">Sign in with your Price Lister account to check your active subscription tier and live quota usage.</span>
                    <a href="profile.html" class="btn btn-primary btn-pill">Sign In on Profile Page</a>
                </div>
            `;
        }
    }

    async function init() {
        injectHeaderButton();
        await ensureSdks();
        buildClients();
        portalState.fbAuth.onAuthStateChanged(async (fbUser) => {
            portalState.user = fbUser && !fbUser.isAnonymous ? fbUser : null;
            updateHeaderButton();
            if (portalState.user) {
                await loadAccountData();
            } else {
                portalState.subData = null;
                portalState.commMember = null;
            }
            updateSubscriptionPageBanner();
            renderFullProfilePage();
        });
    }

    init();
})();
