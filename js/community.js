/**
 * Price Lister Community Module Controller
 * Linked with Firebase Auth (pricelister-service) ->
 *   - Community Supabase: https://awnceblflvzvztgrnoxf.supabase.co
 *   - Main Workspace Supabase (for Workspace Members): https://chewglmfaggzmlguglpg.supabase.co
 */
(function () {
    'use strict';

    const SUPABASE_URL = 'https://awnceblflvzvztgrnoxf.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_PRUzyIlwxPiq4kHLmUQQeQ_AaPfJLyt';
    const MAIN_SB_URL = 'https://chewglmfaggzmlguglpg.supabase.co';
    const MAIN_SB_KEY = 'sb_publishable_TRH_eIv-Pv4IUVUJ0-mRLg_uxOc7z5R';

    const FIREBASE_CONFIG = {
        apiKey: 'AIzaSyCOOTpA3z0x1hnpWuGx5r8YJneS9LlquW4',
        authDomain: 'pricelister-service.firebaseapp.com',
        projectId: 'pricelister-service',
        storageBucket: 'pricelister-service.firebasestorage.app',
        messagingSenderId: '761541292596',
        appId: '1:761541292596:web:18f807948f5a057713d061',
        measurementId: 'G-7SQ9KE8V4Q'
    };

    const PAGE_SIZE = 12;
    const FEED_CACHE_KEY = 'pl_comm_feed_cache_v1';
    const RESTRICTED_CAT_SLUGS = new Set(['announcements', 'community-showcase']);

    if (!window.firebase || !window.supabase || !window.supabase.createClient) {
        const stage = document.getElementById('comm-stage');
        if (stage) stage.innerHTML = '<div class="comm-empty">Failed to load Firebase Auth or Supabase client library.</div>';
        return;
    }

    const fbApp = window.firebase.apps.length ? window.firebase.app() : window.firebase.initializeApp(FIREBASE_CONFIG);
    const fbAuth = fbApp.auth();
    const tokenProvider = async () => {
        const u = fbAuth.currentUser;
        return u ? await u.getIdToken(false) : null;
    };
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { accessToken: tokenProvider });
    const mainSb = window.supabase.createClient(MAIN_SB_URL, MAIN_SB_KEY, { accessToken: tokenProvider });

    const state = {
        user: null,
        member: null,
        latestRule: null,
        hasAcceptedRule: false,
        categories: [],
        bookmarkedIds: new Set(),
        activeTab: 'home',
        membersSubTab: 'replied',
        search: '',
        categoryId: '',
        sort: 'latest',
        page: 0,
        hasMore: false,
        selectedDiscussionId: null,
        activeConversationId: null,
        realtimeChannels: []
    };

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const fmtDate = (iso) => {
        if (!iso) return '';
        try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
        catch { return ''; }
    };

    const authorLabel = (d) => {
        if (d.content_source === 'system' || d.author?.role === 'ADMIN') return 'Developer';
        if (d.author?.role === 'MODERATOR') return 'Moderator';
        return d.author?.display_name || 'Member';
    };

    function shimmerCards(count = 4) {
        return Array.from({ length: count }).map(() => `
            <div class="comm-skeleton-card">
                <div class="comm-skel-line is-short"></div>
                <div class="comm-skel-line is-title"></div>
                <div class="comm-skel-line is-full"></div>
                <div class="comm-skel-line" style="width:74%;"></div>
            </div>
        `).join('');
    }

    function toast(msg) {
        const el = $('comm-toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('is-visible');
        clearTimeout(toast._t);
        toast._t = setTimeout(() => el.classList.remove('is-visible'), 3600);
    }

    function openModal(id) { $(id)?.classList.add('is-open'); }
    function closeModal(id) { $(id)?.classList.remove('is-open'); }

    function clearRealtime() {
        while (state.realtimeChannels.length) {
            const ch = state.realtimeChannels.pop();
            try { sb.removeChannel(ch); } catch (_) {}
        }
    }

    function refreshCategorySelect() {
        const sel = $('comm-post-category');
        if (!sel) return;
        const isAdmin = state.member?.role === 'ADMIN';
        const allowed = state.categories.filter((c) => isAdmin || !RESTRICTED_CAT_SLUGS.has(c.slug));
        sel.innerHTML = allowed.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    }

    async function loadCategories() {
        const { data } = await sb.from('community_categories')
            .select('id, slug, name, description')
            .eq('is_active', true)
            .order('sort_order', { ascending: true });
        state.categories = data || [];
        refreshCategorySelect();
    }

    async function loadUserBookmarks() {
        state.bookmarkedIds = new Set();
        if (!state.user) return;
        const { data } = await sb.from('community_bookmarks').select('discussion_id').eq('user_id', state.user.uid);
        (data || []).forEach((r) => state.bookmarkedIds.add(r.discussion_id));
    }

    async function syncSession(firebaseUser) {
        state.user = firebaseUser || fbAuth.currentUser || null;
        if (state.user && !state.user.isAnonymous) {
            const [{ data, error }] = await Promise.all([
                sb.rpc('rpc_ensure_community_member', {
                    p_display_name: state.user.displayName || null,
                    p_avatar_url: state.user.photoURL || null
                }),
                loadUserBookmarks()
            ]);
            if (!error && data) {
                state.member = data.member;
                state.latestRule = data.latestRule;
                state.hasAcceptedRule = !!data.hasAcceptedLatestRule;
            } else if (error) {
                toast('Supabase Firebase Auth sync note: ' + error.message);
            }
        } else {
            state.user = null;
            state.member = null;
            state.hasAcceptedRule = false;
            state.bookmarkedIds = new Set();
            const { data: rules } = await sb.from('community_rules').select('*').eq('is_active', true).order('version', { ascending: false }).limit(1);
            state.latestRule = rules?.[0] || null;
        }
        refreshCategorySelect();
        updateHeaderControls();
    }

    function updateHeaderControls() {
        const statusEl = $('comm-auth-status');
        const authBtn = $('comm-btn-auth');
        const modNav = $('comm-nav-moderation');
        const annOpt = $('comm-opt-announcement');
        if (state.member) {
            statusEl.textContent = `${state.member.display_name} (${state.member.role})`;
            statusEl.className = 'comm-badge comm-badge-sage';
            authBtn.textContent = 'Sign Out';
            const isMod = state.member.role === 'MODERATOR' || state.member.role === 'ADMIN';
            modNav.style.display = isMod ? 'flex' : 'none';
            if (annOpt) annOpt.style.display = state.member.role === 'ADMIN' ? 'block' : 'none';
        } else {
            statusEl.textContent = 'Guest Viewer';
            statusEl.className = 'comm-badge';
            authBtn.textContent = 'Sign In';
            modNav.style.display = 'none';
            if (annOpt) annOpt.style.display = 'none';
        }
    }

    function requireParticipation() {
        if (!state.user) {
            openModal('comm-auth-modal');
            return false;
        }
        if (!state.hasAcceptedRule && state.latestRule) {
            $('comm-rules-modal-body').textContent = state.latestRule.content;
            openModal('comm-rules-modal');
            return false;
        }
        return true;
    }

    async function render() {
        clearRealtime();
        const stage = $('comm-stage');
        if (!stage) return;

        if (state.selectedDiscussionId) {
            await renderDiscussionDetail(stage, state.selectedDiscussionId);
            return;
        }

        const feedTabs = ['home', 'discussion', 'question', 'announcement', 'idea', 'support'];
        if (feedTabs.includes(state.activeTab)) {
            await renderFeed(stage);
        } else if (state.activeTab === 'members') {
            await renderMembers(stage);
        } else if (state.activeTab === 'messages') {
            await renderMessages(stage);
        } else if (state.activeTab === 'activity') {
            await renderActivity(stage);
        } else if (state.activeTab === 'guidelines') {
            await renderGuidelines(stage);
        } else if (state.activeTab === 'moderation') {
            await renderModeration(stage);
        }
    }

    function renderFeedRows(visible) {
        const listEl = $('comm-feed-list');
        if (!listEl) return;
        if (!visible.length) {
            listEl.innerHTML = `<div class="comm-empty">No discussions match this filter yet.</div>`;
            return;
        }

        listEl.innerHTML = visible.map((d) => {
            const isBookmarked = state.bookmarkedIds.has(d.id);
            const excerpt = d.body.length > 150 ? d.body.slice(0, 150) + '..' : d.body;
            return `
                <article class="comm-card">
                    <div class="comm-card-head">
                        <div class="comm-meta">
                            <span class="comm-badge ${d.post_type === 'announcement' ? 'comm-badge-crimson' : ''}">${esc(d.post_type.toUpperCase())}</span>
                            ${d.category?.name ? `<span class="comm-badge">${esc(d.category.name)}</span>` : ''}
                            ${d.is_pinned ? '<span class="comm-badge comm-badge-amber">PINNED</span>' : ''}
                            ${d.is_seeded ? `<span class="comm-badge">${d.content_source === 'system' && (d.seed_key === 'post_01_welcome' || d.seed_key === 'post_10_guidelines') ? 'OFFICIAL' : 'SAMPLE'}</span>` : ''}
                            ${d.is_locked ? '<span class="comm-badge">LOCKED</span>' : ''}
                            ${d.post_type === 'question' ? `<span class="comm-badge ${d.is_answered ? 'comm-badge-sage' : ''}">${d.is_answered ? 'ANSWERED' : 'UNANSWERED'}</span>` : ''}
                        </div>
                        <span class="comm-meta">${esc(authorLabel(d))} • ${fmtDate(d.created_at)}</span>
                    </div>
                    <h3 class="comm-card-title" data-open-post="${esc(d.id)}">${esc(d.title)}</h3>
                    <p class="comm-card-excerpt">${esc(excerpt)}</p>
                    <div class="comm-card-foot">
                        <div class="comm-actions-row">
                            <button type="button" class="comm-chip-btn" data-react="${esc(d.id)}">Helpful ${d.likes_count}</button>
                            <button type="button" class="comm-chip-btn" data-open-post="${esc(d.id)}">Replies ${d.comments_count}</button>
                            <button type="button" class="comm-chip-btn ${isBookmarked ? 'is-active' : ''}" data-bookmark="${esc(d.id)}">${isBookmarked ? 'Bookmarked' : 'Bookmark'}</button>
                        </div>
                        <button type="button" class="comm-chip-btn" data-report="discussion:${esc(d.id)}">Report</button>
                    </div>
                </article>
            `;
        }).join('');

        listEl.querySelectorAll('[data-open-post]').forEach((el) => el.addEventListener('click', () => {
            state.selectedDiscussionId = el.getAttribute('data-open-post');
            render();
        }));
        listEl.querySelectorAll('[data-react]').forEach((el) => el.addEventListener('click', () => toggleReaction(el.getAttribute('data-react'))));
        listEl.querySelectorAll('[data-bookmark]').forEach((el) => el.addEventListener('click', () => toggleBookmark(el.getAttribute('data-bookmark'))));
        listEl.querySelectorAll('[data-report]').forEach((el) => el.addEventListener('click', () => openReportDialog(el.getAttribute('data-report'))));
    }

    async function renderFeed(stage) {
        const catOptions = ['<option value="">All Categories</option>']
            .concat(state.categories.map((c) => `<option value="${esc(c.id)}" ${state.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`)).join('');

        stage.innerHTML = `
            <div class="comm-controls">
                <div class="comm-search-wrap">
                    <input id="comm-search" type="search" class="comm-input" value="${esc(state.search)}" placeholder="Search discussions, questions, or ideas...">
                </div>
                <div class="comm-filter-wrap">
                    <select id="comm-cat-filter" class="comm-select">${catOptions}</select>
                </div>
                <div class="comm-filter-wrap">
                    <select id="comm-sort-filter" class="comm-select">
                        <option value="latest" ${state.sort === 'latest' ? 'selected' : ''}>Latest</option>
                        <option value="popular" ${state.sort === 'popular' ? 'selected' : ''}>Most Helpful</option>
                        <option value="unanswered" ${state.sort === 'unanswered' ? 'selected' : ''}>Unanswered Q&amp;A</option>
                    </select>
                </div>
            </div>
            <div id="comm-feed-list" class="comm-list">${shimmerCards(4)}</div>
            <div id="comm-feed-pager" class="comm-actions-row" style="margin-top:16px;justify-content:space-between;"></div>
        `;

        // Instant buffered local playback from browser cache on initial home view
        if (state.activeTab === 'home' && !state.search && !state.categoryId && state.page === 0) {
            try {
                const cached = JSON.parse(localStorage.getItem(FEED_CACHE_KEY) || 'null');
                if (Array.isArray(cached) && cached.length) renderFeedRows(cached);
            } catch (_) {}
        }

        let timer;
        $('comm-search').addEventListener('input', (e) => {
            clearTimeout(timer);
            timer = setTimeout(() => { state.search = e.target.value.trim(); state.page = 0; loadFeedItems(); }, 280);
        });
        $('comm-cat-filter').addEventListener('change', (e) => { state.categoryId = e.target.value; state.page = 0; loadFeedItems(); });
        $('comm-sort-filter').addEventListener('change', (e) => { state.sort = e.target.value; state.page = 0; loadFeedItems(); });

        await loadFeedItems();
    }

    async function loadFeedItems() {
        const listEl = $('comm-feed-list');
        const pagerEl = $('comm-feed-pager');
        if (!listEl) return;

        let q = sb.from('community_discussions')
            .select('id, author_id, category_id, post_type, title, body, is_pinned, is_locked, is_answered, is_seeded, seed_key, content_source, is_archived, likes_count, comments_count, created_at, author:community_members!author_id(display_name, role), category:community_categories!category_id(name)')
            .is('deleted_at', null)
            .eq('is_archived', false);

        if (state.activeTab !== 'home') q = q.eq('post_type', state.activeTab);
        if (state.categoryId) q = q.eq('category_id', state.categoryId);
        if (state.search) q = q.or(`title.ilike.%${state.search}%,body.ilike.%${state.search}%`);
        if (state.sort === 'unanswered') q = q.eq('post_type', 'question').eq('is_answered', false);

        if (state.sort === 'popular') {
            q = q.order('is_pinned', { ascending: false }).order('likes_count', { ascending: false }).order('created_at', { ascending: false });
        } else {
            q = q.order('is_pinned', { ascending: false }).order('created_at', { ascending: false });
        }

        const from = state.page * PAGE_SIZE;
        const { data, error } = await q.range(from, from + PAGE_SIZE);
        if (error) {
            listEl.innerHTML = `<div class="comm-empty">${esc(error.message)}</div>`;
            return;
        }

        const rows = data || [];
        state.hasMore = rows.length > PAGE_SIZE;
        const visible = rows.slice(0, PAGE_SIZE);

        if (state.activeTab === 'home' && !state.search && !state.categoryId && state.page === 0) {
            try { localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(visible)); } catch (_) {}
        }

        renderFeedRows(visible);

        pagerEl.innerHTML = `
            <button type="button" id="comm-prev-page" class="comm-chip-btn" ${state.page === 0 ? 'disabled' : ''}>Previous</button>
            <span class="comm-meta">Page ${state.page + 1}</span>
            <button type="button" id="comm-next-page" class="comm-chip-btn" ${!state.hasMore ? 'disabled' : ''}>Next</button>
        `;
        $('comm-prev-page')?.addEventListener('click', () => { if (state.page > 0) { state.page--; loadFeedItems(); } });
        $('comm-next-page')?.addEventListener('click', () => { if (state.hasMore) { state.page++; loadFeedItems(); } });
    }

    async function renderDiscussionDetail(stage, id) {
        stage.innerHTML = `
            <div class="comm-actions-row" style="margin-bottom:14px;">
                <button type="button" id="comm-back-loading" class="comm-chip-btn">Back to Feed</button>
            </div>
            ${shimmerCards(3)}
        `;
        $('comm-back-loading')?.addEventListener('click', () => { state.selectedDiscussionId = null; render(); });

        const { data: d, error } = await sb.from('community_discussions')
            .select('*, author:community_members!author_id(display_name, role), category:community_categories!category_id(name)')
            .eq('id', id)
            .maybeSingle();
        if (error || !d || d.deleted_at) {
            state.selectedDiscussionId = null;
            return render();
        }

        const [{ data: comments }, { data: media }] = await Promise.all([
            sb.from('community_comments').select('*, author:community_members!author_id(display_name, role)').eq('discussion_id', id).is('deleted_at', null).order('created_at', { ascending: true }),
            sb.from('community_discussion_media').select('*').eq('discussion_id', id)
        ]);

        let mediaHtml = '';
        if (media?.length) {
            const urls = await Promise.all(media.map(async (m) => {
                const { data: signed } = await sb.storage.from('community_media').createSignedUrl(m.storage_path, 3600);
                return signed?.signedUrl || '';
            }));
            mediaHtml = `<div class="comm-media-grid">${urls.filter(Boolean).map((u) => `<img src="${esc(u)}" alt="Attachment" loading="lazy">`).join('')}</div>`;
        }

        const isAuthor = state.user && state.user.uid === d.author_id;
        const isMod = state.member && (state.member.role === 'MODERATOR' || state.member.role === 'ADMIN');
        const isBookmarked = state.bookmarkedIds.has(d.id);

        stage.innerHTML = `
            <div class="comm-actions-row" style="margin-bottom:14px;justify-content:space-between;">
                <button type="button" id="comm-back-feed" class="comm-chip-btn">Back to Feed</button>
                <div class="comm-actions-row">
                    ${isAuthor ? `<button type="button" id="comm-edit-this" class="comm-chip-btn">Edit</button>` : ''}
                    ${(isAuthor || isMod) ? `<button type="button" id="comm-del-this" class="comm-chip-btn">Delete</button>` : ''}
                    ${isMod ? `<button type="button" id="comm-lock-this" class="comm-chip-btn">${d.is_locked ? 'Unlock' : 'Lock'}</button>` : ''}
                    <button type="button" id="comm-rep-this" class="comm-chip-btn">Report</button>
                </div>
            </div>
            <article class="comm-card">
                <div class="comm-card-head">
                    <div class="comm-meta">
                        <span class="comm-badge">${esc(d.post_type.toUpperCase())}</span>
                        ${d.category?.name ? `<span class="comm-badge">${esc(d.category.name)}</span>` : ''}
                        ${d.is_locked ? '<span class="comm-badge">LOCKED</span>' : ''}
                    </div>
                    <span class="comm-meta">${esc(authorLabel(d))} • ${fmtDate(d.created_at)}</span>
                </div>
                <h2 style="margin:6px 0 10px;">${esc(d.title)}</h2>
                <p class="comm-card-excerpt">${esc(d.body)}</p>
                ${mediaHtml}
                <div class="comm-actions-row">
                    <button type="button" class="comm-chip-btn" id="comm-det-react">Helpful ${d.likes_count}</button>
                    <button type="button" class="comm-chip-btn ${isBookmarked ? 'is-active' : ''}" id="comm-det-book">${isBookmarked ? 'Bookmarked' : 'Bookmark'}</button>
                </div>
            </article>

            <div class="comm-comment-tree">
                <h3 style="margin:10px 0 4px;">Replies ${ (comments || []).length }</h3>
                ${(comments || []).map((c) => `
                    <div class="comm-comment ${c.parent_id ? 'is-reply' : ''} ${c.is_accepted ? 'is-accepted' : ''}">
                        <div class="comm-card-head">
                            <span class="comm-meta"><strong>${esc(c.author?.role === 'ADMIN' ? 'Developer' : (c.author?.display_name || 'Member'))}</strong> • ${fmtDate(c.created_at)} ${c.is_accepted ? '<span class="comm-badge comm-badge-sage">Accepted Answer</span>' : ''}</span>
                            <div class="comm-actions-row">
                                ${!c.parent_id ? `<button type="button" class="comm-chip-btn" data-reply-to="${esc(c.id)}">Reply</button>` : ''}
                                ${d.post_type === 'question' && (isAuthor || isMod) && !c.is_accepted ? `<button type="button" class="comm-chip-btn" data-accept-ans="${esc(c.id)}">Accept Answer</button>` : ''}
                                <button type="button" class="comm-chip-btn" data-report="comment:${esc(c.id)}">Report</button>
                            </div>
                        </div>
                        <p style="margin:4px 0 0;white-space:pre-line;">${esc(c.body)}</p>
                    </div>
                `).join('') || '<div class="comm-empty">No replies yet. Be the first to contribute.</div>'}
            </div>

            ${!d.is_locked || isMod ? `
            <form id="comm-reply-form" class="comm-form-stack" style="margin-top:16px;">
                <input type="hidden" id="comm-reply-parent" value="">
                <div id="comm-reply-banner" class="comm-meta" style="display:none;">Replying to comment <button type="button" id="comm-reply-cancel" class="comm-chip-btn">Clear</button></div>
                <textarea id="comm-reply-body" class="comm-textarea" placeholder="Write a helpful reply..." required></textarea>
                <button type="submit" class="btn btn-primary" style="align-self:flex-start;">Post Reply</button>
            </form>` : '<div class="comm-empty" style="margin-top:14px;">This discussion is locked by moderation.</div>'}
        `;

        $('comm-back-feed').addEventListener('click', () => { state.selectedDiscussionId = null; render(); });
        $('comm-det-react').addEventListener('click', async () => { await toggleReaction(d.id); render(); });
        $('comm-det-book').addEventListener('click', async () => { await toggleBookmark(d.id); render(); });
        $('comm-rep-this').addEventListener('click', () => openReportDialog(`discussion:${d.id}`));
        $('comm-edit-this')?.addEventListener('click', () => openEditPostModal(d));
        $('comm-del-this')?.addEventListener('click', async () => {
            if (!confirm('Delete this discussion?')) return;
            const { error: delErr } = isMod && !isAuthor
                ? await sb.rpc('rpc_moderate_content', { p_action: 'REMOVE', p_target_type: 'discussion', p_target_id: d.id, p_reason: 'Removed by moderator' })
                : await sb.from('community_discussions').update({ deleted_at: new Date().toISOString() }).eq('id', d.id);
            if (delErr) return toast(delErr.message);
            state.selectedDiscussionId = null;
            toast('Discussion deleted.');
            render();
        });
        $('comm-lock-this')?.addEventListener('click', async () => {
            await sb.rpc('rpc_moderate_content', { p_action: d.is_locked ? 'UNLOCK' : 'LOCK', p_target_type: 'discussion', p_target_id: d.id, p_reason: 'Status toggled' });
            render();
        });

        stage.querySelectorAll('[data-reply-to]').forEach((b) => b.addEventListener('click', () => {
            $('comm-reply-parent').value = b.getAttribute('data-reply-to');
            $('comm-reply-banner').style.display = 'flex';
            $('comm-reply-body').focus();
        }));
        $('comm-reply-cancel')?.addEventListener('click', () => {
            $('comm-reply-parent').value = '';
            $('comm-reply-banner').style.display = 'none';
        });
        stage.querySelectorAll('[data-accept-ans]').forEach((b) => b.addEventListener('click', async () => {
            const { error: accErr } = await sb.rpc('rpc_accept_answer', { p_discussion_id: d.id, p_comment_id: b.getAttribute('data-accept-ans') });
            if (accErr) return toast(accErr.message);
            toast('Answer marked as accepted.');
            render();
        }));
        stage.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', () => openReportDialog(b.getAttribute('data-report'))));

        $('comm-reply-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!requireParticipation()) return;
            const body = $('comm-reply-body').value.trim();
            if (!body) return;
            const parentId = $('comm-reply-parent').value || null;
            const { error: cErr } = await sb.rpc('rpc_create_comment', { p_discussion_id: d.id, p_parent_id: parentId, p_body: body });
            if (cErr) return toast(cErr.message);
            toast('Reply posted.');
            render();
        });

        const ch = sb.channel(`disc:${id}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'community_comments', filter: `discussion_id=eq.${id}` }, () => render())
            .subscribe();
        state.realtimeChannels.push(ch);
    }

    async function renderMembers(stage) {
        if (!state.user) {
            stage.innerHTML = '<div class="comm-empty">Sign in to view your Replied Members and connected Workspace Members.</div>';
            return;
        }

        stage.innerHTML = `
            <div class="comm-actions-row" style="justify-content:space-between;margin-bottom:14px;">
                <h2 style="margin:0;">Members</h2>
                <div class="comm-actions-row">
                    <button type="button" class="comm-chip-btn ${state.membersSubTab === 'replied' ? 'is-active' : ''}" data-mem-sub="replied">Replied Members</button>
                    <button type="button" class="comm-chip-btn ${state.membersSubTab === 'workspace' ? 'is-active' : ''}" data-mem-sub="workspace">Workspace Members</button>
                </div>
            </div>
            <div id="comm-members-body">${shimmerCards(3)}</div>
        `;

        stage.querySelectorAll('[data-mem-sub]').forEach((b) => b.addEventListener('click', () => {
            state.membersSubTab = b.getAttribute('data-mem-sub');
            renderMembers(stage);
        }));

        const body = $('comm-members-body');
        if (state.membersSubTab === 'replied') {
            const { data: myDiscs } = await sb.from('community_discussions').select('id').eq('author_id', state.user.uid).is('deleted_at', null).limit(40);
            const discIds = (myDiscs || []).map((x) => x.id);
            let repliedMembers = [];
            if (discIds.length) {
                const { data: replies } = await sb.from('community_comments')
                    .select('author_id, author:community_members!author_id(user_id, display_name, role, bio, posts_count, comments_count, is_public_profile)')
                    .in('discussion_id', discIds)
                    .neq('author_id', state.user.uid)
                    .is('deleted_at', null);
                const seen = new Set();
                (replies || []).forEach((r) => {
                    if (r.author && r.author.is_public_profile && !seen.has(r.author_id)) {
                        seen.add(r.author_id);
                        repliedMembers.push(r.author);
                    }
                });
            }
            body.innerHTML = repliedMembers.length ? `<div class="comm-list">${repliedMembers.map((m) => `
                <div class="comm-card">
                    <div class="comm-card-head">
                        <div><strong>${esc(m.role === 'ADMIN' ? 'Developer' : m.display_name)}</strong> <span class="comm-badge">${esc(m.role)}</span></div>
                        <button type="button" class="comm-chip-btn" data-dm-user="${esc(m.user_id)}">Message</button>
                    </div>
                    ${m.bio ? `<p class="comm-card-excerpt" style="margin-bottom:4px;">${esc(m.bio)}</p>` : ''}
                    <div class="comm-meta">${m.posts_count} posts • ${m.comments_count} replies</div>
                </div>
            `).join('')}</div>` : '<div class="comm-empty">No members have replied to your discussions yet.</div>';

            body.querySelectorAll('[data-dm-user]').forEach((b) => b.addEventListener('click', async () => {
                if (!requireParticipation()) return;
                const { data: convId, error } = await sb.rpc('rpc_start_or_get_dm', { p_other_user_id: b.getAttribute('data-dm-user') });
                if (error) return toast(error.message);
                state.activeConversationId = convId;
                setActiveTab('messages');
            }));
        } else {
            // Workspace Members view from main PriceLister Supabase
            const [{ data: ownedWs }, { data: conn }] = await Promise.all([
                mainSb.from('workspaces').select('id, name, workspace_id, admin_uid').eq('admin_uid', state.user.uid).is('deleted_at', null).maybeSingle(),
                mainSb.from('connections').select('admin_uid, workspace_uuid, workspace_id').eq('uid', state.user.uid).maybeSingle()
            ]);

            const adminUid = ownedWs?.admin_uid || conn?.admin_uid || null;
            if (!adminUid) {
                body.innerHTML = `
                    <div class="comm-empty">
                        <h3 style="margin:0 0 8px;">You haven't connected any workspace yet.</h3>
                        <p style="margin:0 0 14px;font-size:0.9rem;color:var(--ink-secondary);">
                            Create a Cloud Workspace or accept a team invitation inside the Price Lister Android app, Desktop Workstation, or Web Console to collaborate with your store team here.
                        </p>
                        <a href="pricelisterconsole.html" class="btn btn-glass">Learn More About Workspaces</a>
                    </div>
                `;
                return;
            }

            const { data: wsMembers } = await mainSb.from('workspace_members')
                .select('name, email, role, status, role_tag')
                .eq('admin_uid', adminUid);

            body.innerHTML = (wsMembers || []).length ? `<div class="comm-list">${wsMembers.map((wm) => `
                <div class="comm-card">
                    <div class="comm-card-head">
                        <div><strong>${esc(wm.name || wm.email || 'Team Member')}</strong> <span class="comm-badge">${esc(wm.role_tag || wm.role || 'WORKER')}</span></div>
                        <span class="comm-badge ${wm.status === 'Joined' ? 'comm-badge-sage' : ''}">${esc(wm.status || 'Pending')}</span>
                    </div>
                    <div class="comm-meta">${esc(wm.email || '')}</div>
                </div>
            `).join('')}</div>` : '<div class="comm-empty">Your workspace currently has no additional team members.</div>';
        }
    }

    async function renderMessages(stage) {
        if (!state.user) {
            stage.innerHTML = '<div class="comm-empty">Sign in to view and send private messages.</div>';
            return;
        }
        const { data: memberships } = await sb.from('community_conversation_members').select('conversation_id').eq('user_id', state.user.uid);
        const convIds = (memberships || []).map((m) => m.conversation_id);
        if (!convIds.length) {
            stage.innerHTML = '<div class="comm-empty">No private conversations yet. Visit Replied Members to message a member.</div>';
            return;
        }
        if (!state.activeConversationId) state.activeConversationId = convIds[0];

        const { data: participants } = await sb.from('community_conversation_members')
            .select('conversation_id, user_id, member:community_members!user_id(display_name)')
            .in('conversation_id', convIds)
            .neq('user_id', state.user.uid);

        const { data: msgs } = await sb.from('community_messages')
            .select('*')
            .eq('conversation_id', state.activeConversationId)
            .order('created_at', { ascending: true })
            .limit(80);

        const activePeer = (participants || []).find((p) => p.conversation_id === state.activeConversationId);

        stage.innerHTML = `
            <div class="comm-dm-grid">
                <div class="comm-dm-list">
                    ${(participants || []).map((p) => `
                        <button type="button" class="comm-nav-btn ${p.conversation_id === state.activeConversationId ? 'is-active' : ''}" data-conv="${esc(p.conversation_id)}">
                            ${esc(p.member?.display_name || 'Member')}
                        </button>
                    `).join('')}
                </div>
                <div class="comm-dm-thread">
                    <div class="comm-actions-row" style="justify-content:space-between;border-bottom:1px solid var(--border-hairline);padding-bottom:8px;">
                        <strong>${esc(activePeer?.member?.display_name || 'Conversation')}</strong>
                        ${activePeer ? `<button type="button" id="comm-dm-block" class="comm-chip-btn">Block User</button>` : ''}
                    </div>
                    <div class="comm-dm-messages" id="comm-dm-box">
                        ${(msgs || []).map((m) => `
                            <div class="comm-dm-bubble ${m.sender_id === state.user.uid ? 'is-mine' : ''}">
                                <div>${esc(m.body)}</div>
                                <div class="comm-meta" style="font-size:0.7rem;margin-top:4px;">${fmtDate(m.created_at)}</div>
                            </div>
                        `).join('') || '<div class="comm-empty">Say hello!</div>'}
                    </div>
                    <form id="comm-dm-form" class="comm-actions-row">
                        <input id="comm-dm-input" type="text" class="comm-input" style="flex:1;" maxlength="2000" placeholder="Write a message..." required>
                        <button type="submit" class="btn btn-primary">Send</button>
                    </form>
                </div>
            </div>
        `;

        const box = $('comm-dm-box');
        if (box) box.scrollTop = box.scrollHeight;

        stage.querySelectorAll('[data-conv]').forEach((b) => b.addEventListener('click', () => {
            state.activeConversationId = b.getAttribute('data-conv');
            render();
        }));
        $('comm-dm-block')?.addEventListener('click', async () => {
            if (!confirm('Block this member from messaging you?')) return;
            await sb.from('community_user_blocks').upsert({ blocker_id: state.user.uid, blocked_id: activePeer.user_id });
            toast('User blocked.');
            render();
        });
        $('comm-dm-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const txt = $('comm-dm-input').value.trim();
            if (!txt) return;
            const { error } = await sb.rpc('rpc_send_dm', { p_conversation_id: state.activeConversationId, p_body: txt });
            if (error) return toast(error.message);
            $('comm-dm-input').value = '';
            render();
        });

        const ch = sb.channel(`dm:${state.activeConversationId}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'community_messages', filter: `conversation_id=eq.${state.activeConversationId}` }, () => render())
            .subscribe();
        state.realtimeChannels.push(ch);
    }

    async function renderActivity(stage) {
        if (!state.user) {
            stage.innerHTML = '<div class="comm-empty">Sign in to view your posts, replied posts, bookmarks, and notifications.</div>';
            return;
        }
        stage.innerHTML = `<h2 style="margin:0 0 14px;">My Activity</h2>${shimmerCards(3)}`;

        const [{ data: myPosts }, { data: myReplies }, { data: books }, { data: notifs }] = await Promise.all([
            sb.from('community_discussions').select('id, title, post_type, created_at').eq('author_id', state.user.uid).is('deleted_at', null).order('created_at', { ascending: false }).limit(15),
            sb.from('community_comments').select('discussion_id, created_at, discussion:community_discussions(id, title, post_type)').eq('author_id', state.user.uid).is('deleted_at', null).order('created_at', { ascending: false }).limit(20),
            sb.from('community_bookmarks').select('discussion:community_discussions(id, title, post_type)').eq('user_id', state.user.uid).limit(15),
            sb.from('community_notifications').select('*').eq('user_id', state.user.uid).order('created_at', { ascending: false }).limit(15)
        ]);

        const uniqueReplied = [];
        const seenDisc = new Set();
        (myReplies || []).forEach((r) => {
            if (r.discussion && !seenDisc.has(r.discussion.id)) {
                seenDisc.add(r.discussion.id);
                uniqueReplied.push({ id: r.discussion.id, title: r.discussion.title, created_at: r.created_at });
            }
        });

        stage.innerHTML = `
            <h2 style="margin:0 0 14px;">My Activity</h2>
            <h4>Notifications</h4>
            <div class="comm-list" style="margin-bottom:18px;">
                ${(notifs || []).map((n) => `<div class="comm-card"><strong>${esc(n.title)}</strong><div class="comm-meta">${esc(n.body)}</div></div>`).join('') || '<div class="comm-empty">No notifications yet.</div>'}
            </div>
            <h4>Replied Posts</h4>
            <div class="comm-list" style="margin-bottom:18px;">
                ${uniqueReplied.map((p) => `<div class="comm-card"><span class="comm-card-title" data-open-post="${esc(p.id)}">${esc(p.title)}</span> <span class="comm-meta">Replied ${fmtDate(p.created_at)}</span></div>`).join('') || '<div class="comm-empty">You have not replied to any posts yet.</div>'}
            </div>
            <h4>Bookmarked Posts</h4>
            <div class="comm-list" style="margin-bottom:18px;">
                ${(books || []).filter((b) => b.discussion).map((b) => `<div class="comm-card"><span class="comm-card-title" data-open-post="${esc(b.discussion.id)}">${esc(b.discussion.title)}</span></div>`).join('') || '<div class="comm-empty">No bookmarks yet.</div>'}
            </div>
            <h4>My Posts</h4>
            <div class="comm-list">
                ${(myPosts || []).map((p) => `<div class="comm-card"><span class="comm-card-title" data-open-post="${esc(p.id)}">${esc(p.title)}</span> <span class="comm-meta">${fmtDate(p.created_at)}</span></div>`).join('') || '<div class="comm-empty">You have not posted yet.</div>'}
            </div>
        `;
        stage.querySelectorAll('[data-open-post]').forEach((el) => el.addEventListener('click', () => {
            state.selectedDiscussionId = el.getAttribute('data-open-post');
            render();
        }));
    }

    async function renderGuidelines(stage) {
        const rule = state.latestRule;
        stage.innerHTML = `
            <h2 style="margin:0 0 10px;">${esc(rule?.title || 'Community Guidelines')}</h2>
            <p class="comm-meta" style="margin-bottom:14px;">Version ${esc(rule?.version || 1)} • ${state.hasAcceptedRule ? 'Accepted' : 'Acceptance required to post'}</p>
            <div class="comm-card"><p class="comm-card-excerpt">${esc(rule?.content || 'Be respectful and keep business data private.')}</p></div>
            ${state.user && !state.hasAcceptedRule && rule ? `<button type="button" id="comm-inline-accept" class="btn btn-primary" style="margin-top:14px;">Accept Guidelines</button>` : ''}
        `;
        $('comm-inline-accept')?.addEventListener('click', async () => {
            const { error } = await sb.rpc('rpc_accept_community_rule', { p_version: rule.version });
            if (error) return toast(error.message);
            state.hasAcceptedRule = true;
            toast('Guidelines accepted.');
            render();
        });
    }

    async function renderModeration(stage) {
        const isAdmin = state.member?.role === 'ADMIN';
        const [{ data: reports }, { data: modeRow }, { data: seeded }] = await Promise.all([
            sb.from('community_reports').select('*').eq('status', 'OPEN').order('created_at', { ascending: false }).limit(30),
            sb.from('community_settings').select('setting_value').eq('setting_key', 'content_mode').maybeSingle(),
            isAdmin ? sb.from('community_discussions').select('id, title, seed_key, is_archived').eq('is_seeded', true).is('deleted_at', null).order('seed_key', { ascending: true }) : Promise.resolve({ data: [] })
        ]);
        const currentMode = modeRow?.setting_value?.mode || 'DEMO';
        stage.innerHTML = `
            <h2 style="margin:0 0 14px;">Moderation Queue</h2>
            <div class="comm-list" style="margin-bottom:20px;">
                ${(reports || []).map((r) => `
                    <div class="comm-card">
                        <div class="comm-card-head">
                            <span class="comm-badge comm-badge-crimson">${esc(r.target_type)}</span>
                            <span class="comm-meta">${fmtDate(r.created_at)}</span>
                        </div>
                        <p style="margin:4px 0;"><strong>${esc(r.reason)}</strong></p>
                        ${r.details ? `<p class="comm-card-excerpt">${esc(r.details)}</p>` : ''}
                        <div class="comm-actions-row">
                            <button type="button" class="comm-chip-btn" data-mod="REMOVE:${esc(r.target_type)}:${esc(r.target_id)}:${esc(r.id)}">Remove Content</button>
                            <button type="button" class="comm-chip-btn" data-mod="DISMISS:${esc(r.target_type)}:${esc(r.target_id)}:${esc(r.id)}">Dismiss</button>
                        </div>
                    </div>
                `).join('') || '<div class="comm-empty">No open reports in queue.</div>'}
            </div>
            ${isAdmin ? `
            <h3>Default Content &amp; Environment Mode (Admin)</h3>
            <div class="comm-card" style="margin-bottom:18px;">
                <p class="comm-meta" style="margin:0 0 10px;">Active Mode: <strong>${esc(currentMode)}</strong> (DEMO shows all 12 sample posts; PRODUCTION keeps only official Welcome &amp; Guidelines announcements)</p>
                <div class="comm-actions-row" style="margin-bottom:12px;">
                    <button type="button" class="comm-chip-btn ${currentMode === 'DEMO' ? 'is-active' : ''}" data-set-mode="DEMO">DEMO Mode</button>
                    <button type="button" class="comm-chip-btn ${currentMode === 'PRODUCTION' ? 'is-active' : ''}" data-set-mode="PRODUCTION">PRODUCTION Mode</button>
                </div>
                <div class="comm-list">
                    ${(seeded || []).map((sp) => `
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid var(--border-hairline);">
                            <span style="font-size:0.86rem;"><code>${esc(sp.seed_key)}</code> — ${esc(sp.title)} ${sp.is_archived ? '<span class="comm-badge">Archived</span>' : ''}</span>
                            <div class="comm-actions-row">
                                <button type="button" class="comm-chip-btn" data-seed-act="${esc(sp.id)}:${sp.is_archived ? 'RESTORE' : 'ARCHIVE'}">${sp.is_archived ? 'Restore' : 'Archive'}</button>
                                <button type="button" class="comm-chip-btn" data-seed-act="${esc(sp.id)}:DELETE">Remove</button>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
            <h3>Publish New Guidelines Version (Admin)</h3>
            <form id="comm-pub-rule-form" class="comm-form-stack">
                <input id="comm-rule-title" type="text" class="comm-input" placeholder="Guidelines Title" required>
                <textarea id="comm-rule-content" class="comm-textarea" placeholder="Updated rules text..." required></textarea>
                <button type="submit" class="btn btn-primary" style="align-self:flex-start;">Publish Mandatory Rules</button>
            </form>` : ''}
        `;

        stage.querySelectorAll('[data-set-mode]').forEach((b) => b.addEventListener('click', async () => {
            const { error } = await sb.rpc('rpc_admin_set_community_mode', { p_mode: b.getAttribute('data-set-mode') });
            if (error) return toast(error.message);
            toast('Environment mode updated.');
            render();
        }));
        stage.querySelectorAll('[data-seed-act]').forEach((b) => b.addEventListener('click', async () => {
            const [id, act] = b.getAttribute('data-seed-act').split(':');
            const { error } = await sb.rpc('rpc_admin_manage_seeded_post', { p_discussion_id: id, p_action: act });
            if (error) return toast(error.message);
            toast('Seeded post updated.');
            render();
        }));
        stage.querySelectorAll('[data-mod]').forEach((b) => b.addEventListener('click', async () => {
            const [action, tType, tId, rId] = b.getAttribute('data-mod').split(':');
            const { error } = await sb.rpc('rpc_moderate_content', { p_action: action, p_target_type: tType, p_target_id: tId, p_reason: action, p_report_id: rId });
            if (error) return toast(error.message);
            toast('Moderation action applied.');
            render();
        }));
        $('comm-pub-rule-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const { error } = await sb.rpc('rpc_publish_community_rule', {
                p_title: $('comm-rule-title').value.trim(),
                p_content: $('comm-rule-content').value.trim(),
                p_is_mandatory: true
            });
            if (error) return toast(error.message);
            toast('New guidelines published.');
            await syncSession(state.user);
            render();
        });
    }

    async function toggleReaction(discId) {
        if (!requireParticipation()) return;
        const { error } = await sb.rpc('rpc_toggle_reaction', { p_discussion_id: discId, p_reaction_type: 'helpful' });
        if (error) return toast(error.message);
        if (!state.selectedDiscussionId) loadFeedItems();
    }

    async function toggleBookmark(discId) {
        if (!state.user) return openModal('comm-auth-modal');
        const { data, error } = await sb.rpc('rpc_toggle_bookmark', { p_discussion_id: discId });
        if (error) return toast(error.message);
        if (data?.bookmarked) state.bookmarkedIds.add(discId);
        else state.bookmarkedIds.delete(discId);
        toast(data?.bookmarked ? 'Bookmarked.' : 'Removed from bookmarks.');
        if (!state.selectedDiscussionId) loadFeedItems();
    }

    function openReportDialog(ref) {
        if (!state.user) return openModal('comm-auth-modal');
        const [tType, tId] = ref.split(':');
        $('comm-report-target-type').value = tType;
        $('comm-report-target-id').value = tId;
        $('comm-report-details').value = '';
        openModal('comm-report-modal');
    }

    function openEditPostModal(d) {
        $('comm-post-modal-title').textContent = 'Edit Post';
        $('comm-post-edit-id').value = d.id;
        $('comm-post-type').value = d.post_type;
        if (d.category_id) $('comm-post-category').value = d.category_id;
        $('comm-post-title').value = d.title;
        $('comm-post-body').value = d.body;
        openModal('comm-post-modal');
    }

    function setActiveTab(tab) {
        state.activeTab = tab;
        state.selectedDiscussionId = null;
        state.page = 0;
        document.querySelectorAll('.comm-nav-btn[data-tab]').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-tab') === tab);
        });
        render();
    }

    function bindEvents() {
        document.querySelectorAll('.comm-nav-btn[data-tab]').forEach((b) => b.addEventListener('click', () => setActiveTab(b.getAttribute('data-tab'))));
        document.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', () => closeModal(b.getAttribute('data-close-modal'))));

        $('comm-btn-auth')?.addEventListener('click', async () => {
            if (state.user) {
                await fbAuth.signOut();
                await syncSession(null);
                toast('Signed out.');
                render();
            } else {
                openModal('comm-auth-modal');
            }
        });

        $('comm-google-signin')?.addEventListener('click', async () => {
            try {
                const provider = new window.firebase.auth.GoogleAuthProvider();
                const cred = await fbAuth.signInWithPopup(provider);
                closeModal('comm-auth-modal');
                await syncSession(cred.user);
                toast('Signed in with Google!');
                render();
            } catch (err) {
                toast(err?.message || 'Google sign-in failed');
            }
        });

        $('comm-email-signin')?.addEventListener('click', async () => {
            try {
                const cred = await fbAuth.signInWithEmailAndPassword(
                    $('comm-auth-email').value.trim(),
                    $('comm-auth-password').value
                );
                closeModal('comm-auth-modal');
                await syncSession(cred.user);
                toast('Signed in!');
                render();
            } catch (err) {
                toast(err?.message || 'Sign-in failed');
            }
        });

        $('comm-email-signup')?.addEventListener('click', async () => {
            try {
                const cred = await fbAuth.createUserWithEmailAndPassword(
                    $('comm-auth-email').value.trim(),
                    $('comm-auth-password').value
                );
                closeModal('comm-auth-modal');
                toast('Account created!');
                await syncSession(cred.user);
                render();
            } catch (err) {
                toast(err?.message || 'Sign-up failed');
            }
        });

        $('comm-accept-rules-btn')?.addEventListener('click', async () => {
            if (!state.latestRule) return;
            const { error } = await sb.rpc('rpc_accept_community_rule', { p_version: state.latestRule.version });
            if (error) return toast(error.message);
            state.hasAcceptedRule = true;
            closeModal('comm-rules-modal');
            toast('Guidelines accepted!');
            render();
        });

        $('comm-btn-new-post')?.addEventListener('click', () => {
            if (!requireParticipation()) return;
            $('comm-post-modal-title').textContent = 'Create Community Post';
            $('comm-post-edit-id').value = '';
            $('comm-post-form').reset();
            refreshCategorySelect();
            openModal('comm-post-modal');
        });

        $('comm-post-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!requireParticipation()) return;
            const editId = $('comm-post-edit-id').value;
            const title = $('comm-post-title').value.trim();
            const body = $('comm-post-body').value.trim();
            const catId = $('comm-post-category').value || null;
            const postType = $('comm-post-type').value;
            const file = $('comm-post-file').files?.[0];

            if (file) {
                if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return toast('Only JPEG, PNG, or WebP images are allowed.');
                if (file.size > 2 * 1024 * 1024) return toast('Image must be 2MB or smaller.');
            }

            let discId = editId;
            if (editId) {
                const { error } = await sb.from('community_discussions').update({ title, body, category_id: catId, updated_at: new Date().toISOString() }).eq('id', editId);
                if (error) return toast(error.message);
            } else {
                const { data, error } = await sb.rpc('rpc_create_discussion', { p_category_id: catId, p_post_type: postType, p_title: title, p_body: body });
                if (error) return toast(error.message);
                discId = data.id;
            }

            if (file && discId) {
                const safeExt = file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'jpg';
                const path = `${state.user.uid}/${discId}/${Date.now()}.${safeExt}`;
                const { error: upErr } = await sb.storage.from('community_media').upload(path, file, { contentType: file.type });
                if (!upErr) {
                    await sb.from('community_discussion_media').insert({
                        discussion_id: discId,
                        uploader_id: state.user.uid,
                        storage_path: path,
                        mime_type: file.type,
                        bytes_size: file.size
                    });
                }
            }

            closeModal('comm-post-modal');
            toast(editId ? 'Post updated.' : 'Post published!');
            render();
        });

        $('comm-report-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const { error } = await sb.rpc('rpc_submit_report', {
                p_target_type: $('comm-report-target-type').value,
                p_target_id: $('comm-report-target-id').value,
                p_reason: $('comm-report-reason').value,
                p_details: $('comm-report-details').value.trim()
            });
            if (error) return toast(error.message);
            closeModal('comm-report-modal');
            toast('Report submitted to moderators.');
        });
    }

    async function init() {
        bindEvents();
        await loadCategories();
        fbAuth.onAuthStateChanged(async (fbUser) => {
            await syncSession(fbUser);
            await render();
        });
    }

    init();
})();
